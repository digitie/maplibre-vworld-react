// SPDX-License-Identifier: GPL-3.0-only
// 시험용 maplibre-gl 대역. 생성·제거·리스너 수를 기록해 누수를 검사한다.
export const instances = [];
export const behaviour = { throwOnConstruct: null };

export function reset() {
  instances.length = 0;
  behaviour.throwOnConstruct = null;
}

export class Map {
  constructor(options) {
    if (behaviour.throwOnConstruct) throw behaviour.throwOnConstruct();
    this.options = options;
    this.listeners = new globalThis.Map();
    this.removed = false;
    this.styleLoaded = false;
    instances.push(this);
  }
  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return this;
  }
  off(type, fn) {
    this.listeners.get(type)?.delete(fn);
    return this;
  }
  listenerCount() {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }
  fire(type, event = {}) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type, target: this, ...event });
  }
  /** 스타일 적재 완료 후 load를 낸다(MapLibre 순서). */
  finishLoad() {
    if (!this.styleLoaded) this.finishStyle();
    this.fire('load');
  }
  /** 스타일만 적재(타일은 아직): style.load만 낸다. */
  finishStyle() {
    this.styleLoaded = true;
    this.fire('style.load');
  }
  getStyle() { return this.styleLoaded ? { version: 8, sources: {}, layers: [] } : undefined; }
  getZoom() { return this.options.zoom ?? 0; }
  remove() { this.removed = true; }
  resize() {}
  isMoving() { return false; }
  jumpTo() {}
  easeTo() {}
  flyTo() {}
  fitBounds() {}
  setMinZoom() {}
  setMaxZoom() {}
  setMaxBounds() {}
  setStyle() {}
  setTransformRequest() {}
  addControl() {}
  removeControl() {}
}

class Control {}
export class NavigationControl extends Control {}
export class GeolocateControl extends Control {}
export class ScaleControl extends Control {}
export const protocols = new globalThis.Map();
export function addProtocol(name, handler) { protocols.set(name, handler); }
export function removeProtocol() {}
