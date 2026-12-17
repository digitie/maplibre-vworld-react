// SPDX-License-Identifier: GPL-3.0-only
// errorFallback·retry·loadTimeoutMs 수명 시험(빌드 산출물 dist, maplibre-gl은 test/support의 대역).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer from 'react-test-renderer';
import { instances, behaviour, reset } from 'maplibre-gl';
import { VWorldMapView } from '../dist/VWorldMapView.web.js';
import {
  isRetryableMapError,
  isVWorldMapErrorCode,
  VWORLD_MAP_ERROR_CODES,
  isWebGL2Supported,
} from '../dist/index.js';
import { classifyMapInitError, isStyleLoadFailure } from '../dist/mapErrorState.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, create } = TestRenderer;
const h = React.createElement;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nodeMock = { createNodeMock: () => ({}) };

let renderer;
let savedDocument;
let consoleError;
beforeEach(() => {
  reset();
  savedDocument = globalThis.document;
  // react-test-renderer 19는 폐기 예고를 console.error로 낸다. 그 한 줄만 거른다.
  consoleError = console.error;
  console.error = (...args) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  };
});
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  renderer = undefined;
  if (savedDocument === undefined) delete globalThis.document;
  else globalThis.document = savedDocument;
  console.error = consoleError;
});

async function render(props) {
  await act(async () => {
    renderer = create(h(VWorldMapView, props), nodeMock);
  });
  return renderer;
}
async function rerender(props) {
  await act(async () => renderer.update(h(VWorldMapView, props)));
}
function stubNoWebGL() {
  globalThis.document = { createElement: () => ({ getContext: () => null }) };
}
function errorBox() {
  return renderer.root.findAll((n) => n.type === 'div' && n.props['data-vworld-map-error'] !== undefined);
}
function texts() {
  return JSON.stringify(renderer.toJSON());
}

/** errorFallback render prop that records every state it was called with. */
function recorder() {
  const calls = [];
  const fn = (state) => {
    calls.push(state);
    return h('p', { 'data-code': state.code }, `unavailable:${state.code}`);
  };
  return { fn, calls, last: () => calls.at(-1) };
}

test('core 코드 집합과 재시도 판정', () => {
  assert.deepEqual([...VWORLD_MAP_ERROR_CODES], [
    'missing-api-key', 'webgl-unsupported', 'map-init-error', 'style-load-failed', 'load-timeout',
  ]);
  assert.equal(isRetryableMapError('missing-api-key'), false);
  assert.equal(isRetryableMapError('webgl-unsupported'), false);
  assert.equal(isRetryableMapError('map-init-error'), true);
  assert.equal(isRetryableMapError('style-load-failed'), true);
  assert.equal(isRetryableMapError('load-timeout'), true);
  assert.equal(isVWorldMapErrorCode('load-timeout'), true);
  assert.equal(isVWorldMapErrorCode('nope'), false);
});

test('isWebGL2Supported: 탐침 context를 바로 놓고, 없거나 예외면 false, document 없으면(SSR) true', () => {
  let lost = 0;
  const gl = { getExtension: (name) => (name === 'WEBGL_lose_context' ? { loseContext: () => { lost += 1; } } : null) };
  assert.equal(isWebGL2Supported({ createElement: () => ({ getContext: (t) => (t === 'webgl2' ? gl : null) }) }), true);
  assert.equal(lost, 1);
  assert.equal(isWebGL2Supported({ createElement: () => ({ getContext: () => null }) }), false);
  assert.equal(isWebGL2Supported({ createElement: () => ({ getContext: () => { throw new Error('x'); } }) }), false);
  delete globalThis.document;
  assert.equal(isWebGL2Supported(), true);
});

test('분류 보조: GPU 초기화 오류와 스타일 실패 판정', () => {
  const gpu = Object.assign(new Error('WebGL2 is required'), { name: 'GPUInitializationError' });
  assert.equal(classifyMapInitError(gpu), 'webgl-unsupported');
  assert.equal(classifyMapInitError(new Error('Failed to initialize WebGL')), 'webgl-unsupported');
  assert.equal(classifyMapInitError(new Error('container not found')), 'map-init-error');
  assert.equal(classifyMapInitError('string'), 'map-init-error');
  const unloaded = { getStyle: () => undefined };
  const loaded = { getStyle: () => ({ version: 8 }) };
  assert.equal(isStyleLoadFailure({ error: new Error('404') }, unloaded), true);
  assert.equal(isStyleLoadFailure({ error: new Error('404'), sourceId: 'vworld' }, unloaded), false);
  assert.equal(isStyleLoadFailure({ error: new Error('sprite') }, loaded), false);
});

test('props 생략 시 옛 동작: 키 없음은 아무것도 그리지 않고 지도도 만들지 않는다', async () => {
  await render({ apiKey: '  ' });
  assert.equal(renderer.toJSON(), null);
  assert.equal(instances.length, 0);
});

test('옛 fallback은 두 사유 그대로(errorFallback 없음)', async () => {
  const reasons = [];
  await render({ apiKey: '', fallback: (info) => { reasons.push(info.reason); return h('i', null, 'legacy'); } });
  assert.deepEqual(reasons, ['missing-api-key']);
  await act(async () => renderer.unmount());
  renderer = undefined;

  behaviour.throwOnConstruct = () => Object.assign(new Error('WebGL2 is required'), { name: 'GPUInitializationError' });
  const infos = [];
  await render({ apiKey: 'KEY', fallback: (info) => { infos.push(info); return h('i', null, 'legacy'); } });
  assert.equal(infos.at(-1).reason, 'map-init-error');
  assert.ok(infos.at(-1).error instanceof Error);
});

test('missing-api-key: errorFallback가 같은 상자에 그려지고 retry는 no-op', async () => {
  const rec = recorder();
  await render({ apiKey: '', errorFallback: rec.fn, className: 'map', style: { height: 300 } });
  const [box] = errorBox();
  assert.equal(box.props['data-vworld-map-error'], 'missing-api-key');
  assert.equal(box.props.className, 'map');
  assert.deepEqual(box.props.style, { height: 300 });
  assert.equal(rec.last().retryable, false);
  await act(async () => rec.last().retry());
  assert.equal(instances.length, 0);
  assert.match(texts(), /unavailable:missing-api-key/);
  // 키를 주면 저절로 지도가 선다.
  await rerender({ apiKey: 'KEY', errorFallback: rec.fn });
  assert.equal(errorBox().length, 0);
  assert.equal(instances.length, 1);
});

test('errorFallback은 ReactNode도 받는다', async () => {
  await render({ apiKey: '', errorFallback: h('b', null, 'static') });
  assert.match(texts(), /static/);
  assert.equal(errorBox()[0].props['data-vworld-map-error'], 'missing-api-key');
});

test('webgl-unsupported: 사전 확인에서 걸러 MapLibre를 만들지 않는다', async () => {
  stubNoWebGL();
  const rec = recorder();
  await render({ apiKey: 'KEY', errorFallback: rec.fn });
  assert.equal(rec.last().code, 'webgl-unsupported');
  assert.equal(rec.last().retryable, false);
  assert.equal(instances.length, 0);
});

test('webgl 사전 확인은 errorFallback이 있을 때만(옛 소비자 jsdom 대역 보호)', async () => {
  stubNoWebGL();
  await render({ apiKey: 'KEY' });
  assert.equal(instances.length, 1);
});

test('생성자의 GPU 오류는 webgl-unsupported, 그 밖은 map-init-error', async () => {
  behaviour.throwOnConstruct = () => Object.assign(new Error('WebGL2 is required'), { name: 'GPUInitializationError' });
  const rec = recorder();
  await render({ apiKey: 'KEY', errorFallback: rec.fn });
  assert.equal(rec.last().code, 'webgl-unsupported');
  await act(async () => renderer.unmount());
  renderer = undefined;

  const boom = new Error('boom');
  behaviour.throwOnConstruct = () => boom;
  const rec2 = recorder();
  await render({ apiKey: 'KEY', errorFallback: rec2.fn });
  assert.equal(rec2.last().code, 'map-init-error');
  assert.equal(rec2.last().error, boom);
  assert.equal(rec2.last().retryable, true);
});

test('map-init-error 뒤 retry는 지도를 새로 만들고 load 뒤 자식을 보인다', async () => {
  behaviour.throwOnConstruct = () => new Error('transient');
  const rec = recorder();
  const props = {
    apiKey: 'KEY',
    errorFallback: rec.fn,
    loadingSkeleton: h('span', null, 'skeleton'),
    children: h('em', null, 'child'),
  };
  await render(props);
  assert.equal(rec.last().code, 'map-init-error');
  behaviour.throwOnConstruct = null;
  await act(async () => rec.last().retry());
  assert.equal(errorBox().length, 0);
  assert.equal(instances.length, 1);
  assert.match(texts(), /skeleton/);
  await act(async () => instances[0].finishLoad());
  assert.match(texts(), /child/);
  assert.doesNotMatch(texts(), /skeleton/);
});

test('style-load-failed: load 전 스타일 오류는 지도를 걷어내고 onError도 그대로 부른다', async () => {
  const rec = recorder();
  const seen = [];
  await render({ apiKey: 'KEY', errorFallback: rec.fn, onError: (e) => seen.push(e) });
  const map = instances[0];
  const styleError = new Error('Failed to fetch style');
  await act(async () => map.fire('error', { error: styleError }));
  assert.equal(seen.length, 1);
  assert.equal(rec.last().code, 'style-load-failed');
  assert.equal(rec.last().error, styleError);
  assert.equal(map.removed, true);
  assert.equal(map.listenerCount(), 0);

  await act(async () => rec.last().retry());
  assert.equal(instances.length, 2);
  assert.equal(errorBox().length, 0);
  await act(async () => instances[1].finishLoad());
  assert.equal(instances[1].removed, false);
});

test('source/tile 오류와 load 뒤 오류는 fallback으로 바꾸지 않는다', async () => {
  const rec = recorder();
  await render({ apiKey: 'KEY', errorFallback: rec.fn, onError: () => {} });
  const map = instances[0];
  await act(async () => map.fire('error', { error: new Error('tile'), sourceId: 'vworld-base' }));
  assert.equal(rec.calls.length, 0);
  await act(async () => map.finishLoad());
  await act(async () => map.fire('error', { error: new Error('later') }));
  assert.equal(rec.calls.length, 0);
  assert.equal(map.removed, false);
});

test('errorFallback 없이 스타일 오류는 옛 동작(지도 유지, onError만)', async () => {
  const seen = [];
  await render({ apiKey: 'KEY', onError: (e) => seen.push(e), loadTimeoutMs: 5 });
  await act(async () => instances[0].fire('error', { error: new Error('style') }));
  await act(async () => sleep(20));
  assert.equal(seen.length, 1);
  assert.equal(instances[0].removed, false);
  assert.notEqual(renderer.toJSON(), null);
});

test('load-timeout: 기한 안에 load가 없으면 걷어내고, retry로 새로 만든다', async () => {
  const rec = recorder();
  await render({ apiKey: 'KEY', errorFallback: rec.fn, loadTimeoutMs: 15 });
  const first = instances[0];
  await act(async () => sleep(40));
  assert.equal(rec.last().code, 'load-timeout');
  assert.ok(rec.last().error instanceof Error);
  assert.equal(first.removed, true);
  assert.equal(first.listenerCount(), 0);

  await act(async () => rec.last().retry());
  assert.equal(instances.length, 2);
  await act(async () => instances[1].finishLoad());
  await act(async () => sleep(40));
  assert.equal(errorBox().length, 0);
  assert.equal(instances[1].removed, false);
  // 회복 뒤 묵은 retry는 건강한 지도를 다시 만들지 않는다.
  await act(async () => rec.calls[0].retry());
  assert.equal(instances.length, 2);
});

test('제때 load하면 시한이 풀린다; unmount도 타이머와 지도를 정리한다', async () => {
  const rec = recorder();
  await render({ apiKey: 'KEY', errorFallback: rec.fn, loadTimeoutMs: 15 });
  await act(async () => instances[0].finishLoad());
  await act(async () => sleep(40));
  assert.equal(rec.calls.length, 0);
  await act(async () => renderer.unmount());
  renderer = undefined;
  assert.equal(instances[0].removed, true);
  assert.equal(instances[0].listenerCount(), 0);

  await render({ apiKey: 'KEY', errorFallback: rec.fn, loadTimeoutMs: 15 });
  await act(async () => renderer.unmount());
  renderer = undefined;
  await sleep(40);
  assert.equal(rec.calls.length, 0);
});

test('loadingSkeleton은 errorFallback 유무와 무관하게 load 전까지 보인다', async () => {
  await render({ apiKey: 'KEY', loadingSkeleton: h('span', null, 'skeleton'), children: h('em', null, 'child') });
  assert.match(texts(), /skeleton/);
  await act(async () => instances[0].finishLoad());
  assert.match(texts(), /child/);
});
