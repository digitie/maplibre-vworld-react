# maplibre-vworld-react

VWorld 지도 데이터를 **Web(React DOM)** 과 **React Native(Expo)** 양쪽에서 동일한 컴포넌트 모델로 표출하는 MapLibre 기반 모노레포다. 웹 라이브러리 [`maplibre-vworld-js`](https://github.com/digitie/maplibre-vworld-js)를 포팅하고 네이티브 플랫폼까지 지원 범위를 넓혔다.

## 패키지 구성

| 패키지 | 역할 | 기반 |
|--------|------|------|
| `vworld-map-core` | 공통 타입·카메라 모델·VWorld 타일/스타일 빌더·키 redaction (MapLibre 비의존 순수 TS) | TypeScript |
| `vworld-map-web` | 웹 어댑터 — 마커/레이어/팝업 등 전체 프리미티브 | `maplibre-gl` |
| `vworld-map-rn` | React Native 어댑터 | `@maplibre/maplibre-react-native` |
| `apps/web-example` | 웹 검증 앱 | Vite + React |
| `apps/expo-example` | 네이티브 검증 앱 | Expo Dev Client |

## 설치

이 라이브러리는 **npm에 발행하지 않는다(의도된 결정).** 외부 앱은 다음 두 경로로 소비한다.

### 1. 모노레포 워크스페이스 (개발 · 검증)

```bash
git clone https://github.com/digitie/maplibre-vworld-react.git
cd maplibre-vworld-react
npm install            # 전체 워크스페이스 설치 + 호이스팅
npx turbo run build    # 각 패키지 dist 생성
```

### 2. tarball pin (외부 Expo/RN 앱 — 예: Pinvi)

`vworld-map-rn`은 `vworld-map-core`에 의존한다. npm은 워크스페이스 심볼릭 링크를 tarball에 번들하지 못해(단일 self-contained tarball 불가) **두 패키지를 각각 tarball로 pin** 한다.

1. 본 저장소에서 빌드 후 각 패키지를 pack한다 (각 tarball은 `files: ["dist"]` + `prepack` 빌드로 `dist`를 포함한다):

   ```bash
   npx turbo run build
   (cd packages/vworld-map-core && npm pack)   # vworld-map-core-1.0.0.tgz
   (cd packages/vworld-map-rn && npm pack)      # vworld-map-rn-1.0.0.tgz
   ```

2. 두 tgz를 소비 앱이 접근 가능한 위치(사내 레지스트리 · 릴리스 에셋 · 로컬 경로)에 둔다.

3. 소비 앱 `package.json`에 **둘 다** pin한다:

   ```json
   {
     "dependencies": {
       "vworld-map-core": "https://example.com/vworld-map-core-1.0.0.tgz",
       "vworld-map-rn": "https://example.com/vworld-map-rn-1.0.0.tgz"
     }
   }
   ```

   `vworld-map-rn`의 `vworld-map-core: "^1.0.0"` 의존은 위에서 pin한 core tarball(1.0.0)로 해석된다.

> 모노레포 루트의 GitHub archive tarball(`/archive/<sha>.tar.gz`)은 단일 설치 패키지가 아니라 그대로는 설치되지 않는다. 위 tarball pin 또는 git submodule/vendoring을 사용한다.

## 사용법 — Web (`vworld-map-web`)

```tsx
import { VWorldMapView } from 'vworld-map-web';

export function Map() {
  return (
    <VWorldMapView
      apiKey={import.meta.env.VITE_VWORLD_API_KEY}  // 환경변수로 주입
      layerType="Base"                               // 'Base' | 'gray' | 'midnight' | 'Hybrid' | 'Satellite'
      center={[126.9780, 37.5665]}
      zoom={14}
    />
  );
}
```

웹은 마커(`Marker` / `PinMarker` / `MakiMarker` / `PriceMarker` / `PlaceMarker` / `WeatherMarker` …), 레이어(`ClusterLayer` / `RouteLine` / `PolygonArea` / `AdminBoundaryLayer`), `Popup`, `MapContextMenu`, `hybridOverlay`/`hybridOpacity` 독립 토글, 해외 위성영상 테마 빌더(`getVWorldOverseasSatelliteUrl`/`getVWorldOverseasSatelliteStyle`), zod 스키마, `useMap` 계열 hook 등 전체 프리미티브를 제공한다.

RN은 `VWorldMapView`(`hybridOverlay`/`hybridOpacity` 포함) 외에 `Marker` / `Popup` / `PlaceMarker` / `PriceMarker` / `WeatherMarker` / `RouteLine` / `PolygonArea` / `AdminBoundaryLayer` / `ClusterLayer`, 해외 위성영상 테마 빌더, 그리고 `redactVWorldUrl` / `isVWorldTileError` 헬퍼를 제공한다. 상세 사용법은 [docs/2026-12-19-vworld-extensions-guide.md](docs/2026-12-19-vworld-extensions-guide.md) 및 [SKILL.md](SKILL.md)를 참고한다.

### 바탕지도 장애 감지와 복구 (web 1.2.0)

`onBasemapStatus`를 지정하면 기본 스타일의 배경·위성·하이브리드 타일을 관찰한다.
지도와 마커는 유지된다. 안내는 지도를 가리지 않도록 같은 컨테이너의 형제 요소로 둔다.

```tsx
import { useState } from 'react';
import { VWorldMapView, type VWorldBasemapStatus } from 'vworld-map-web';

function MapPanel({ apiKey }: { apiKey: string }) {
  const [state, setState] = useState<VWorldBasemapStatus>();
  return (
    <div style={{ height: 400, position: 'relative' }}>
      <VWorldMapView apiKey={apiKey} onBasemapStatus={setState} />
      {state?.status === 'degraded' && (
        <div role="status" style={{ position: 'absolute', top: 8, left: 8 }}>
          바탕지도 서비스가 일시 중단되었습니다.
          <button type="button" onClick={state.retry}>다시 불러오기</button>
        </div>
      )}
    </div>
  );
}
```

- 장애는 `degraded`, 복구는 `ok`로 전이마다 한 번씩 알린다. `since`는 전이 시각(Unix 밀리초), `failures`는 해당 구간의 실패 수다. URL과 키는 전달하지 않는다.
- 감지기를 종료할 때는 장애 여부와 무관하게 `disposed`를 한 번 보낸다. 지도 제거, `layerType`·키·감지 기준 변경, `mapStyle` 지정, 콜백 제거가 해당한다. 콜백 참조만 바뀌면 감지기는 유지된다.
- `disposed`의 `since`는 종료 시각이고 `failures`는 0이다. `retry`는 감지기마다 고유하며 종료된 감지기의 함수는 동작하지 않는다. 보관한 장애와 같은 `retry`의 종료 이벤트를 받으면 안내와 닫기 상태를 지우고 복구 통계는 남기지 않는다.
- 연속 8회 실패(`basemapFailureThreshold`) 또는 최근 30초(`basemapFailureWindowMs`) 동안 6건 이상 중 80% 이상 실패하면 장애로 본다. 연속 3회 성공하거나 구간의 절반 이상이 성공하면 해제한다. 장애 전 성공은 복구에 쓰지 않고 해제 후 10초간 재진입을 막는다. 그동안 쌓인 실패는 10초가 끝날 때 화면 이동 없이도 다시 평가한다.
- 네트워크·이미지 디코딩 오류(공지 HTML 포함), 408·429·5xx를 센다. 401·403·404, 취소, 앱 소스, 직접 지정한 `mapStyle`은 제외한다. `unsupportedTileFallback`의 대체 이미지는 성공으로 세지 않는다.
- 감지 중 기본 WMTS 응답의 제공 영역 밖 XML은 실패에서 제외한다. 앱이 `transformRequest`로 다른 URL로 바꾼 요청의 응답 처리는 앱이 맡는다.
- 대체 타일 경로의 `vworld-tile-error` 전역 이벤트에는 `mapId`, HTTP `status`(있는 경우), 고정 `reason`만 보낸다. 해당 `onError`의 `error`에는 고정 메시지와 상태 코드만 제공한다. 기존 URL로 타일별 장애를 계산하는 경우 `onBasemapStatus`로 전환한다.
- `retry()`는 장애 중 해당 지도의 바탕지도만 갱신한다. 10초부터 최대 5분까지 대기 간격을 두 배씩 늘려 자동 재시도한다. 숨은 탭에서는 집계와 재시도를 멈춘다.
- `vworld-map-core`·`vworld-map-web`·`vworld-map-rn`의 버전을 1.2.0으로 맞춘다. RN에 장애 콜백은 추가하지 않았다.
- 행정구역 URL 빌더는 비어 있지 않은 `codes`에서 유효한 코드가 하나도 남지 않으면 예외를 낸다. 빈 목록과 생략은 코드 필터를 쓰지 않는다.

### 지도를 표시할 수 없을 때 — `errorFallback` (web 1.1.0)

라이브러리는 실패를 작은 고정 코드 집합으로 분류만 하고, 문구·디자인은 소비자(예: kor-travel-common 공통 오버레이)가 맡는다.

```tsx
import { VWorldMapView, isRetryableMapError } from 'vworld-map-web';

<VWorldMapView
  apiKey={key}
  loadTimeoutMs={15000}                 // 선택. errorFallback이 있을 때만 쓴다
  errorFallback={({ code, error, retry, retryable }) => (
    <MapUnavailable code={code} onRetry={retryable ? retry : undefined} />
  )}
/>
```

| `VWorldMapErrorCode` | 뜻 | `isRetryableMapError` |
|---|---|---|
| `missing-api-key` | `apiKey`가 비었고 `mapStyle`도 없다. 지도를 만들지 않는다. 키를 주면 저절로 선다(`lazy` 포함) | `false` |
| `webgl-unsupported` | WebGL2 context를 못 만든다(사전 확인 또는 MapLibre GPU 초기화 오류) | `false` |
| `map-init-error` | 그 밖의 MapLibre 생성자 예외 | `true` |
| `style-load-failed` | 첫 `load` 전 스타일 적재 실패(fetch·검증·`transformRequest` 예외). sprite·glyph·source·tile 오류는 해당 없음 | `true` |
| `load-timeout` | 생성 뒤 **보이는 시간** `loadTimeoutMs` 안에 스타일(`style.load`)이 오지 않았다. 숨은 탭 시간은 세지 않고, 스타일 뒤 타일이 느린 것은 시간 초과가 아니다 | `true` |

- `errorFallback`은 지도·자식·`loadingSkeleton` 대신 그려지며, 지도 컨테이너의 `className`/`style`과 `data-vworld-map-error="<code>"`를 가진 `<div>`에 싸인다(같은 상자 차지). 옛 `fallback`은 감싸지 않는다.
- `retry()`는 이미 제거된(`map.remove()`·리스너·타이머 해제) 실패 지도 대신 새 지도를 만든다. `retryable`이 `false`면 no-op이고, 그 retry를 받은 실패가 더는 현재 실패가 아니면(회복·다른 실패) 역시 no-op이다. 실패 중 `apiKey`/`layerType`/`mapStyle`가 바뀌어도 새로 시도한다.
- **`errorFallback`을 주지 않으면(`undefined`·`null`) 동작은 1.0.x와 같다**(WebGL 사전 확인·스타일 실패·시간 초과 분류 없음, 옛 `fallback`의 두 사유만). 주면 옛 `fallback`은 무시된다. `fallback`·`VWorldMapFallbackInfo`·`VWorldMapFallbackReason`은 `@deprecated`.
- 코드는 minor에서 늘 수 있다 — `switch (code)`에는 `default` 분기(예: `retryable`로 고른 일반 문구)를 둔다. `data-vworld-map-error` 값을 읽을 때는 `isVWorldMapErrorCode`로 좁힌다.
- `onError`는 대체 타일 경로의 오류와 MapLibre `error` 이벤트를 받는다(분류 여부와 무관하게 먼저 불린다). `webgl-unsupported`·`map-init-error`·`load-timeout`은 `onError`로 오지 않으니 기록이 필요하면 `errorFallback`이 그리는 컴포넌트의 effect에서 남긴다(render 중 부수효과 금지). 만료·잘못된 키의 401/403 **타일** 오류는 분류하지 않는다 — `onError` + `isVWorldTileError`로 본다.
- 접근성은 소비자 몫이다: 라이브러리는 문구·ARIA·포커스를 넣지 않는다. 삽입과 동시에 읽히려면 `role="alert"`를 쓰거나, 지도 밖에 항상 있는 live region에 알린다. `retry()`하면 재시도 버튼이 사라지므로 포커스를 옮길 곳(지도 밖 요소, `onLoad`)을 정한다.
- `loadTimeoutMs`는 지도를 만들 때 한 번 읽는다(값을 바꿔도 도는 시계는 다시 시작하지 않는다). 숨은 탭에서 돌아오면 남은 시간이 1초(또는 `loadTimeoutMs`)보다 짧아도 그만큼은 준다. `retry`는 같은 실패 동안 정체성이 안정적이다.
- WebGL2 사전 확인(`isWebGL2Supported(doc?)`, 별도 export)은 effect 안에서 컨테이너의 `ownerDocument`로 돈다(SSR 안전, 탐침 context 즉시 해제). jsdom처럼 `canvas.getContext`가 없는 시험 환경에서 `errorFallback`을 쓰면 `webgl-unsupported`가 되니 `HTMLCanvasElement.prototype.getContext`를 대역으로 바꾼다.
- React Server Component에서는 함수형 `errorFallback`을 넘길 수 없다 — 지도를 감싼 client component에서 넘기거나 노드를 넘긴다.
- 코드 타입·`isRetryableMapError`·`isVWorldMapErrorCode`·`VWORLD_MAP_ERROR_CODES`는 `vworld-map-core`가 정본이고 web·rn이 다시 내보낸다. RN 뷰는 `errorFallback`을 그리지 않는다(네이티브라 WebGL 확인이 없고, 적재 실패는 기존 `onError({ message: 'map-load-failed' })`) — 코드는 공용 문구표를 위해서만 제공한다.

## 사용법 — React Native (`vworld-map-rn`)

```tsx
import { useRef } from 'react';
import { VWorldMapView, type VWorldMapHandle } from 'vworld-map-rn';

export function Map() {
  const mapRef = useRef<VWorldMapHandle>(null);
  return (
    <VWorldMapView
      ref={mapRef}
      apiKey={process.env.EXPO_PUBLIC_VWORLD_API_KEY ?? ''}
      mapType="base"                                 // 'base' | 'satellite' | 'hybrid' | 'gray' | 'midnight'
      initialCenter={[126.9780, 37.5665]}
      initialZoom={14}
      minZoom={6}
      markers={[{ id: '1', coordinate: [126.978, 37.5665], title: '서울시청' }]}
      onCameraChanged={(cam) => console.log(cam.zoom)}
      onError={(e) => console.warn(e.message)}
    />
  );
}

// 프로그래매틱 카메라 제어 (imperative handle)
mapRef.current?.flyTo({ center: [127.02, 37.53], zoom: 15 });
mapRef.current?.fitBounds({ sw: [126.7, 37.4], ne: [127.2, 37.7] });
```

RN은 `VWorldMapView` 외에 `Marker` / `Popup` / `PlaceMarker` / `PriceMarker` / `WeatherMarker` / `RouteLine` / `PolygonArea` / `ClusterLayer`, 그리고 `redactVWorldUrl` / `isVWorldTileError` 헬퍼를 제공한다.

### 네이티브 빌드 요건

- **Expo Dev Client 필수** — `@maplibre/maplibre-react-native`는 config plugin 기반 네이티브 모듈이라 **Expo Go에서 동작하지 않는다**. `expo-dev-client` + EAS Build로 개발 빌드를 만든다.
- **React Native New Architecture** 적용.
- **Android `minSdkVersion` 23 이상**.

### 지원 환경

| 항목 | 지원 범위 |
|------|-----------|
| Expo SDK | **54 이상** (maplibre-react-native v11 요건). SDK 53 이하는 미지원. |
| React Native | 0.80 이상 |
| `@maplibre/maplibre-react-native` | v11 (`^11.0.0`) |
| React | 19.1 이상 |

`expo`는 optional peer로 선언되어 있어 bare React Native에서도 사용할 수 있다.

## VWorld API 키 정책

- **키를 소스에 하드코딩하지 않는다.** 항상 환경변수/앱 설정으로 주입한다 (웹 `VITE_VWORLD_API_KEY`, Expo `EXPO_PUBLIC_VWORLD_API_KEY` 또는 EAS Secret).
- 키를 클라이언트 번들에 두면 안 되는 경우(서버 발행 토큰/타일 프록시), RN은 `tileUrlTransform(url) => url` prop으로 타일 요청을 자체 프록시로 재작성한다. 빈/placeholder `apiKey`를 넘기고 실제 토큰은 프록시에서 주입한다.
- 로그에 URL을 남길 때는 `redactVWorldUrl`로 키 세그먼트를 `***` 처리한다.

각 예제 앱에는 `.env.example`이 있다. `.env.local`에 키를 넣고 사용하며, 실제 키 파일은 커밋하지 않는다.

## 개발

루트에서 Turborepo 태스크로 실행한다.

```bash
npm run build       # 전체 패키지 빌드
npm run typecheck   # 타입 체크
npm run lint        # ESLint
npm run e2e         # web-example Playwright e2e (^build 선행)
```

## 라이선스

GPL-3.0 — `LICENSE` 참고.
