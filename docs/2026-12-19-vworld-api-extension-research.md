# 브이월드 OpenAPI 기능 확장 조사 및 Web/RN 적용성 검토

- **작성일**: 2026-12-19
- **기준 코드**: `origin/main` (`34b6b8b`, `vworld-map-core` / `vworld-map-web` / `vworld-map-rn` 1.1.0)
- **조사 대상**: 브이월드 API 레퍼런스 (`https://www.vworld.kr/dev/v4apiRefer.do` 및 하위 17개 카테고리 문서)
- **목적**: MapLibre 기반 통합 모노레포(`maplibre-gl` v6 + `@maplibre/maplibre-react-native` v11)에서 확장 가능한 브이월드 기능을 식별하고, 우선 검토 4종(벡터지도·위성사진지도·3D 지도·행정구역 경계표시)과 기타 유용 API의 Web/RN 적용 가능성과 구현 전략을 정리한다.
- **후속 상세 설계 문서**: [2026-12-19-vworld-api-extension-plan.md](./2026-12-19-vworld-api-extension-plan.md) (검색 API 2.0 / Geocoder API 2.0 제외, 나머지 전 항목 구체적 구현 방안)

---

## 1. 요약 (의사결정 매트릭스)

| 기능 | 현행 상태 (`origin/main`) | Web (`maplibre-gl` v6) | RN (`maplibre-react-native` v11) | 권장 우선순위 | 비고 |
|---|---|---|---|---|---|
| **위성사진지도** | **이미 구현됨** (`Satellite`/`Hybrid`) | 지원 완료 | 지원 완료 | 보완 (P1) | `LAYER_PRESETS` 줌 한계 검증, Hybrid 독립 토글, 해외 위성 테마(36종) 확장 가능 |
| **행정구역 경계표시** | 미구현 | **가능 (WMS + GeoJSON)** | **가능 (WMS + GeoJSON)** | **최우선 (P0)** | WMS 래스터 오버레이 + OGC API Features/2D데이터 API GeoJSON 2트랙 권장 |
| **벡터지도** | 미구현 | **부분 가능 (오버레이)** | **부분 가능 (오버레이)** | 검토/실험 (P2) | 브이월드 `.pbf`는 `poi`·`traffic` 2종 한정(풀 베이스맵 MVT 아님), 좌표축 순서 검증 필요 |
| **3D 지도** | 미구현 (Web `pitch`만 지원) | **제한적 (2.5D 압출)** | **제한적 (2.5D 압출)** | 보류/대안 (P3) | 브이월드 3D 타일·DEM 공개 REST API 없음(Cesium SDK 전용). `fill-extrusion` 2.5D + RN `pitch` 노출이 현실적 대안 |
| **연속지적도 / WMS 주제도** | 미구현 | **가능** | **가능** | 높음 (P1) | 행정구역 WMS 컴포넌트 재사용으로 169종 주제도·연속지적도 일괄 확장 |
| **검색 / Geocoder API** | 미구현 | 가능 (프록시 권장) | 가능 | **범위 제외** | 약관(실시간 전용·저장 금지) 및 지도 렌더링 범위 분리로 이번 확장 계획에서 제외 |
| **StaticMap / 범례이미지** | 미구현 | **가능** | **가능** | 보통 (P2) | URL 빌더 수준으로 `vworld-map-core`에 초경량 추가 가능 |

---

## 2. 브이월드 OpenAPI 레퍼런스 전체 현황 (17개 카테고리)

`https://www.vworld.kr/dev/v4apiRefer.do`에서 확인한 전체 API 목록은 다음과 같다.

1. **WMTS/TMS API** (`WMTS 1.0.0`, `TMS 1.0.0`) — 현재 저장소가 사용 중인 2D 래스터 배경지도 타일
2. **백터지도 API** (`1.0`) — `poi`, `traffic` 대상 직접 `.pbf` 벡터 타일 및 스타일 엔드포인트
3. **WMS/WFS API** (`1.0`, `2.0`) — WMS 1.3.0 / WFS 1.1.0, 25개 분류 169개 레이어(행정구역·지적도·도로명주소·도시계획 등)
4. **2D데이터 API** (`1.0`, `2.0`) — 158개 데이터셋 GeoJSON/GML 조회(`geomFilter`, `attrFilter` 지원)
5. **OGC API (Beta)** (`Maps`, `Styles`, `Features`, `Tiles`) — RESTful OGC 표준 엔드포인트, **`Access-Control-Allow-Origin: *` 공식 지원**
6. **검색 API** (`1.0`, `2.0`) — `PLACE`, `ADDRESS`, `DISTRICT`, `ROAD` 키워드 검색
7. **Geocoder API** (`1.0`, `2.0`) — `GetCoord`(주소→좌표), `GetAddress`(좌표→주소)
8. **StaticMap API** (`1.0`, `2.0`) — 정적 지도 이미지 생성(최대 `1024x1024`, 마커·경로·주제도 합성)
9. **범례이미지 API** (`1.0`, `2.0`) — 71개 레이어 범례 이미지(`GetLegendGraphic`)
10. **국가중점데이터API** — 115개 융합·부동산·국가공간 개방데이터(WMS/WFS/속성)
11. **2D지도 API** (`1.0`, `2.0`, `3.0 Beta`) — OpenLayers 기반 JS SDK
12. **웹지엘 3D지도 API** (`2.0`, `3.0`) — Cesium 번들 WebGL 3D JS SDK
13. **3D분석ㆍ시뮬레이션 API** (`1.0`, `2.0`) — WebGL 3D 3.0 기반 클러스터/그리드/히트맵/헥스빈
14. **2D모바일 API** (`1.0`, `2.0 Beta`) — iOS XCFramework / Android AAR 전용 SDK
15. **3D모바일 API** (`1.0`, `2.0`, `3.0 Beta`) — iOS/Android 네이티브 3D SDK
16. **3D데스크톱 API** (`2.0`) — Windows 32-bit C/S DLL
17. **다운로드 카탈로그 API** (`1.0`) — SHP/CSV 다운로드 메타데이터 목록 조회

---

## 3. 우선 검토 4개 기능 상세 분석 (Web & RN)

### 3.1 위성사진지도 (Satellite / Aerial Imagery)

#### 현재 구현 현황 (`origin/main` 기준)
- `vworld-map-core`의 `createVWorldStyle` 및 `getVWorldTileUrl`이 이미 `satellite`(`Satellite`, `.jpeg`)와 `hybrid`(`Satellite` 위 `Hybrid` `.png` 스택)를 생성한다.
- `vworld-map-web`은 `layerType="Satellite" | "Hybrid"`, `vworld-map-rn`은 `mapType="satellite" | "hybrid"`로 양쪽 모두 동작한다.

#### 이번 조사에서 확인된 개선·확장 포인트
1. **`LAYER_PRESETS` 최대 줌 불일치 점검 필요**
   - 현재 `packages/vworld-map-core/src/layerPresets.ts`:
     - `base: 19`, `gray: 19`, `midnight: 19`, `hybrid: 18`, `satellite: 18`
   - 브이월드 WMTS 1.0.0 공식 레퍼런스 기재 범위:
     - `Base`: `6~19` (`png`)
     - `white`(`gray`): `6~18` (`png`)
     - `midnight`: `6~18` (`png`)
     - `Hybrid`: `6~19` (`png`)
     - `Satellite`: `6~19` (`jpeg`)
   - 실제 타일 서버가 z19에서 `Satellite`/`Hybrid`를 정상 반환하는지, `white`/`midnight`가 z19에서 404/예외를 반환하는지 실키로 검증한 뒤 `LAYER_PRESETS` 보정을 검토할 가치가 있다.
2. **Hybrid 라벨 오버레이 분리 제어**
   - 현재는 `mapType`을 통째로 전환해 스타일을 재생성한다. 위성 배경을 유지한 채 라벨 오버레이만 켜고 끄거나 불투명도를 조절하는 옵션이 있으면 지도 깜빡임 없이 전환할 수 있다.
3. **해외 위성영상 테마 36종 확장 (선택)**
   - 브이월드 WMTS/OGC Tiles는 `cities`(z6~18)와 `disaster`(z6~16) 해외 위성영상 테마를 제공한다(`/req/wmts/1.0.0/{key}/Satellite/themes/{category}/{year}/{city}/{z}/{col}/{row}.{ext}`). 단, 국내 중심 서비스라면 수요 확인 후 도입한다.
4. **Web/RN Prop 네이밍 정합성**
   - Web은 `layerType` (`'Base' | 'Satellite' | 'Hybrid' | 'gray' | 'midnight'`), RN은 `mapType` (`'base' | 'satellite' | 'hybrid' | 'gray' | 'midnight'`)으로 이원화되어 있어 신규 기능 추가 시 `vworld-map-core` 도메인 타입을 기준으로 통일하는 것이 바람직하다.

---

### 3.2 행정구역 경계표시 (Administrative Boundaries) — **최우선 추천**

#### 브이월드 제공 API
행정구역 경계는 **WMS/WFS 2.0**, **2D데이터 API 2.0**, **OGC API (Beta)** 세 경로로 모두 제공된다.

| 행정단계 | WMS 레이어명 | WFS / 2D데이터 ID | OGC API Collection ID | 주요 속성 |
|---|---|---|---|---|
| 광역시도 | `lt_c_adsido` | `lt_c_adsido_info` (`LT_C_ADSIDO_INFO`) | `lt_c_adsido` | `ctprvn_cd`, `ctp_kor_nm`, `ctp_eng_nm` |
| 시군구 | `lt_c_adsigg` | `lt_c_adsigg_info` (`LT_C_ADSIGG_INFO`) | `lt_c_adsigg` | `sig_cd`, `full_nm`, `sig_kor_nm` |
| 읍면동 | `lt_c_ademd` | `lt_c_ademd_info` (`LT_C_ADEMD_INFO`) | `lt_c_ademd` | `emd_cd`, `full_nm`, `emd_kor_nm` |
| 리 | `lt_c_adri` | `lt_c_adri_info` (`LT_C_ADRI_INFO`) | `lt_c_adri` | `li_cd`, `full_nm`, `li_kor_nm` |
| 행정동(센서스) | `lt_c_cademd` | `lt_c_cademd` | — | 센서스 행정동 경계 |

#### Web & RN 적용 방안 (2트랙 아키텍처 권장)

##### 트랙 A: WMS 1.3.0 래스터 타일 오버레이 (경량·전국 범위 표시)
- **URL 템플릿**:
  `https://api.vworld.kr/req/wms?service=WMS&version=1.3.0&request=GetMap&key={key}&domain={domain}&layers={layer}&styles={layer}&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=TRUE`
- **Web (`maplibre-gl` v6)**: `type: 'raster'` 소스의 `tiles`에 `{bbox-epsg-3857}` 플레이스홀더를 그대로 지원한다.
- **RN (`@maplibre/maplibre-react-native` v11)**: `RasterSource`의 `tileUrlTemplates`가 `{bbox-epsg-3857}`를 네이티브로 지원한다.
- **장점**:
  - 1,000건 피처 상한이나 대용량 폴리곤 정점 파싱 부담이 없어 전국/광역 줌에서도 빠르고 안정적이다.
  - 한 요청에 최대 4개 레이어 동시 합성 가능.
- **한계**: 브이월드 기본 스타일 고정(선 색·두께 변경 불가), 개별 행정구역 클릭 하이라이트 불가.

##### 트랙 B: GeoJSON 벡터 오버레이 (인터랙티브 선택·스타일 커스터마이징)
- **데이터 소스 선택**:
  1. **OGC API Features (Beta)**: `https://api.vworld.kr/ogc/features/collections/{collectionId}/items?f=application/geo+json&limit=1000&key={key}&domain={domain}`
     - **`Access-Control-Allow-Origin: *`을 공식 지원**해 브라우저에서 프록시 없이 직접 `fetch` 가능(단, Beta 표기이므로 향후 스펙 변경 가능성 감안).
     - `bbox`, CQL2 `filter` 지원. (문서상 `/items/{featureId}` 단건 조회는 4개 행정경계에서 404가 발생하므로 `/items` + `bbox`/`filter`를 사용해야 함.)
  2. **2D데이터 API 2.0**: `https://api.vworld.kr/req/data?service=data&version=2.0&request=GetFeature&data={DATASET_ID}&format=json&...`
     - 4개 행정경계 모두 **단독 검색(`attrFilter`만으로 조회)**을 지원해 `attrFilter=sig_cd:=:11680`처럼 특정 구역만 정확히 가져올 수 있다.
     - 브라우저는 CORS 제약으로 프록시 또는 JSONP가 필요하고, RN 네이티브 `fetch`는 `domain` 파라미터만 맞추면 직접 호출 가능하다.
- **Web & RN 렌더링**:
  - Web: GeoJSON source + `fill` / `line` / `symbol`(라벨) 레이어 (기존 `PolygonArea` 패턴 확장, MultiPolygon 지원 필수).
  - RN: `GeoJSONSource` + `Layer`(`fill`/`line`) — 기존 `PolygonArea`는 단일 `Polygon`만 받으므로 행정구역(도서지역 포함 `MultiPolygon` 다수) 대응용 `FeatureCollection` 기반 `<AdminBoundaryLayer>` 신설이 적절하다.
- **성능 주의사항**: 전국 읍면동/리를 한 번에 불러오면 `size=1000` 제한에 걸리고 모바일 메모리를 과점유한다. 특정 행정코드 필터 조회 또는 **뷰포트 `bbox` + 줌 레벨별 자동 계층 전환**(예: z6~9 시도 → z10~12 시군구 → z13~15 읍면동 → z16+ 리)으로 설계해야 한다.

---

### 3.3 벡터지도 (Vector Map / MVT)

#### 브이월드 제공 현황
- 브이월드 `백터지도 API 1.0`은 자사 JS SDK 전용이 아니라 **직접 `.pbf` 벡터 타일 엔드포인트**를 공개하고 있다.
  - 벡터 타일: `https://api.vworld.kr/req/wmts/vector/getTile/{key}/{layer}/{tileMatrix}/{tileRow}/{tileCol}.pbf` (`z6~19`)
  - 스타일: `https://api.vworld.kr/req/wmts/vector/getStyle/{key}/{스타일명}` (`vectorStylePoi`, `vectorStyleTraffic`)
  - 벡터용 배경 래스터: `https://api.vworld.kr/req/wmts/vector/{key}/{layer}/{tileMatrix}/{tileRow}/{tileCol}.png` (`Base`)

#### 핵심 제약 및 Web/RN 적용성
1. **레이어 범위 한계 (가장 중요)**:
   - 제공되는 `.pbf` 레이어는 **`poi`와 `traffic` 2종뿐**이다.
   - Mapbox/OSM 스타일의 **풀 벡터 베이스맵**(도로·건물·수계·녹지·라벨을 클라이언트에서 자유 테마링하는 벡터 지도)은 브이월드 OpenAPI에서 제공하지 않는다.
2. **좌표 순서 주의 (`tileRow` / `tileCol` 반전)**:
   - 브이월드 `백터지도 API` 문서 예시는 `.../poi/11/1746/793.pbf`로 되어 있어, 기존 WMTS(`.../Base/11/793/1746.png`, `{z}/{y}/{x}`)와 X/Y 순서가 반전(`{z}/{x}/{y}`)되어 있다. MapLibre `tiles` 템플릿 적용 전 실제 서버 응답 검증이 필수다.
3. **Web & RN 기술 적용성**:
   - Web(`maplibre-gl` v6 `vector` source)과 RN(`@maplibre/maplibre-react-native` v11 `VectorSource` + `Layer`) 모두 `.pbf` MVT 타일 렌더링을 네이티브로 지원한다.
   - 다만 `getStyle` 응답이 MapLibre Style Spec v8 포맷인지, 브이월드 독자/OpenLayers 포맷인지 확인이 필요하며, `source-layer` 이름과 피처 속성 스키마를 파싱해 MapLibre 레이어 스타일로 매핑하는 어댑터가 필요하다.
4. **결론**:
   - "풀 벡터 배경지도" 기대치에는 부합하지 않으므로 우선순위를 P2(실험)로 둔다.
   - 기존 래스터 배경(또는 벡터용 경량 `Base` 래스터) 위에 **POI·실시간/도로 교통 벡터 오버레이**를 얹는 용도로는 Web·RN 양쪽 모두 확장 가능하다.

---

### 3.4 3D 지도 (3D Map / 3D Buildings / Terrain)

#### 브이월드 제공 현황
- **공개 REST API 부재**: 브이월드 OpenAPI 레퍼런스에는 원시 3D Tiles(`tileset.json`, `b3dm`), 3D 건물 모델 다운로드, 원시 DEM/Quantized-Mesh 지형 타일 엔드포인트가 **공개되어 있지 않다**(`2D데이터 API`의 `입체모형` 분류도 현재 0건).
- 브이월드의 3D 지형과 `LoD1~4` 3D 건물 모델은 자사 `웹지엘 3D지도 API`(Cesium 번들) 및 `3D모바일 API`(iOS/Android 네이티브 SDK) 내부 프로토콜로만 제공된다.

#### Web & RN 적용성 분석
1. **브이월드 네이티브 3D(LoD1~4 텍스처 + 브이월드 지형) 직접 연동 — 불가 (MapLibre 구조 내)**
   - MapLibre GL JS / MapLibre Native가 소비할 수 있는 공개 3D 타일·DEM 엔드포인트가 없다.
   - 브이월드 `웹지엘 3D지도 API`(Cesium)를 별도 컴포넌트로 감싸더라도 Web 전용이며, RN에서는 별도 `3D모바일 API` 네이티브 브리지를 새로 짜야 해 본 저장소의 "MapLibre 기반 Web/RN 통합 컴포넌트 모델" 원칙과 크게 괴리된다.
2. **현실적 대안 — MapLibre 기반 2.5D 지도 (Web·RN 공통 가능)**
   - **카메라 틸트(`pitch`)·회전(`bearing`) 정합성 확보**:
     - `vworld-map-web`은 이미 `pitch`(0~60)·`bearing` prop을 지원한다.
     - `vworld-map-rn`은 `onCameraChanged`로 `pitch`/`heading`을 읽기만 하고 `VWorldMapViewProps`나 `VWorldMapHandle.flyTo`에서 `pitch`/`bearing` 제어를 노출하지 않는다 → RN 카메라 API에 `pitch`/`bearing` 제어를 추가하는 것은 저비용으로 가능하다.
   - **2.5D 건물 압출 (`fill-extrusion`)**:
     - 브이월드 WFS / 2D데이터 API / OGC API Features에서 도로명주소 건물(`lt_c_spbd`)이나 국가중점데이터 건물 속성(층수·높이)을 GeoJSON으로 가져와 MapLibre `fill-extrusion` 레이어(Web·RN 양쪽 지원)로 3차원 박스형 건물을 그릴 수 있다.
     - 단, `maxfeatures=1000` 제한이 있어 고줌(예: z16+) 좁은 뷰포트 한정 조회 또는 자체 백엔드 타일링이 필요하다.
   - **3D 지형(Terrain) 기복**:
     - Web(`maplibre-gl` v6)은 `raster-dem` + `setTerrain`을 지원하지만 브이월드가 DEM을 주지 않으므로 외부 공개 DEM(AWS Terrarium 등)을 조합해야 한다.
     - RN(`@maplibre/maplibre-react-native` v11)은 `RasterDEMSource`로 음영기복(`hillshade`)은 가능하지만 MapLibre Native의 3D 지형 메시 지원은 Web 대비 제약이 커서 Web/RN 동등 품질 확보가 어렵다.

---

## 4. 기타 유용한 브이월드 API 확장 후보

우선 4개 기능 외에 본 라이브러리의 가치를 크게 높일 수 있는 API를 우선순위 순으로 정리한다.

### 4.1 범용 WMS 주제도 오버레이 & 연속지적도 (높음, P1)
- **연속지적도**: WMS `lp_pa_cbnd_bubun`(부번) / `lp_pa_cbnd_bonbun`(본번), 스타일 `*_line` 지원. 부동산·토지·현장조사 앱에서 행정구역 경계 다음으로 수요가 높다.
  - 2D데이터 API(`LP_PA_CBND_BUBUN`)는 PNU 단건 조회로 필지 폴리곤·지번·공시지가(`jiga`)를 가져올 수 있다(단, `geomFilter` 면적 **2 km² 상한** 주의).
- **기타 주요 주제도 (총 169종)**:
  - 용도지역지구(`lt_c_uq111` 등), 도시계획시설(`lt_c_upisuq151`~`171`)
  - 도로명주소 건물(`lt_c_spbd`), 도로(`lt_l_sprd`)
  - 교통 CCTV(`lt_p_utiscctv`), 표준노드/링크(`lt_p_moctnode`, `lt_l_moctlink`)
- **확장 효율**: 행정구역 경계용 `<VWorldWmsOverlay>`를 범용화하고 주요 레이어 프리셋 상수만 `vworld-map-core`에 제공하면 Web·RN 양쪽에서 즉시 169종을 모두 활용할 수 있다.

### 4.2 Geocoder API 2.0 & 검색 API 2.0 클라이언트 (이번 범위 제외)
- **Geocoder API 2.0** (`https://api.vworld.kr/req/address`):
  - `GetCoord`(주소→좌표, `PARCEL`/`ROAD`): **일 40,000건 제한**
  - `GetAddress`(좌표→주소, `PARCEL`/`ROAD`/`BOTH`): 일일 제한 없음
  - **약관 주의**: *"API 요청은 실시간으로 사용하셔야 하며 별도의 저장장치나 데이터베이스에 저장할 수 없습니다"* — 문서 및 JSDoc에 영구 캐싱/DB 저장 금지 고지 필수.
- **검색 API 2.0** (`https://api.vworld.kr/req/search`):
  - `PLACE`(POI), `ADDRESS`(도로명/지번), `DISTRICT`(`L1`~`L4`), `ROAD` 검색 지원. `bbox` 파라미터로 현재 지도 뷰포트 내 검색 연동 가능.
- **구조**: MapLibre 비의존 순수 TypeScript 함수(또는 경량 클라이언트)로 `vworld-map-core`에 두면 Web·RN 모두 동일하게 사용할 수 있다. 단, 브라우저 CORS 제약과 API 키 노출 방지를 위해 `endpointBaseUrl` 또는 커스텀 `fetcher` 주입 옵션을 기본 제공해야 한다.

### 4.3 StaticMap API 2.0 & 범례이미지 API 2.0 URL 빌더 (보통, P2)
- **StaticMap** (`https://api.vworld.kr/req/image?request=GetMap`): 최대 `1024x1024`, z6~18, 배경지도+주제도+마커+경로 합성 정적 이미지. Web/RN 리스트 썸네일·공유 카드·지도가 초기화되지 않은 상태의 미리보기에 유용.
- **범례이미지** (`GetLegendGraphic`, 71개 레이어): WMS 주제도 오버레이와 함께 범례 UI를 띄울 때 유용.
- 순수 URL 빌더 함수 몇 개만으로 `vworld-map-core`에 추가 가능해 유지보수 비용이 극히 낮다.

### 4.4 비추천 / 보류 항목
- **2D/3D 모바일 API SDK**: MapLibre RN과 렌더링 엔진이 중복되며 크로스플랫폼 단일 모델 유지 불가.
- **3D 데스크톱 API**: Windows 32-bit C/S 전용.
- **3D 분석·시뮬레이션 API**: 브이월드 Cesium WebGL 3.0 전용.
- **다운로드 카탈로그 API**: 파일 다운로드 메타데이터 용도로 지도 컴포넌트 라이브러리 범위 외.

---

## 5. 공통 아키텍처 및 보안 선행 과제

신규 VWorld API 기능을 넣기 전에 `vworld-map-core`에서 다음 사항을 먼저 정리해야 `AGENTS.md` 정책과 기존 보안 계약을 지킬 수 있다.

1. **`redactVWorldUrl` 확장 (필수 선행)**
   - 현재 `redactVWorldUrl`은 `/req/wmts/1.0.0/{key}/` 경로 패턴만 `***`로 치환한다.
   - WMS/WFS/2D데이터/검색/Geocoder/StaticMap/OGC API는 `?key=...` 쿼리 파라미터를 사용하고, 벡터 타일은 `/req/wmts/vector/getTile/{key}/` 경로를 사용한다.
   - 따라서 `redactVWorldUrl`이 쿼리 파라미터 `key=` 및 `/req/wmts/vector/.../{key}/` 경로까지 일괄 마스킹하도록 선행 확장해야 에러 로그·모니터링으로 키가 새지 않는다.
2. **`domain` 파라미터 및 프록시 지원**
   - 브이월드 공식 문서는 HTTPS 환경 및 비브라우저(RN 네이티브, 백엔드) 요청 시 등록 도메인과 일치하는 `domain` 파라미터 전달을 요구한다(불일치 시 `INCORRECT_KEY`).
   - 모든 신규 URL 빌더/클라이언트 옵션에 `domain?: string`과 프록시 재작성 훅(`urlTransform` 또는 `baseUrl`)을 일관되게 제공해야 한다.
3. **CORS 대응 전략**
   - 브라우저 직접 `fetch`가 필요한 기능은 **OGC API (Beta)**(`Access-Control-Allow-Origin: *`)를 1순위로 활용하되, 안정성·키 은닉이 필요한 프로덕션 환경에서는 앱의 백엔드 프록시를 거치는 경로를 기본 권장한다.
4. **MapLibre 의존성 격리 (`AGENTS.md` 규칙 3)**
   - URL 빌더, 레이어/데이터셋 프리셋 상수, GeoJSON/응답 타입, 검색·Geocoder 클라이언트는 모두 `vworld-map-core`에 두고, MapLibre 소스/레이어 마운트만 `vworld-map-web`과 `vworld-map-rn`에 어댑터로 구현한다.

---

## 6. 단계별 구현 로드맵 제안

| 단계 | 범위 | 대상 패키지 | 핵심 산출물 |
|---|---|---|---|
| **Phase 1 (기반 + 행정구역/지적도 WMS)** | `redactVWorldUrl` 확장, `LAYER_PRESETS` 실타일 줌 검증, 범용 WMS 오버레이(행정구역 4단계 + 연속지적도 프리셋) | `core`, `web`, `rn` | `getVWorldWmsTileUrl`, `VWORLD_WMS_LAYERS`, `<VWorldWmsOverlay>` |
| **Phase 2 (인터랙티브 행정경계 + StaticMap/범례)** | OGC API Features / 2D데이터 API 기반 행정구역 GeoJSON 레이어(클릭·강조·MultiPolygon), StaticMap/범례 URL 빌더 (검색·Geocoder 제외) | `core`, `web`, `rn` | `<AdminBoundaryLayer>`, `getVWorldStaticMapUrl`, `getVWorldLegendUrl` |
| **Phase 3 (벡터 오버레이 + 2.5D 확장 검증)** | `.pbf` 벡터 타일(`poi`/`traffic`) 실서버 좌표축·스타일 스펙 PoC, RN 카메라 `pitch`/`bearing` 제어 노출, 2.5D 건물 압출(`fill-extrusion`) PoC | `core`, `web`, `rn` | PoC 검증 후 별도 ADR/PR 결정 |

---

## 7. 미검증 항목 (구현 PR 전 실키 검증 필요)

본 문서는 브이월드 공식 API 레퍼런스 문서와 `origin/main` 코드베이스 정적 분석을 기반으로 작성되었으며, 다음 항목은 실제 VWorld API 키를 이용한 런타임 검증이 필요하다.

- [ ] `Satellite` / `Hybrid` / `white` / `midnight` 레이어의 z18~z19 실제 타일 응답 확인 (`LAYER_PRESETS` 보정 근거)
- [ ] `백터지도 API` `.pbf` 엔드포인트의 `{x}/{y}` vs `{y}/{x}` 실제 좌표 순서 및 `getStyle` 반환 JSON 스키마 확인
- [ ] `OGC API Features (Beta)` 행정구역 컬렉션의 실제 응답 속도, 페이로드 크기, 브라우저 CORS 헤더 동작 확인
- [ ] RN(`@maplibre/maplibre-react-native` v11) 환경에서 VWorld WMS 1.3.0 `{bbox-epsg-3857}` 타일 요청 시 `domain` 파라미터 및 렌더링 동작 확인
