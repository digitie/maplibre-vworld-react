/**
 * Classification helpers behind `VWorldMapView`'s `errorFallback`. Kept free
 * of React so they can be unit-tested against the built `dist`.
 */
import type { VWorldMapErrorCode } from 'vworld-map-core';

/**
 * Cheap up-front check: can this browser create the WebGL2 context MapLibre
 * GL JS v6 requires? The probe context is released immediately so it does not
 * count against the browser's live-context limit.
 *
 * Returns `true` when there is no `document` (SSR) — the check is only
 * meaningful in a browser and the map never mounts on the server anyway.
 */
export function isWebGL2Supported(doc: Document | undefined = globalThis.document): boolean {
  if (!doc || typeof doc.createElement !== 'function') return true;
  try {
    const canvas = doc.createElement('canvas');
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Map an exception thrown by the MapLibre constructor to a code. */
export function classifyMapInitError(error: unknown): Extract<VWorldMapErrorCode, 'webgl-unsupported' | 'map-init-error'> {
  const name = (error as { name?: unknown } | null)?.name;
  const message = (error as { message?: unknown } | null)?.message;
  if (name === 'GPUInitializationError') return 'webgl-unsupported';
  if (typeof message === 'string' && /webgl/i.test(message)) return 'webgl-unsupported';
  return 'map-init-error';
}

/** The slice of a MapLibre map {@link isStyleLoadFailure} reads. */
export interface StyleProbe {
  getStyle(): unknown;
}

/**
 * Did this pre-`load` `error` event mean the style itself failed (fetch error,
 * invalid JSON)? A source/tile error carries `sourceId`; a failed style never
 * finishes loading, so `map.getStyle()` stays `undefined` (MapLibre serializes
 * the style only once it has loaded).
 */
export function isStyleLoadFailure(event: unknown, map: StyleProbe): boolean {
  const sourceId = (event as { sourceId?: unknown } | null)?.sourceId;
  if (typeof sourceId === 'string' && sourceId.length > 0) return false;
  try {
    return map.getStyle() === undefined;
  } catch {
    return true;
  }
}

/** `Error` for a missed load deadline, kept as the state's `error`. */
export function loadTimeoutError(ms: number): Error {
  const error = new Error(`Map did not finish loading within ${ms} ms`);
  error.name = 'VWorldMapLoadTimeoutError';
  return error;
}
