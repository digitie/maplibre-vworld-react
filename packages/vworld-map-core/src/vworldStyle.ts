import type { VWorldMapType } from './props';
import type { VWorldRequestOptions } from './redact';
import { LAYER_PRESETS } from './layerPresets';

export interface VWorldRasterSource {
  type: 'raster';
  tiles: string[];
  tileSize: number;
  attribution: string;
  maxzoom?: number;
}

export interface VWorldRasterLayer {
  id: string;
  type: 'raster';
  source: string;
  layout?: {
    visibility?: 'visible' | 'none';
  };
  paint?: {
    'raster-opacity'?: number;
  };
}

/**
 * Minimal MapLibre-compatible raster style shape. Declared locally so core
 * stays free of any MapLibre dependency (AGENTS.md rule 3) while still giving
 * the builder and its consumers real type checking instead of `any`.
 */
export interface VWorldStyleSpec {
  version: 8;
  sources: Record<string, VWorldRasterSource>;
  layers: VWorldRasterLayer[];
}

export interface VWorldStyleOptions {
  /**
   * Independent Hybrid label overlay toggle.
   * When specified (boolean), `vworld-hybrid-layer` is always included in the
   * style so callers can toggle visibility / opacity without calling `setStyle`.
   */
  hybridOverlay?: boolean;
  /** Hybrid label overlay opacity clamped to [0, 1]. @default 1 */
  hybridOpacity?: number;
}

export type VWorldOverseasSatelliteCategory = 'cities' | 'disaster';

export interface VWorldOverseasSatelliteOptions extends VWorldRequestOptions {
  /** Theme category: `cities` (maxZoom 18) or `disaster` (maxZoom 16). */
  category: VWorldOverseasSatelliteCategory;
  /** Theme year (e.g. `2025`). */
  year: number | string;
  /** Theme city / event identifier (e.g. `'Oslo'`). Case-sensitive in VWorld. */
  city: string;
  /** Image format. @default 'png' */
  format?: 'png' | 'jpeg';
  /**
   * Tile API endpoint:
   * - `'wmts'` (default): `/req/wmts/1.0.0/{key}/Satellite/themes/{category}/{year}/{city}/{z}/{x}/{y}.{ext}`
   * - `'ogc-tiles'`: `/ogc/tiles/collections/{category}_{year}_{city}/tiles/WebMercatorQuad/{z}/{y}/{x}?f=image/{ext}&key={key}`
   */
  endpoint?: 'wmts' | 'ogc-tiles';
}

export const VWORLD_BASE_SOURCE_ID = 'vworld-base';
export const VWORLD_BASE_LAYER_ID = 'vworld-base-layer';
export const VWORLD_SATELLITE_SOURCE_ID = 'vworld-satellite';
export const VWORLD_SATELLITE_LAYER_ID = 'vworld-satellite-layer';
export const VWORLD_HYBRID_SOURCE_ID = 'vworld-hybrid';
export const VWORLD_HYBRID_LAYER_ID = 'vworld-hybrid-layer';

export const VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM: Record<VWorldOverseasSatelliteCategory, number> = {
  cities: 18,
  disaster: 16,
};

const VWORLD_ATTRIBUTION = '공간정보 오픈플랫폼 브이월드';

export function clampOpacity(value: number | undefined, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

/** VWorld WMTS layer name for a domain map type. `gray` maps to VWorld's
 * `white` basemap. */
function vworldLayerName(mapType: VWorldMapType): string {
  switch (mapType) {
    case 'gray':
      return 'white';
    case 'midnight':
      return 'midnight';
    case 'hybrid':
      return 'Hybrid';
    case 'satellite':
      return 'Satellite';
    case 'base':
    default:
      return 'Base';
  }
}

/**
 * Build a VWorld WMTS tile-URL template (`.../{z}/{y}/{x}.{ext}`) for a map
 * type. The single source of truth for VWorld tile URLs — both the web and RN
 * adapters route through this so URL construction never diverges.
 *
 * The API key is trimmed and `encodeURIComponent`-encoded so accidental
 * whitespace/newlines in an env-injected key cannot produce a malformed URL
 * that 404s every tile.
 */
export function getVWorldTileUrl(apiKey: string, mapType: VWorldMapType): string {
  const key = encodeURIComponent(apiKey.trim());
  const layer = vworldLayerName(mapType);
  const ext = mapType === 'satellite' ? 'jpeg' : 'png';
  return `https://api.vworld.kr/req/wmts/1.0.0/${key}/${layer}/{z}/{y}/{x}.${ext}`;
}

/**
 * Build a VWorld Overseas Satellite Theme tile-URL template (36 themes across
 * `cities` and `disaster`).
 *
 * Note: VWorld's WMTS overseas themes use `{z}/{x}/{y}` (col/row) order,
 * whereas OGC API Tiles uses `{z}/{y}/{x}` (row/col) order.
 */
function assertSafePathSegment(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw new Error(`Invalid VWorld overseas satellite ${fieldName}: "${value}"`);
  }
  return trimmed;
}

export function getVWorldOverseasSatelliteUrl(
  options: VWorldOverseasSatelliteOptions,
): string {
  const key = encodeURIComponent(options.apiKey.trim());
  const category = options.category === 'disaster' ? 'disaster' : 'cities';
  const year = encodeURIComponent(assertSafePathSegment(String(options.year), 'year'));
  const city = encodeURIComponent(assertSafePathSegment(options.city, 'city'));
  const format = options.format === 'jpeg' ? 'jpeg' : 'png';
  const endpoint = options.endpoint === 'ogc-tiles' ? 'ogc-tiles' : 'wmts';

  let url: string;
  if (endpoint === 'ogc-tiles') {
    const collectionId = `${category}_${year}_${city}`;
    const mediaType = encodeURIComponent(`image/${format}`);
    const params = [`f=${mediaType}`, `key=${key}`];
    if (options.domain && options.domain.trim()) {
      params.push(`domain=${encodeURIComponent(options.domain.trim())}`);
    }
    url = `https://api.vworld.kr/ogc/tiles/collections/${collectionId}/tiles/WebMercatorQuad/{z}/{y}/{x}?${params.join('&')}`;
  } else {
    url = `https://api.vworld.kr/req/wmts/1.0.0/${key}/Satellite/themes/${category}/${year}/${city}/{z}/{x}/{y}.${format}`;
  }

  return options.urlTransform ? options.urlTransform(url) : url;
}

/**
 * Build a MapLibre-compatible raster style for a VWorld Overseas Satellite
 * Theme (optionally layered over the standard Satellite basemap so areas
 * outside the theme city still show imagery).
 */
export function createVWorldOverseasSatelliteStyle(
  options: VWorldOverseasSatelliteOptions & { includeBaseSatellite?: boolean },
): VWorldStyleSpec {
  const style: VWorldStyleSpec = {
    version: 8,
    sources: {},
    layers: [],
  };

  if (options.includeBaseSatellite !== false) {
    const satUrl = getVWorldTileUrl(options.apiKey, 'satellite');
    style.sources[VWORLD_SATELLITE_SOURCE_ID] = {
      type: 'raster',
      tiles: [options.urlTransform ? options.urlTransform(satUrl) : satUrl],
      tileSize: 256,
      attribution: VWORLD_ATTRIBUTION,
      maxzoom: getVWorldMaxZoom('satellite'),
    };
    style.layers.push({
      id: VWORLD_SATELLITE_LAYER_ID,
      type: 'raster',
      source: VWORLD_SATELLITE_SOURCE_ID,
    });
  }

  const themeUrl = getVWorldOverseasSatelliteUrl(options);
  style.sources['vworld-overseas-satellite'] = {
    type: 'raster',
    tiles: [themeUrl],
    tileSize: 256,
    attribution: VWORLD_ATTRIBUTION,
    maxzoom: VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM[options.category],
  };
  style.layers.push({
    id: 'vworld-overseas-satellite-layer',
    type: 'raster',
    source: 'vworld-overseas-satellite',
  });

  return style;
}

/** Maximum zoom VWorld serves for a map type (Satellite/Hybrid stop at 18,
 * the rest at 19). Derived from {@link LAYER_PRESETS}, the single source of
 * truth shared with the RN camera clamp. */
export function getVWorldMaxZoom(mapType: VWorldMapType): number {
  return LAYER_PRESETS[mapType]?.maxZoom ?? 19;
}

export function createVWorldStyle(
  apiKey: string,
  mapType: VWorldMapType = 'base',
  options?: VWorldStyleOptions,
): VWorldStyleSpec {
  const maxzoom = getVWorldMaxZoom(mapType);
  const hasIndependentHybrid =
    options?.hybridOverlay !== undefined || options?.hybridOpacity !== undefined;
  const hybridOpacity = clampOpacity(options?.hybridOpacity, 1);

  const style: VWorldStyleSpec = {
    version: 8,
    sources: {},
    layers: [],
  };

  if (mapType === 'hybrid') {
    // Lay the satellite imagery down first, then stack the hybrid labels.
    style.sources[VWORLD_SATELLITE_SOURCE_ID] = {
      type: 'raster',
      tiles: [getVWorldTileUrl(apiKey, 'satellite')],
      tileSize: 256,
      attribution: VWORLD_ATTRIBUTION,
      maxzoom: getVWorldMaxZoom('satellite'),
    };
    style.layers.push({
      id: VWORLD_SATELLITE_LAYER_ID,
      type: 'raster',
      source: VWORLD_SATELLITE_SOURCE_ID,
    });
  }

  style.sources[VWORLD_BASE_SOURCE_ID] = {
    type: 'raster',
    tiles: [getVWorldTileUrl(apiKey, mapType)],
    tileSize: 256,
    attribution: VWORLD_ATTRIBUTION,
    maxzoom,
  };

  const baseLayer: VWorldRasterLayer = {
    id: VWORLD_BASE_LAYER_ID,
    type: 'raster',
    source: VWORLD_BASE_SOURCE_ID,
  };

  if (mapType === 'hybrid' && hasIndependentHybrid) {
    baseLayer.layout = {
      visibility: options?.hybridOverlay === false ? 'none' : 'visible',
    };
    baseLayer.paint = {
      'raster-opacity': hybridOpacity,
    };
  }

  style.layers.push(baseLayer);

  // When independent hybrid overlay control is requested on a non-hybrid
  // basemap (typically `satellite`), mount a dedicated `vworld-hybrid-layer`
  // so toggling visibility / opacity never triggers a full style reload.
  if (mapType !== 'hybrid' && hasIndependentHybrid) {
    style.sources[VWORLD_HYBRID_SOURCE_ID] = {
      type: 'raster',
      tiles: [getVWorldTileUrl(apiKey, 'hybrid')],
      tileSize: 256,
      attribution: VWORLD_ATTRIBUTION,
      maxzoom: getVWorldMaxZoom('hybrid'),
    };
    style.layers.push({
      id: VWORLD_HYBRID_LAYER_ID,
      type: 'raster',
      source: VWORLD_HYBRID_SOURCE_ID,
      layout: {
        visibility: options?.hybridOverlay ? 'visible' : 'none',
      },
      paint: {
        'raster-opacity': hybridOpacity,
      },
    });
  }

  return style;
}
