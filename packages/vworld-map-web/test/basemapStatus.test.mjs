// SPDX-License-Identifier: GPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBasemapDetector } from 'vworld-map-core';

test('비율과 최소 표본, 연속 성공, 중복 억제, 복구 뒤 10초 대기', () => {
  const sample = createBasemapDetector();
  for (const ok of [false, false, true, false, false]) assert.equal(sample(ok, 0), undefined);
  assert.deepEqual(sample(false, 1), { status: 'degraded', since: 1, failures: 5 });
  for (const ok of [false, true, true]) assert.equal(sample(ok, 2), undefined);
  assert.equal(sample(true, 3).status, 'ok');
  for (let i = 0; i < 10; i++) assert.equal(sample(false, 10002), undefined);
  assert.equal(sample(undefined, 10003).status, 'degraded');
});

test('연속 실패는 비율과 독립적이며 창 밖 표본은 복구 비율에서 제외한다', () => {
  const sample = createBasemapDetector({ basemapFailureWindowMs: 100 });
  for (let i = 0; i < 8; i++) sample(true, 0);
  for (let i = 0; i < 7; i++) assert.equal(sample(false, 1), undefined);
  assert.equal(sample(false, 1).status, 'degraded');
  assert.equal(sample(false, 101), undefined);
  assert.equal(sample(true, 102).status, 'ok');
});

test('장애 전 성공 표본이 복구로 집계되지 않는다', () => {
  const sample = createBasemapDetector();
  for (let i = 0; i < 30; i++) sample(true, 0);
  for (let i = 0; i < 7; i++) sample(false, 1);
  assert.equal(sample(false, 1).status, 'degraded');
  assert.equal(sample(true, 2), undefined);
  assert.equal(sample(true, 3), undefined);
  assert.equal(sample(true, 4).status, 'ok');
});

test('숨은 탭, 앱 소스, 대체 이미지, 취소와 404는 제외하고 활성 지도만 재시도한다', async (t) => {
  const { Map: FakeMap } = await import('maplibre-gl');
  const { monitorBasemap, protocolMonitors } = await import('../dist/basemapMonitor.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const warn = t.mock.method(console, 'warn', () => {});
  const doc = Object.assign(new EventTarget(), { hidden: true });
  const map = new FakeMap({});
  const retries = [];
  const events = [];
  const tile = {
    tile: { state: 'loaded' },
    sourceId: 'vworld-base',
    source: { type: 'raster', tiles: ['https://api.vworld.kr/req/wmts/1.0.0/sample/Base/{z}/{y}/{x}.png'] },
  };
  map.getSource = (id) => id === tile.sourceId ? tile.source : undefined;
  map.refreshTiles = (id) => retries.push(id);
  const dispose = monitorBasemap(map, 'one', doc, { basemapFailureThreshold: 2 }, (e) => events.push(e));
  const fail = (status, extra) => map.fire('error', { ...tile, error: { status }, ...extra });
  fail(500);
  fail(500);
  doc.hidden = false;
  fail(500, { sourceId: 'vworld-overlay' });
  fail(500, { source: { tiles: ['https://example.com'] } });
  fail(500, { tile: { aborted: true } });
  for (const status of [401, 403, 404, 408]) fail(status);
  assert.equal(events.length, 0);
  fail(429);
  assert.equal(events[0].status, 'degraded');
  assert.equal(events[0].failures, 2);
  const protocol = { ...tile, source: { tiles: [tile.source.tiles[0].replace('https:', 'vworld:')] } };
  for (let i = 0; i < 4; i++) map.fire('sourcedata', protocol);
  assert.equal(events.length, 1);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  events[0].retry();
  t.mock.timers.tick(300_000);
  assert.deepEqual(retries, []);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(10_000);
  events[0].retry();
  assert.deepEqual(retries, ['vworld-base', 'vworld-base']);
  map.fire('sourcedata', tile);
  map.fire('sourcedata', tile);
  assert.equal(events[1].status, 'ok');
  assert.equal(warn.mock.callCount(), 2);
  events[0].retry();
  t.mock.timers.tick(300_000);
  assert.equal(retries.length, 2);
  dispose();
  assert.equal(map.listenerCount(), 0);
  assert.equal(protocolMonitors.has('one'), false);
});

test('재진입 대기 중 새 장애는 정지 화면에서도 재평가하며 성공·숨김·종료를 반영한다', async (t) => {
  const { Map: FakeMap } = await import('maplibre-gl');
  const { monitorBasemap, protocolMonitors } = await import('../dist/basemapMonitor.js');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1 });
  t.mock.method(console, 'warn', () => {});
  for (const mode of ['stationary', 'healthy', 'hidden', 'dispose']) {
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const map = new FakeMap({});
    const events = [];
    const dispose = monitorBasemap(map, mode, doc, {}, (event) => events.push(event.status));
    const sample = protocolMonitors.get(mode);
    const burst = (ok, n) => { for (let i = 0; i < n; i++) sample(ok); };
    burst(false, 6);
    t.mock.timers.tick(1);
    burst(true, 3);
    t.mock.timers.tick(1);
    burst(false, 9);
    if (mode === 'healthy') burst(true, 3);
    if (mode === 'hidden') {
      doc.hidden = true;
      doc.dispatchEvent(new Event('visibilitychange'));
    }
    t.mock.timers.tick(9998);
    assert.deepEqual(events, ['degraded', 'ok']);
    if (mode === 'dispose') dispose();
    t.mock.timers.tick(1);
    if (mode === 'hidden') {
      assert.equal(events.length, 2);
      doc.hidden = false;
      doc.dispatchEvent(new Event('visibilitychange'));
      t.mock.timers.tick(1);
    }
    if (mode === 'healthy') assert.equal(events.length, 2);
    else assert.equal(events[2], mode === 'dispose' ? 'disposed' : 'degraded');
    dispose();
    assert.equal(events.filter((e) => e === 'disposed').length, 1);
  }
});
