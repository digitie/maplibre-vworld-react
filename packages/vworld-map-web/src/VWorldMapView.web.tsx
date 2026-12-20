'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  getVWorldMaxZoom,
  getVWorldStyle,
  getVWorldTileUrl,
  redactVWorldUrl,
  registerVWorldProtocol,
  VWORLD_BASE_LAYER_ID,
  VWORLD_HYBRID_LAYER_ID,
  VWORLD_HYBRID_SOURCE_ID,
  type VWorldLayerType,
} from './vworld.js';
import { isBasemapTile, monitorBasemap } from './basemapMonitor.js';
import { MapStore } from './store/mapStore.js';
import { MapStoreContext, useEvent, useMapLoaded } from './store/hooks.js';
import { VWorldApiContext } from './vworldApiContext.js';
import {
  clampOpacity,
  isRetryableMapError,
  type BasemapDetectionOptions,
  type VWorldBasemapStatus,
  type VWorldMapErrorCode,
  type VWorldMapErrorState,
} from 'vworld-map-core';
import {
  classifyMapInitError,
  isStyleLoadFailure,
  isWebGL2Supported,
  loadTimeoutError,
  startVisibleDeadline,
} from './mapErrorState.js';

/**
 * @deprecated Use {@link VWorldMapErrorCode} with `errorFallback`.
 *
 * Reason the map cannot be initialized, as reported to the legacy
 * {@link VWorldMapViewProps.fallback} prop. This union is frozen; the richer
 * set lives in {@link VWorldMapErrorCode} (used by `errorFallback`).
 *
 * - `missing-api-key` — `apiKey` is empty or whitespace-only. The MapLibre
 *   instance is never created.
 * - `map-init-error` — the MapLibre constructor threw (typically no WebGL
 *   support). The accompanying `error` is the raw exception.
 */
export type VWorldMapFallbackReason = 'missing-api-key' | 'map-init-error';

/** @deprecated Use {@link VWorldMapErrorState} with `errorFallback`. */
export interface VWorldMapFallbackInfo {
  reason: VWorldMapFallbackReason;
  /** Present when `reason === 'map-init-error'`. */
  error?: Error;
}

export type MapInteractionSource = 'map' | 'marker' | 'popup' | 'cluster' | 'layer';

export interface MapInteractionContext {
  source: MapInteractionSource;
  interactionId?: string;
  lngLat?: [number, number];
  defaultPrevented: boolean;
}

/**
 * Props for the {@link VWorldMapView} component.
 *
 * Event-callback props (`onClick`, `onMoveEnd`, …) follow MapLibre's native
 * event names without the `on*Map*` prefix, matching the convention of
 * `react-map-gl` and other React map wrappers. Raw MapLibre event objects
 * are passed through unchanged so consumers can read MapLibre-typed fields
 * without unwrapping a custom envelope.
 */
export interface VWorldMapViewProps extends BasemapDetectionOptions {
  /** 엔진 바탕지도 장애·복구 전이. 사용자 mapStyle은 제외한다. */
  onBasemapStatus?: (state: VWorldBasemapStatus) => void;
  /**
   * VWorld API Key. If empty or whitespace-only, {@link VWorldMapViewProps.fallback}
   * is rendered instead of mounting MapLibre unless mapStyle is provided.
   */
  apiKey: string;
  /** 명시한 MapLibre 스타일은 VWorld 키 없이도 로컬 geometry·마커를 표시한다.
   * 객체 스타일은 호출자가 안정적인 참조로 전달한다. 생략하면 기존 VWorld 키 검증을 유지한다.
   */
  mapStyle?: maplibregl.StyleSpecification | string;
  /**
   * VWorld layer to render.
   * @default 'Base'
   */
  layerType?: VWorldLayerType;
  /**
   * Independent Hybrid label overlay toggle. Toggles the Hybrid label layer
   * visibility without calling `setStyle` so the satellite basemap never flashes.
   */
  hybridOverlay?: boolean;
  /**
   * Hybrid label overlay opacity (0..1). Applies to the independent Hybrid
   * overlay layer (or the Hybrid layer when `layerType="Hybrid"`).
   * @default 1
   */
  hybridOpacity?: number;
  /**
   * Initial map center, `[longitude, latitude]`.
   */
  center?: [number, number];
  /**
   * Initial zoom level.
   * @default 12
   */
  zoom?: number;
  /**
   * Pitch angle (degrees, 0–60).
   * @default 0
   */
  pitch?: number;
  /**
   * Bearing (degrees clockwise from north).
   * @default 0
   */
  bearing?: number;
  /** Minimum allowed zoom. @default 6 */
  minZoom?: number;
  /** Maximum allowed zoom. @default 22 (clamped at runtime to the layer max, 18 or 19). */
  maxZoom?: number;
  /** Restrict panning to this LngLatBounds. */
  maxBounds?: maplibregl.LngLatBoundsLike;
  /**
   * Global zoom threshold below which markers may simplify themselves.
   * Consumed via {@link useMapSelector}.
   */
  semanticZoomThreshold?: number;
  /** Render the built-in navigation control. @default true */
  navigation?: boolean;
  /** Render the built-in geolocate control. @default true */
  geolocate?: boolean;
  /** Render the built-in scale control. @default true */
  scale?: boolean;
  /** Container className. */
  className?: string;
  /**
   * Container style.
   * @default { width: '100%', height: '100%' }
   */
  style?: React.CSSProperties;
  /** Marker / layer / popup children. Mounted after the map fires `load`. */
  children?: React.ReactNode;
  /** Fired once after the MapLibre `load` event. */
  onLoad?: (map: MapLibreMap) => void;
  /** Raw MapLibre `click` event with interaction context. */
  onClick?: (event: maplibregl.MapMouseEvent, context: MapInteractionContext) => void;
  /** Raw MapLibre `contextmenu` event (right-click) with interaction context. */
  onContextMenu?: (event: maplibregl.MapMouseEvent, context: MapInteractionContext) => void;
  /** Raw MapLibre `moveend` event — camera came to rest after a pan/zoom. */
  onMoveEnd?: (event: maplibregl.MapLibreEvent) => void;
  /** Raw MapLibre `zoomend` event. */
  onZoomEnd?: (event: maplibregl.MapLibreEvent) => void;
  /** Raw MapLibre `idle` event — rendering finished, queue drained. */
  onIdle?: (event: maplibregl.MapLibreEvent) => void;
  /**
   * Raw MapLibre `error` event. If omitted, errors are logged via
   * `console.warn` with the API key in the URL redacted.
   *
   * Inspect tile-vs-style origin with {@link isVWorldTileError} and redact
   * URLs for logging with {@link redactVWorldUrl}.
   */
  onError?: (event: maplibregl.ErrorEvent) => void;
  /** Pre-request hook (CORS, auth headers, proxy rewrites). */
  transformRequest?: maplibregl.RequestTransformFunction;
  /**
   * Rendered instead of the map when the map cannot be initialized — see
   * {@link VWorldMapFallbackReason} for the cases. Accepts a node or a render
   * function. Ignored when `errorFallback` is given. Unlike `errorFallback`
   * the output is not wrapped.
   *
   * @deprecated Use {@link VWorldMapViewProps.errorFallback}.
   */
  fallback?: React.ReactNode | ((info: VWorldMapFallbackInfo) => React.ReactNode);
  /**
   * Rendered instead of the map (and its children / `loadingSkeleton`) when
   * the map cannot be shown. The render function receives the
   * {@link VWorldMapErrorCode}, the underlying `error` (if any) and `retry()`,
   * which constructs a fresh map (the failed one is already removed). `retry()`
   * is a no-op when `retryable` is false (`missing-api-key`: pass a key and the
   * map mounts on its own; `webgl-unsupported`) and for a failure that is no
   * longer the current one.
   *
   * Giving this prop (anything but `undefined`/`null`) opts in to the full
   * classification: an up-front WebGL2 check (`webgl-unsupported`), pre-`load`
   * style failures (`style-load-failed`) and `loadTimeoutMs` (`load-timeout`).
   * Without it the component behaves exactly as before (only `fallback`'s two
   * reasons). Tile errors (e.g. an expired key answering 401/403 per tile)
   * are never classified; observe them with `onError` + `isVWorldTileError`.
   *
   * The output is wrapped in a `<div>` carrying the map container's
   * `className`/`style` and `data-vworld-map-error="<code>"`, so it occupies
   * the box the map would have. The library adds no copy, styling, ARIA role
   * or focus management; the consumer owns all of that. Codes may be added in
   * minor releases: keep a `default` branch when switching on `code`.
   */
  errorFallback?: React.ReactNode | ((state: VWorldMapErrorState) => React.ReactNode);
  /**
   * With {@link VWorldMapViewProps.errorFallback}: if the map's style has not
   * loaded (`style.load`) within this many milliseconds of *visible* time
   * after the map was constructed, the map is torn down and `errorFallback`
   * renders with `load-timeout`. Time spent in a hidden tab does not count.
   * Slow tiles after the style loaded never time out. Read when the map is
   * constructed (changing it does not restart a running clock). Omitted, `0`
   * or a non-finite value disables it. Ignored without `errorFallback`.
   */
  loadTimeoutMs?: number;
  /** Overlay shown until the map fires `load`. */
  loadingSkeleton?: React.ReactNode;
  /**
   * `false` → programmatic `center`/`zoom` prop changes use `jumpTo`
   * (instant). `true` (default) uses `flyTo` (animated).
   */
  animateCameraChanges?: boolean;
  /** Unified prop to set the camera target instead of individual center/zoom/pitch/bearing props. */
  cameraTarget?: { center: [number, number]; zoom: number; bearing?: number; pitch?: number; };
  /** How to animate camera changes when cameraTarget or bbox changes. Default is 'smooth'. */
  cameraTransition?: 'instant' | 'smooth' | 'flyOver';
  /** Bounding box to fit the camera into. `[minLng, minLat, maxLng, maxLat]` */
  bbox?: [number, number, number, number];
  /**
   * Optional settings for flyTo animations when legacy `center` or `zoom` change.
   * `center`, `zoom`, `pitch`, and `bearing` are always taken from the
   * corresponding props.
   */
  flyToOptions?: Omit<maplibregl.FlyToOptions, 'center' | 'zoom' | 'pitch' | 'bearing'>;
  /**
   * If `true`, uses `IntersectionObserver` to defer map initialization until the
   * container enters the viewport. If `'manual'`, waits until `lazyEnabled` is true.
   * @default false
   */
  lazy?: boolean | 'manual';
  /**
   * When `lazy="manual"`, controls whether the map should start loading.
   * Ignored if `lazy` is true or false.
   */
  lazyEnabled?: boolean;
  /**
   * Root margin for the IntersectionObserver when `lazy=true`.
   * @default '0px'
   */
  lazyRootMargin?: string;
  /**
   * Configuration for fallback mock tiles displayed when a VWorld tile fails
   * to load (e.g. out of zoom range or temporary provider error).
   * Providing this prop (even as an empty object `{}`) enables the fallback.
   */
  unsupportedTileFallback?: {
    imageUrl?: string;
    label?: string;
  };
}

const noop = (): void => {};

interface MapFailure {
  code: VWorldMapErrorCode;
  error?: unknown;
}

/** Narrow a failure to the frozen two-reason union of the legacy `fallback`. */
function toLegacyFallbackInfo(failure: MapFailure): VWorldMapFallbackInfo {
  if (failure.code === 'missing-api-key') return { reason: 'missing-api-key' };
  const error = failure.error instanceof Error
    ? failure.error
    : new Error(failure.code);
  return { reason: 'map-init-error', error };
}

function renderFallback(
  fallback: VWorldMapViewProps['fallback'],
  info: VWorldMapFallbackInfo,
): React.ReactNode {
  if (fallback === undefined) return null;
  if (typeof fallback === 'function') return fallback(info);
  return fallback;
}

function extractErrorUrl(event: maplibregl.ErrorEvent): string | undefined {
  const candidates: Array<unknown> = [
    (event as { error?: { url?: unknown } }).error?.url,
    (event as { url?: unknown }).url,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

interface CameraSnapshot {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

function sameCamera(a: CameraSnapshot, b: CameraSnapshot): boolean {
  return a.center[0] === b.center[0] &&
    a.center[1] === b.center[1] &&
    a.zoom === b.zoom &&
    a.pitch === b.pitch &&
    a.bearing === b.bearing;
}

function getInteractionContext(event: maplibregl.MapMouseEvent): MapInteractionContext {
  const target = event.originalEvent?.target as HTMLElement | undefined;
  let source: MapInteractionSource = 'map';
  let interactionId: string | undefined;

  const markerEl = target?.closest('.maplibregl-marker') as HTMLElement | undefined;
  const popupEl = target?.closest('.maplibregl-popup') as HTMLElement | undefined;

  if (markerEl) {
    source = markerEl.dataset.isCluster === 'true' ? 'cluster' : 'marker';
    interactionId = markerEl.dataset.interactionId;
  } else if (popupEl) {
    source = 'popup';
    interactionId = popupEl.dataset.interactionId;
  }

  return {
    source,
    interactionId,
    lngLat: [event.lngLat.lng, event.lngLat.lat],
    defaultPrevented: event.originalEvent?.defaultPrevented ?? false,
  };
}

let mapInstanceCounter = 0;

function applyFallbackToStyle(
  style: maplibregl.StyleSpecification,
  fallback: NonNullable<VWorldMapViewProps['unsupportedTileFallback']>,
  mapId: string
): maplibregl.StyleSpecification {
  registerVWorldProtocol();
  const fallbackParams = new URLSearchParams();
  if (fallback.imageUrl) fallbackParams.set('fallback', fallback.imageUrl);
  if (fallback.label) fallbackParams.set('label', fallback.label);
  fallbackParams.set('mapId', mapId);

  const sources = { ...style.sources };
  for (const [id, source] of Object.entries(sources)) {
    // Do not wrap the independent Hybrid label overlay with opaque fallback SVGs,
    // otherwise out-of-coverage label tiles would paint gray squares over Satellite.
    if (id === VWORLD_HYBRID_SOURCE_ID) continue;
    if (source.type === 'raster' && source.tiles) {
      sources[id] = {
        ...source,
        tiles: source.tiles.map((url) => {
          const rewritten = url.replace('https://api.vworld.kr', 'vworld://api.vworld.kr');
          const sep = rewritten.includes('?') ? '&' : '?';
          return `${rewritten}${sep}${fallbackParams.toString()}`;
        }),
      };
    }
  }
  return { ...style, sources };
}

/**
 * VWorld + MapLibre map container.
 *
 * Maintains a long-lived MapLibre instance: prop changes update the existing
 * map (style swap, camera animation, control toggles) rather than tearing
 * it down. Children consume the instance through hooks exported from
 * `./store` — for example `useMap()` to register sources/layers, or
 * `useMapSelector()` to subscribe to a derived slice of state.
 */
export const VWorldMapView: React.FC<VWorldMapViewProps> = ({
  apiKey,
  mapStyle,
  layerType = 'Base',
  hybridOverlay,
  hybridOpacity,
  center = [127.024612, 37.5326],
  zoom = 12,
  pitch = 0,
  bearing = 0,
  minZoom = 6,
  maxZoom = 22,
  maxBounds,
  semanticZoomThreshold,
  navigation = true,
  geolocate = true,
  scale = true,
  className = '',
  style = { width: '100%', height: '100%' },
  children,
  onLoad,
  onClick,
  onContextMenu,
  onMoveEnd,
  onZoomEnd,
  onIdle,
  onError,
  onBasemapStatus,
  basemapFailureThreshold,
  basemapFailureWindowMs,
  transformRequest,
  fallback,
  errorFallback,
  loadTimeoutMs,
  loadingSkeleton,
  animateCameraChanges = true,
  cameraTarget,
  cameraTransition = 'smooth',
  bbox,
  flyToOptions,
  lazy = false,
  lazyEnabled = false,
  lazyRootMargin = '0px',
  unsupportedTileFallback,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [store] = useState(() => new MapStore());
  const [mapId] = useState(() => String(++mapInstanceCounter));
  // Why the constructed map failed. `missing-api-key` is derived from props
  // during render instead, so it never lives here.
  const [failure, setFailure] = useState<MapFailure | null>(null);
  const [shouldMountLazy, setShouldMountLazy] = useState(() => lazy === false);
  const [mapLoadedForEffects, setMapLoadedForEffects] = useState(false);
  const lastCameraRef = useRef<CameraSnapshot>({ center, zoom, pitch, bearing });
  const pendingCameraRef = useRef<CameraSnapshot | null>(null);
  const appliedStyleRef = useRef({ apiKey, layerType, mapStyle });
  const hybridPropsRef = useRef({ hybridOverlay, hybridOpacity });
  useLayoutEffect(() => {
    hybridPropsRef.current = { hybridOverlay, hybridOpacity };
  });

  // Stable pass-through callbacks: handler identity never changes, but the
  // latest version is always invoked.
  const stableOnLoad = useEvent(onLoad);
  const stableOnClick = useEvent(onClick);
  const stableOnContextMenu = useEvent(onContextMenu);
  const stableOnMoveEnd = useEvent(onMoveEnd);
  const stableOnZoomEnd = useEvent(onZoomEnd);
  const stableOnIdle = useEvent(onIdle);

  const observeBasemap = !!onBasemapStatus && mapStyle === undefined;
  // 기존 감지기 정리 후 새 콜백을 연결한다. prop 제거 시에도 이전 구독자가
  // disposed를 받아야 하며 콜백 참조만 바뀌면 감지기를 유지한다.
  const basemapCallback = useRef(onBasemapStatus);
  useEffect(() => {
    basemapCallback.current = onBasemapStatus;
  }, [onBasemapStatus]);
  const observingRef = useRef(observeBasemap);
  const onErrorRef = useRef(onError);
  useLayoutEffect(() => {
    observingRef.current = observeBasemap;
    onErrorRef.current = onError;
  });

  // Read inside the mount effect without re-running it: switching
  // errorFallback on/off or changing the timeout must not remount the map.
  const errorFallbackEnabled = errorFallback !== undefined && errorFallback !== null;
  const errorFallbackEnabledRef = useRef(errorFallbackEnabled);
  const loadTimeoutMsRef = useRef(loadTimeoutMs);
  useLayoutEffect(() => {
    errorFallbackEnabledRef.current = errorFallbackEnabled;
    loadTimeoutMsRef.current = loadTimeoutMs;
  });

  const hasApiKey = typeof apiKey === 'string' && apiKey.trim().length > 0;
  const shouldMountMap = (hasApiKey || mapStyle !== undefined) && failure === null && shouldMountLazy;
  // Bumped to force a fresh map even when `shouldMountMap` does not flip
  // (e.g. a failure recorded and cleared by a prop change in one batch).
  const [mountAttempt, setMountAttempt] = useState(0);
  // The container div only exists while no fallback is shown.
  const containerMounted = (hasApiKey || mapStyle !== undefined) && failure === null;

  const failureRef = useRef(failure);
  useLayoutEffect(() => {
    failureRef.current = failure;
  });
  // Clearing the failure (and bumping the attempt) makes the mount effect
  // construct a fresh map. The failed one was already removed by that
  // effect's cleanup when the failure was recorded. Only the failure the
  // retry was handed out for can be retried; stale closures are no-ops.
  const retryFailure = useCallback((target: MapFailure) => {
    if (failureRef.current !== target) return;
    if (!isRetryableMapError(target.code)) return;
    failureRef.current = null;
    setFailure(null);
    setMountAttempt((n) => n + 1);
  }, []);

  const prevStyleKeyRef = useRef({ apiKey, layerType, mapStyle });
  if (
    prevStyleKeyRef.current.apiKey !== apiKey ||
    prevStyleKeyRef.current.layerType !== layerType ||
    prevStyleKeyRef.current.mapStyle !== mapStyle
  ) {
    prevStyleKeyRef.current = { apiKey, layerType, mapStyle };
    if (failure !== null) {
      setFailure(null);
      setMountAttempt((n) => n + 1);
    }
  }

  // Listen for custom protocol tile errors
  useEffect(() => {
    if (!unsupportedTileFallback) return;
    const handleCustomTileError = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail.mapId !== mapId) return;
      const handler = onErrorRef.current;
      if (handler) {
        // `isVWorldTileError` / VWorldResourceError type `status` as a number
        // and test it against a Set<number>, so the regex capture (a string)
        // must be coerced or the transient-status branch never matches.
        const statusMatch = customEvent.detail.error?.message?.match(/HTTP error (\d+)/);
        const fakeErrorEvent = {
          type: 'error',
          error: Object.assign(new Error(customEvent.detail.error?.message ?? 'Tile fetch error'), {
            url: customEvent.detail.url,
            status: statusMatch ? Number(statusMatch[1]) : undefined,
          }),
        } as unknown as maplibregl.ErrorEvent;
        handler(fakeErrorEvent);
      }
    };
    window.addEventListener('vworld-tile-error', handleCustomTileError);
    return () => window.removeEventListener('vworld-tile-error', handleCustomTileError);
  }, [mapId, unsupportedTileFallback]);

  // Keep store's semanticZoomThreshold in sync with the prop.
  useEffect(() => {
    store.setSemanticZoomThreshold(semanticZoomThreshold);
  }, [store, semanticZoomThreshold]);

  // Handle lazy loading state
  useEffect(() => {
    if (lazy === 'manual') {
      if (lazyEnabled) setShouldMountLazy(true);
      return;
    }
    if (lazy !== true) {
      setShouldMountLazy(true);
      return;
    }

    if (shouldMountLazy) return;

    if (typeof IntersectionObserver === 'undefined') {
      setShouldMountLazy(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShouldMountLazy(true);
          observer.disconnect();
        }
      },
      { rootMargin: lazyRootMargin }
    );

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => observer.disconnect();
  // `containerMounted`: observe again once the container (re)appears.
  }, [lazy, lazyEnabled, lazyRootMargin, shouldMountLazy, containerMounted]);

  // Mount / unmount the MapLibre instance.
  useEffect(() => {
    if (!shouldMountMap) return;
    if (!containerRef.current) return;

    const effectiveMaxZoom = mapStyle !== undefined ? maxZoom : Math.min(maxZoom, getVWorldMaxZoom(layerType));

    // Initialize the camera from cameraTarget / bbox when provided so a map
    // configured only with those does not start at the default Seoul center
    // and then visibly jump/animate after `load`. (`bounds` overrides
    // center/zoom in the MapLibre constructor.)
    const initialCamera = cameraTarget
      ? {
          center: cameraTarget.center,
          zoom: cameraTarget.zoom,
          pitch: cameraTarget.pitch ?? pitch,
          bearing: cameraTarget.bearing ?? bearing,
        }
      : { center, zoom, pitch, bearing };

    // Only with errorFallback: without it, keep the historical behaviour
    // (MapLibre's own constructor error → `map-init-error`), which also keeps
    // consumer tests that mock maplibre-gl under jsdom working.
    const ownerDocument = containerRef.current.ownerDocument ?? globalThis.document;
    if (errorFallbackEnabledRef.current && !isWebGL2Supported(ownerDocument)) {
      // eslint-disable-next-line react-doctor/no-adjust-state-on-prop-change
      setFailure({
        code: 'webgl-unsupported',
        error: new Error('WebGL2 is not available in this browser'),
      });
      return;
    }

    let map: MapLibreMap;
    try {
      const hybridStyleOptions =
        hybridOverlay !== undefined || hybridOpacity !== undefined
          ? { hybridOverlay, hybridOpacity }
          : undefined;
      let style = mapStyle ?? getVWorldStyle(apiKey, layerType, hybridStyleOptions);
      if (mapStyle === undefined && unsupportedTileFallback && typeof style !== "string") {
        style = applyFallbackToStyle(style, unsupportedTileFallback, mapId);
      }
      map = new maplibregl.Map({
        container: containerRef.current,
        style,
        ...initialCamera,
        ...(bbox ? { bounds: bbox, fitBoundsOptions: { padding: 50 } } : {}),
        minZoom,
        maxZoom: effectiveMaxZoom,
        maxBounds,
        transformRequest,
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      // eslint-disable-next-line react-doctor/no-adjust-state-on-prop-change
      setFailure({
        code: errorFallbackEnabledRef.current ? classifyMapInitError(error) : 'map-init-error',
        error,
      });
      return;
    }

    // eslint-disable-next-line react-doctor/no-adjust-state-on-prop-change
    setMapLoadedForEffects(false);
    appliedStyleRef.current = { apiKey, layerType, mapStyle };
    // Treat the constructor camera as already-applied so the post-load camera
    // effect does not detect a phantom diff and re-animate to the same target.
    lastCameraRef.current = initialCamera;
    store.setMap(map);
    store.setZoom(map.getZoom());

    let loaded = false;
    let failed = false;
    let cancelDeadline: (() => void) | undefined;
    const fail = (next: MapFailure) => {
      if (failed || loaded) return;
      failed = true;
      cancelDeadline?.();
      // The state change unmounts the container, and this effect's cleanup
      // removes the map and every listener registered below.
      setFailure(next);
    };
    const timeoutMs = loadTimeoutMsRef.current;
    if (
      errorFallbackEnabledRef.current &&
      typeof timeoutMs === 'number' &&
      Number.isFinite(timeoutMs) &&
      timeoutMs > 0
    ) {
      cancelDeadline = startVisibleDeadline(timeoutMs, ownerDocument, () => {
        fail({ code: 'load-timeout', error: loadTimeoutError(timeoutMs) });
      });
    }

    const handleStyleLoad = () => {
      cancelDeadline?.();
    };
    const handleLoad = () => {
      // A failure already recorded wins: this map is about to be removed, so
      // do not hand it to children or `onLoad`.
      if (failed) return;
      loaded = true;
      cancelDeadline?.();
      store.setLoaded(true);
      store.setZoom(map.getZoom());
      setMapLoadedForEffects(true);
      stableOnLoad(map);
    };
    const handleZoomEnd = (event: maplibregl.MapLibreEvent) => {
      store.setZoom(map.getZoom());
      stableOnZoomEnd(event);
    };
    const handleMoveEnd = (event: maplibregl.MapLibreEvent) => {
      applyPendingCameraIfAny(map);
      stableOnMoveEnd(event);
    };
    const handleIdle = (event: maplibregl.MapLibreEvent) => {
      stableOnIdle(event);
    };
    const handleClick = (event: maplibregl.MapMouseEvent) => {
      stableOnClick(event, getInteractionContext(event));
    };
    const handleContextMenu = (event: maplibregl.MapMouseEvent) => {
      stableOnContextMenu(event, getInteractionContext(event));
    };
    const logMapError = (event: maplibregl.ErrorEvent) => {
      const url = extractErrorUrl(event);
      const redacted = url ? redactVWorldUrl(url) : '';
      const rawMessage =
        (event as { error?: { message?: string } }).error?.message ?? 'unknown error';
      // eslint-disable-next-line no-console
      console.warn(`[VWorldMap] ${redactVWorldUrl(rawMessage)}`, redacted);
    };
    const handleError = (event: maplibregl.ErrorEvent) => {
      const handler = onErrorRef.current;
      try {
        if (handler) {
          handler(event);
          return;
        }
        if (!observingRef.current || !isBasemapTile(event)) {
          logMapError(event);
        }
      } finally {
        if (
          !loaded &&
          errorFallbackEnabledRef.current &&
          isStyleLoadFailure(event, map)
        ) {
          fail({ code: 'style-load-failed', error: event.error ?? event });
        }
      }
    };

    map.on('style.load', handleStyleLoad);
    map.on('load', handleLoad);
    map.on('zoomend', handleZoomEnd);
    map.on('moveend', handleMoveEnd);
    map.on('idle', handleIdle);
    map.on('click', handleClick);
    map.on('contextmenu', handleContextMenu);
    map.on('error', handleError);

    let resizeFrame = 0;
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (resizeFrame) return;
            resizeFrame = requestAnimationFrame(() => {
              resizeFrame = 0;
              map.resize();
            });
          })
        : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      cancelDeadline?.();
      map.off('style.load', handleStyleLoad);
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeObserver?.disconnect();
      map.off('load', handleLoad);
      map.off('zoomend', handleZoomEnd);
      map.off('moveend', handleMoveEnd);
      map.off('idle', handleIdle);
      map.off('click', handleClick);
      map.off('contextmenu', handleContextMenu);
      map.off('error', handleError);
      map.remove();
      setMapLoadedForEffects(false);
      store.setMap(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldMountMap, mountAttempt]);

  useEffect(() => {
    if (!observeBasemap || !shouldMountMap) return;
    const map = store.getSnapshot().map;
    if (!map) return;
    return monitorBasemap(map, mapId, containerRef.current?.ownerDocument ?? document,
      { basemapFailureThreshold, basemapFailureWindowMs }, (event) => basemapCallback.current?.(event));
  }, [store, shouldMountMap, mountAttempt, observeBasemap, mapId, apiKey, layerType,
    basemapFailureThreshold, basemapFailureWindowMs]);

  // Built-in controls are added in dedicated effects (not the one-shot mount
  // effect) so toggling the `navigation` / `geolocate` / `scale` props after
  // mount actually adds/removes the control instead of being ignored.
  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map || !mapLoadedForEffects || !navigation) return;
    const control = new maplibregl.NavigationControl({ visualizePitch: true });
    map.addControl(control, 'top-right');
    return () => {
      try { map.removeControl(control); } catch { /* map already removed */ }
    };
  }, [navigation, mapLoadedForEffects, store]);

  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map || !mapLoadedForEffects || !geolocate) return;
    const control = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
    });
    map.addControl(control, 'top-right');
    return () => {
      try { map.removeControl(control); } catch { /* map already removed */ }
    };
  }, [geolocate, mapLoadedForEffects, store]);

  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map || !mapLoadedForEffects || !scale) return;
    const control = new maplibregl.ScaleControl({ maxWidth: 150, unit: 'metric' });
    map.addControl(control, 'bottom-right');
    return () => {
      try { map.removeControl(control); } catch { /* map already removed */ }
    };
  }, [scale, mapLoadedForEffects, store]);

  // transformRequest is applied at construction and kept current via the
  // public runtime setter when the prop changes.
  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map || !mapLoadedForEffects) return;
    map.setTransformRequest(transformRequest ?? null);
  }, [transformRequest, mapLoadedForEffects, store]);

  // Apply style changes (apiKey / layerType) to the existing map.
  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map) return;
    if (!mapLoadedForEffects) return;
    if (
      appliedStyleRef.current.apiKey === apiKey &&
      appliedStyleRef.current.layerType === layerType &&
      appliedStyleRef.current.mapStyle === mapStyle
    ) {
      return;
    }
    
    const { hybridOverlay: curHybridOverlay, hybridOpacity: curHybridOpacity } = hybridPropsRef.current;
    const hybridStyleOptions =
      curHybridOverlay !== undefined || curHybridOpacity !== undefined
        ? { hybridOverlay: curHybridOverlay, hybridOpacity: curHybridOpacity }
        : undefined;
    let style = mapStyle ?? getVWorldStyle(apiKey, layerType, hybridStyleOptions);
    if (mapStyle === undefined && unsupportedTileFallback && typeof style !== "string") {
      style = applyFallbackToStyle(style, unsupportedTileFallback, mapId);
    }
    map.setStyle(style);
    appliedStyleRef.current = { apiKey, layerType, mapStyle };
  }, [apiKey, layerType, mapStyle, mapLoadedForEffects, store, mapId, unsupportedTileFallback]);

  const hybridWasUsedRef = useRef(
    hybridOverlay !== undefined || hybridOpacity !== undefined,
  );

  // Toggle independent Hybrid label overlay visibility/opacity without reloading
  // the base style (zero satellite flicker).
  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map || !mapLoadedForEffects || mapStyle !== undefined) return;
    const hasIndependentHybrid =
      hybridOverlay !== undefined || hybridOpacity !== undefined;
    if (hasIndependentHybrid) {
      hybridWasUsedRef.current = true;
    } else if (!hybridWasUsedRef.current) {
      return;
    }

    const applyHybridState = () => {
      if (typeof map.getLayer !== 'function' || typeof map.getStyle !== 'function') return;
      const style = map.getStyle();
      if (!style) return;
      const targetLayerId = layerType === 'Hybrid' ? VWORLD_BASE_LAYER_ID : VWORLD_HYBRID_LAYER_ID;

      // When both props are cleared back to `undefined`, restore default layer
      // visibility/opacity (matching RN's unmount of the independent overlay).
      if (!hasIndependentHybrid) {
        if (layerType === 'Hybrid' && map.getLayer(VWORLD_BASE_LAYER_ID)) {
          map.setLayoutProperty(VWORLD_BASE_LAYER_ID, 'visibility', 'visible');
          map.setPaintProperty(VWORLD_BASE_LAYER_ID, 'raster-opacity', 1);
        } else if (layerType !== 'Hybrid' && map.getLayer(VWORLD_HYBRID_LAYER_ID)) {
          map.setLayoutProperty(VWORLD_HYBRID_LAYER_ID, 'visibility', 'none');
          map.setPaintProperty(VWORLD_HYBRID_LAYER_ID, 'raster-opacity', 1);
        }
        return;
      }

      const visibility: 'visible' | 'none' =
        layerType === 'Hybrid'
          ? (hybridOverlay === false ? 'none' : 'visible')
          : (hybridOverlay ? 'visible' : 'none');
      const opacity = clampOpacity(hybridOpacity, 1);

      if (layerType !== 'Hybrid' && !map.getLayer(VWORLD_HYBRID_LAYER_ID)) {
        if (!map.getSource(VWORLD_HYBRID_SOURCE_ID)) {
          const hybridUrl = getVWorldTileUrl(apiKey, 'Hybrid');
          map.addSource(VWORLD_HYBRID_SOURCE_ID, {
            type: 'raster',
            tiles: [hybridUrl],
            tileSize: 256,
            attribution: '공간정보 오픈플랫폼 브이월드',
            maxzoom: getVWorldMaxZoom('Hybrid'),
          });
        }
        // Insert immediately above the base raster layer so child vector layers
        // (AdminBoundaryLayer, RouteLine, ClusterLayer, etc.) remain on top.
        const layers = style.layers ?? [];
        const baseIdx = layers.findIndex((l) => l.id === VWORLD_BASE_LAYER_ID);
        const beforeId = baseIdx >= 0 && baseIdx + 1 < layers.length ? layers[baseIdx + 1]?.id : undefined;
        map.addLayer(
          {
            id: VWORLD_HYBRID_LAYER_ID,
            type: 'raster',
            source: VWORLD_HYBRID_SOURCE_ID,
            layout: { visibility },
            paint: { 'raster-opacity': opacity },
          },
          beforeId,
        );
        return;
      }

      if (map.getLayer(targetLayerId)) {
        map.setLayoutProperty(targetLayerId, 'visibility', visibility);
        map.setPaintProperty(targetLayerId, 'raster-opacity', opacity);
      }
    };

    applyHybridState();
    map.on('style.load', applyHybridState);
    return () => {
      map.off('style.load', applyHybridState);
    };
  }, [hybridOverlay, hybridOpacity, layerType, apiKey, mapStyle, mapLoadedForEffects, store]);

  const cameraOptionsRef = useRef({ animateCameraChanges, flyToOptions, cameraTarget, cameraTransition, bbox });
  useLayoutEffect(() => {
    cameraOptionsRef.current = { animateCameraChanges, flyToOptions, cameraTarget, cameraTransition, bbox };
  });

  const lastBboxRef = useRef(bbox);
  const pendingBboxRef = useRef<[number, number, number, number] | null>(null);

  // Both branches below clear their pending ref *before* triggering the imperative map call
  // (`fitBounds`/`jumpTo`), not after. `jumpTo` (and non-animated `fitBounds`, which routes
  // through the same instant path) fires `movestart`/`move`/`moveend` synchronously and
  // *unconditionally* — MapLibre does not skip the event sequence even when the target camera
  // equals the current one (verified against maplibre-gl's own `Camera.jumpTo` source). Since
  // `map.on('moveend', handleMoveEnd)` calls straight back into this function, a `moveend`
  // fired mid-call re-enters `applyPendingCameraIfAny` on the same synchronous call stack. If
  // the ref were still holding the value that call is *in the middle of applying*, the
  // reentrant call would see it as fresh, reissue the same imperative call, and recurse without
  // bound until the stack overflows (`RangeError: Maximum call stack size exceeded`, observed
  // in kor-travel-geo-ui's `/debug/reverse` map, `cameraTransition="instant"`). This reproduces
  // on a single isolated click, not only rapid double-clicks — the recursion has no dependency
  // on click count, only on the ref being read while still stale. Clearing it first makes the
  // reentrant call's `if (!pending) return;` (or the bbox equivalent) terminate the recursion
  // immediately, since by definition the update it would have applied already happened.
  //
  // `isMoving()` alone (no `isEasing()`) guards the animated paths below: maplibre-gl v6 removed
  // `isEasing()` from the public `Map` API (Camera-internal only). `Map.isMoving()` delegates to
  // `Camera.isMoving()` (`this._moving`), which `Camera._prepareEase` sets synchronously as its
  // first statement when `easeTo`/`flyTo` starts — the same instant `isEasing()`'s `_easeFrameId`
  // would have flipped — so this keeps the guard's timing equivalent post-upgrade.
  const applyPendingCameraIfAny = useCallback((map: MapLibreMap): void => {
    const { cameraTransition: transition } = cameraOptionsRef.current;

    if (pendingBboxRef.current) {
      if (map.isMoving()) return;
      const b = pendingBboxRef.current;
      pendingBboxRef.current = null;
      lastBboxRef.current = b;
      map.fitBounds(b, {
        padding: 50,
        animate: transition !== 'instant',
        duration: transition === 'smooth' ? 300 : undefined
      });
      return;
    }

    const pending = pendingCameraRef.current;
    if (!pending) return;
    if (map.isMoving()) return;

    pendingCameraRef.current = null;
    lastCameraRef.current = pending;

    const { animateCameraChanges: animate, flyToOptions: options } = cameraOptionsRef.current;
    if (transition === 'instant' || !animate) {
      map.jumpTo(pending);
    } else if (transition === 'flyOver') {
      map.flyTo({ ...options, ...pending });
    } else {
      map.easeTo({ ...options, ...pending, duration: 300 });
    }
  }, []);

  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map) return;
    if (!mapLoadedForEffects) return;

    if (bbox && bbox !== lastBboxRef.current) {
      pendingBboxRef.current = bbox;
    }

    const nextCamera: CameraSnapshot = cameraTarget
      ? { center: cameraTarget.center, zoom: cameraTarget.zoom, pitch: cameraTarget.pitch ?? pitch, bearing: cameraTarget.bearing ?? bearing }
      : { center, zoom, pitch, bearing };
    if (!sameCamera(lastCameraRef.current, nextCamera)) {
      pendingCameraRef.current = nextCamera;
    }

    if (pendingBboxRef.current || pendingCameraRef.current) {
      applyPendingCameraIfAny(map);
    }
  }, [center[0], center[1], zoom, pitch, bearing, cameraTarget, bbox, mapLoadedForEffects, store, applyPendingCameraIfAny]);

  // Apply min/max zoom and bounds.
  useEffect(() => {
    const map = store.getSnapshot().map;
    if (!map) return;
    map.setMinZoom(minZoom);
    map.setMaxZoom(mapStyle !== undefined ? maxZoom : Math.min(maxZoom, getVWorldMaxZoom(layerType)));
    map.setMaxBounds(maxBounds);
  }, [minZoom, maxZoom, layerType, mapStyle, maxBounds, store]);

  const activeFailure: MapFailure | null = !hasApiKey && mapStyle === undefined
    ? { code: 'missing-api-key' }
    : failure;

  // One `retry` per failure, so its identity is stable across re-renders
  // (safe in consumers' effect deps). `missing-api-key` is never retryable.
  const retryCurrent = useMemo(
    () => (failure ? () => retryFailure(failure) : noop),
    [failure, retryFailure],
  );

  let fallbackContent: React.ReactNode = null;
  if (activeFailure && errorFallbackEnabled) {
    const state: VWorldMapErrorState = {
      code: activeFailure.code,
      error: activeFailure.error,
      retryable: isRetryableMapError(activeFailure.code),
      retry: activeFailure === failure ? retryCurrent : noop,
    };
    fallbackContent = (
      <div className={className} style={style} data-vworld-map-error={activeFailure.code}>
        {typeof errorFallback === 'function' ? errorFallback(state) : errorFallback}
      </div>
    );
  } else if (activeFailure) {
    fallbackContent = renderFallback(fallback, toLegacyFallbackInfo(activeFailure));
  }

  const apiContextValue = useMemo(() => ({ apiKey }), [apiKey]);

  return (
    <VWorldApiContext.Provider value={apiContextValue}>
      <MapStoreContext.Provider value={store}>
        {activeFailure ? (
          fallbackContent
        ) : (
          <>
            <div
              ref={containerRef}
              className={className}
              style={style}
              data-testid="vworld-map-container"
            />
            <MapChildren loadingSkeleton={loadingSkeleton}>{children}</MapChildren>
          </>
        )}
      </MapStoreContext.Provider>
    </VWorldApiContext.Provider>
  );
};

/**
 * Gates children mounting on the `loaded` slice of the store. Renders the
 * skeleton (if any) until then.
 */
const MapChildren: React.FC<{
  children: React.ReactNode;
  loadingSkeleton: React.ReactNode;
}> = ({ children, loadingSkeleton }) => {
  const loaded = useMapLoaded();
  return <>{loaded ? children : loadingSkeleton}</>;
};
