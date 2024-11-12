import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ request }) => {
    const dashboard = await (await request.get('/api/dashboard')).json();
    const response = await request.post('/api/reset', { data: { sessionId: dashboard.sessionId } });
    expect(response.ok()).toBeTruthy();
});

test('reviewing a trade does not fill it until confirmation, and CSV matches the fill', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Portfolio overview' })).toBeVisible();
    await page.getByLabel('Asset', { exact: true }).selectOption('AAPL');
    await page.getByLabel('Quantity', { exact: true }).fill('2');
    await page.getByRole('button', { name: 'Review buy order' }).click();
    expect((await (await request.get('/api/dashboard')).json()).orders).toHaveLength(0);
    const filled = page.waitForResponse(response => response.url().endsWith('/api/orders') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Confirm paper trade' }).click();
    expect((await filled).ok()).toBeTruthy();
    await expect(page.getByRole('button', { name: 'Confirm paper trade' })).not.toBeVisible();
    const dashboard = await (await request.get('/api/dashboard')).json();
    expect(dashboard.orders).toHaveLength(1);
    expect(dashboard.orders[0]).toMatchObject({ symbol: 'AAPL', side: 'buy', quantity: 2 });

    await page.getByRole('button', { name: /^Trade activity/ }).click();
    // Inspect the actual Blob sent to the download, independent of OS download-folder access.
    await page.evaluate(() => {
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = blob => {
            if (blob instanceof Blob) {
                (window as Window & { exportedCsv?: Promise<string> }).exportedCsv = blob.text();
            }
            return original(blob);
        };
    });
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    expect(await download.failure()).toBeNull();
    const csv = await page.evaluate(() => (window as Window & { exportedCsv?: Promise<string> }).exportedCsv);
    expect(csv).toContain('AAPL');
    expect(csv.toLowerCase()).toContain('buy');
    expect(csv).toContain('379.68');
    expect(errors).toEqual([]);
});

test('a stale browser cannot trade in a newly reset session', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Portfolio overview' })).toBeVisible();
    await page.getByLabel('Quantity', { exact: true }).fill('1');
    await page.getByRole('button', { name: 'Review buy order' }).click();
    const before = await (await request.get('/api/dashboard')).json();
    await request.post('/api/reset', { data: { sessionId: before.sessionId } });
    const rejected = page.waitForResponse(response => response.url().endsWith('/api/orders'));
    await page.getByRole('button', { name: 'Confirm paper trade' }).click();
    expect((await rejected).status()).toBe(409);
    await expect(page.getByRole('alert')).toBeVisible();
    expect((await (await request.get('/api/dashboard')).json()).orders).toHaveLength(0);
});

test('retrying after a lost fill response keeps the original order ID', async ({ page, request }) => {
    let loseResponse = true;
    const ids: string[] = [];
    await page.route('**/api/orders', async route => {
        ids.push(route.request().postDataJSON().clientOrderId);
        if (loseResponse) {
            loseResponse = false;
            await route.fetch();
            await route.abort('failed');
        } else await route.continue();
    });
    await page.goto('/');
    await page.getByLabel('Quantity', { exact: true }).fill('3');
    await page.getByRole('button', { name: 'Review buy order' }).click();
    await page.getByRole('button', { name: 'Confirm paper trade' }).click();
    await expect(page.getByRole('button', { name: 'Retry same order' })).toBeVisible();
    expect((await (await request.get('/api/dashboard')).json()).orders).toHaveLength(1);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Retry same order' })).toBeVisible();
    await page.getByRole('button', { name: 'Retry same order' }).click();
    await expect(page.getByRole('status')).toContainText('Bought 3');
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect((await (await request.get('/api/dashboard')).json()).orders).toHaveLength(1);
});

test('an exactly funded order can use the last cent of practice cash', async ({ page, request }) => {
    const dashboard = await (await request.get('/api/dashboard')).json();
    for (const [symbol, quantity] of [['AAPL', 108], ['NVDA', 263], ['AMZN', 62]] as const) {
        const response = await request.post('/api/orders', {
            data: { sessionId: dashboard.sessionId, clientOrderId: randomUUID(), symbol, quantity, side: 'buy' },
        });
        expect(response.ok()).toBeTruthy();
    }
    expect((await (await request.get('/api/dashboard')).json()).account.cash).toBe(382.95);
    await page.goto('/');
    await page.getByLabel('Asset', { exact: true }).selectOption('NVDA');
    await page.getByLabel('Quantity', { exact: true }).fill('3');
    await expect(page.getByRole('button', { name: 'Review buy order' })).toBeEnabled();
    await page.getByRole('button', { name: 'Review buy order' }).click();
    await page.getByRole('button', { name: 'Confirm paper trade' }).click();
    await expect(page.getByRole('status')).toContainText('Bought 3 NVDA');
    expect((await (await request.get('/api/dashboard')).json()).account.cash).toBe(0);
});

test('an unavailable API has a recoverable error state', async ({ page }) => {
    await page.route('**/api/dashboard', route => route.abort('failed'));
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Unable to reach');
    await expect(page.getByRole('heading', { name: 'Your workspace is offline' })).toBeVisible();
    await page.unroute('**/api/dashboard');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('region', { name: 'Portfolio balances' })).toBeVisible();
    await expect(page.getByRole('alert')).not.toBeVisible();
});

test('watchlist changes persist across reloads', async ({ page, request }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Remove AAPL from watchlist' }).click();
    await expect(page.getByRole('button', { name: 'Remove AAPL from watchlist' })).not.toBeVisible();
    expect((await (await request.get('/api/dashboard')).json()).watchlist).not.toContain('AAPL');
    await page.reload();
    await expect(page.getByRole('region', { name: 'Portfolio balances' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove AAPL from watchlist' })).not.toBeVisible();
});

test('desktop and mobile layouts remain readable and reset requires confirmation', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Portfolio overview' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('portfolio-desktop.png'), fullPage: true });
    await page.getByRole('button', { name: 'Reset practice account' }).click();
    await expect(page.getByRole('dialog', { name: 'Start fresh?' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep practicing' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Portfolio overview' })).toBeVisible();
    await page.getByRole('heading', { name: 'Portfolio overview' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await page.screenshot({ path: testInfo.outputPath('portfolio-mobile.png'), fullPage: true });
});
