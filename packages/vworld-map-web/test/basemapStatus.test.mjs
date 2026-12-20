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
  for (let i = 0; i < 5; i++) assert.equal(sample(false, 10003), undefined);
  assert.equal(sample(false, 10003).status, 'degraded');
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
