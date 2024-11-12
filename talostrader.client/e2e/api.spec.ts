import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('real HTTP requests preserve balances, reject stale orders and enforce local origins', async ({ request }) => {
    const initial = await (await request.get('/api/dashboard')).json();
    const reset = await request.post('/api/reset', { data: { sessionId: initial.sessionId } });
    expect(reset.ok()).toBeTruthy();
    const before = await reset.json();
    const quote = before.quotes.find((item: { symbol: string }) => item.symbol === 'AAPL');
    const order = {
        sessionId: before.sessionId,
        clientOrderId: randomUUID(),
        symbol: 'AAPL',
        side: 'buy',
        quantity: 2,
    };

    const fill = await request.post('/api/orders', { data: order });
    expect(fill.ok()).toBeTruthy();
    const duplicate = await request.post('/api/orders', { data: order });
    expect(await duplicate.json()).toEqual(await fill.json());
    const after = await (await request.get('/api/dashboard')).json();
    expect(after.orders).toHaveLength(1);
    expect(after.account.cash).toBeCloseTo(before.account.cash - 2 * quote.price, 2);
    expect(after.account.equity).toBeCloseTo(before.account.equity, 2);

    const hostile = await request.post('/api/orders', {
        data: { ...order, clientOrderId: randomUUID() },
        headers: { Origin: 'https://untrusted.example.invalid' },
    });
    expect(hostile.status()).toBe(403);
    const latest = await request.post('/api/reset', { data: { sessionId: after.sessionId } });
    expect(latest.ok()).toBeTruthy();
    expect((await request.post('/api/orders', { data: order })).status()).toBe(409);
    const clean = await (await request.get('/api/dashboard')).json();
    expect(clean.orders).toHaveLength(0);

    const missing = await request.get('/api/missing');
    expect(missing.status()).toBe(404);
    expect(missing.headers()['content-type']).toContain('application/problem+json');
});
