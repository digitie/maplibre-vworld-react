# 브이월드 OpenAPI 기능 확장 상세 설계 및 구현 방안

- **작성일**: 2026-12-19
- **기준 코드**: `origin/main` (`34b6b8b`, `vworld-map-core` / `vworld-map-web` / `vworld-map-rn` 1.1.0)
- **연관 조사 문서**: [2026-12-19-vworld-api-extension-research.md](./2026-12-19-vworld-api-extension-research.md)
- **설계 원칙**: `AGENTS.md` 준수 — MapLibre 내부 타입 유출 금지, API 키 하드코딩 금지, `vworld-map-core` 단일 진실 공급원(SSOT), Web(`maplibre-gl` v6)과 RN(`@maplibre/maplibre-react-native` v11) 동등 인터페이스 지향.

---

## 1. 확정 범위 및 제외 항목

### 포함 범위 (전체 6개 트랙 + 공통 기반)
0. **공통 기반**: `redactVWorldUrl` / `isVWorldTileError` 확장, `domain` 및 `urlTransform` 공통 요청 규약
1. **위성사진지도 고도화**: `LAYER_PRESETS` 줌 한계 검증·보정, Hybrid 라벨 독립 토글·불투명도 제어, 해외 위성영상 테마(36종) 빌더
2. **범용 WMS 오버레이 (행정구역 경계 + 연속지적도 + 주제도 169종)**: `<VWorldWmsOverlay>` 및 프리셋 상수
3. **인터랙티브 행정구역 경계 (GeoJSON)**: `<AdminBoundaryLayer>` (시도/시군구/읍면동/리 클릭·선택·강조·MultiPolygon 대응)
4. **벡터지도 오버레이 (`.pbf`)**: `<VWorldVectorOverlay>` (`poi`, `traffic` 벡터 타일 + 스타일 어댑터)
5. **3D / 2.5D 지도**: RN 카메라 `pitch`/`bearing` 정합성 확보 + `<BuildingExtrusionLayer>` (`fill-extrusion`) + 외부 DEM `terrain`/`hillshade` 슬롯
6. **StaticMap API 2.0 & 범례이미지 API 2.0**: 순수 URL 빌더 및 유효성 검증 유틸리티

### 명시적 제외 항목
- **검색 API 2.0 (`/req/search`) 및 Geocoder API 2.0 (`/req/address`)**: 이번 확장 범위에서 제외한다(실시간 사용 전용·DB 저장 금지 약관 및 지도 렌더링 코어 범위 분리).

---

## 2. 패키지별 목표 모듈 구조

```text
packages/vworld-map-core/src/
├── redact.ts               # [수정] WMTS/Vector 경로 + ?key= 쿼리 일괄 마스킹, isVWorldTileError 확장
├── layerPresets.ts         # [수정] 실타일 검증 후 maxZoom 보정
├── vworldStyle.ts          # [수정] Hybrid 독립 오버레이 옵션, 해외 위성 테마 URL 빌더 추가
├── wms.ts                  # [신규] getVWorldWmsTileUrl, VWORLD_WMS_LAYERS(행정구역·연속지적도·대표 주제도)
├── adminBoundary.ts        # [신규] OGC API Features / 2D데이터 API URL 빌더, 행정단계·줌 매핑, 타입
├── vectorTile.ts           # [신규] .pbf 벡터 타일/스타일/베이스 래스터 URL 빌더, 레이어 타입
├── building3d.ts           # [신규] 2.5D 건물 압출 옵션 타입, 도로명주소 건물(lt_c_spbd) 조회 URL 빌더
├── staticImage.ts          # [신규] getVWorldStaticMapUrl, getVWorldLegendUrl + 파라미터 검증
├── cameraTypes.ts          # [수정] flyTo/카메라 옵션에 pitch, bearing(heading) 공통 규약 정리
└── props.ts                # [수정] VWorldMapViewProps에 initialPitch, initialBearing(선택) 추가

packages/vworld-map-web/src/
├── vworld.ts               # [수정] redactVWorldUrl 중복 제거 → core 위임, vworld:// 프로토콜 WMS 호환 확인
├── VWorldMapView.web.tsx   # [수정] hybridOverlay / hybridOpacity(선택) 스타일 재생성 없는 제어 지원
└── components/
    ├── VWorldWmsOverlay.tsx        # [신규] raster source({bbox-epsg-3857}) + style.load 재부착
    ├── AdminBoundaryLayer.tsx      # [신규] GeoJSON fill/line/symbol + hover/select + bbox/코드 조회
    ├── VWorldVectorOverlay.tsx     # [신규] vector source(.pbf) + 스타일 레이어 마운트
    └── BuildingExtrusionLayer.tsx  # [신규] fill-extrusion 레이어 + 고줌 뷰포트 조회/커스텀 GeoJSON

packages/vworld-map-rn/src/
├── VWorldMapView.tsx       # [수정] initialPitch/initialBearing, flyTo(pitch/bearing), hybridOverlay 지원
└── components/
    ├── VWorldWmsOverlay.tsx        # [신규] RasterSource({bbox-epsg-3857}) + Layer(type="raster")
    ├── AdminBoundaryLayer.tsx      # [신규] GeoJSONSource(MultiPolygon) + Layer(fill/line/symbol) + onPress
    ├── VWorldVectorOverlay.tsx     # [신규] VectorSource(.pbf) + Layer 마운트
    └── BuildingExtrusionLayer.tsx  # [신규] GeoJSONSource + Layer(type="fill-extrusion")
```

---

## 3. 공통 선행 기반 (Phase 0)

### 3.1 `redactVWorldUrl` 및 `isVWorldTileError` 확장
현재 `packages/vworld-map-core/src/redact.ts`는 `/req/wmts/1.0.0/{key}/`만 치환하고, `packages/vworld-map-web/src/vworld.ts`에 동일 정규식이 중복 구현되어 있다. 신규 API는 경로 키와 쿼리 키를 모두 쓰므로 core에서 일괄 처리하고 web은 core 함수를 re-export한다.

```ts
// packages/vworld-map-core/src/redact.ts
const VWORLD_WMTS_PATH = /(\/req\/wmts\/(?:1\.0\.0|vector\/getTile|vector\/getStyle|vector)\/)([^/?#]+)(\/|$)/g;
const VWORLD_QUERY_KEY = /([?&]key=)([^&#]+)/gi;

export function redactVWorldUrl(url: string): string;
export function redactVWorldUrl(url: string | undefined): string | undefined;
export function redactVWorldUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  return url
    .replace(VWORLD_WMTS_PATH, '$1***$3')
    .replace(VWORLD_QUERY_KEY, '$1***');
}
```

- `isVWorldTileError`의 URL 판별 조건에 `/req/wms`, `/req/wmts/`, `/ogc/tiles/`를 추가한다.
- 단위 테스트: WMTS, Vector Tile, Vector Style, WMS, 2D데이터, OGC Features, StaticMap, Legend URL에 대해 키가 모두 `***`로 치환되고 타 파라미터는 보존되는지 검증한다.

### 3.2 `domain` 및 `urlTransform` 공통 요청 규약
브이월드 공식 문서상 HTTPS 환경 및 비브라우저(RN 네이티브) 요청에는 발급 키에 등록된 `domain` 파라미터가 필요하다. 또한 웹/RN에서 API 키를 클라이언트에 노출하지 않고 자체 프록시로 라우팅하는 패턴(`tileUrlTransform`)을 모든 신규 URL 빌더에 일관되게 적용한다.

```ts
export interface VWorldRequestOptions {
  apiKey: string;
  /** HTTPS·RN(비브라우저) 환경에서 브이월드 키 등록 도메인 검증용 */
  domain?: string;
  /** 프록시 경유 또는 토큰 주입용 URL 재작성 훅 */
  urlTransform?: (url: string) => string;
}
```

---

## 4. 트랙별 상세 설계

### Track 1. 위성사진지도 고도화

#### 1) `LAYER_PRESETS` 최대 줌 검증 및 보정
- **현황**: `packages/vworld-map-core/src/layerPresets.ts`는 `base/gray/midnight: 19`, `satellite/hybrid: 18`.
- **공식 문서**: `Base/Satellite/Hybrid: 6~19`, `white(gray)/midnight: 6~18`.
- **구현 방안**:
  - 실키로 서울(도심)·지방(비도심) 타일의 z18·z19 응답 코드/Content-Type을 확인하는 1회성 검증 스크립트(커밋 제외)를 실행해 실제 타일 제공 범위를 확정한다.
  - 문서와 실서버가 일치하면 `LAYER_PRESETS`를 보정하고, 실서버가 지역별로 z19에서 빈 타일/예외를 반환하면 현재 값 유지 또는 `maxZoom` 오버라이드 옵션을 문서화한다.

#### 2) `Hybrid` 라벨 오버레이 독립 토글 및 불투명도 제어
- **문제**: 현재 `mapType="satellite"` ↔ `"hybrid"` 전환 시 스타일 전체가 교체되어 위성 타일이 깜빡이거나 재초기화된다.
- **설계**:
  - 기존 `mapType="hybrid"` / `layerType="Hybrid"` 하위 호환은 100% 유지한다.
  - 추가 옵션 `hybridOverlay?: boolean` 및 `hybridOpacity?: number` (0~1, 기본 1)을 지원하거나, `createVWorldStyle`에서 `satellite` 모드일 때도 `vworld-hybrid` 레이어를 `visibility: 'none'`으로 선택 포함할 수 있게 한다.
  - Web: `map.setLayoutProperty('vworld-hybrid-layer', 'visibility', ...)` 및 `map.setPaintProperty('vworld-hybrid-layer', 'raster-opacity', ...)`로 스타일 재로딩 없이 즉시 전환.
  - RN: `RasterSource` + `Layer(type="raster", style={{ visibility, rasterOpacity }})`로 동일하게 스타일 재생성 없이 토글.

#### 3) 해외 위성영상 테마 36종 URL 빌더 (`vworld-map-core`)
```ts
export type VWorldOverseasSatelliteCategory = 'cities' | 'disaster';

export interface VWorldOverseasSatelliteOptions extends VWorldRequestOptions {
  category: VWorldOverseasSatelliteCategory;
  year: number | string;
  city: string; // 예: 'Oslo'
  format?: 'png' | 'jpeg';
  /** WMTS 경로는 col/row 순서 주의 — 실서버 검증 후 기본값 확정 */
  endpoint?: 'wmts' | 'ogc-tiles';
}

export function getVWorldOverseasSatelliteUrl(options: VWorldOverseasSatelliteOptions): string;
```
- OGC API Tiles(`/ogc/tiles/collections/{category}_{year}_{city}/tiles/WebMercatorQuad/{z}/{y}/{x}?f=image/png&key=...`)는 표준 `{z}/{y}/{x}` 순서를 따르고 CORS를 지원하므로 `ogc-tiles`를 기본 권장하고, WMTS 경로도 선택 지원한다.

---

### Track 2. 범용 WMS 오버레이 — 행정구역 경계 · 연속지적도 · 주제도 169종

#### 1) `vworld-map-core/src/wms.ts`
```ts
export const VWORLD_WMS_LAYERS = {
  // 행정구역 경계 (우선 대상)
  ADMIN_SIDO: 'lt_c_adsido',           // 광역시도
  ADMIN_SIGG: 'lt_c_adsigg',           // 시군구
  ADMIN_EMD: 'lt_c_ademd',             // 읍면동
  ADMIN_RI: 'lt_c_adri',               // 리
  ADMIN_CENSUS_EMD: 'lt_c_cademd',     // 행정동(센서스)

  // 연속지적도 (기타 유용 API 1순위)
  CADASTRAL_BUBUN: 'lp_pa_cbnd_bubun', // 연속지적도(부번)
  CADASTRAL_BONBUN: 'lp_pa_cbnd_bonbun', // 연속지적도(본번)

  // 대표 주제도 프리셋 (169종 중 빈용)
  ROAD_BUILDING: 'lt_c_spbd',          // 도로명주소 건물
  ROAD_CENTERLINE: 'lt_l_sprd',        // 도로명주소 도로
  LAND_USE_URBAN: 'lt_c_uq111',        // 용도지역(도시지역)
  TRAFFIC_CCTV: 'lt_p_utiscctv',       // 교통 CCTV
} as const;

export type VWorldWmsLayerPreset = (typeof VWORLD_WMS_LAYERS)[keyof typeof VWORLD_WMS_LAYERS];

export interface VWorldWmsTileUrlOptions extends VWorldRequestOptions {
  /** 최대 4개 레이어 (브이월드 WMS 1.3.0 제약). 소문자 정규화 적용 */
  layers: string | string[];
  /** 생략 시 layers와 동일 (예: 연속지적도 외곽선만 원하면 'lp_pa_cbnd_bubun_line') */
  styles?: string | string[];
  /** @default 256 */
  tileSize?: 256 | 512;
  /** @default true */
  transparent?: boolean;
  /** @default 'image/png' */
  format?: 'image/png' | 'image/jpeg';
  /** @default 'EPSG:3857' */
  crs?: 'EPSG:3857';
}

export function getVWorldWmsTileUrl(options: VWorldWmsTileUrlOptions): string;
```
- **핵심 구현 디테일**:
  - 브이월드 WMS 1.3.0은 레이어/스타일명이 **소문자 필수**이므로 `layers.map(l => l.trim().toLowerCase())`로 방어한다.
  - 4개 초과 레이어 전달 시 개발 모드 경고(또는 명시적 에러)를 발생시킨다.
  - `crs=EPSG:3857` 고정 시 축 순서는 `(xmin, ymin, xmax, ymax)`로 MapLibre `{bbox-epsg-3857}` 플레이스홀더와 정확히 일치한다.
  - `urlTransform` 적용 후에도 `{bbox-epsg-3857}`가 URL 인코딩(`%7B...%7D`)되지 않도록 보존한다.

#### 2) `<VWorldWmsOverlay>` 컴포넌트 (Web & RN 공용 인터페이스)
```ts
export interface VWorldWmsOverlayProps {
  id: string;
  apiKey?: string; // 생략 시 상위 VWorldMapView context에서 상속(Web) 또는 명시 전달(RN)
  domain?: string;
  layers: string | string[];
  styles?: string | string[];
  opacity?: number;      // @default 0.85
  visible?: boolean;     // @default true
  minZoom?: number;
  maxZoom?: number;
  tileSize?: 256 | 512;  // @default 256
  beforeId?: string;     // 마커/폴리곤 아래 배치용
  urlTransform?: (url: string) => string;
}
```
- **Web (`packages/vworld-map-web/src/components/VWorldWmsOverlay.tsx`)**:
  - `useMap()`으로 인스턴스를 얻고 `PolygonArea`와 동일한 `style.load` 리스너 패턴으로 베이스맵(`Base` ↔ `Satellite`) 전환 시에도 WMS 오버레이가 사라지지 않고 자동 재부착되도록 구현한다.
  - `opacity`/`visible` 변경 시 소스를 재생성하지 않고 `setPaintProperty`/`setLayoutProperty`만 갱신한다.
  - `id` 충돌 방지: 소스 ID `${id}-wms-source`, 레이어 ID `${id}-wms-layer`.
- **RN (`packages/vworld-map-rn/src/components/VWorldWmsOverlay.tsx`)**:
  - `<RasterSource id={`${id}-wms-source`} tileUrlTemplates={[tileUrl]} tileSize={tileSize} minZoom={minZoom} maxZoom={maxZoom}>`
  - `<Layer id={`${id}-wms-layer`} type="raster" beforeId={beforeId} style={{ rasterOpacity: opacity, visibility: visible ? 'visible' : 'none' }} />`
  - `VWorldMapView`에서 `apiKey`와 `tileUrlTransform`을 React Context로 내려주면 자식 `<VWorldWmsOverlay>`가 중복 prop 없이 상속할 수 있다(하위 호환 유지).

---

### Track 3. 인터랙티브 행정구역 경계표시 (`<AdminBoundaryLayer>`)

WMS는 빠르지만 개별 구역 클릭·호버·색상 강조가 불가능하다. 이를 보완하는 GeoJSON 벡터 오버레이 트랙이다.

#### 1) `vworld-map-core/src/adminBoundary.ts`
```ts
export type AdminBoundaryLevel = 'sido' | 'sigg' | 'emd' | 'ri';

export interface AdminBoundaryDatasetMeta {
  level: AdminBoundaryLevel;
  ogcCollection: string;     // 'lt_c_adsido' 등
  dataApiId: string;         // 'LT_C_ADSIDO_INFO' 등
  codeField: string;         // 'ctprvn_cd' | 'sig_cd' | 'emd_cd' | 'li_cd'
  nameField: string;         // 'ctp_kor_nm' | 'sig_kor_nm' | 'emd_kor_nm' | 'li_kor_nm'
  fullNameField?: string;    // 'full_nm'
  defaultMinZoom: number;
  defaultMaxZoom: number;
}

export const VWORLD_ADMIN_DATASETS: Record<AdminBoundaryLevel, AdminBoundaryDatasetMeta> = {
  sido: { level: 'sido', ogcCollection: 'lt_c_adsido', dataApiId: 'LT_C_ADSIDO_INFO', codeField: 'ctprvn_cd', nameField: 'ctp_kor_nm', defaultMinZoom: 6, defaultMaxZoom: 9 },
  sigg: { level: 'sigg', ogcCollection: 'lt_c_adsigg', dataApiId: 'LT_C_ADSIGG_INFO', codeField: 'sig_cd', nameField: 'sig_kor_nm', fullNameField: 'full_nm', defaultMinZoom: 10, defaultMaxZoom: 12 },
  emd:  { level: 'emd',  ogcCollection: 'lt_c_ademd',  dataApiId: 'LT_C_ADEMD_INFO',  codeField: 'emd_cd', nameField: 'emd_kor_nm', fullNameField: 'full_nm', defaultMinZoom: 13, defaultMaxZoom: 15 },
  ri:   { level: 'ri',   ogcCollection: 'lt_c_adri',   dataApiId: 'LT_C_ADRI_INFO',   codeField: 'li_cd',  nameField: 'li_kor_nm',  fullNameField: 'full_nm', defaultMinZoom: 16, defaultMaxZoom: 19 },
};
```

- **데이터 조회 경로 2종 지원**:
  1. `source: 'ogc'` (기본값, Web 브라우저 CORS 직접 호출 가능):
     `https://api.vworld.kr/ogc/features/collections/{ogcCollection}/items?f=application/geo+json&limit={limit}&bbox={w,s,e,n}&key={key}&domain={domain}`
  2. `source: 'data-api'` (RN 직접 호출 또는 Web 프록시 경유, 행정코드 단독 필터 강점):
     `https://api.vworld.kr/req/data?service=data&version=2.0&request=GetFeature&data={dataApiId}&format=json&size={limit}&attrFilter={codeField}:=:{code}&key={key}&domain={domain}`
- **응답 정규화 헬퍼 (`normalizeAdminFeatureCollection`)**:
  - OGC API와 2D데이터 API(`response.result.featureCollection`)의 응답 래퍼 차이를 표준 GeoJSON `FeatureCollection<Polygon | MultiPolygon>`으로 단일화하고, 모든 피처에 공통 정규화 속성(`__code`, `__name`, `__fullName`, `__level`)을 주입한다.
  - 이를 통해 Web과 RN 레이어 스타일 표현식(`['==', ['get', '__code'], selectedCode]`)을 완전히 동일하게 유지할 수 있다.

#### 2) `<AdminBoundaryLayer>` 컴포넌트 (Web & RN)
```ts
export interface AdminBoundaryItem {
  code: string;
  name: string;
  fullName?: string;
  level: AdminBoundaryLevel;
  properties: Record<string, unknown>;
}

export interface AdminBoundaryLayerProps {
  id?: string;                          // @default 'vworld-admin-boundary'
  apiKey?: string;
  domain?: string;
  /** 'auto' 시 현재 줌에 따라 sido → sigg → emd → ri 자동 전환 */
  level: AdminBoundaryLevel | 'auto';
  /** 조회 방식: 'ogc'(기본) | 'data-api' */
  source?: 'ogc' | 'data-api';
  /** 특정 행정코드 목록만 표시(예: ['11680', '11650']). 지정 시 뷰포트 재조회 생략 */
  codes?: string[];
  /** 외부에서 미리 불러온 GeoJSON을 직접 주입할 경우(프록시/캐시 활용) */
  data?: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  selectedCode?: string;
  fillColor?: string;                   // @default 'rgba(37, 99, 235, 0.12)'
  selectedFillColor?: string;           // @default 'rgba(37, 99, 235, 0.35)'
  lineColor?: string;                   // @default '#2563EB'
  lineWidth?: number;                   // @default 1.5
  selectedLineWidth?: number;           // @default 3
  showLabels?: boolean;                 // @default false
  debounceMs?: number;                  // @default 300 (뷰포트 이동 시 과호출 방지)
  urlTransform?: (url: string) => string;
  onBoundaryPress?: (item: AdminBoundaryItem) => void;
  onError?: (error: Error) => void;
}
```
- **요청 제어 및 안정성**:
  - `codes`가 지정되면 최초 1회만 조회하고, `codes` 없이 뷰포트 `bbox` 조회를 쓸 때는 `moveend` / `onCameraChanged`에서 `debounceMs`(기본 300ms) + `AbortController`로 이전 요청을 취소한다.
  - 직전 요청과 `(level, roundedBbox)`가 동일하면 네트워크 호출을 생략한다.
  - 도서지역 등 `MultiPolygon`을 자연스럽게 렌더링하도록 Web·RN 모두 `FeatureCollection`을 그대로 `GeoJSONSource`에 넘긴다.

---

### Track 4. 벡터지도 오버레이 (`poi`, `traffic` `.pbf`)

#### 1) `vworld-map-core/src/vectorTile.ts`
```ts
export type VWorldVectorLayerType = 'poi' | 'traffic';

export interface VWorldVectorTileUrlOptions extends VWorldRequestOptions {
  layer: VWorldVectorLayerType;
  /**
   * 브이월드 문서상 {z}/{x}/{y}.pbf로 기재되어 기존 WMTS({z}/{y}/{x})와 반전됨.
   * 실서버 검증 후 기본값 확정 전까지 명시적 전환 가능하도록 설계.
   * @default 'xy'
   */
  coordOrder?: 'xy' | 'yx';
}

export function getVWorldVectorTileUrl(options: VWorldVectorTileUrlOptions): string;
export function getVWorldVectorStyleUrl(
  options: VWorldRequestOptions & { styleName: 'vectorStylePoi' | 'vectorStyleTraffic' },
): string;
export function getVWorldVectorBaseRasterUrl(
  options: VWorldRequestOptions & { layer?: 'Base' },
): string;
```

#### 2) PoC 선행 검증 및 스타일 어댑터 전략
- **선행 PoC 체크리스트 (구현 PR 머지 전 필수)**:
  1. 실제 키로 `.../getTile/{key}/poi/11/1746/793.pbf` vs `.../11/793/1746.pbf` 응답 확인 → `coordOrder` 기본값 확정.
  2. `.pbf` 바이너리 내부의 MVT `source-layer` 이름과 피처 속성 키 목록 추출(예: `name`, `cate`, `congestion` 등).
  3. `getStyle/{key}/vectorStylePoi` 및 `vectorStyleTraffic` 응답 포맷이 MapLibre Style Spec v8인지 OpenLayers/독자 JSON인지 확인.
- **렌더링 컴포넌트 (`<VWorldVectorOverlay>`)**:
  - Web: `map.addSource(sourceId, { type: 'vector', tiles: [tileUrl], minzoom: 6, maxzoom: 19 })` + `source-layer` 기반 `symbol`(POI) / `line`(traffic) 레이어 마운트, `style.load` 재부착 지원.
  - RN: `<VectorSource id={sourceId} tileUrlTemplates={[tileUrl]} minZoom={6} maxZoom={19}>` + `<Layer type="symbol" | "line" sourceLayerID={...} />`.
  - **폴백**: `getStyle`이 MapLibre 비호환 포맷일 경우, `vworld-map-core`에 POI/교통용 기본 MapLibre 레이어 프리셋(혼잡도별 선 색상, POI 아이콘/텍스트 스타일)을 내장하고 커스텀 스타일 오버라이드를 허용한다.

---

### Track 5. 3D / 2.5D 지도 확장 (MapLibre 기반)

브이월드가 원시 3D Tiles·DEM REST API를 공개하지 않으므로, 본 저장소의 MapLibre 아키텍처 안에서 Web·RN 양쪽에 실질적인 3D 경험을 제공하는 **3단계 구성**으로 구현한다.

#### 1) RN 카메라 `pitch` / `bearing` 제어 정합성 확보 (`vworld-map-core`, `vworld-map-rn`)
- `vworld-map-core/src/props.ts`:
  - `VWorldMapViewProps`에 선택 prop 추가:
    - `initialPitch?: number` (0~60)
    - `initialBearing?: number` (0~360)
- `vworld-map-rn/src/VWorldMapView.tsx`:
  - `<Camera initialViewState={{ center, zoom, pitch: initialPitch, bearing: initialBearing }} />` 전달.
  - `VWorldMapHandle.flyTo` 시그니처 확장:
    `flyTo(target: { center: [number, number]; zoom?: number; pitch?: number; bearing?: number; durationMs?: number }): void`
  - Web `VWorldMapView`는 이미 `pitch`/`bearing` prop을 지원하므로 양쪽 카메라 틸트/회전 제어 정합성이 맞춰진다.

#### 2) `<BuildingExtrusionLayer>` — 2.5D 건물 압출 (Web & RN 공통)
```ts
export interface BuildingExtrusionLayerProps {
  id?: string;                       // @default 'vworld-buildings-3d'
  apiKey?: string;
  domain?: string;
  /**
   * 'vworld-spbd': 브이월드 도로명주소 건물(lt_c_spbd) 자동 조회 (고줌 뷰포트 한정)
   * 'geojson': 외부에서 전처리/캐싱한 건물 GeoJSON 직접 주입
   */
  mode?: 'vworld-spbd' | 'geojson';
  data?: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  /** 자동 조회 최소 줌 (maxfeatures=1000 보호). @default 16 */
  minZoom?: number;
  /** 높이 속성 키 (없으면 층수 * floorHeightMeters 또는 defaultHeightMeters 사용) */
  heightProperty?: string;
  floorProperty?: string;
  floorHeightMeters?: number;        // @default 3.2
  defaultHeightMeters?: number;      // @default 12
  color?: string;                    // @default '#CBD5E1'
  opacity?: number;                  // @default 0.85
  urlTransform?: (url: string) => string;
}
```
- **높이 계산 정규화 (`vworld-map-core/src/building3d.ts`)**:
  - 브이월드 건물 데이터셋 피처에 명시 높이 필드가 없을 수 있으므로, `normalizeBuildingFeatures`가 `(명시 높이) ?? (지상층수 * floorHeightMeters) ?? defaultHeightMeters`로 `__height` 속성을 산출한다.
- **Web (`maplibre-gl` v6)**:
  - `type: 'fill-extrusion'` 레이어, `paint: { 'fill-extrusion-color': color, 'fill-extrusion-height': ['get', '__height'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': opacity }`.
- **RN (`@maplibre/maplibre-react-native` v11)**:
  - `<GeoJSONSource>` + `<Layer type="fill-extrusion" style={{ fillExtrusionColor: color, fillExtrusionHeight: ['get', '__height'], fillExtrusionBase: 0, fillExtrusionOpacity: opacity }} />`.
- **성능 보호**: `mode="vworld-spbd"`는 `zoom < minZoom`(기본 16)일 때 요청을 수행하지 않고 레이어를 숨겨 1,000건 제한 초과 및 모바일 과부하를 방지한다.

#### 3) 지형(Terrain) / 음영기복(Hillshade) 외부 DEM 확장 슬롯 (선택)
- 브이월드 DEM 미제공에 대비해, 사용자가 외부 공개 DEM 타일(예: AWS Terrarium, 자체 호스팅 DEM)을 연결할 수 있는 선택 옵션을 열어둔다.
  - `VWorldTerrainConfig`: `{ tiles: string[]; encoding?: 'terrarium' | 'mapbox'; tileSize?: number; exaggeration?: number }`
  - Web: `raster-dem` source + `map.setTerrain({ source, exaggeration })` + 선택 `hillshade` 레이어.
  - RN: `RasterDEMSource` + `Layer(type="hillshade")`로 음영기복 지원(3D 지형 메시는 MapLibre Native 제약으로 미지원임을 타입 JSDoc에 명시).

---

### Track 6. StaticMap API 2.0 & 범례이미지 API 2.0 유틸리티

#### `vworld-map-core/src/staticImage.ts`
```ts
export type VWorldStaticBasemap = 'GRAPHIC' | 'GRAPHIC_WHITE' | 'GRAPHIC_NIGHT' | 'PHOTO' | 'PHOTO_HYBRID';

export interface VWorldStaticMarker {
  coordinate: [number, number]; // [lng, lat]
  label?: string;
  color?: string;
}

export interface VWorldStaticMapOptions extends VWorldRequestOptions {
  center: [number, number];
  zoom: number;                    // 6~18 클램프
  width: number;                   // 1~1024 클램프
  height: number;                  // 1~1024 클램프
  basemap?: VWorldStaticBasemap;   // @default 'GRAPHIC'
  format?: 'png' | 'jpeg' | 'bmp'; // @default 'png'
  layers?: string[];               // 주제도 오버레이 (최대 4개)
  styles?: string[];
  markers?: VWorldStaticMarker[];
  route?: {
    coordinates: [number, number][];
    color?: string;
    width?: number;
  };
}

export interface VWorldLegendOptions extends VWorldRequestOptions {
  layer: string;
  style?: string;                  // 생략 시 layer와 동일
  format?: 'png' | 'jpeg' | 'bmp'; // @default 'png'
  type?: 'ALL' | 'POINT' | 'LINE' | 'POLYGON';
}

export function getVWorldStaticMapUrl(options: VWorldStaticMapOptions): string;
export function getVWorldLegendUrl(options: VWorldLegendOptions): string;
```
- **활용**: Web(`<img>`)과 RN(`<Image source={{ uri }} />`) 모두 별도 MapLibre 인스턴스 없이 리스트 썸네일·공유 카드·WMS 범례 패널에 즉시 사용할 수 있다. `vworld-map-web`과 `vworld-map-rn`에서 두 함수를 그대로 re-export한다.

---

## 5. 단계별 PR 분할 및 검증 계획

각 PR은 독립적으로 리뷰·머지 가능하고 기존 API와 하위 호환되도록 분할한다.

| 순서 | 브랜치(예시) | 대상 패키지 | 포함 내용 | 필수 검증 |
|---|---|---|---|---|
| **PR 1** | `feat/core-redact-and-request-options` | `core`, `web`, `rn` | `redactVWorldUrl`/`isVWorldTileError` 확장, web 중복 제거, `VWorldRequestOptions`, `LAYER_PRESETS` 실타일 검증·보정 | `core`/`web`/`rn` 단위 테스트 + `typecheck`/`lint`/`build` |
| **PR 2** | `feat/wms-overlay-and-static-utils` | `core`, `web`, `rn`, `apps/*` | `wms.ts` + `<VWorldWmsOverlay>` (행정구역 5종·연속지적도·주제도 169종 프리셋), `staticImage.ts` (`getVWorldStaticMapUrl`, `getVWorldLegendUrl`) | Web Playwright E2E + RN Jest 테스트 + 예제 앱 토글 UI 확인 |
| **PR 3** | `feat/admin-boundary-geojson` | `core`, `web`, `rn`, `apps/*` | `adminBoundary.ts` + `<AdminBoundaryLayer>` (OGC API Features / 2D데이터 API, 자동 줌 전환, 코드 필터, 클릭·강조, MultiPolygon) | 응답 정규화 단위 테스트 + Web E2E + RN Jest + 실키 CORS/페이로드 확인 |
| **PR 4** | `feat/satellite-hybrid-and-overseas` | `core`, `web`, `rn` | `hybridOverlay`/`hybridOpacity` 스타일 무재생성 토글, `getVWorldOverseasSatelliteUrl` | Web/RN 스타일 단위 테스트 + E2E 깜빡임/레이어 상태 확인 |
| **PR 5** | `feat/vector-tile-overlay` | `core`, `web`, `rn` | `.pbf` 좌표축·스타일 스펙 실서버 PoC 확정 → `vectorTile.ts` + `<VWorldVectorOverlay>` (`poi`, `traffic`) | 실서버 `.pbf` 디코딩 검증 + Web/RN 렌더 확인 |
| **PR 6** | `feat/3d-camera-and-building-extrusion` | `core`, `web`, `rn`, `apps/*` | RN `pitch`/`bearing` 카메라 제어, `building3d.ts` + `<BuildingExtrusionLayer>` (`fill-extrusion`), 외부 DEM `terrain`/`hillshade` 슬롯 | RN Jest + Web E2E 3D 틸트/압출 렌더 + 고줌 보호 동작 테스트 |

---

## 6. 구현 착수 전 실키 확인 체크리스트

PR 1~6 구현 시 실서버 동작을 확정해야 할 항목은 다음과 같다.

- [ ] **PR 1 전**: `Satellite` / `Hybrid` / `white` / `midnight`의 z18·z19 실제 타일 응답 확인 (`LAYER_PRESETS`)
- [ ] **PR 2 전**: WMS 1.3.0 `crs=EPSG:3857&bbox={bbox-epsg-3857}` 요청 시 RN 네이티브 및 Web에서 `domain` 파라미터 동작 및 연속지적도(`lp_pa_cbnd_bubun`)·행정구역(`lt_c_adsigg`) 타일 정상 렌더링 확인
- [ ] **PR 3 전**: OGC API Features (`lt_c_adsido`~`lt_c_adri`) 브라우저 직접 `fetch` CORS 헤더·응답 속도·필드명 실제 확인
- [ ] **PR 5 전**: `백터지도 API` `.pbf`의 `{x}/{y}` vs `{y}/{x}` 실제 좌표 순서, MVT `source-layer`명, `getStyle` 반환 JSON 구조 확인
- [ ] **PR 6 전**: `lt_c_spbd`(도로명주소 건물) 피처의 층수/높이 속성 실제 존재 여부 확인
