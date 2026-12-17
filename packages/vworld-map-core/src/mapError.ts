/**
 * "The map cannot be shown" states, shared by the web and React Native
 * adapters. Design- and copy-neutral: the library only classifies the failure
 * into a small stable set of codes; consumers render their own message.
 */

/**
 * Why the map cannot be shown. The set is stable: new codes are only added in
 * a minor release and existing codes are never renamed.
 *
 * - `missing-api-key` — `apiKey` is empty/whitespace and no explicit
 *   `mapStyle` was given. The map is never constructed. Not retryable: pass a
 *   key (the map then mounts on its own).
 * - `webgl-unsupported` — the browser cannot create a WebGL2 context (checked
 *   up front, or MapLibre's constructor threw its GPU initialization error).
 *   Retrying re-checks, but rarely helps.
 * - `map-init-error` — the MapLibre constructor threw for another reason.
 * - `style-load-failed` — the style failed to load (fetch error, invalid style
 *   JSON) before the map's first `load`.
 * - `load-timeout` — the map did not fire `load` within the configured
 *   timeout.
 */
export type VWorldMapErrorCode =
  | 'missing-api-key'
  | 'webgl-unsupported'
  | 'map-init-error'
  | 'style-load-failed'
  | 'load-timeout';

/** Every {@link VWorldMapErrorCode}, in a stable order. */
export const VWORLD_MAP_ERROR_CODES: readonly VWorldMapErrorCode[] = Object.freeze([
  'missing-api-key',
  'webgl-unsupported',
  'map-init-error',
  'style-load-failed',
  'load-timeout',
]);

/** Render-prop argument of the adapters' `errorFallback`. */
export interface VWorldMapErrorState {
  code: VWorldMapErrorCode;
  /** Underlying exception or MapLibre error, when there is one. */
  error?: unknown;
  /** `isRetryableMapError(code)`, precomputed for convenience. */
  retryable: boolean;
  /**
   * Tear down whatever is left of the failed map and construct a new one.
   * A no-op for `missing-api-key` (change the `apiKey` prop instead) and once
   * the map is no longer in this error state.
   */
  retry: () => void;
}

/**
 * Whether offering a "retry" action makes sense for this code. `false` for
 * `missing-api-key` (configuration, not a transient failure) and
 * `webgl-unsupported` (the browser/GPU will almost certainly refuse again).
 */
export function isRetryableMapError(code: VWorldMapErrorCode): boolean {
  return code === 'map-init-error' || code === 'style-load-failed' || code === 'load-timeout';
}

/** Type guard for an unknown string (e.g. a `data-*` attribute). */
export function isVWorldMapErrorCode(value: unknown): value is VWorldMapErrorCode {
  return typeof value === 'string' && (VWORLD_MAP_ERROR_CODES as readonly string[]).indexOf(value) !== -1;
}
