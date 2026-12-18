export * from './VWorldMapView';
export * from './components/Marker';
export * from './components/RouteLine';
export * from './components/PolygonArea';
export * from './components/ClusterLayer';
export * from './components/Popup';
export * from './components/PlaceMarker';
export * from './components/PriceMarker';
export * from './components/WeatherMarker';

// Key-redaction + tile-error helpers (re-exported from core) so RN consumers
// can keep VWorld API keys out of their own logs.
export { redactVWorldUrl, isVWorldTileError, type VWorldErrorLike } from 'vworld-map-core';

// "Map cannot be shown" codes, shared with vworld-map-web. The native view
// does not render an `errorFallback`: there is no WebGL check, and native load
// failures are reported through `onError` (`message: 'map-load-failed'`). The
// codes let RN and web consumers share one overlay / copy table.
export {
  isRetryableMapError,
  isVWorldMapErrorCode,
  VWORLD_MAP_ERROR_CODES,
  type VWorldMapErrorCode,
  type VWorldMapErrorState,
} from 'vworld-map-core';
