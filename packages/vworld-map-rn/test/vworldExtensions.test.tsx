import React from 'react';
import { create, act } from 'react-test-renderer';
import {
  VWorldMapView,
  AdminBoundaryLayer,
  VWORLD_HYBRID_LAYER_ID,
  VWORLD_HYBRID_SOURCE_ID,
  ADMIN_CODE_PROP,
  type AdminBoundaryFeatureCollection,
} from '../src';

const SAMPLE_BOUNDARIES: AdminBoundaryFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [127.02, 37.49],
              [127.06, 37.49],
              [127.06, 37.53],
              [127.02, 37.53],
              [127.02, 37.49],
            ],
          ],
        ],
      },
      properties: {
        sig_cd: '11680',
        sig_kor_nm: '강남구',
        full_nm: '서울특별시 강남구',
      },
    },
  ],
};

describe('VWorldMapView independent Hybrid overlay (RN)', () => {
  it('toggles hybridOverlay and hybridOpacity without changing the base mapStyle reference', () => {
    const transform = (url: string) => url.replace('https://api.vworld.kr', 'https://proxy.example.com');
    let tree!: ReturnType<typeof create>;

    act(() => {
      tree = create(
        <VWorldMapView
          apiKey="TEST_KEY"
          mapType="satellite"
          hybridOverlay={false}
          hybridOpacity={0.5}
          tileUrlTransform={transform}
        />,
      );
    });

    const mapNode1 = tree.root.findByType('Map' as any);
    const initialMapStyle = mapNode1.props.mapStyle;
    const rasterSource = tree.root.findByType('RasterSource' as any);
    expect(rasterSource.props.id).toBe(VWORLD_HYBRID_SOURCE_ID);
    expect(rasterSource.props.tiles[0]).toContain('https://proxy.example.com/req/wmts/1.0.0/TEST_KEY/Hybrid/');

    const hybridLayer1 = tree.root.findByProps({ id: VWORLD_HYBRID_LAYER_ID });
    expect(hybridLayer1.props.layout).toEqual({ visibility: 'none' });
    expect(hybridLayer1.props.paint).toEqual({ 'raster-opacity': 0.5 });

    act(() => {
      tree.update(
        <VWorldMapView
          apiKey="TEST_KEY"
          mapType="satellite"
          hybridOverlay={true}
          hybridOpacity={0.85}
          tileUrlTransform={transform}
        />,
      );
    });

    const mapNode2 = tree.root.findByType('Map' as any);
    // Base mapStyle reference MUST stay identical so native MapLibre never flashes/reloads.
    expect(mapNode2.props.mapStyle).toBe(initialMapStyle);

    const hybridLayer2 = tree.root.findByProps({ id: VWORLD_HYBRID_LAYER_ID });
    expect(hybridLayer2.props.layout).toEqual({ visibility: 'visible' });
    expect(hybridLayer2.props.paint).toEqual({ 'raster-opacity': 0.85 });

    act(() => {
      tree.unmount();
    });
  });
});

describe('AdminBoundaryLayer (RN)', () => {
  it('renders MultiPolygon boundaries with selectedCode highlight and fires onBoundaryPress', () => {
    const onBoundaryPress = jest.fn();
    let tree!: ReturnType<typeof create>;

    act(() => {
      tree = create(
        <VWorldMapView apiKey="TEST_KEY" mapType="base">
          <AdminBoundaryLayer
            id="sigg-test"
            level="sigg"
            data={SAMPLE_BOUNDARIES}
            selectedCode="11680"
            onBoundaryPress={onBoundaryPress}
          />
        </VWorldMapView>,
      );
    });

    const source = tree.root.findByProps({ id: 'sigg-test-source' });
    expect(source.props.data.features).toHaveLength(1);
    expect(source.props.data.features[0].properties[ADMIN_CODE_PROP]).toBe('11680');

    const fillLayer = tree.root.findByProps({ id: 'sigg-test-fill' });
    expect(Array.isArray(fillLayer.props.paint['fill-color'])).toBe(true);
    expect(fillLayer.props.paint['fill-color'][0]).toBe('case');

    act(() => {
      source.props.onPress({
        nativeEvent: {
          features: [source.props.data.features[0]],
        },
      });
    });

    expect(onBoundaryPress).toHaveBeenCalledWith(
      expect.objectContaining({
        code: '11680',
        name: '강남구',
        fullName: '서울특별시 강남구',
        level: 'sigg',
      }),
    );

    act(() => {
      tree.unmount();
    });
  });

  it('fetches boundaries by codes via fetcher and redacts API keys on error', async () => {
    const onDataLoaded = jest.fn();
    const onError = jest.fn();
    const okFetcher = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => SAMPLE_BOUNDARIES,
    })) as unknown as typeof fetch;

    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <VWorldMapView apiKey="SECRET_KEY_RN">
          <AdminBoundaryLayer
            level="sigg"
            source="ogc"
            codes={['11680']}
            fetcher={okFetcher}
            onDataLoaded={onDataLoaded}
            onError={onError}
          />
        </VWorldMapView>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    expect(okFetcher).toHaveBeenCalledTimes(1);
    expect(onDataLoaded).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();

    const failFetcher = jest.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    act(() => {
      tree.update(
        <VWorldMapView apiKey="SECRET_KEY_RN">
          <AdminBoundaryLayer
            level="sigg"
            source="ogc"
            codes={['11650']}
            fetcher={failFetcher}
            onDataLoaded={onDataLoaded}
            onError={onError}
          />
        </VWorldMapView>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    expect(onError).toHaveBeenCalledTimes(1);
    const errMsg = onError.mock.calls[0][0].message as string;
    expect(errMsg).not.toContain('SECRET_KEY_RN');
    expect(errMsg).toContain('key=***');

    act(() => {
      tree.unmount();
    });
  });

  it('skips fetching when codes contains only invalid entries and keeps mapStyle stable on undefined->true hybrid', async () => {
    const fetcher = jest.fn();
    let tree!: ReturnType<typeof create>;

    act(() => {
      tree = create(
        <VWorldMapView apiKey="TEST_KEY" mapType="satellite">
          <AdminBoundaryLayer level="sigg" codes={['bad!code']} fetcher={fetcher as any} />
        </VWorldMapView>,
      );
    });
    const styleBefore = tree.root.findByType('Map' as any).props.mapStyle;

    act(() => {
      tree.update(
        <VWorldMapView apiKey="TEST_KEY" mapType="satellite" hybridOverlay={true}>
          <AdminBoundaryLayer level="sigg" codes={['bad!code']} fetcher={fetcher as any} />
        </VWorldMapView>,
      );
    });
    const styleAfter = tree.root.findByType('Map' as any).props.mapStyle;
    expect(styleAfter).toBe(styleBefore);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    expect(fetcher).not.toHaveBeenCalled();

    act(() => {
      tree.unmount();
    });
  });
});
