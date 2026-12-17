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

웹은 마커(`Marker` / `PinMarker` / `MakiMarker` / `PriceMarker` / `PlaceMarker` / `WeatherMarker` …), 레이어(`ClusterLayer` / `RouteLine` / `PolygonArea`), `Popup`, `MapContextMenu`, zod 스키마, `useMap` 계열 hook 등 전체 프리미티브를 제공한다.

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
| `missing-api-key` | `apiKey`가 비었고 `mapStyle`도 없다. 지도를 만들지 않는다. 키를 주면 저절로 선다 | `false`(`retry()`는 no-op) |
| `webgl-unsupported` | WebGL2 context를 못 만든다(사전 확인 또는 MapLibre GPU 초기화 오류) | `false` |
| `map-init-error` | 그 밖의 MapLibre 생성자 예외 | `true` |
| `style-load-failed` | 첫 `load` 전 스타일 적재 실패(fetch·검증). source/tile 오류는 해당 없음 | `true` |
| `load-timeout` | `loadTimeoutMs` 안에 `load`가 없었다 | `true` |

- `errorFallback`은 지도·자식·`loadingSkeleton` 대신 그려지며, 지도 컨테이너의 `className`/`style`과 `data-vworld-map-error="<code>"`를 가진 `<div>`에 싸인다(같은 상자 차지). ARIA role·문구는 넣지 않는다.
- `retry()`는 실패한 지도를 이미 제거(`map.remove()`·리스너·타이머 해제)한 상태에서 새 지도를 만든다. 회복 뒤 묵은 `retry()`는 아무것도 하지 않는다. `apiKey`/`layerType`/`mapStyle`가 바뀌어도 다시 시도한다.
- **`errorFallback`을 주지 않으면 동작은 1.0.x와 같다**(WebGL 사전 확인·스타일 실패·시간 초과 분류 없음, 옛 `fallback`의 두 사유만). 주면 옛 `fallback`은 무시된다.
- WebGL2 사전 확인(`isWebGL2Supported()`, 별도 export)은 effect 안에서만 돈다(SSR 안전). jsdom처럼 `canvas.getContext`가 없는 시험 환경에서 `errorFallback`을 쓰면 `webgl-unsupported`가 되니 `HTMLCanvasElement.prototype.getContext`를 대역으로 바꾼다.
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
