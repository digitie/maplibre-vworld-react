// SPDX-License-Identifier: GPL-3.0-only
// node --test 전용: maplibre-gl을 가짜 모듈로, CSS import를 빈 모듈로 바꾼다(브라우저·WebGL 없이 컴포넌트 수명 시험).
import { register } from 'node:module';

register('./hooks.mjs', import.meta.url);
