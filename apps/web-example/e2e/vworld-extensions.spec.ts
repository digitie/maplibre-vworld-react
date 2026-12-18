import { test, expect } from '@playwright/test';

// 1x1 transparent PNG bytes for deterministic mocked tile responses.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const MOCK_GANGNAM_OGC = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: '11680',
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [127.01, 37.48],
              [127.09, 37.48],
              [127.09, 37.54],
              [127.01, 37.54],
              [127.01, 37.48],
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

test('Hybrid independent toggle updates visibility and opacity without style reload', async ({ page }) => {
  await page.route('https://api.vworld.kr/req/wmts/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 }),
  );
  await page.route('https://api.vworld.kr/ogc/features/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/geo+json',
      body: JSON.stringify(MOCK_GANGNAM_OGC),
    }),
  );

  await page.goto('/extensions-regression.html');
  await page.waitForFunction(() => Boolean(window.__extMap), { timeout: 20_000 });

  // Initially hidden, 0 post-load style reloads.
  const initialState = await page.evaluate(() => {
    const map = window.__extMap!;
    return {
      visibility: map.getLayoutProperty('vworld-hybrid-layer', 'visibility'),
      opacity: map.getPaintProperty('vworld-hybrid-layer', 'raster-opacity'),
      styleLoads: window.__extStyleLoads,
    };
  });
  expect(initialState.visibility).toBe('none');
  expect(initialState.opacity).toBe(1);
  expect(initialState.styleLoads).toBe(0);

  // Toggle Hybrid ON and opacity to 0.5 — must NOT trigger style.load.
  await page.getByRole('button', { name: 'Toggle Hybrid' }).click();
  await page.getByRole('button', { name: 'Toggle Opacity' }).click();

  await page.waitForFunction(
    () =>
      window.__extMap?.getLayoutProperty('vworld-hybrid-layer', 'visibility') === 'visible' &&
      window.__extMap?.getPaintProperty('vworld-hybrid-layer', 'raster-opacity') === 0.5,
  );
  const styleLoadsAfterToggle = await page.evaluate(() => window.__extStyleLoads);
  expect(styleLoadsAfterToggle).toBe(0);
});

test('Overseas satellite theme requests Oslo WMTS tiles and mounts overseas source', async ({ page }) => {
  const overseasTileUrls: string[] = [];
  await page.route('https://api.vworld.kr/req/wmts/**', (route) => {
    const url = route.request().url();
    if (url.includes('/Satellite/themes/cities/2025/Oslo/')) {
      overseasTileUrls.push(url);
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
  });
  await page.route('https://api.vworld.kr/ogc/features/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/geo+json',
      body: JSON.stringify(MOCK_GANGNAM_OGC),
    }),
  );

  await page.goto('/extensions-regression.html');
  await page.waitForFunction(() => Boolean(window.__extMap), { timeout: 20_000 });

  await page.getByRole('button', { name: 'Toggle Overseas Oslo' }).click();
  await page.waitForFunction(
    () => Boolean(window.__extMap?.getSource('vworld-overseas-satellite')),
    { timeout: 15_000 },
  );
  await expect.poll(() => overseasTileUrls.length, { timeout: 10_000 }).toBeGreaterThan(0);
});

test('AdminBoundaryLayer renders MultiPolygon GeoJSON, highlights selectedCode, and survives basemap swap', async ({ page }) => {
  await page.route('https://api.vworld.kr/req/wmts/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 }),
  );
  await page.route('https://api.vworld.kr/ogc/features/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/geo+json',
      body: JSON.stringify(MOCK_GANGNAM_OGC),
    }),
  );

  await page.goto('/extensions-regression.html');
  await page.waitForFunction(() => Boolean(window.__extMap), { timeout: 20_000 });
  await expect(page.getByTestId('loaded-count')).toHaveText('1', { timeout: 10_000 });

  // Select 11680 and verify case paint expression updates.
  await page.getByRole('button', { name: 'Select 11680' }).click();
  await page.waitForFunction(() => {
    const paint = window.__extMap?.getPaintProperty('ext-admin-fill-layer', 'fill-color');
    return Array.isArray(paint) && paint[0] === 'case';
  });

  // Switch basemap Satellite -> Base; AdminBoundaryLayer must re-attach after style.load.
  await page.getByRole('button', { name: 'Switch Basemap' }).click();
  await page.waitForFunction(
    () =>
      (window.__extStyleLoads ?? 0) >= 1 &&
      Boolean(window.__extMap?.getLayer('ext-admin-fill-layer')) &&
      Boolean(window.__extMap?.getLayer('ext-admin-line-layer')),
    { timeout: 15_000 },
  );
});
