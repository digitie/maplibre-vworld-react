import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  VWorldMapView,
  Marker,
  type VWorldBasemapStatus,
  AdminBoundaryLayer,
  getVWorldOverseasSatelliteStyle,
  type MapLibreMap,
  type VWorldLayerType,
} from 'vworld-map-web';

declare global {
  interface Window {
    __extMap?: MapLibreMap;
    __extStyleLoads?: number;
    __extSelectedCode?: string;
    __extLoadedCount?: number;
    __extLastError?: string;
  }
}

const API_KEY = import.meta.env.VITE_VWORLD_API_KEY || 'e2e-dummy-key';

// eslint-disable-next-line react-refresh/only-export-components
function ExtensionsRegressionApp() {
  const outage = new URLSearchParams(location.search).get('outage');
  const [transitions, setTransitions] = useState<string[]>([]);
  const [status, setStatus] = useState<VWorldBasemapStatus>();
  const [clicked, setClicked] = useState(false);
  const [layerType, setLayerType] = useState<VWorldLayerType>('Satellite');
  const [hybridOverlay, setHybridOverlay] = useState(false);
  const [hybridOpacity, setHybridOpacity] = useState(1);
  const [overseasMode, setOverseasMode] = useState(false);
  const [selectedCode, setSelectedCode] = useState('');
  const [loadedCount, setLoadedCount] = useState(0);
  const [lastError, setLastError] = useState('');

  const overseasStyle = useMemo(
    () =>
      overseasMode
        ? getVWorldOverseasSatelliteStyle({
            apiKey: API_KEY,
            category: 'cities',
            year: 2025,
            city: 'Oslo',
          })
        : undefined,
    [overseasMode],
  );

  return (
    <div style={{ width: '100vw', height: '100vh', position: 'relative' }}>
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 8,
          zIndex: 10,
          display: 'flex',
          gap: 6,
          flexWrap: 'wrap',
          background: 'rgba(255,255,255,0.92)',
          padding: 8,
          borderRadius: 6,
        }}
      >
        <button type="button" onClick={() => setHybridOverlay((v) => !v)}>
          Toggle Hybrid
        </button>
        <button type="button" onClick={() => setHybridOpacity((v) => (v === 1 ? 0.5 : 1))}>
          Toggle Opacity
        </button>
        <button
          type="button"
          onClick={() => setLayerType((v) => (v === 'Satellite' ? 'Base' : 'Satellite'))}
        >
          Switch Basemap
        </button>
        <button type="button" onClick={() => setOverseasMode((v) => !v)}>
          Toggle Overseas Oslo
        </button>
        <button type="button" onClick={() => setSelectedCode('11680')}>
          Select 11680
        </button>
        <span data-testid="transitions">{transitions.join(',')}</span>
        {status?.status === 'degraded' && <button onClick={status.retry}>Retry</button>}
        <span data-testid="loaded-count">{loadedCount}</span>
        <span data-testid="selected-code">{selectedCode}</span>
        <span data-testid="last-error">{lastError}</span>
      </div>

      <VWorldMapView
        apiKey={API_KEY}
        layerType={layerType}
        onBasemapStatus={(event) => {
          setStatus(event);
          setTransitions((prev) => [...prev, event.status]);
        }}
        unsupportedTileFallback={outage === 'protocol' ? { label: '타일' } : undefined}
        mapStyle={overseasStyle}
        hybridOverlay={overseasMode ? undefined : hybridOverlay}
        hybridOpacity={overseasMode ? undefined : hybridOpacity}
        center={overseasMode ? [10.7522, 59.9139] : [127.0473, 37.5172]}
        zoom={overseasMode ? 11 : 12}
        animateCameraChanges={false}
        onLoad={(map) => {
          window.__extMap = map;
          window.__extStyleLoads = 0;
          map.on('style.load', () => {
            window.__extStyleLoads = (window.__extStyleLoads ?? 0) + 1;
          });
        }}
      >
        {outage && (
          <Marker lngLat={[127.0473, 37.5172]} onClick={() => setClicked(true)}>
            <button data-testid="map-marker">{clicked ? 'Clicked' : 'Mark'}</button>
          </Marker>
        )}
        {!outage && !overseasMode && (
          <AdminBoundaryLayer
            id="ext-admin"
            level="sigg"
            codes={['11680']}
            selectedCode={selectedCode}
            onBoundaryClick={(item) => {
              setSelectedCode(item.code);
              window.__extSelectedCode = item.code;
            }}
            onDataLoaded={(fc) => {
              setLoadedCount(fc.features.length);
              window.__extLoadedCount = fc.features.length;
            }}
            onError={(err) => {
              setLastError(err.message);
              window.__extLastError = err.message;
            }}
          />
        )}
      </VWorldMapView>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<ExtensionsRegressionApp />);
