---
name: "React Native & Web VWorld Map Skills"
description: "MapLibre 기반 VWorld 맵 모노레포를 다루는 에이전트 지침서"
---

# SKILL.md

이 문서는 에이전트가 `maplibre-vworld-react` 프로젝트에서 작업할 때 지켜야 할 주요 패턴과 팁을 담고 있다.

## 컴포넌트 개발 지침

- **VWorldMapViewProps 준수**: 외부 사용자에게 노출되는 Prop은 `VWorldMapViewProps`를 따른다. 내부에서 사용하는 MapLibre 특화 속성(예: `styleURL`, `logoEnabled`)은 어댑터 단에서 감추고 캡슐화한다.
- **Expo 호환성**: Native 컴포넌트 작성 시 항상 Expo 환경에서 동작할 것을 염두에 둔다.
- **React Hook**: 이벤트 핸들링이나 Ref 작업 시 `useCallback`, `useRef`, `useMemo`를 적극적으로 활용해 렌더링 성능을 최적화한다.

## NPM Workspaces 사용

- 루트 경로에서 `npm install`을 실행하면 전체 패키지의 의존성이 설치되고 호이스팅된다.
- 특정 워크스페이스에 패키지를 추가할 때는 `-w` 옵션을 쓴다. (예: `npm install react-native-maps -w packages/vworld-map-rn`)

## MapLibre 팁

- `@maplibre/maplibre-react-native` 최신 버전(v11 이상)의 New Architecture 지원 사항을 따른다.
- `StyleSpecification` 객체를 `vworldStyle.ts`에서 생성할 때, 타일 소스 선언(source)과 레이어 추가(layer) 순서에 유의한다.

## 확장 기능 작업 지침 (Hybrid 독립 토글 · 해외 위성영상 · 행정구역 경계)

상세 레퍼런스: `docs/2026-12-19-vworld-extensions-guide.md`

### 1. Hybrid 라벨 독립 토글 (`hybridOverlay` / `hybridOpacity`)
- **Web (`vworld-map-web`) & RN (`vworld-map-rn`) 공통**: `VWorldMapView`에 `hybridOverlay?: boolean`과 `hybridOpacity?: number`(0~1)를 전달한다.
- 스타일을 통째로 교체(`setStyle` / `mapStyle` 재생성)하지 않고 `vworld-hybrid-layer`의 `visibility`와 `raster-opacity`만 갱신하므로 위성 배경이 깜빡이지 않는다.
- 기존 `layerType="Hybrid"` / `mapType="hybrid"`와 하위 호환되며, 옵션을 생략하면 기존 스타일 구조를 그대로 유지한다.

### 2. 해외 위성영상 테마 (36종: `cities` / `disaster`)
- `getVWorldOverseasSatelliteUrl({ apiKey, category, year, city, endpoint, format, domain, urlTransform })` 또는 `getVWorldOverseasSatelliteStyle`(Web) / `createVWorldOverseasSatelliteStyle`(RN·Core)을 사용한다.
- **좌표 순서 주의**: 기본 엔드포인트 `'wmts'`는 `{z}/{x}/{y}`(col/row) 순서를 쓰고, `'ogc-tiles'`는 `WebMercatorQuad/{z}/{y}/{x}`(row/col) 순서를 쓴다. 일반 WMTS 키는 `'wmts'`가 별도 OGC 도메인 등록 없이 바로 동작한다.
- 최대 줌 상한: `cities` 18, `disaster` 16 (`VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM`).

### 3. 인터랙티브 행정구역 경계 (`<AdminBoundaryLayer>`)
- **Web & RN 공통 컴포넌트**: `VWorldMapView` 자식으로 마운트하면 상위 `apiKey`(RN은 `tileUrlTransform` 포함)를 자동 상속한다.
- `level`: `'sido' | 'sigg' | 'emd' | 'ri' | 'auto'` (`auto` 시 `<10` 시도, `10~12` 시군구, `13~15` 읍면동, `>=16` 리).
- `source`: `'ogc'`(기본, OGC API Features Beta, `Access-Control-Allow-Origin: *`) 또는 `'data-api'`(2D데이터 API 2.0, 브라우저는 프록시 권장).
- `codes`: 특정 행정코드 배열 지정 시 뷰포트 재조회를 생략하고 해당 구역만 조회한다. `data` prop으로 사전 조회 GeoJSON을 직접 주입할 수도 있다.
- 응답은 `normalizeAdminFeatureCollection`이 `Polygon`/`MultiPolygon`과 공통 속성(`__vworld_code`, `__vworld_name`, `__vworld_full_name`, `__vworld_level`)으로 정규화한다.

### 4. 키 보안 및 테스트 규칙
- URL 로깅·에러 보고 시 반드시 `redactVWorldUrl`을 사용한다(WMTS·Vector·TMS 경로 키와 `?key=` 쿼리 키를 모두 `***`로 마스킹).
- **Live E2E 실행**: `VWORLD_LIVE_E2E=1`과 실키 `VITE_VWORLD_API_KEY`를 환경변수로 주입해 `apps/web-example/e2e/vworld-extensions.live.spec.ts`를 실행한다(키 파일 커밋·로그 출력 절대 금지).
- **Node/npm 버전**: `kor-travel-common` 기준 `.nvmrc`(`26.13.1`) 및 `packageManager`(`npm@12.0.1`)를 유지한다.
