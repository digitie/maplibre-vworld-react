import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };

for (const mode of ['native', 'protocol']) {
  for (const status of [302, 500]) {
    test(`${mode} ${status} → degraded → retry → ok`, async ({ page }) => {
      let maintenanceHits = 0;
      const server = createServer((_req, res) => {
        maintenanceHits++;
        res.writeHead(200, { ...headers, 'content-type': 'text/html' });
        res.end('<html>maintenance</html>');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const port = (server.address() as AddressInfo).port;
        let online = false;
        const logs: string[] = [];
        page.on('console', (msg) => {
          if (msg.text().startsWith('[VWorldMap]')) logs.push(msg.text());
        });
        await page.route('https://api.vworld.kr/req/wmts/**', (route) => {
          if (online) return route.fulfill({ contentType: 'image/png', body: png, headers });
          return route.fulfill({
            status,
            headers: status === 302 ? { ...headers, location: `http://127.0.0.1:${port}/notice` } : headers,
          });
        });
        await page.goto('/extensions-regression.html?outage=' + mode);
        const transitions = page.getByTestId('transitions');
        await expect(transitions).toHaveText('degraded');
        if (status === 302) expect(maintenanceHits).toBeGreaterThan(0);
        const marker = page.getByTestId('map-marker');
        await marker.click();
        await expect(marker).toHaveText('Clicked');
        online = true;
        await page.getByRole('button', { name: 'Retry' }).click();
        await expect(transitions).toHaveText('degraded,ok');
        await expect(marker).toHaveText('Clicked');
        expect(logs).toEqual(['[VWorldMap] basemap degraded', '[VWorldMap] basemap ok']);
      } finally {
        server.close();
      }
    });
  }
}

test('앱이 추가한 타일만 실패하면 바탕지도 장애를 알리지 않는다', async ({ page }) => {
  await page.route('https://api.vworld.kr/req/wmts/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: png, headers }));
  await page.route('https://app.invalid/**', (route) => route.fulfill({ status: 500, headers }));
  await page.goto('/extensions-regression.html?outage=native');
  await page.waitForFunction(() => !!window.__extMap);
  const failures = await page.evaluate(async () => {
    const map = window.__extMap!;
    let errors = 0;
    map.on('error', () => errors++);
    map.addSource('vworld-overlay', { type: 'raster', tiles: ['https://app.invalid/{z}/{y}/{x}'] });
    map.addLayer({ id: 'overlay', type: 'raster', source: 'vworld-overlay' });
    await map.once('idle');
    return errors;
  });
  expect(failures).toBeGreaterThanOrEqual(6);
  await expect(page.getByTestId('transitions')).toBeEmpty();
});

test('장애 중 지도 유형 교체는 복구와 구별하며 새 지도의 재시도만 작동한다', async ({ page }) => {
  let online = false;
  await page.route('https://api.vworld.kr/req/wmts/**', (route) =>
    route.fulfill(online && route.request().url().includes('/Base/') ? { contentType: 'image/png', body: png, headers } : { status: 500, headers }));
  await page.goto('/extensions-regression.html?outage=protocol');
  const transitions = page.getByTestId('transitions');
  await expect(transitions).toHaveText('degraded');
  await expect(page.getByTestId('map-marker')).toBeVisible();
  online = true;
  await page.getByRole('button', { name: 'Switch Basemap' }).click();
  await expect(transitions).toHaveText('degraded,disposed');
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toHaveCount(0);
  await page.waitForFunction(() => {
    const map = window.__extMap;
    const source = map?.getStyle()?.sources?.['vworld-base'];
    return source?.type === 'raster' && source.tiles?.[0]?.includes('/Base/') && map?.areTilesLoaded();
  });
  online = false;
  await page.evaluate(() => window.__extMap!.refreshTiles('vworld-base'));
  await expect(transitions).toHaveText('degraded,disposed,degraded');
  await page.waitForFunction(() => window.__extMap!.areTilesLoaded());
  online = true;
  await retry.click();
  await expect(transitions).toHaveText('degraded,disposed,degraded,ok');
});
