import * as maplibregl from 'maplibre-gl';
import type { ErrorEvent, StyleSpecification, AddProtocolAction } from 'maplibre-gl';
import {
  createVWorldStyle,
  createVWorldOverseasSatelliteStyle as coreCreateVWorldOverseasSatelliteStyle,
  getVWorldTileUrl as coreGetVWorldTileUrl,
  getVWorldMaxZoom as coreGetVWorldMaxZoom,
  getVWorldOverseasSatelliteUrl,
  redactVWorldUrl as coreRedactVWorldUrl,
  isVWorldTileError as coreIsVWorldTileError,
  VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM,
  VWORLD_HYBRID_LAYER_ID,
  VWORLD_HYBRID_SOURCE_ID,
  VWORLD_BASE_LAYER_ID,
  type VWorldMapType,
  type VWorldStyleOptions,
  type VWorldOverseasSatelliteCategory,
  type VWorldOverseasSatelliteOptions,
} from 'vworld-map-core';
import { protocolMonitors } from './basemapMonitor.js';
import { parseVWorldTileRequest } from './vworldTileRequest.js';

let vworldProtocolRegistered = false;
const fallbackCache = new Map<string, ArrayBuffer>();
const FALLBACK_CACHE_LIMIT = 32;

/**
 * Insert into the fallback cache with a simple FIFO bound so this module-level
 * Map cannot grow without limit over a long session (distinct imageUrl/label
 * combinations would otherwise accumulate forever).
 */
function cacheFallback(key: string, data: ArrayBuffer): void {
  if (fallbackCache.size >= FALLBACK_CACHE_LIMIT) {
    const oldest = fallbackCache.keys().next().value;
    if (oldest !== undefined) fallbackCache.delete(oldest);
  }
  fallbackCache.set(key, data);
}

async function getFallbackImageData(imageUrl: string | null, label: string | null): Promise<ArrayBuffer> {
  const cacheKey = `${imageUrl || ''}|${label || ''}`;
  const cached = fallbackCache.get(cacheKey);
  if (cached) return cached;

  if (imageUrl) {
    try {
      const res = await fetch(imageUrl);
      if (res.ok) {
        const data = await res.arrayBuffer();
        cacheFallback(cacheKey, data);
        return data;
      }
    } catch {
      // Ignore and fallback to default SVG
    }
  }

  const text = label || '지원하지 않는 타일';
  const svg = `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
  <rect width="256" height="256" fill="#f5f5f5" />
  <circle cx="128" cy="110" r="24" fill="none" stroke="#ccc" stroke-width="4" />
  <line x1="111" y1="93" x2="145" y2="127" stroke="#ccc" stroke-width="4" />
  <text x="128" y="155" font-family="sans-serif" font-size="14" fill="#999" text-anchor="middle">${text}</text>
</svg>`;
  
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const data = await blob.arrayBuffer();
  fallbackCache.set(cacheKey, data);
  return data;
}

async function outsideCoverage(response: Response): Promise<boolean> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('xml')) return false;
  const body = await response.text();
  if (body.includes('ExceptionReport') && body.includes('서비스 제공영역이 아닙니다')) return true;
  throw new Error('VWorld returned an unexpected XML tile response');
}

// 일반 경로는 MapLibre가 디코딩한다. 원본 응답이 사라지기 전에 제공 범위 밖
// XML만 구별한다. 두 번째 요청을 보내거나 대체 이미지를 성공으로 세지 않는다.
const rasterProtocol: AddProtocolAction = async (params, controller) => {
  const url = params.url.replace(/^vworld-raster:/, 'https:');
  const { headers, credentials, cache, referrerPolicy } = params;
  const response = await fetch(url, { headers, credentials, cache, referrerPolicy, signal: controller.signal });
  if (!response.ok) {
    throw Object.assign(new Error('VWorld tile request failed'), { status: response.status });
  }
  if (await outsideCoverage(response)) {
    throw Object.assign(new Error('VWorld tile outside coverage'), { name: 'VWorldCoverageError' });
  }
  return {
    data: await response.arrayBuffer(),
    cacheControl: response.headers.get('cache-control') ?? undefined,
    expires: response.headers.get('expires') ?? undefined,
  };
};

export function observeRasterRequests(
  transform: maplibregl.RequestTransformFunction | undefined,
): maplibregl.RequestTransformFunction {
  registerVWorldProtocol();
  return (url, type) => {
    const request = transform?.(url, type);
    if (type !== 'Tile' ||
        !/^https:\/\/api\.vworld\.kr\/req\/wmts\/1\.0\.0\/[^/]+\/(Base|Satellite|Hybrid|white|midnight)\/\d+\/\d+\/\d+\.(png|jpeg)$/.test(url)) {
      return request;
    }
    const wrap = (params: maplibregl.RequestParameters = { url }) =>
      params.url === url && (!params.method || params.method === 'GET')
        ? { ...params, url: url.replace(/^https:/, 'vworld-raster:') }
        : params;
    return request instanceof Promise ? request.then(wrap) : wrap(request);
  };
}

const vworldProtocolHandler: AddProtocolAction = async (params, abortController) => {
  const { url: realUrl, fallbackUrl, label, mapId } = parseVWorldTileRequest(params.url);

  const monitor = mapId ? protocolMonitors.get(mapId) : undefined;
  let status: number | undefined;
  let reason: 'network' | 'http' | 'xml' | 'decode' = 'network';
  try {
    const response = await fetch(realUrl, { signal: abortController.signal });
    if (!response.ok) {
      reason = 'http';
      status = response.status;
      throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
    }

    reason = 'xml';
    if (await outsideCoverage(response)) {
      return { data: await getFallbackImageData(fallbackUrl, label) };
    }
    reason = 'network';
    // 대체 이미지와 정상 타일의 MapLibre 완료 이벤트는 동일하다.
    // 감지 중에는 원본만 여기서 디코딩하고 결과를 MapLibre에 그대로 넘긴다.
    if (monitor) {
      const blob = await response.blob();
      reason = 'decode';
      let data: ImageBitmap | HTMLImageElement;
      if (typeof createImageBitmap === 'function') {
        data = await createImageBitmap(blob);
      } else {
        data = new Image();
        data.src = URL.createObjectURL(blob);
        try { await data.decode(); } finally { URL.revokeObjectURL(data.src); }
      }
      if (abortController.signal.aborted) {
        if ('close' in data) data.close();
        abortController.signal.throwIfAborted();
      }
      monitor(true);
      return { data };
    }
    const data = await response.arrayBuffer();
    return { data };
  } catch (error: unknown) {
    if (abortController.signal.aborted) throw error;
    monitor?.(false, status);
    
    if (typeof window !== 'undefined') {
      // 전역 이벤트에는 요청 URL(키·위치)과 원본 오류를 싣지 않는다.
      window.dispatchEvent(new CustomEvent('vworld-tile-error', {
        detail: { mapId, status, reason },
      }));
    }

    const data = await getFallbackImageData(fallbackUrl, label);
    return { data };
  }
};

/**
 * Registers the `vworld://` custom protocol handler with MapLibre.
 * This enables rendering a fallback image when a tile fails to load.
 */
export function registerVWorldProtocol(): void {
  if (vworldProtocolRegistered || typeof window === 'undefined') return;
  vworldProtocolRegistered = true;
  maplibregl.addProtocol('vworld', vworldProtocolHandler);
  maplibregl.addProtocol('vworld-raster', rasterProtocol);
}

/**
 * VWorld layer identifier. `gray` is a synonym for the VWorld "white" basemap.
 */
export type VWorldLayerType = 'Base' | 'gray' | 'midnight' | 'Hybrid' | 'Satellite';

/**
 * Map the web adapter's (capitalized) public layer type onto core's domain
 * map type, so all tile-URL / style / zoom logic lives in vworld-map-core and
 * never diverges between platforms.
 */
const LAYER_TYPE_TO_MAP_TYPE: Record<VWorldLayerType, VWorldMapType> = {
  Base: 'base',
  gray: 'gray',
  midnight: 'midnight',
  Hybrid: 'hybrid',
  Satellite: 'satellite',
};

/**
 * MapLibre `error.error` value shape when the failure comes from a resource
 * loader (tile fetch, style fetch, image fetch). MapLibre attaches `status` /
 * `url` / `statusText` on those errors but does not type them.
 */
export interface VWorldResourceError extends Error {
  status?: number;
  statusText?: string;
  url?: string;
}

export {
  getVWorldOverseasSatelliteUrl,
  VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM,
  VWORLD_HYBRID_LAYER_ID,
  VWORLD_HYBRID_SOURCE_ID,
  VWORLD_BASE_LAYER_ID,
  type VWorldStyleOptions,
  type VWorldOverseasSatelliteCategory,
  type VWorldOverseasSatelliteOptions,
};

/**
 * Build a MapLibre {@link StyleSpecification} for a VWorld Overseas Satellite
 * Theme (36 themes across `cities` and `disaster`).
 */
export function getVWorldOverseasSatelliteStyle(
  options: VWorldOverseasSatelliteOptions & { includeBaseSatellite?: boolean },
): StyleSpecification {
  return coreCreateVWorldOverseasSatelliteStyle(options) as unknown as StyleSpecification;
}

/**
 * Build a VWorld WMTS tile URL template for a layer. The returned string
 * contains MapLibre placeholders `{z}/{y}/{x}` so it can be passed directly
 * to a raster source's `tiles` array.
 *
 * The API key is `encodeURIComponent`-encoded after trimming surrounding
 * whitespace, so accidental newlines / spaces in environment variables do not
 * break the URL.
 */
export function getVWorldTileUrl(apiKey: string, layerType: VWorldLayerType): string {
  return coreGetVWorldTileUrl(apiKey, LAYER_TYPE_TO_MAP_TYPE[layerType]);
}

/**
 * Maximum zoom level the VWorld tile service serves for a given layer.
 * Satellite / Hybrid stop at z18; Base / gray / midnight go to z19.
 */
export function getVWorldMaxZoom(layerType: VWorldLayerType): number {
  return coreGetVWorldMaxZoom(LAYER_TYPE_TO_MAP_TYPE[layerType]);
}

/**
 * Replace the API-key segment of a VWorld WMTS tile URL with `***` so the URL
 * can be safely logged, shown in error banners, or sent to monitoring.
 *
 * The VWorld WMTS path format is:
 *   `https://api.vworld.kr/req/wmts/1.0.0/{key}/{layer}/{z}/{y}/{x}.{ext}`
 *
 * Inputs that do not match the WMTS path are returned unchanged, so this is
 * safe to call on arbitrary URLs (e.g. logging error messages of unknown
 * origin). `undefined` is passed through as `undefined`.
 */
export function redactVWorldUrl(url: string): string;
export function redactVWorldUrl(url: string | undefined): string | undefined;
export function redactVWorldUrl(url: string | undefined): string | undefined {
  return coreRedactVWorldUrl(url);
}

/**
 * Heuristic: did this MapLibre `error` event originate from a VWorld tile
 * fetch? Useful for differentiating tile-level transient failures from style
 * / WebGL errors when deciding whether to surface a banner or retry.
 */
export function isVWorldTileError(event: ErrorEvent): boolean {
  const error = event.error as VWorldResourceError | undefined;
  const sourceId = (event as { sourceId?: unknown }).sourceId;
  return coreIsVWorldTileError({
    message: error?.message,
    status: error?.status,
    url: error?.url,
    sourceId: typeof sourceId === 'string' ? sourceId : undefined,
  });
}

/**
 * Build a MapLibre {@link StyleSpecification} that renders the requested
 * VWorld layer. For `Hybrid`, the satellite imagery is laid down first and
 * the hybrid label tiles are stacked on top.
 */
export function getVWorldStyle(
  apiKey: string,
  layerType: VWorldLayerType,
  options?: VWorldStyleOptions,
): StyleSpecification {
  // Delegate to core so the VWorld style is constructed in exactly one place.
  // Core returns a structurally-compatible raster style (MapLibre-free, per
  // AGENTS.md rule 3) which we surface as a StyleSpecification at the web
  // boundary.
  return createVWorldStyle(
    apiKey,
    LAYER_TYPE_TO_MAP_TYPE[layerType],
    options,
  ) as unknown as StyleSpecification;
}
