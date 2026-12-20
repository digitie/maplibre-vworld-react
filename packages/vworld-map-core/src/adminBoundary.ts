import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { VWorldRequestOptions } from './redact';

export type AdminBoundaryLevel = 'sido' | 'sigg' | 'emd' | 'ri';
export type AdminBoundarySourceType = 'ogc' | 'data-api';

export interface AdminBoundaryDatasetMeta {
  level: AdminBoundaryLevel;
  ogcCollection: string;
  dataApiId: string;
  codeField: string;
  nameField: string;
  fullNameField?: string;
  defaultMinZoom: number;
  defaultMaxZoom: number;
}

export const VWORLD_ADMIN_DATASETS: Record<AdminBoundaryLevel, AdminBoundaryDatasetMeta> = {
  sido: {
    level: 'sido',
    ogcCollection: 'lt_c_adsido',
    dataApiId: 'LT_C_ADSIDO_INFO',
    codeField: 'ctprvn_cd',
    nameField: 'ctp_kor_nm',
    defaultMinZoom: 6,
    defaultMaxZoom: 9,
  },
  sigg: {
    level: 'sigg',
    ogcCollection: 'lt_c_adsigg',
    dataApiId: 'LT_C_ADSIGG_INFO',
    codeField: 'sig_cd',
    nameField: 'sig_kor_nm',
    fullNameField: 'full_nm',
    defaultMinZoom: 10,
    defaultMaxZoom: 12,
  },
  emd: {
    level: 'emd',
    ogcCollection: 'lt_c_ademd',
    dataApiId: 'LT_C_ADEMD_INFO',
    codeField: 'emd_cd',
    nameField: 'emd_kor_nm',
    fullNameField: 'full_nm',
    defaultMinZoom: 13,
    defaultMaxZoom: 15,
  },
  ri: {
    level: 'ri',
    ogcCollection: 'lt_c_adri',
    dataApiId: 'LT_C_ADRI_INFO',
    codeField: 'li_cd',
    nameField: 'li_kor_nm',
    fullNameField: 'full_nm',
    defaultMinZoom: 16,
    defaultMaxZoom: 19,
  },
};

export type AdminBoundaryGeometry = Polygon | MultiPolygon;
export type AdminBoundaryFeature = Feature<AdminBoundaryGeometry, Record<string, unknown>>;
export type AdminBoundaryFeatureCollection = FeatureCollection<
  AdminBoundaryGeometry,
  Record<string, unknown>
>;

export interface AdminBoundaryItem {
  code: string;
  name: string;
  fullName?: string;
  level: AdminBoundaryLevel;
  properties: Record<string, unknown>;
}

/** Normalized property keys attached to every feature returned by
 * {@link normalizeAdminFeatureCollection}. */
export const ADMIN_CODE_PROP = '__vworld_code';
export const ADMIN_NAME_PROP = '__vworld_name';
export const ADMIN_FULL_NAME_PROP = '__vworld_full_name';
export const ADMIN_LEVEL_PROP = '__vworld_level';

export interface AdminBoundaryQueryOptions extends VWorldRequestOptions {
  level: AdminBoundaryLevel;
  /** `[west, south, east, north]` in WGS84 (`EPSG:4326`). */
  bbox?: [number, number, number, number];
  /** Filter by specific administrative codes (e.g. `['11680', '11650']`). */
  codes?: string[];
  /** Maximum features to request (clamped to 1..1000). @default 200 */
  limit?: number;
  /** CRS parameter. @default 'EPSG:4326' */
  crs?: string;
  /** Pagination offset (OGC `startIndex` 0-based; Data API `page` 1-based). */
  page?: number;
}

/**
 * Pick an administrative boundary level appropriate for the current map zoom.
 * - `zoom < 10`: 광역시도 (`sido`)
 * - `10 <= zoom < 13`: 시군구 (`sigg`)
 * - `13 <= zoom < 16`: 읍면동 (`emd`)
 * - `zoom >= 16`: 리 (`ri`)
 */
export function resolveAdminLevelForZoom(zoom: number): AdminBoundaryLevel {
  if (!Number.isFinite(zoom) || zoom < 10) return 'sido';
  if (zoom < 13) return 'sigg';
  if (zoom < 16) return 'emd';
  return 'ri';
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return 200;
  return Math.min(1000, Math.max(1, Math.floor(limit)));
}

export function sanitizeAdminCodes(codes: string[] | undefined): string[] {
  if (!Array.isArray(codes)) return [];
  return codes
    .filter((c) => typeof c === 'string')
    .map((c) => c.trim())
    .filter((c) => /^[A-Za-z0-9_-]+$/.test(c));
}

function selectionCodes(raw?: string[]): string[] {
  const codes = sanitizeAdminCodes(raw);
  if (raw?.length && !codes.length) throw new Error('No valid administrative codes');
  return codes;
}

function formatBbox(bbox: [number, number, number, number]): string {
  if (!bbox.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new Error('VWorld admin boundary bbox must contain 4 finite numbers');
  }
  return bbox.map((n) => Number(n.toFixed(6))).join(',');
}

/**
 * Build a VWorld OGC API Features (Beta) GeoJSON URL for administrative
 * boundaries. Supports `Access-Control-Allow-Origin: *` for direct browser
 * `fetch`.
 */
export function getVWorldOgcFeaturesUrl(options: AdminBoundaryQueryOptions): string {
  const meta = VWORLD_ADMIN_DATASETS[options.level];
  const params = new URLSearchParams();
  params.set('f', 'application/geo+json');
  params.set('limit', String(clampLimit(options.limit)));
  params.set('key', options.apiKey.trim());

  if (options.domain && options.domain.trim()) {
    params.set('domain', options.domain.trim());
  }
  if (options.crs && options.crs.trim()) {
    params.set('crs', options.crs.trim());
  }
  if (options.bbox) {
    params.set('bbox', formatBbox(options.bbox));
  }
  const codes = selectionCodes(options.codes);
  if (codes.length === 1) {
    params.set('filter', `${meta.codeField}='${codes[0]}'`);
    params.set('filter-lang', 'cql2-text');
  } else if (codes.length > 1) {
    params.set('filter', `${meta.codeField} IN (${codes.map((c) => `'${c}'`).join(',')})`);
    params.set('filter-lang', 'cql2-text');
  }
  if (typeof options.page === 'number' && Number.isFinite(options.page) && options.page > 1) {
    params.set('startIndex', String((Math.floor(options.page) - 1) * clampLimit(options.limit)));
  }

  const url = `https://api.vworld.kr/ogc/features/collections/${meta.ogcCollection}/items?${params.toString()}`;
  return options.urlTransform ? options.urlTransform(url) : url;
}

/**
 * Build a VWorld 2D Data API 2.0 (`GetFeature`) JSON URL for administrative
 * boundaries. All 4 administrative boundary datasets support single-search
 * `attrFilter` without a `geomFilter`.
 */
export function getVWorldDataFeatureUrl(options: AdminBoundaryQueryOptions): string {
  const meta = VWORLD_ADMIN_DATASETS[options.level];
  const params = new URLSearchParams();
  params.set('service', 'data');
  params.set('version', '2.0');
  params.set('request', 'GetFeature');
  params.set('data', meta.dataApiId);
  params.set('format', 'json');
  params.set('geometry', 'true');
  params.set('attribute', 'true');
  params.set('crs', options.crs?.trim() || 'EPSG:4326');
  params.set('size', String(clampLimit(options.limit)));
  params.set('key', options.apiKey.trim());

  if (options.domain && options.domain.trim()) {
    params.set('domain', options.domain.trim());
  }
  if (typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1) {
    params.set('page', String(Math.floor(options.page)));
  }
  if (options.bbox) {
    params.set('geomFilter', `BOX(${formatBbox(options.bbox)})`);
  }
  const codes = selectionCodes(options.codes);
  if (codes.length === 1) {
    params.set('attrFilter', `${meta.codeField}:=:${codes[0]}`);
  } else if (codes.length > 1) {
    params.set('attrFilter', `${meta.codeField}:in:${codes.join(',')}`);
  }

  const url = `https://api.vworld.kr/req/data?${params.toString()}`;
  return options.urlTransform ? options.urlTransform(url) : url;
}

/**
 * Build a query URL for either `'ogc'` (OGC API Features) or `'data-api'`
 * (2D Data API 2.0).
 */
export function getVWorldAdminBoundaryUrl(
  source: AdminBoundarySourceType,
  options: AdminBoundaryQueryOptions,
): string {
  return source === 'data-api'
    ? getVWorldDataFeatureUrl(options)
    : getVWorldOgcFeaturesUrl(options);
}

function isPolygonGeometry(geom: unknown): geom is AdminBoundaryGeometry {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: unknown; coordinates?: unknown };
  return (
    (g.type === 'Polygon' || g.type === 'MultiPolygon') &&
    Array.isArray(g.coordinates)
  );
}

function readStringProp(props: Record<string, unknown>, key: string | undefined): string | undefined {
  if (!key) return undefined;
  const val = props[key];
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return undefined;
}

/**
 * Normalize either an OGC API Features GeoJSON response or a VWorld 2D Data
 * API JSON response into a standard `FeatureCollection<Polygon | MultiPolygon>`
 * with uniform `__vworld_*` properties.
 */
export function normalizeAdminFeatureCollection(
  raw: unknown,
  level: AdminBoundaryLevel,
): AdminBoundaryFeatureCollection {
  if (!raw || typeof raw !== 'object') {
    throw new Error('VWorld admin boundary response is not a JSON object');
  }

  const obj = raw as Record<string, unknown>;
  let rawFeatures: unknown[] | undefined;

  // 1. VWorld 2D Data API envelope: { response: { status, result?, error? } }
  if (obj.response && typeof obj.response === 'object') {
    const resp = obj.response as Record<string, unknown>;
    const status = typeof resp.status === 'string' ? resp.status.toUpperCase() : '';
    if (status === 'NOT_FOUND') {
      return { type: 'FeatureCollection', features: [] };
    }
    if (status !== 'OK') {
      const err = (resp.error ?? {}) as Record<string, unknown>;
      const code = typeof err.code === 'string' ? err.code : 'UNKNOWN';
      const text = typeof err.text === 'string' ? err.text : 'VWorld Data API error';
      throw new Error(`VWorld Data API error (${code}): ${text}`);
    }
    const result = resp.result as Record<string, unknown> | undefined;
    const fc = result?.featureCollection as Record<string, unknown> | undefined;
    rawFeatures = Array.isArray(fc?.features) ? fc.features : [];
  } else if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    // 2. OGC API Features / raw GeoJSON FeatureCollection
    rawFeatures = obj.features;
  } else if (typeof obj.code === 'string' && typeof obj.status === 'number') {
    // 3. OGC Problem JSON error ({ type, title, status, detail, code })
    const detail = typeof obj.detail === 'string' ? obj.detail : String(obj.title ?? 'OGC API error');
    throw new Error(`VWorld OGC API error (${obj.code}): ${detail}`);
  } else {
    throw new Error('Unrecognized VWorld admin boundary response shape');
  }

  const meta = VWORLD_ADMIN_DATASETS[level];
  const features: AdminBoundaryFeature[] = [];

  for (const candidate of rawFeatures) {
    if (!candidate || typeof candidate !== 'object') continue;
    const f = candidate as Record<string, unknown>;
    if (!isPolygonGeometry(f.geometry)) continue;

    const props =
      f.properties && typeof f.properties === 'object'
        ? (f.properties as Record<string, unknown>)
        : {};

    const code =
      readStringProp(props, ADMIN_CODE_PROP) ??
      readStringProp(props, meta.codeField) ??
      (typeof f.id === 'string' || typeof f.id === 'number' ? String(f.id) : '');
    const name =
      readStringProp(props, ADMIN_NAME_PROP) ??
      readStringProp(props, meta.nameField) ??
      readStringProp(props, meta.fullNameField) ??
      code;
    const fullName =
      readStringProp(props, ADMIN_FULL_NAME_PROP) ??
      readStringProp(props, meta.fullNameField) ??
      name;

    features.push({
      type: 'Feature',
      id: code || undefined,
      geometry: f.geometry,
      properties: {
        ...props,
        [ADMIN_CODE_PROP]: code,
        [ADMIN_NAME_PROP]: name,
        [ADMIN_FULL_NAME_PROP]: fullName,
        [ADMIN_LEVEL_PROP]: level,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

/** Extract a typed {@link AdminBoundaryItem} from a clicked/hovered feature's properties. */
export function extractAdminBoundaryItem(
  properties: Record<string, unknown> | null | undefined,
  fallbackLevel: AdminBoundaryLevel,
): AdminBoundaryItem | null {
  if (!properties) return null;
  const levelRaw = properties[ADMIN_LEVEL_PROP];
  const level: AdminBoundaryLevel =
    levelRaw === 'sido' || levelRaw === 'sigg' || levelRaw === 'emd' || levelRaw === 'ri'
      ? levelRaw
      : fallbackLevel;
  const meta = VWORLD_ADMIN_DATASETS[level];

  const code =
    readStringProp(properties, ADMIN_CODE_PROP) ??
    readStringProp(properties, meta.codeField) ??
    '';
  const name =
    readStringProp(properties, ADMIN_NAME_PROP) ??
    readStringProp(properties, meta.nameField) ??
    code;
  const fullName =
    readStringProp(properties, ADMIN_FULL_NAME_PROP) ??
    readStringProp(properties, meta.fullNameField);

  if (!code && !name) return null;
  return {
    code,
    name,
    ...(fullName ? { fullName } : {}),
    level,
    properties,
  };
}
