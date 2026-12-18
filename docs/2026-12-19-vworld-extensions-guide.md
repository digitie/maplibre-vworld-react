# 브이월드 확장 기능 개발자·에이전트 가이드

- **작성일**: 2026-12-19
- **대상 패키지**: `vworld-map-core`, `vworld-map-web`, `vworld-map-rn`
- **목적**: 다른 에이전트나 개발자가 Hybrid 독립 토글, 해외 위성영상 테마(36종), 인터랙티브 행정구역 경계(`AdminBoundaryLayer`), 확장된 키 마스킹(`redactVWorldUrl`)을 즉시 이해하고 안전하게 확장·유지보수할 수 있도록 계약과 예제를 정리한다.

---

## 1. Hybrid 라벨 독립 토글 (`hybridOverlay`, `hybridOpacity`)

위성사진 배경(`Satellite` / `satellite`)을 유지한 채 `Hybrid` 라벨 오버레이의 표시 여부와 불투명도를 스타일 재생성 없이 제어한다.

### Web (`vworld-map-web`)
```tsx
import { useState } from 'react';
import { VWorldMapView } from 'vworld-map-web';

export function SatelliteWithHybridToggle({ apiKey }: { apiKey: string }) {
  const [showLabels, setShowLabels] = useState(true);
  return (
    <VWorldMapView
      apiKey={apiKey}
      layerType="Satellite"
      hybridOverlay={showLabels}
      hybridOpacity={0.85}
      center={[127.0473, 37.5172]}
      zoom={12}
    />
  );
}
```

### React Native (`vworld-map-rn`)
```tsx
import { VWorldMapView } from 'vworld-map-rn';

export function NativeSatelliteMap({ apiKey }: { apiKey: string }) {
  return (
    <VWorldMapView
      apiKey={apiKey}
      mapType="satellite"
      hybridOverlay={true}
      hybridOpacity={0.85}
      initialCenter={[127.0473, 37.5172]}
      initialZoom={12}
    />
  );
}
```

- **내부 동작 계약**:
  - Web은 `vworld-hybrid-layer`의 `layout.visibility`와 `paint['raster-opacity']`만 갱신해 `style.load` 재실행(위성 깜빡임)을 방지한다.
  - RN은 `mapStyle` 참조를 고정한 채 별도 `<RasterSource id="vworld-hybrid">` + `<Layer id="vworld-hybrid-layer">`로 제어한다(`tileUrlTransform` 자동 적용).
  - `hybridOverlay`/`hybridOpacity`를 모두 생략하면 기존 스타일 생성 구조와 100% 동일하다.

---

## 2. 해외 위성영상 테마 (36종: `cities` / `disaster`)

### URL 및 스타일 빌더
```tsx
import {
  VWorldMapView,
  getVWorldOverseasSatelliteStyle,
  getVWorldOverseasSatelliteUrl,
} from 'vworld-map-web';
// RN은 vworld-map-rn에서 createVWorldOverseasSatelliteStyle, getVWorldOverseasSatelliteUrl 임포트

const osloStyle = getVWorldOverseasSatelliteStyle({
  apiKey,
  category: 'cities', // 'cities' (maxZoom 18) | 'disaster' (maxZoom 16)
  year: 2025,
  city: 'Oslo',       // 대소문자 구분
  endpoint: 'wmts',   // 기본값 'wmts' ({z}/{x}/{y}) | 'ogc-tiles' ({z}/{y}/{x})
});

<VWorldMapView apiKey={apiKey} mapStyle={osloStyle} center={[10.7522, 59.9139]} zoom={11} />;
```

- **주의사항**:
  - 브이월드 WMTS 해외 테마 경로는 `{z}/{x}/{y}`(col/row) 순서를 사용하며, OGC API Tiles 경로는 `WebMercatorQuad/{z}/{y}/{x}`(row/col) 순서를 사용한다. 빌더가 엔드포인트별로 자동 처리한다.
  - 일반 WMTS 인증키는 `endpoint: 'wmts'`가 별도 OGC 도메인 등록 없이 바로 동작한다.

---

## 3. 인터랙티브 행정구역 경계 (`<AdminBoundaryLayer>`)

OGC API Features(Beta) 또는 2D데이터 API 2.0(또는 사전 조회 GeoJSON)을 받아 `Polygon`/`MultiPolygon` 경계를 렌더링하고 클릭·선택·호버 하이라이트를 제공한다.

### Web (`vworld-map-web`)
```tsx
import { useState } from 'react';
import { VWorldMapView, AdminBoundaryLayer } from 'vworld-map-web';

export function AdminMap({ apiKey }: { apiKey: string }) {
  const [selectedCode, setSelectedCode] = useState('');
  return (
    <VWorldMapView apiKey={apiKey} layerType="Base" center={[127.0473, 37.5172]} zoom={12}>
      <AdminBoundaryLayer
        level="auto"          // 'sido' | 'sigg' | 'emd' | 'ri' | 'auto'
        source="ogc"          // 'ogc' (기본, CORS *) | 'data-api' (프록시/RN 권장)
        codes={['11680']}     // 생략 시 현재 뷰포트 bbox 기준 디바운스 자동 조회
        selectedCode={selectedCode}
        onBoundaryClick={(item) => setSelectedCode(item.code)}
      />
    </VWorldMapView>
  );
}
```

### React Native (`vworld-map-rn`)
```tsx
import { VWorldMapView, AdminBoundaryLayer } from 'vworld-map-rn';

<VWorldMapView apiKey={apiKey} mapType="base" initialCenter={[127.0473, 37.5172]} initialZoom={12}>
  <AdminBoundaryLayer
    level="sigg"
    source="data-api"
    domain="example.com"
    codes={['11680']}
    selectedCode={selectedCode}
    onBoundaryPress={(item) => setSelectedCode(item.code)}
  />
</VWorldMapView>;
```

- **줌 레벨 자동 매핑 (`resolveAdminLevelForZoom`)**: `<10` `sido`, `10~12` `sigg`, `13~15` `emd`, `>=16` `ri`.
- **정규화 속성**: `normalizeAdminFeatureCollection`이 OGC/2D데이터 응답을 단일 GeoJSON `FeatureCollection`으로 변환하고 `__vworld_code`, `__vworld_name`, `__vworld_full_name`, `__vworld_level`을 주입한다.
- **프록시/키 은닉**: `urlTransform`으로 백엔드 프록시 URL로 재작성하거나 `fetcher`로 커스텀 호출을 주입할 수 있다. 오류 메시지에는 `redactVWorldUrl`이 자동 적용된다.

---

## 4. 테스트 및 CI 검증 방법

- **단위 / Jest 테스트**:
  ```bash
  npm run build && npm run typecheck && npm run lint && npm run test
  ```
- **결정적 Playwright E2E (CI 기본)**:
  ```bash
  npm run test:e2e -w apps/web-example -- e2e/vworld-extensions.spec.ts
  ```
- **실서버 Live E2E (로컬 실키 주입, 커밋 금지)**:
  ```powershell
  $env:VWORLD_LIVE_E2E = "1"
  $env:VITE_VWORLD_API_KEY = "<실제 VWorld API 키>"
  npm run test:e2e -w apps/web-example -- e2e/vworld-extensions.live.spec.ts
  ```
- **도구 체인**: `.nvmrc`(`26.13.1`) 및 `packageManager`(`npm@12.0.1`)는 `kor-travel-common`과 동일하게 맞춘다.
