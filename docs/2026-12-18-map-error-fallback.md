# 2026-12-18 — 지도 표시 불가 상태 `errorFallback`(web·core·rn 1.1.0)

## 배경

kor-travel-common이 "지도를 표시할 수 없음" 오버레이(한국어 문구·디자인 토큰)를 한 벌로 공유하려면, 엔진이 실패 원인을
안정된 코드로 알려 주고 재시도 수단을 줘야 한다. 1.0.x에는 `fallback`(사유 `missing-api-key`·`map-init-error` 두 개)만 있었고,
스타일 적재 실패·무한 로딩은 지도가 빈 채로 남았다. 라이브러리는 디자인·문구 중립을 유지한다.

## 추가(Added)

- core: `VWorldMapErrorCode` = `missing-api-key` | `webgl-unsupported` | `map-init-error` | `style-load-failed` | `load-timeout`,
  `VWorldMapErrorState { code, error?, retryable, retry }`, `isRetryableMapError(code)`, `isVWorldMapErrorCode(value)`,
  `VWORLD_MAP_ERROR_CODES`. 코드는 minor에서만 추가하고 이름은 바꾸지 않는다.
- web `VWorldMapView`: `errorFallback?: ReactNode | (state) => ReactNode`, `loadTimeoutMs?: number`. `isWebGL2Supported()` export.
  web·rn은 core의 코드·보조를 다시 내보낸다.

## 동작

- `errorFallback`이 있을 때만 새 분류가 켜진다: 생성 전 WebGL2 사전 확인(탐침 context는 `WEBGL_lose_context`로 즉시 해제),
  생성자 `GPUInitializationError`→`webgl-unsupported`, 첫 `load` 전 `sourceId` 없는 `error`이면서 `map.getStyle()`이 아직
  `undefined`(MapLibre는 적재 완료 뒤에만 스타일을 직렬화)→`style-load-failed`, 보이는 시간 `loadTimeoutMs` 안에 `style.load`가
  없으면→`load-timeout`(숨은 탭은 시계 정지 — rAF가 멈춰 MapLibre가 진행하지 않으므로; 스타일 뒤 느린 타일은 시간 초과 아님).
- 실패를 기록하면 `shouldMountMap`이 꺼져 기존 mount effect의 cleanup이 지도·리스너·ResizeObserver·rAF·시한 타이머를
  모두 정리한다. `retry()`는 실패 상태를 지우고 시도 번호를 올려 mount effect가 새 지도를 만든다(실패 기록과 prop 변경이 한
  배치에 겹쳐 `shouldMountMap`이 뒤집히지 않아도 재생성). 재시도 불가 코드와 묵은(다른 실패의) retry는 no-op. 실패 뒤 도착한
  `load`는 무시한다(`onLoad`·자식 없음). `onError`는 그대로 먼저 불린다. `errorFallback={null}`은 꺼짐과 같다.
- 적대 리뷰 2인(수명·호환 / API·a11y·SSR) 지적을 반영: 숨은 탭 시간 초과, 실패 뒤 `load`, 같은 배치 prop 변경 고착,
  `lazy`에서 키가 늦게 와도 관찰 재개, 묵은 retry, `ownerDocument` WebGL 확인, `@deprecated` 표기, a11y·RSC·`default` 분기 문서.
- `errorFallback`이 없으면 1.0.x와 같다(옛 `fallback` 두 사유 그대로, `VWorldMapFallbackReason` 유니언 동결).
  WebGL 사전 확인을 옵트인으로 둔 이유: jsdom에서 maplibre-gl을 대역으로 쓰는 기존 소비자 시험이 깨지지 않게.
- RN: 코드·보조 재수출만. 네이티브 뷰는 `errorFallback`을 그리지 않는다(해당 없음 — WebGL 확인 없음, 실패는 기존 `onError`).

## 시험

`packages/vworld-map-web/test/errorFallback.test.mjs`(node --test, dist 대상). `test/support/`의 loader가 `maplibre-gl`을
생성·제거·리스너 수를 기록하는 대역으로, CSS import를 빈 모듈로 바꾼다. react-test-renderer(19.2.3, RN이 이미 쓰는 lockfile 판)로
그린다. 각 코드 경로, retry 재생성·이전 인스턴스 `remove()`·리스너 0, 묵은 retry no-op, 시한 해제, unmount 정리,
props 생략 시 옛 동작, `loadingSkeleton`을 확인한다.

## 버전·배포

`vworld-map-core` 1.0.1→1.1.0, `vworld-map-web` 1.0.4→1.1.0, `vworld-map-rn` 1.0.2→1.1.0(core 고정 핀 때문에 함께).
npm에 게시하지 않는다. 소비자는 main 머지 HEAD의 Marker CI artifact `marker-ci-<sha>`의 tarball을 vendor한다.
