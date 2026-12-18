'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type * as maplibregl from 'maplibre-gl';
import {
  ADMIN_CODE_PROP,
  extractAdminBoundaryItem,
  getVWorldAdminBoundaryUrl,
  normalizeAdminFeatureCollection,
  redactVWorldUrl,
  resolveAdminLevelForZoom,
  sanitizeAdminCodes,
  type AdminBoundaryFeatureCollection,
  type AdminBoundaryItem,
  type AdminBoundaryLevel,
  type AdminBoundarySourceType,
} from 'vworld-map-core';
import { useEvent, useMap } from '../store/hooks.js';
import { useVWorldApiKey } from '../vworldApiContext.js';

export interface AdminBoundaryLayerProps {
  /** Unique prefix for MapLibre source and layer IDs. @default 'vworld-admin-boundary' */
  id?: string;
  /** VWorld API key. Inherits from parent {@link VWorldMapView} when omitted. */
  apiKey?: string;
  /** Registered domain for HTTPS / non-browser VWorld API requests. */
  domain?: string;
  /**
   * Administrative hierarchy level, or `'auto'` to switch by zoom
   * (`<10` sido, `10-12` sigg, `13-15` emd, `>=16` ri).
   * @default 'auto'
   */
  level?: AdminBoundaryLevel | 'auto';
  /**
   * VWorld query endpoint:
   * - `'ogc'` (default): OGC API Features (Beta, `Access-Control-Allow-Origin: *`)
   * - `'data-api'`: 2D Data API 2.0 (recommended via backend proxy in browsers)
   */
  source?: AdminBoundarySourceType;
  /** Filter by specific administrative codes (skips viewport bbox re-fetching). */
  codes?: string[];
  /**
   * Pre-fetched GeoJSON FeatureCollection (or raw VWorld Data API / OGC payload
   * normalized automatically). When provided, skips network fetching entirely.
   */
  data?: AdminBoundaryFeatureCollection;
  /** Highlight the administrative boundary matching this code. */
  selectedCode?: string;
  /** Fill color for unselected boundaries. @default 'rgba(37, 99, 235, 0.12)' */
  fillColor?: string;
  /** Fill color for the selected boundary. @default 'rgba(37, 99, 235, 0.35)' */
  selectedFillColor?: string;
  /** Fill color for the hovered boundary. @default 'rgba(37, 99, 235, 0.22)' */
  hoverFillColor?: string;
  /** Outline color. @default '#2563EB' */
  lineColor?: string;
  /** Outline width for unselected boundaries. @default 1.5 */
  lineWidth?: number;
  /** Outline width for the selected boundary. @default 3 */
  selectedLineWidth?: number;
  /** Maximum features per query (1..1000). @default 200 */
  limit?: number;
  /** Debounce delay (ms) for viewport-driven fetches. @default 300 */
  debounceMs?: number;
  /** Optional hook to rewrite request URLs (e.g. proxy routing). */
  urlTransform?: (url: string) => string;
  /** Custom fetch implementation (useful for proxies or testing). */
  fetcher?: typeof fetch;
  /** Fired when a boundary polygon is clicked. */
  onBoundaryClick?: (item: AdminBoundaryItem) => void;
  /** Fired when the pointer enters or leaves a boundary polygon. */
  onBoundaryHover?: (item: AdminBoundaryItem | null) => void;
  /** Fired after boundary GeoJSON is loaded and normalized. */
  onDataLoaded?: (collection: AdminBoundaryFeatureCollection, level: AdminBoundaryLevel) => void;
  /** Fired when fetching or normalizing boundary data fails. */
  onError?: (error: Error) => void;
}

const EMPTY_COLLECTION: AdminBoundaryFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

function roundBbox(bbox: [number, number, number, number]): [number, number, number, number] {
  // Round to 3 decimal places (~110m) so tiny sub-pixel jitters don't re-fetch.
  return [
    Math.floor(bbox[0] * 1000) / 1000,
    Math.floor(bbox[1] * 1000) / 1000,
    Math.ceil(bbox[2] * 1000) / 1000,
    Math.ceil(bbox[3] * 1000) / 1000,
  ];
}

function buildFillColorExpression(
  selectedCode: string,
  hoveredCode: string,
  fillColor: string,
  selectedFillColor: string,
  hoverFillColor: string,
): maplibregl.ExpressionSpecification | string {
  if (!selectedCode && !hoveredCode) return fillColor;
  const cases: unknown[] = ['case'];
  if (selectedCode) {
    cases.push(['==', ['get', ADMIN_CODE_PROP], selectedCode], selectedFillColor);
  }
  if (hoveredCode && hoveredCode !== selectedCode) {
    cases.push(['==', ['get', ADMIN_CODE_PROP], hoveredCode], hoverFillColor);
  }
  cases.push(fillColor);
  return cases as maplibregl.ExpressionSpecification;
}

function buildLineWidthExpression(
  selectedCode: string,
  lineWidth: number,
  selectedLineWidth: number,
): maplibregl.ExpressionSpecification | number {
  if (!selectedCode) return lineWidth;
  return [
    'case',
    ['==', ['get', ADMIN_CODE_PROP], selectedCode],
    selectedLineWidth,
    lineWidth,
  ];
}

/**
 * Interactive administrative boundary polygon layer (sido / sigg / emd / ri)
 * backed by VWorld OGC API Features (Beta), 2D Data API 2.0, or caller-supplied
 * GeoJSON. Supports `MultiPolygon`, viewport auto-level switching, code filters,
 * click/hover interaction, and persistence across basemap style swaps.
 */
export const AdminBoundaryLayer: React.FC<AdminBoundaryLayerProps> = ({
  id = 'vworld-admin-boundary',
  apiKey: explicitApiKey,
  domain,
  level = 'auto',
  source = 'ogc',
  codes,
  data: externalData,
  selectedCode = '',
  fillColor = 'rgba(37, 99, 235, 0.12)',
  selectedFillColor = 'rgba(37, 99, 235, 0.35)',
  hoverFillColor = 'rgba(37, 99, 235, 0.22)',
  lineColor = '#2563EB',
  lineWidth = 1.5,
  selectedLineWidth = 3,
  limit = 200,
  debounceMs = 300,
  urlTransform,
  fetcher,
  onBoundaryClick,
  onBoundaryHover,
  onDataLoaded,
  onError,
}) => {
  const map = useMap();
  const contextApiKey = useVWorldApiKey();
  const effectiveApiKey = explicitApiKey ?? contextApiKey;

  const sourceId = `${id}-source`;
  const fillLayerId = `${id}-fill-layer`;
  const lineLayerId = `${id}-line-layer`;

  const [fetchedData, setFetchedData] = useState<AdminBoundaryFeatureCollection>(EMPTY_COLLECTION);
  const [hoveredCode, setHoveredCode] = useState('');
  const hoveredCodeRef = useRef('');
  const activeLevelRef = useRef<AdminBoundaryLevel>(level === 'auto' ? 'sigg' : level);
  const lastQueryKeyRef = useRef<string>('');

  const stableOnClick = useEvent(onBoundaryClick);
  const stableOnHover = useEvent(onBoundaryHover);
  const stableOnDataLoaded = useEvent(onDataLoaded);
  const stableOnError = useEvent(onError);
  const urlTransformRef = useRef(urlTransform);
  const fetcherRef = useRef(fetcher);
  useLayoutEffect(() => {
    urlTransformRef.current = urlTransform;
    fetcherRef.current = fetcher;
  });

  const hasRawCodes = Array.isArray(codes) && codes.length > 0;
  const sanitizedCodes = useMemo(() => sanitizeAdminCodes(codes), [codes]);
  const sanitizedCodesKey = JSON.stringify(sanitizedCodes);
  const hasUrlTransform = Boolean(urlTransform);

  // Normalize external data if provided, or use fetched data.
  const activeData: AdminBoundaryFeatureCollection = useMemo(() => {
    if (!externalData) return fetchedData;
    const targetLevel: AdminBoundaryLevel =
      level === 'auto' ? resolveAdminLevelForZoom(map?.getZoom() ?? 12) : level;
    try {
      return normalizeAdminFeatureCollection(externalData, targetLevel);
    } catch {
      return externalData;
    }
  }, [externalData, fetchedData, level, map]);

  const activeDataRef = useRef(activeData);
  const stylePropsRef = useRef({
    selectedCode,
    hoveredCode,
    fillColor,
    selectedFillColor,
    hoverFillColor,
    lineColor,
    lineWidth,
    selectedLineWidth,
  });
  useLayoutEffect(() => {
    activeDataRef.current = activeData;
    hoveredCodeRef.current = hoveredCode;
    if (externalData !== undefined) {
      activeLevelRef.current =
        level === 'auto' ? resolveAdminLevelForZoom(map?.getZoom() ?? 12) : level;
      lastQueryKeyRef.current = '';
    }
    stylePropsRef.current = {
      selectedCode,
      hoveredCode,
      fillColor,
      selectedFillColor,
      hoverFillColor,
      lineColor,
      lineWidth,
      selectedLineWidth,
    };
  });

  // Network fetch effect (skipped when caller supplies `data` directly).
  useEffect(() => {
    if (!map || externalData !== undefined) return;
    if (!effectiveApiKey.trim() && !hasUrlTransform) return;
    // If caller explicitly passed codes, but none were valid after sanitization,
    // do NOT fall back to an unbounded nationwide query.
    if (hasRawCodes && sanitizedCodes.length === 0) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let activeController: AbortController | undefined;
    let disposed = false;

    const runFetch = async () => {
      if (disposed) return;
      const targetLevel: AdminBoundaryLevel =
        level === 'auto' ? resolveAdminLevelForZoom(map.getZoom()) : level;
      activeLevelRef.current = targetLevel;

      const parsedCodes = sanitizedCodes.length > 0 ? sanitizedCodes : undefined;
      let bbox: [number, number, number, number] | undefined;
      if (!parsedCodes) {
        const bounds = map.getBounds();
        if (!bounds) return;
        bbox = roundBbox([
          bounds.getWest(),
          bounds.getSouth(),
          bounds.getEast(),
          bounds.getNorth(),
        ]);
      }

      const queryKey = `${source}|${targetLevel}|${sanitizedCodesKey}|${bbox ? bbox.join(',') : ''}|${limit}|${domain ?? ''}|${effectiveApiKey.trim()}`;
      if (queryKey === lastQueryKeyRef.current) return;

      activeController?.abort();
      const currentController = new AbortController();
      activeController = currentController;

      const url = getVWorldAdminBoundaryUrl(source, {
        apiKey: effectiveApiKey,
        domain,
        level: targetLevel,
        bbox,
        codes: parsedCodes,
        limit,
        urlTransform: urlTransformRef.current,
      });

      try {
        const doFetch = fetcherRef.current ?? fetch;
        const response = await doFetch(url, { signal: currentController.signal });
        if (!response.ok) {
          throw new Error(
            `VWorld admin boundary request failed (${response.status}): ${redactVWorldUrl(url)}`,
          );
        }
        const json = await response.json();
        if (disposed || currentController.signal.aborted || activeController !== currentController) {
          return;
        }
        const normalized = normalizeAdminFeatureCollection(json, targetLevel);
        // Commit dedupe key ONLY after fetch succeeds so StrictMode double-mount
        // or aborted mid-flight requests never permanently block subsequent fetches.
        lastQueryKeyRef.current = queryKey;
        setFetchedData(normalized);
        stableOnDataLoaded(normalized, targetLevel);
      } catch (err: unknown) {
        if (disposed || currentController.signal.aborted || activeController !== currentController) {
          return;
        }
        lastQueryKeyRef.current = '';
        const rawError = err instanceof Error ? err : new Error(String(err));
        const safeError = new Error(redactVWorldUrl(rawError.message));
        stableOnError(safeError);
      }
    };

    const scheduleFetch = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        void runFetch();
      }, Math.max(0, debounceMs));
    };

    // Initial fetch immediately; subsequent viewport updates debounced.
    void runFetch();
    if (!hasRawCodes) {
      map.on('moveend', scheduleFetch);
    }

    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      activeController?.abort();
      if (!hasRawCodes) {
        map.off('moveend', scheduleFetch);
      }
    };
  }, [
    map,
    externalData,
    effectiveApiKey,
    hasUrlTransform,
    domain,
    level,
    source,
    hasRawCodes,
    sanitizedCodes,
    sanitizedCodesKey,
    limit,
    debounceMs,
    stableOnDataLoaded,
    stableOnError,
  ]);

  // Mount & maintain MapLibre GeoJSON source + fill/line layers (survives style swaps).
  useEffect(() => {
    if (!map) return;

    const mountLayers = () => {
      if (!map.getStyle()) return;
      const sp = stylePropsRef.current;

      const existing = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(activeDataRef.current);
      } else {
        map.addSource(sourceId, {
          type: 'geojson',
          data: activeDataRef.current,
        });
      }

      if (!map.getLayer(fillLayerId)) {
        map.addLayer({
          id: fillLayerId,
          type: 'fill',
          source: sourceId,
          paint: {
            'fill-color': buildFillColorExpression(
              sp.selectedCode,
              sp.hoveredCode,
              sp.fillColor,
              sp.selectedFillColor,
              sp.hoverFillColor,
            ),
          },
        });
      }

      if (!map.getLayer(lineLayerId)) {
        map.addLayer({
          id: lineLayerId,
          type: 'line',
          source: sourceId,
          paint: {
            'line-color': sp.lineColor,
            'line-width': buildLineWidthExpression(
              sp.selectedCode,
              sp.lineWidth,
              sp.selectedLineWidth,
            ),
          },
        });
      }
    };

    const handleClick = (
      event: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] },
    ) => {
      const feature = event.features?.[0];
      const item = extractAdminBoundaryItem(
        feature?.properties as Record<string, unknown> | undefined,
        activeLevelRef.current,
      );
      if (item) stableOnClick(item);
    };

    const handleMouseMove = (
      event: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] },
    ) => {
      const feature = event.features?.[0];
      const item = extractAdminBoundaryItem(
        feature?.properties as Record<string, unknown> | undefined,
        activeLevelRef.current,
      );
      const nextCode = item?.code ?? '';
      if (map.getCanvas()) {
        map.getCanvas().style.cursor = item ? 'pointer' : '';
      }
      if (nextCode !== hoveredCodeRef.current) {
        hoveredCodeRef.current = nextCode;
        setHoveredCode(nextCode);
        stableOnHover(item);
      }
    };

    const handleMouseLeave = () => {
      if (map.getCanvas()) {
        map.getCanvas().style.cursor = '';
      }
      if (hoveredCodeRef.current !== '') {
        hoveredCodeRef.current = '';
        setHoveredCode('');
        stableOnHover(null);
      }
    };

    mountLayers();
    map.on('style.load', mountLayers);
    map.on('click', fillLayerId, handleClick);
    map.on('mousemove', fillLayerId, handleMouseMove);
    map.on('mouseleave', fillLayerId, handleMouseLeave);

    return () => {
      map.off('style.load', mountLayers);
      map.off('click', fillLayerId, handleClick);
      map.off('mousemove', fillLayerId, handleMouseMove);
      map.off('mouseleave', fillLayerId, handleMouseLeave);
      try {
        if (map.getCanvas()) {
          map.getCanvas().style.cursor = '';
        }
        if (map.getLayer(lineLayerId)) map.removeLayer(lineLayerId);
        if (map.getLayer(fillLayerId)) map.removeLayer(fillLayerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch {
        // Map already removed.
      }
      if (hoveredCodeRef.current !== '') {
        hoveredCodeRef.current = '';
        setHoveredCode('');
        stableOnHover(null);
      }
    };
  }, [map, sourceId, fillLayerId, lineLayerId, stableOnClick, stableOnHover]);

  // Update GeoJSON data when activeData changes.
  useEffect(() => {
    if (!map || !map.getStyle()) return;
    const src = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(activeData);
    }
  }, [map, sourceId, activeData]);

  // Update paint expressions without re-fetching or recreating layers.
  useEffect(() => {
    if (!map || !map.getStyle()) return;
    if (map.getLayer(fillLayerId)) {
      map.setPaintProperty(
        fillLayerId,
        'fill-color',
        buildFillColorExpression(
          selectedCode,
          hoveredCode,
          fillColor,
          selectedFillColor,
          hoverFillColor,
        ),
      );
    }
    if (map.getLayer(lineLayerId)) {
      map.setPaintProperty(lineLayerId, 'line-color', lineColor);
      map.setPaintProperty(
        lineLayerId,
        'line-width',
        buildLineWidthExpression(selectedCode, lineWidth, selectedLineWidth),
      );
    }
  }, [
    map,
    fillLayerId,
    lineLayerId,
    selectedCode,
    hoveredCode,
    fillColor,
    selectedFillColor,
    hoverFillColor,
    lineColor,
    lineWidth,
    selectedLineWidth,
  ]);

  return null;
};
