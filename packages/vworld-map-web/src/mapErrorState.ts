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

// MapLibre 6 throws `GPUInitializationError` ("WebGL2 is required …"); the
// message forms cover other builds without matching any error that merely
// mentions WebGL.
const WEBGL_FAILURE = /webgl2? is required|failed to initialize webgl|webgl2? (?:is )?not supported/i;

/** Map an exception thrown by the MapLibre constructor to a code. */
export function classifyMapInitError(error: unknown): Extract<VWorldMapErrorCode, 'webgl-unsupported' | 'map-init-error'> {
  const name = (error as { name?: unknown } | null)?.name;
  const message = (error as { message?: unknown } | null)?.message;
  if (name === 'GPUInitializationError') return 'webgl-unsupported';
  if (typeof message === 'string' && WEBGL_FAILURE.test(message)) return 'webgl-unsupported';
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

/**
 * Run `onExpire` after `ms` of *visible* time. While `doc.hidden` the clock is
 * paused: browsers throttle requestAnimationFrame (which drives MapLibre's
 * style/frame work) in background tabs but keep running timers, so a wall-clock
 * deadline would fail maps opened in a background tab. Returns a canceller that
 * clears the timer and the `visibilitychange` listener.
 */
const RESUME_FLOOR_MS = 1000;

export function startVisibleDeadline(
  ms: number,
  doc: Document | undefined,
  onExpire: () => void,
): () => void {
  let remaining = ms;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const watch = !!doc && typeof doc.addEventListener === 'function';

  const stop = () => {
    done = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (watch) doc!.removeEventListener('visibilitychange', onVisibilityChange);
  };
  const arm = () => {
    startedAt = Date.now();
    timer = setTimeout(() => {
      timer = undefined;
      stop();
      onExpire();
    }, remaining);
  };
  function onVisibilityChange() {
    if (done) return;
    if (doc!.hidden) {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      remaining = Math.max(0, remaining - (Date.now() - startedAt));
    } else if (timer === undefined) {
      // Give MapLibre at least one resumed frame budget before expiring.
      remaining = Math.max(remaining, Math.min(ms, RESUME_FLOOR_MS));
      arm();
    }
  }

  if (watch) doc!.addEventListener('visibilitychange', onVisibilityChange);
  if (!doc?.hidden) arm();
  return stop;
}
