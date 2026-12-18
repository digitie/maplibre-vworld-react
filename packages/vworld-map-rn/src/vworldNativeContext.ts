import { createContext, useContext } from 'react';

export interface VWorldNativeCameraSnapshot {
  zoom: number;
  bounds?: { sw: [number, number]; ne: [number, number] };
}

/**
 * Lightweight pub/sub camera snapshot store for React Native so panning/zooming
 * never forces `<VWorldMapView>` or its unrelated children to re-render.
 * Only subscribers (such as `<AdminBoundaryLayer>`) re-render when needed.
 */
export class VWorldNativeCameraStore {
  private snapshot: VWorldNativeCameraSnapshot;
  private listeners = new Set<() => void>();

  constructor(initialZoom: number) {
    this.snapshot = { zoom: initialZoom };
  }

  getSnapshot = (): VWorldNativeCameraSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  update(next: VWorldNativeCameraSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export interface VWorldNativeContextValue {
  apiKey: string;
  tileUrlTransform?: (url: string) => string;
  cameraStore: VWorldNativeCameraStore;
}

const DEFAULT_CAMERA_STORE = new VWorldNativeCameraStore(14);

export const VWorldNativeContext = createContext<VWorldNativeContextValue>({
  apiKey: '',
  cameraStore: DEFAULT_CAMERA_STORE,
});

export function useVWorldNativeContext(): VWorldNativeContextValue {
  return useContext(VWorldNativeContext);
}
