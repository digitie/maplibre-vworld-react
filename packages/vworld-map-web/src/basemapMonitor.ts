import type { ErrorEvent, Map as MapLibreMap, MapSourceDataEvent, RasterTileSource } from 'maplibre-gl';
import {
  createBasemapDetector,
  VWORLD_BASE_SOURCE_ID,
  VWORLD_HYBRID_SOURCE_ID,
  VWORLD_SATELLITE_SOURCE_ID,
  type BasemapDetectionOptions,
  type VWorldBasemapStatus,
} from 'vworld-map-core';

const ids = [VWORLD_BASE_SOURCE_ID, VWORLD_SATELLITE_SOURCE_ID, VWORLD_HYBRID_SOURCE_ID];

interface TileEvent {
  sourceId?: string;
  source?: { tiles?: string[] };
  tile?: { state?: string; aborted?: boolean };
  error?: { status?: number; name?: string };
}

function isBasemapSource(id?: string, tiles?: string[]) {
  return ids.includes(id ?? '') &&
    /^(https|vworld):\/\/api\.vworld\.kr\/req\/wmts\/1\.0\.0\//.test(tiles?.[0] ?? '');
}

export function isBasemapTile(event: ErrorEvent | TileEvent): boolean {
  const { tile, sourceId, source } = event as TileEvent;
  return !!tile && isBasemapSource(sourceId, source?.tiles);
}

// 프로토콜은 지도 간에 공유된다. 대체 이미지를 그린 결과는 성공 표본이 아니다.
export const protocolMonitors = new Map<string, (ok: boolean, status?: number) => void>();

export function monitorBasemap(
  map: MapLibreMap,
  mapId: string,
  doc: Document,
  options: BasemapDetectionOptions,
  notify: (state: VWorldBasemapStatus) => void,
): () => void {
  const sample = createBasemapDetector(options);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 10_000;
  let degraded = false;
  let disposed = false;

  function retry() {
    if (disposed || !degraded || doc.hidden) return;
    for (const id of ids) {
      const source = map.getSource<RasterTileSource>(id);
      if (source?.type === 'raster' && isBasemapSource(id, source.tiles)) {
        map.refreshTiles(id);
      }
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (disposed || !degraded || doc.hidden) return;
    timer = setTimeout(() => {
      retry();
      delay = Math.min(300_000, delay * 2);
      schedule();
    }, delay);
  }

  function record(ok: boolean, status?: number) {
    if (disposed || doc.hidden) return;
    if (status && status < 500 && status !== 408 && status !== 429) return;
    const transition = sample(ok);
    if (!transition) return;
    degraded = transition.status === 'degraded';
    delay = 10_000;
    schedule();
    // eslint-disable-next-line no-console
    console.warn('[VWorldMap] basemap', transition.status);
    publish(transition);
  }

  function publish(transition: Omit<VWorldBasemapStatus, 'retry'>) {
    try {
      notify({ ...transition, retry });
    } catch {
      // 앱 콜백 예외가 정상 타일을 실패로 바꾸지 않게 한다.
    }
  }

  function nativeTile(event: TileEvent) {
    return isBasemapTile(event) && !event.tile?.aborted &&
      !event.source?.tiles?.[0].startsWith('vworld://');
  }
  function onData(event: MapSourceDataEvent) {
    if (event.tile?.state === 'loaded' && nativeTile(event as TileEvent)) record(true);
  }
  function onError(event: ErrorEvent) {
    const tile = event as TileEvent;
    if (nativeTile(tile) && tile.error?.name !== 'AbortError') record(false, tile.error?.status);
  }

  protocolMonitors.set(mapId, record);
  map.on('error', onError);
  map.on('sourcedata', onData);
  doc.addEventListener('visibilitychange', schedule);
  return () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    protocolMonitors.delete(mapId);
    map.off('error', onError);
    map.off('sourcedata', onData);
    doc.removeEventListener('visibilitychange', schedule);
    publish({ status: 'disposed', since: Date.now(), failures: 0 });
  };
}
