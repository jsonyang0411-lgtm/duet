// Command → transport → the headers that actually go on the wire, offline. An HttpTransport with a fake sender is
// injected through ctx.transportFactory (src/commands/named.mjs), so the commands run unchanged: what is asserted is
// what they would have sent, not what a profile lookup says they should send.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import * as activities from '../src/commands/activities.mjs';
import * as coupons from '../src/commands/coupons.mjs';
import * as items from '../src/commands/items.mjs';
import * as item from '../src/commands/item.mjs';
import * as orders from '../src/commands/orders.mjs';
import * as order from '../src/commands/order.mjs';
import * as campaigns from '../src/commands/campaigns.mjs';
import * as campaignStatus from '../src/commands/campaign-status.mjs';

const session = normalizeSession({
    cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789',
    a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789',
});

/** A run context whose transport answers each request with answer(request); `seen` collects what was sent. */
function harness(answer) {
    const seen = [];
    const ctx = {
        env: {},
        note() {},
        transportFactory: () => new HttpTransport({
            session,
            send: async (r) => {
                seen.push({ url: new URL(r.url), method: r.method, headers: r.headers, body: r.body });
                return { statusCode: 200, headers: {}, body: JSON.stringify(answer(r)) };
            },
        }),
    };
    return { ctx, seen };
}
const ok = (data) => ({ code: 0, success: true, data });
const pathOf = (r) => r.url.pathname;

// ── signing profile on the wire ──

test('activities goes out signed as activityark (x3 in X-S-Common), with Authorization', async () => {
    const { ctx, seen } = harness(() => ok({ activities: [], total: 0 }));
    await activities.run({}, ctx);
    assert.equal(seen.length, 1);
    assert.equal(pathOf(seen[0]), '/api/edith/campaign/activity');
    const h = seen[0].headers;
    assert.ok(h['x-s'] && h['x-t'] && h['x-s-common'] && h.authorization);
    assert.equal(decodeXsCommon(h['x-s-common']).x3, 'activityark');
});

test('coupons goes out as promotionark natively does: X-s, X-t and Authorization, and no X-S-Common', async () => {
    const { ctx, seen } = harness(() => ok({ templates: [], total_count: 0 }));
    await coupons.run({}, ctx);
    assert.equal(seen.length, 1);
    assert.equal(pathOf(seen[0]), '/api/edith/coupon/templates/v2');
    const h = seen[0].headers;
    assert.ok(h.cookie && h['x-s'] && h['x-t'] && h.authorization);
    assert.equal('x-s-common' in h, false, 'promotionark business requests carry no X-S-Common');
});

test('each md5 module signs as its own app', async () => {
    const cases = [
        [orders, ok({ packages: [], total: 0 }), 'fulfillmentorderark'],
        [campaigns, ok({ dataList: [], totalCount: 0 }), 'ads-cf'],
        [activities, ok({ activities: [], total: 0 }), 'activityark'],
    ];
    for (const [cmd, answer, app] of cases) {
        const { ctx, seen } = harness(() => answer);
        await cmd.run({}, ctx);
        assert.equal(decodeXsCommon(seen[0].headers['x-s-common']).x3, app, `${pathOf(seen[0])} should sign as ${app}`);
    }
});

test('orders and order say the unit of their money: 元 — it was called 分 until 2026-09-29, wrong by a factor of 100 (docs/VALIDATION.md §二十五)', async () => {
    const list = harness(() => ok({ packages: [], total: 0 }));
    assert.match((await orders.run({}, list.ctx)).result.units.money, /^元/);
    const one = harness(() => ok({ fulfillment_package: { package_id: 'P1', skus: [] } }));
    assert.match((await order.run({ 'package-id': 'P1' }, one.ctx)).result.units.money, /^元/);
    assert.match(orders.help, /amount \(元\)/);
    assert.equal(/amount \(分\)/.test(orders.help), false, 'the help does not call the amounts 分');
    assert.match(order.help, /元/);
});

// ── a missing list is a changed answer, never an empty result ──

const LIST_COMMANDS = [
    ['items', items, 'items', { total: 0 }],
    ['orders', orders, 'packages', { total: 0 }],
    ['campaigns', campaigns, 'dataList', { totalCount: 0 }],
    ['activities', activities, 'activities', { total: 0 }],
    ['coupons', coupons, 'templates', { total_count: 0 }],
];

for (const [name, cmd, field, rest] of LIST_COMMANDS) {
    test(`${name}: an answer without "${field}" is SCHEMA_MISMATCH, an empty "${field}" is a real empty result`, async () => {
        const missing = harness(() => ok(rest));
        await assert.rejects(() => cmd.run({}, missing.ctx), (e) => e.code === 'SCHEMA_MISMATCH');

        const noData = harness(() => ({ code: 0, success: true }));
        await assert.rejects(() => cmd.run({}, noData.ctx), (e) => e.code === 'SCHEMA_MISMATCH');

        const empty = harness(() => ok({ ...rest, [field]: [] }));
        const out = await cmd.run({}, empty.ctx);
        assert.equal(out.result.total, 0);
        assert.equal(out.result.read, 0);
        assert.equal(out.result.complete, true);
    });
}

test('item: no "items" list is SCHEMA_MISMATCH, not "every requested id is notFound"', async () => {
    // the SKU answer is valid here, so only the missing "items" can be what fails
    const { ctx } = harness((r) => (new URL(r.url).pathname.includes('get_skus') ? ok({ skusMap: {} }) : ok({})));
    await assert.rejects(() => item.run({ 'item-id': ['64f0a1'] }, ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /items/.test(e.message));
});

test('item: no "skusMap" is SCHEMA_MISMATCH, not "the item has no SKUs"', async () => {
    const { ctx } = harness((r) => (pathOf({ url: new URL(r.url) }).includes('get_skus') ? ok({}) : ok({ items: [{ item_id: '64f0a1' }], total: 1 })));
    await assert.rejects(() => item.run({ 'item-id': ['64f0a1'] }, ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /skusMap/.test(e.message));
});

test('item: present-empty skusMap is a real answer (the item just has no SKUs listed)', async () => {
    const { ctx } = harness((r) => (new URL(r.url).pathname.includes('get_skus') ? ok({ skusMap: {} }) : ok({ items: [{ item_id: '64f0a1' }], total: 1 })));
    const out = await item.run({ 'item-id': ['64f0a1'] }, ctx);
    assert.deepEqual(out.result.notFound, []);
    assert.equal(out.result.items.length, 1);
    assert.deepEqual(out.result.items[0].skus, []);
});

test('item: the SKUs are read ten item ids per request — the platform answers code 500 to eleven — and the maps of the requests are put together', async () => {
    const every = Array.from({ length: 20 }, (_, k) => `64f0a${String(k + 10)}`);
    for (const [count, expected] of [[10, [10]], [11, [10, 1]], [20, [10, 10]]]) {
        const ids = every.slice(0, count);
        const skuCalls = [];
        const { ctx } = harness((r) => {
            const path = new URL(r.url).pathname;
            const body = JSON.parse(r.body);
            if (path.includes('get_skus')) {
                skuCalls.push(body.itemIds.length);
                if (body.itemIds.length > 10) return { code: 500, success: false, msg: '单次调用不能超过10个ID数量限制' };
                return ok({ skusMap: Object.fromEntries(body.itemIds.map((id) => [id, [{ skuId: `${id}-s1`, available: true }]])) });
            }
            return ok({ items: ids.map((id) => ({ item_id: id })), total: ids.length });
        });
        const out = await item.run({ 'item-id': ids }, ctx);
        assert.deepEqual(skuCalls, expected, `${count} ids`);
        assert.equal(out.result.items.length, count);
        assert.ok(out.result.items.every((x) => x.skus.length === 1), 'every item has the SKU of its own request');
    }
});

test('campaign-status --execute: a read-back list that is missing sends nothing and fails as SCHEMA_MISMATCH', async () => {
    const { ctx, seen } = harness(() => ok({}));
    let err = null;
    let out = null;
    try {
        out = await campaignStatus.run({ 'campaign-id': ['123'], action: 'pause', execute: true }, ctx);
    } catch (e) {
        err = e;
    }
    assert.equal(seen.some((r) => pathOf(r).endsWith('/campaign/update/status')), false, 'no write may be sent on an unreadable state');
    const reason = err ? `${err.code} ${err.message}` : JSON.stringify(out.result);
    assert.match(reason, /SCHEMA_MISMATCH/);
    if (out) assert.equal(out.exitCode, 1);
});
