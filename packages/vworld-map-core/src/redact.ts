/**
 * VWorld API-key redaction + tile-error detection. MapLibre-free so both the
 * web and React Native adapters (and consumers) can keep keys out of logs.
 */

export interface VWorldRequestOptions {
  apiKey: string;
  /** Registered domain for HTTPS / non-browser (RN, backend) VWorld API requests. */
  domain?: string;
  /** Optional hook to rewrite URLs (e.g. proxy routing or token injection). */
  urlTransform?: (url: string) => string;
}

const VWORLD_PATH_KEY =
  /(\/req\/(?:wmts\/(?:1\.0\.0|vector\/getTile|vector\/getStyle|vector)|tms\/1\.0\.0)\/)([^/?#\s"'`)\]]+)(?=[/?#\s"'`)\]]|$)/gi;
const VWORLD_QUERY_KEY = /([?&]key=)([^&#\s"'`)\]]+)/gi;

/**
 * Replace the API-key segment or `key=` query parameter of any VWorld URL with
 * `***` so the URL (or an error message containing URLs) can be safely logged.
 * Covers WMTS 1.0.0, Vector Tiles, TMS, WMS, WFS, 2D Data API, OGC API,
 * StaticMap, and Legend URLs.
 * Inputs without a matching key are returned unchanged; `undefined` passes
 * through as `undefined`.
 */
export function redactVWorldUrl(url: string): string;
export function redactVWorldUrl(url: string | undefined): string | undefined;
export function redactVWorldUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  return url
    .replace(VWORLD_PATH_KEY, '$1***')
    .replace(VWORLD_QUERY_KEY, '$1***');
}

/**
 * Plain (MapLibre-free) error shape used by {@link isVWorldTileError}. Populate
 * whatever fields a platform's error carries.
 */
export interface VWorldErrorLike {
  message?: string;
  status?: number;
  url?: string;
  sourceId?: string;
}

const TRANSIENT_TILE_ERROR_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504]);

const VWORLD_TILE_URL_PATTERNS = [
  '/req/wmts/',
  '/req/tms/',
  '/req/wms',
  '/ogc/tiles/',
];

/**
 * Heuristic: did this error originate from a VWorld tile fetch? Useful for
 * separating transient tile failures from style / GL errors.
 */
export function isVWorldTileError(error: VWorldErrorLike | null | undefined): boolean {
  if (!error) return false;
  const message = error.message?.toLowerCase() ?? '';
  const url = error.url ?? '';
  return (
    (typeof error.sourceId === 'string' && error.sourceId.startsWith('vworld')) ||
    VWORLD_TILE_URL_PATTERNS.some((pattern) => url.includes(pattern)) ||
    message.includes('tile') ||
    message.includes('failed to fetch') ||
    TRANSIENT_TILE_ERROR_STATUSES.has(error.status ?? 0)
  );
}
