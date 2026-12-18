import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { NativeSyntheticEvent } from 'react-native';
import {
  GeoJSONSource,
  Layer,
  type PressEventWithFeatures,
} from '@maplibre/maplibre-react-native';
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
import { useVWorldNativeContext } from '../vworldNativeContext';

export interface AdminBoundaryLayerProps {
  /** Unique prefix for MapLibre source and layer IDs. @default 'vworld-admin-boundary' */
  id?: string;
  /** VWorld API key. Inherits from parent {@link VWorldMapView} when omitted. */
  apiKey?: string;
  /** Registered domain for VWorld API requests. */
  domain?: string;
  /**
   * Administrative hierarchy level, or `'auto'` to switch by zoom.
   * @default 'auto'
   */
  level?: AdminBoundaryLevel | 'auto';
  /**
   * VWorld query endpoint (`'ogc'` or `'data-api'`).
   * @default 'ogc'
   */
  source?: AdminBoundarySourceType;
  /** Filter by specific administrative codes (skips viewport bbox re-fetching). */
  codes?: string[];
  /** Pre-fetched GeoJSON FeatureCollection. When provided, skips network fetching. */
  data?: AdminBoundaryFeatureCollection;
  /** Highlight the administrative boundary matching this code. */
  selectedCode?: string;
  /** Fill color for unselected boundaries. @default 'rgba(37, 99, 235, 0.12)' */
  fillColor?: string;
  /** Fill color for the selected boundary. @default 'rgba(37, 99, 235, 0.35)' */
  selectedFillColor?: string;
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
  /** Optional hook to rewrite request URLs (defaults to parent `tileUrlTransform`). */
  urlTransform?: (url: string) => string;
  /** Custom fetch implementation (useful for proxies or testing). */
  fetcher?: typeof fetch;
  /** Fired when a boundary polygon is pressed. */
  onBoundaryPress?: (item: AdminBoundaryItem) => void;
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
  return [
    Math.floor(bbox[0] * 1000) / 1000,
    Math.floor(bbox[1] * 1000) / 1000,
    Math.ceil(bbox[2] * 1000) / 1000,
    Math.ceil(bbox[3] * 1000) / 1000,
  ];
}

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
  lineColor = '#2563EB',
  lineWidth = 1.5,
  selectedLineWidth = 3,
  limit = 200,
  debounceMs = 300,
  urlTransform,
  fetcher,
  onBoundaryPress,
  onDataLoaded,
  onError,
}) => {
  const ctx = useVWorldNativeContext();
  const cameraSnapshot = useSyncExternalStore(
    ctx.cameraStore.subscribe,
    ctx.cameraStore.getSnapshot,
  );
  const effectiveApiKey = explicitApiKey ?? ctx.apiKey;
  const effectiveUrlTransform = urlTransform ?? ctx.tileUrlTransform;
  const hasUrlTransform = Boolean(effectiveUrlTransform);

  const [fetchedData, setFetchedData] = useState<AdminBoundaryFeatureCollection>(EMPTY_COLLECTION);
  const lastQueryKeyRef = useRef('');
  const urlTransformRef = useRef(effectiveUrlTransform);
  const fetcherRef = useRef(fetcher);
  const onDataLoadedRef = useRef(onDataLoaded);
  const onErrorRef = useRef(onError);
  useLayoutEffect(() => {
    urlTransformRef.current = effectiveUrlTransform;
    fetcherRef.current = fetcher;
    onDataLoadedRef.current = onDataLoaded;
    onErrorRef.current = onError;
    if (externalData !== undefined) {
      lastQueryKeyRef.current = '';
    }
  });

  const resolvedLevel: AdminBoundaryLevel =
    level === 'auto' ? resolveAdminLevelForZoom(cameraSnapshot.zoom) : level;
  const hasRawCodes = Array.isArray(codes) && codes.length > 0;
  const sanitizedCodes = useMemo(() => sanitizeAdminCodes(codes), [codes]);
  const sanitizedCodesKey = JSON.stringify(sanitizedCodes);

  const roundedBbox = useMemo<[number, number, number, number] | undefined>(() => {
    if (hasRawCodes || !cameraSnapshot.bounds) return undefined;
    return roundBbox([
      cameraSnapshot.bounds.sw[0],
      cameraSnapshot.bounds.sw[1],
      cameraSnapshot.bounds.ne[0],
      cameraSnapshot.bounds.ne[1],
    ]);
  }, [hasRawCodes, cameraSnapshot.bounds]);
  const bboxKey = roundedBbox ? roundedBbox.join(',') : '';

  useEffect(() => {
    if (externalData !== undefined) return;
    if (!effectiveApiKey.trim() && !hasUrlTransform) return;
    // If caller passed codes, but none survived sanitization, do not fetch unbounded data.
    if (hasRawCodes && sanitizedCodes.length === 0) return;
    // Without codes, wait until native camera has reported bounds.
    if (!hasRawCodes && !bboxKey) return;

    const queryKey = `${source}|${resolvedLevel}|${sanitizedCodesKey}|${bboxKey}|${limit}|${domain ?? ''}|${effectiveApiKey.trim()}`;
    if (queryKey === lastQueryKeyRef.current) return;

    let disposed = false;
    let activeController: AbortController | undefined;

    const timer = setTimeout(async () => {
      if (disposed) return;
      const currentController = new AbortController();
      activeController = currentController;

      const parsedCodes = sanitizedCodes.length > 0 ? sanitizedCodes : undefined;
      const bbox = bboxKey
        ? (bboxKey.split(',').map(Number) as [number, number, number, number])
        : undefined;

      const url = getVWorldAdminBoundaryUrl(source, {
        apiKey: effectiveApiKey,
        domain,
        level: resolvedLevel,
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
        const normalized = normalizeAdminFeatureCollection(json, resolvedLevel);
        // Commit dedupe key ONLY after fetch succeeds so StrictMode double-mount
        // or aborted mid-flight requests never lock out future fetches.
        lastQueryKeyRef.current = queryKey;
        setFetchedData(normalized);
        onDataLoadedRef.current?.(normalized, resolvedLevel);
      } catch (err: unknown) {
        if (disposed || currentController.signal.aborted || activeController !== currentController) {
          return;
        }
        lastQueryKeyRef.current = '';
        const rawError = err instanceof Error ? err : new Error(String(err));
        onErrorRef.current?.(new Error(redactVWorldUrl(rawError.message)));
      }
    }, hasRawCodes ? 0 : Math.max(0, debounceMs));

    return () => {
      disposed = true;
      clearTimeout(timer);
      activeController?.abort();
    };
  }, [
    externalData,
    effectiveApiKey,
    hasUrlTransform,
    domain,
    resolvedLevel,
    source,
    hasRawCodes,
    sanitizedCodes,
    sanitizedCodesKey,
    bboxKey,
    limit,
    debounceMs,
  ]);

  const externalLevel: AdminBoundaryLevel = level === 'auto' ? 'sigg' : level;
  const activeData = useMemo<AdminBoundaryFeatureCollection>(() => {
    if (!externalData) return fetchedData;
    try {
      return normalizeAdminFeatureCollection(externalData, externalLevel);
    } catch {
      return externalData;
    }
  }, [externalData, fetchedData, externalLevel]);

  const handlePress = useCallback(
    (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
      if (!onBoundaryPress) return;
      const feature = event.nativeEvent?.features?.[0];
      const item = extractAdminBoundaryItem(
        feature?.properties as Record<string, unknown> | undefined,
        resolvedLevel,
      );
      if (item) onBoundaryPress(item);
    },
    [onBoundaryPress, resolvedLevel],
  );

  const fillPaintColor: any = selectedCode
    ? ['case', ['==', ['get', ADMIN_CODE_PROP], selectedCode], selectedFillColor, fillColor]
    : fillColor;

  const linePaintWidth: any = selectedCode
    ? ['case', ['==', ['get', ADMIN_CODE_PROP], selectedCode], selectedLineWidth, lineWidth]
    : lineWidth;

  return (
    <GeoJSONSource
      id={`${id}-source`}
      data={activeData as any}
      onPress={onBoundaryPress ? handlePress : undefined}
    >
      <Layer
        id={`${id}-fill`}
        type="fill"
        paint={{
          'fill-color': fillPaintColor,
        }}
      />
      <Layer
        id={`${id}-line`}
        type="line"
        paint={{
          'line-color': lineColor,
          'line-width': linePaintWidth,
        }}
      />
    </GeoJSONSource>
  );
};
