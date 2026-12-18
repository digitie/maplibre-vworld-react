export * from './VWorldMapView';
export * from './components/Marker';
export * from './components/RouteLine';
export * from './components/PolygonArea';
export * from './components/AdminBoundaryLayer';
export * from './components/ClusterLayer';
export * from './components/Popup';
export * from './components/PlaceMarker';
export * from './components/PriceMarker';
export * from './components/WeatherMarker';

// Key-redaction + tile-error + overseas satellite + admin boundary helpers
// (re-exported from core) so RN consumers don't need direct core imports.
export {
  redactVWorldUrl,
  isVWorldTileError,
  getVWorldOverseasSatelliteUrl,
  createVWorldOverseasSatelliteStyle,
  VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM,
  VWORLD_HYBRID_LAYER_ID,
  VWORLD_HYBRID_SOURCE_ID,
  VWORLD_ADMIN_DATASETS,
  ADMIN_CODE_PROP,
  ADMIN_NAME_PROP,
  ADMIN_FULL_NAME_PROP,
  ADMIN_LEVEL_PROP,
  resolveAdminLevelForZoom,
  getVWorldOgcFeaturesUrl,
  getVWorldDataFeatureUrl,
  getVWorldAdminBoundaryUrl,
  normalizeAdminFeatureCollection,
  extractAdminBoundaryItem,
  type VWorldErrorLike,
  type VWorldRequestOptions,
  type VWorldStyleOptions,
  type VWorldOverseasSatelliteCategory,
  type VWorldOverseasSatelliteOptions,
  type AdminBoundaryLevel,
  type AdminBoundarySourceType,
  type AdminBoundaryDatasetMeta,
  type AdminBoundaryGeometry,
  type AdminBoundaryFeature,
  type AdminBoundaryFeatureCollection,
  type AdminBoundaryItem,
  type AdminBoundaryQueryOptions,
} from 'vworld-map-core';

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
