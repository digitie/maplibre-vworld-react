// SPDX-License-Identifier: GPL-3.0-only
// 브이월드 확장 기능(키 마스킹·Hybrid 독립 토글·해외 위성 테마·행정구역 경계 트랙B) 단위 시험.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  redactVWorldUrl,
  isVWorldTileError,
  getVWorldStyle,
  getVWorldOverseasSatelliteUrl,
  getVWorldOverseasSatelliteStyle,
  VWORLD_HYBRID_LAYER_ID,
  VWORLD_HYBRID_SOURCE_ID,
  VWORLD_BASE_LAYER_ID,
  VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM,
  ADMIN_CODE_PROP,
  ADMIN_NAME_PROP,
  ADMIN_FULL_NAME_PROP,
  ADMIN_LEVEL_PROP,
  resolveAdminLevelForZoom,
  getVWorldOgcFeaturesUrl,
  getVWorldDataFeatureUrl,
  normalizeAdminFeatureCollection,
  extractAdminBoundaryItem,
} from '../dist/index.js';

test('redactVWorldUrl은 WMTS·벡터·TMS 경로 키와 ?key= 쿼리 키를 모두 마스킹한다', () => {
  assert.equal(
    redactVWorldUrl('https://api.vworld.kr/req/wmts/1.0.0/SECRET123/Base/11/793/1746.png'),
    'https://api.vworld.kr/req/wmts/1.0.0/***/Base/11/793/1746.png',
  );
  assert.equal(
    redactVWorldUrl('https://api.vworld.kr/req/wmts/vector/getTile/SECRET123/poi/11/1746/793.pbf'),
    'https://api.vworld.kr/req/wmts/vector/getTile/***/poi/11/1746/793.pbf',
  );
  assert.equal(
    redactVWorldUrl('https://api.vworld.kr/req/wms?service=WMS&key=SECRET123&layers=lt_c_adsido'),
    'https://api.vworld.kr/req/wms?service=WMS&key=***&layers=lt_c_adsido',
  );
  assert.equal(
    redactVWorldUrl('https://api.vworld.kr/ogc/features/collections/lt_c_adsigg/items?f=application/geo+json&key=SECRET123&domain=example.com'),
    'https://api.vworld.kr/ogc/features/collections/lt_c_adsigg/items?f=application/geo+json&key=***&domain=example.com',
  );
  assert.equal(
    redactVWorldUrl('https://api.vworld.kr/req/wmts/vector/getStyle/SECRET123?domain=example.com'),
    'https://api.vworld.kr/req/wmts/vector/getStyle/***?domain=example.com',
  );
  assert.equal(
    redactVWorldUrl('Request failed for https://api.vworld.kr/req/data?key=SECRET123&format=json (403 Forbidden)'),
    'Request failed for https://api.vworld.kr/req/data?key=***&format=json (403 Forbidden)',
  );
  assert.equal(redactVWorldUrl(undefined), undefined);
});

test('isVWorldTileError는 WMTS·WMS·OGC Tiles 오류를 식별한다', () => {
  assert.equal(
    isVWorldTileError({ error: { url: 'https://api.vworld.kr/ogc/tiles/collections/cities_2025_Oslo/tiles/WebMercatorQuad/11/596/1086' } }),
    true,
  );
  assert.equal(
    isVWorldTileError({ error: { url: 'https://api.vworld.kr/req/wms?layers=lt_c_adsido' } }),
    true,
  );
  assert.equal(
    isVWorldTileError({ error: { message: 'shader compile failed' } }),
    false,
  );
});

test('getVWorldStyle은 옵션 생략 시 기존 구조를 유지하고 hybridOverlay 옵션 시 독립 레이어를 포함한다', () => {
  const legacy = getVWorldStyle('KEY', 'Satellite');
  assert.deepEqual(Object.keys(legacy.sources), ['vworld-base']);
  assert.equal(legacy.layers.length, 1);

  const satWithHiddenHybrid = getVWorldStyle('KEY', 'Satellite', {
    hybridOverlay: false,
    hybridOpacity: 0.65,
  });
  assert.ok(satWithHiddenHybrid.sources[VWORLD_HYBRID_SOURCE_ID]);
  const hybridLayer = satWithHiddenHybrid.layers.find((l) => l.id === VWORLD_HYBRID_LAYER_ID);
  assert.ok(hybridLayer);
  assert.equal(hybridLayer.layout?.visibility, 'none');
  assert.equal(hybridLayer.paint?.['raster-opacity'], 0.65);

  const hybridWithClamp = getVWorldStyle('KEY', 'Hybrid', {
    hybridOverlay: true,
    hybridOpacity: 2.5,
  });
  const baseLayer = hybridWithClamp.layers.find((l) => l.id === VWORLD_BASE_LAYER_ID);
  assert.equal(baseLayer?.layout?.visibility, 'visible');
  assert.equal(baseLayer?.paint?.['raster-opacity'], 1);
});

test('getVWorldOverseasSatelliteUrl과 스타일 빌더는 WMTS(기본) 및 OGC Tiles 형식을 생성한다', () => {
  const wmtsUrl = getVWorldOverseasSatelliteUrl({
    apiKey: ' MY_KEY ',
    category: 'cities',
    year: 2025,
    city: 'Oslo',
  });
  assert.equal(
    wmtsUrl,
    'https://api.vworld.kr/req/wmts/1.0.0/MY_KEY/Satellite/themes/cities/2025/Oslo/{z}/{x}/{y}.png',
  );

  const ogcUrl = getVWorldOverseasSatelliteUrl({
    apiKey: 'MY_KEY',
    category: 'disaster',
    year: 2024,
    city: 'Noto',
    endpoint: 'ogc-tiles',
    domain: 'example.com',
  });
  assert.equal(
    ogcUrl,
    'https://api.vworld.kr/ogc/tiles/collections/disaster_2024_Noto/tiles/WebMercatorQuad/{z}/{y}/{x}?f=image%2Fpng&key=MY_KEY&domain=example.com',
  );

  const style = getVWorldOverseasSatelliteStyle({
    apiKey: 'MY_KEY',
    category: 'cities',
    year: 2025,
    city: 'Oslo',
  });
  assert.ok(style.sources['vworld-satellite']);
  assert.ok(style.sources['vworld-overseas-satellite']);
  assert.equal(style.sources['vworld-overseas-satellite'].maxzoom, VWORLD_OVERSEAS_SATELLITE_MAX_ZOOM.cities);

  assert.throws(
    () => getVWorldOverseasSatelliteUrl({ apiKey: 'K', category: 'cities', year: '..', city: 'Oslo' }),
    /Invalid VWorld overseas satellite year/,
  );
  assert.throws(
    () => getVWorldOverseasSatelliteUrl({ apiKey: 'K', category: 'cities', year: 2025, city: 'a/b' }),
    /Invalid VWorld overseas satellite city/,
  );
});

test('행정구역 URL 빌더 및 줌 단계 매핑이 정확히 동작한다', () => {
  assert.equal(resolveAdminLevelForZoom(7), 'sido');
  assert.equal(resolveAdminLevelForZoom(11), 'sigg');
  assert.equal(resolveAdminLevelForZoom(14), 'emd');
  assert.equal(resolveAdminLevelForZoom(17), 'ri');

  const ogcUrl = getVWorldOgcFeaturesUrl({
    apiKey: 'K1',
    domain: 'example.com',
    level: 'sigg',
    codes: ['11680', "11650'; DROP TABLE--"],
    limit: 50,
  });
  assert.ok(ogcUrl.includes('/ogc/features/collections/lt_c_adsigg/items?'));
  assert.ok(ogcUrl.includes('filter=sig_cd%3D%2711680%27'));
  assert.ok(!ogcUrl.includes('DROP'));

  const dataUrl = getVWorldDataFeatureUrl({
    apiKey: 'K1',
    level: 'emd',
    bbox: [126.95, 37.55, 127.0, 37.58],
    limit: 100,
  });
  assert.ok(dataUrl.includes('data=LT_C_ADEMD_INFO'));
  assert.ok(dataUrl.includes('geomFilter=BOX%28126.95%2C37.55%2C127%2C37.58%29'));

  assert.throws(
    () => getVWorldDataFeatureUrl({ apiKey: 'K1', level: 'emd', bbox: [NaN, 37.5, 127, 37.6] }),
    /finite numbers/,
  );
});

test('normalizeAdminFeatureCollection은 OGC GeoJSON과 2D데이터 API 응답을 MultiPolygon 포함 정규화한다', () => {
  const multiPolygon = {
    type: 'MultiPolygon',
    coordinates: [[[[126.9, 37.5], [127.0, 37.5], [127.0, 37.6], [126.9, 37.5]]]],
  };

  const ogcNormalized = normalizeAdminFeatureCollection(
    {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: multiPolygon,
          properties: { sig_cd: '11680', sig_kor_nm: '강남구', full_nm: '서울특별시 강남구' },
        },
      ],
    },
    'sigg',
  );
  assert.equal(ogcNormalized.features.length, 1);
  assert.equal(ogcNormalized.features[0].properties[ADMIN_CODE_PROP], '11680');
  assert.equal(ogcNormalized.features[0].properties[ADMIN_NAME_PROP], '강남구');
  assert.equal(ogcNormalized.features[0].properties[ADMIN_FULL_NAME_PROP], '서울특별시 강남구');
  assert.equal(ogcNormalized.features[0].properties[ADMIN_LEVEL_PROP], 'sigg');

  const item = extractAdminBoundaryItem(ogcNormalized.features[0].properties, 'sigg');
  assert.deepEqual(item?.code, '11680');
  assert.deepEqual(item?.name, '강남구');

  const dataApiOk = normalizeAdminFeatureCollection(
    {
      response: {
        status: 'OK',
        result: {
          featureCollection: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: multiPolygon,
                properties: { ctprvn_cd: '11', ctp_kor_nm: '서울특별시' },
              },
            ],
          },
        },
      },
    },
    'sido',
  );
  assert.equal(dataApiOk.features.length, 1);
  assert.equal(dataApiOk.features[0].properties[ADMIN_CODE_PROP], '11');

  const dataApiNotFound = normalizeAdminFeatureCollection(
    { response: { status: 'NOT_FOUND' } },
    'sido',
  );
  assert.equal(dataApiNotFound.features.length, 0);

  assert.throws(
    () =>
      normalizeAdminFeatureCollection(
        { response: { status: 'ERROR', error: { code: 'INCORRECT_KEY', text: '인증키 오류' } } },
        'sido',
      ),
    /INCORRECT_KEY/,
  );
});

test('잘못된 선택 코드로 필터 없는 전체 경계 URL을 만들지 않는다', () => {
  for (const build of [getVWorldOgcFeaturesUrl, getVWorldDataFeatureUrl]) {
    const query = { apiKey: 'K', level: 'sigg' };
    assert.throws(() => build({ ...query, codes: ["bad'code", ' '] }), /No valid/);
    assert.equal(build({ ...query, codes: [] }), build(query));
  }
});
