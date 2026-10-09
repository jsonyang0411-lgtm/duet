import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as activities from '../src/commands/fxg/limitsales-activities.mjs';
import { readFilters } from '../src/commands/fxg/limitsales-activities.mjs';
import { findActivity } from '../src/commands/fxg/limitsales-common.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { assertCommonPaths, assertUntouched, emptyOk, fakeTransport, neverSent, pathOf, queryPairs, runWith } from './fxg-promo-helpers.mjs';

// fxg limitsales-activities: the 单品直降 / 限时限量购 list. Nothing of it was ever seen on the wire: the fake answers in the shapes the page's code reads (limitsales-common.mjs names the
// places). Every id, name, number and time here is made up.

const COMMANDS = { fxg: { 'limitsales-activities': activities } };
const LIST = ['fxg', 'limitsales-activities'];
const run = (argv, fake) => runWith(COMMANDS, argv, fake);

const row = (n, over = {}) => ({
    merchant_activity_id: `73000000000000000${String(n).padStart(2, '0')}`, campaign_id: `74000000000000000${String(n).padStart(2, '0')}`, title: `测试直降${n}`,
    campaign_status: 2, shop_stype: 2, config_scope: 1, business_code: 'OrdinaryTimeBuy', pre_begin_time: '2030-01-01 00:00:00', begin_time: '2030-01-01 00:00:00', end_time: '2030-02-01 00:00:00',
    products: [{ product_id: '3000000000000000001', product_name: '测试商品甲', cover: 'https://img.example.invalid/a.png' }], product_total: 1,
    has_risk_block: false, disabling_description: '', has_failed_operation: false, renew_result: { renew_switch_on: true, activity_renew_status: 0 }, ...over,
});
/** An answer without a total at all (the page reads a missing one as 0). */
const NO_TOTAL = Symbol('no total');
const listAnswer = (rows, total = Array.isArray(rows) ? rows.length : 0, { isNewcome = false, top = {} } = {}) => ({
    code: 0, msg: 'success', data: { ...(rows === null ? {} : { flash_list: rows }), is_newcome: isNewcome }, ...(total === NO_TOTAL ? {} : { total }), ...top,
});

test('limitsales-activities sends the page\'s list request (GET; campaign_status "" and shop_stype "" as the first load, page 1, pageSize 20, _bid, from_platform, appid) and projects the rows', async () => {
    const rows = [
        row(1),
        row(2, { merchant_activity_id: '', campaign_id: 7400000000000099, title: '测试旧版秒杀', business_code: '', shop_stype: 1, campaign_status: 40, config_scope: 0, products: undefined, renew_result: null }),
        row(3, { campaign_status: 9, shop_stype: 7, business_code: 'ShopRealTimeBuy', title: undefined, begin_time: 1893456000000 }),
    ];
    const fake = fakeTransport(() => listAnswer(rows, 3, { isNewcome: true }));
    const r = await run(LIST, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/marketing/promotion/v1/listFlashWithTimeLimit');
    assert.deepEqual(queryPairs(req), [['campaign_status', ''], ['shop_stype', ''], ['page', '1'], ['pageSize', '20'], ['_bid', 'ecom_market_shop'], ['from_platform', 'pc'], ['appid', '1']]);
    const res = r.json();
    assert.deepEqual(res.request, { status: 'all', campaignStatus: '', discountType: 'all', shopStype: '', title: null, productId: null, businessCode: null });
    assert.equal(res.isNewcome, true);
    assert.deepEqual([res.total, res.returned, res.complete], [3, 3, true]);
    assert.deepEqual(res.rows[0], {
        activityId: '7300000000000000001', campaignId: '7400000000000000001', legacy: false, title: '测试直降1', status: 2, statusName: '进行中', discountType: 2, discountTypeName: '直降',
        businessCode: 'OrdinaryTimeBuy', businessName: '普通降价促销', configScope: 1, configScopeName: '商品维度',
        preBeginTime: '2030-01-01 00:00:00', beginTime: '2030-01-01 00:00:00', endTime: '2030-02-01 00:00:00',
        products: [{ productId: '3000000000000000001', name: '测试商品甲' }], productTotal: 1, hasRiskBlock: false, disablingDescription: '', hasFailedOperation: false, autoRenew: true,
    });
    const legacy = res.rows[1];
    assert.deepEqual([legacy.activityId, legacy.campaignId, legacy.legacy, legacy.statusName, legacy.businessName, legacy.discountTypeName, legacy.configScopeName, legacy.products, legacy.autoRenew],
        [null, '7400000000000099', true, '失效中', '限时抢购', '一口价', '规格维度', null, null]);
    const odd = res.rows[2];
    assert.deepEqual([odd.statusName, odd.discountTypeName, odd.businessName, odd.title, odd.beginTime], [null, null, null, null, 1893456000000], 'a code the page does not name has no name; times come as sent');
    assert.doesNotMatch(r.out, /img\.example/, 'no cover image');
});

test('limitsales-activities filters: the page\'s status, discount type, title, product and activity type, in the API client\'s key order', async () => {
    const fake = fakeTransport(() => listAnswer([]));
    const r = await run([...LIST, '--status', 'disabled', '--discount-type', 'discount', '--title', '测试 直降&乙', '--product-id', '3000000000000000001', '--business-code', 'limit-quantity'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(queryPairs(fake.sent[0]), [
        ['title', '测试 直降&乙'], ['campaign_status', '3'], ['shop_stype', '3'], ['page', '1'], ['pageSize', '20'], ['product_id', '3000000000000000001'], ['business_code', 'LimitQuantity'],
        ['_bid', 'ecom_market_shop'], ['from_platform', 'pc'], ['appid', '1'],
    ]);
    for (const [name, value] of [['all', ''], ['not-started', '1'], ['active', '2'], ['processing', '6'], ['expired', '4'], ['disabled', '3']]) {
        const f = fakeTransport(() => listAnswer([]));
        await run([...LIST, '--status', name], f);
        assert.equal(new URL(f.sent[0].url).searchParams.get('campaign_status'), value, name);
    }
    for (const [name, value] of [['all', ''], ['fixed-price', '1'], ['straight-down', '2'], ['discount', '3']]) {
        const f = fakeTransport(() => listAnswer([]));
        await run([...LIST, '--discount-type', name], f);
        assert.equal(new URL(f.sent[0].url).searchParams.get('shop_stype'), value, name);
    }
    for (const [name, value] of [['limit-time', 'LimitTime'], ['limit-quantity', 'LimitQuantity'], ['ordinary', 'OrdinaryTimeBuy'], ['aweme-lite', 'AwemeLiteExclusive']]) {
        assert.equal(readFilters({ 'business-code': name }).businessCode, value);
    }
});

test('limitsales-activities: an empty list (an empty flash_list with or without a total, or none beside total 0) is empty and complete; a missing total ends the read on a short page', async () => {
    for (const answer of [listAnswer(null, 0), listAnswer([], 0), listAnswer([], NO_TOTAL)]) {
        const r = await run(LIST, fakeTransport(() => answer));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([r.json().returned, r.json().rows, r.json().complete], [0, [], true]);
    }
    const noTotal = await run(LIST, fakeTransport(() => listAnswer([row(1), row(2)], NO_TOTAL)));
    assert.deepEqual([noTotal.json().total, noTotal.json().returned, noTotal.json().complete], [null, 2, true]);
});

test('limitsales-activities: an answer with neither a flash_list nor a total says nothing about how many rows there are — SCHEMA_MISMATCH, never "no activities, complete"', async () => {
    for (const answer of [{ code: 0, msg: 'success', data: {} }, listAnswer(null, NO_TOTAL)]) {
        const fake = fakeTransport(() => answer);
        const r = await run(LIST, fake);
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*neither "data\.flash_list" nor a top-level "total"/);
        assert.equal(r.out, '', 'no result is printed');
        assert.equal(fake.sent.length, 1, 'one request, no retry');
    }
});

test('limitsales-activities: isNewcome is the first page\'s data.is_newcome (the page\'s first load), whatever a later page says', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const fake = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 22, { isNewcome: true }) : listAnswer([row(21), row(22)], 22, { isNewcome: false })));
    const r = await run(LIST, fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([fake.sent.length, r.json().returned, r.json().isNewcome], [2, 22, true]);
});

test('limitsales-activities pages from 1 at 20 rows: a second page by the total, --limit, the default stop after 5 requests; repeated ids and a repeated first row are never complete', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const fake = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 22) : listAnswer([row(21), row(22)], 22)));
    const r = await run(LIST, fake);
    assert.deepEqual([fake.sent.length, r.json().returned, r.json().complete], [2, 22, true]);
    const l = fakeTransport(() => listAnswer(twenty, 22));
    assert.deepEqual([(await run([...LIST, '--limit', '5'], l)).json().returned, l.sent.length], [5, 1]);
    const endless = fakeTransport((req) => listAnswer(Array.from({ length: 20 }, (_, i) => row(Number(new URL(req.url).searchParams.get('page')) * 20 + i)), 900));
    assert.equal((await run(LIST, endless)).json().complete, false);
    assert.equal(endless.sent.length, 5);
    const dup = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([twenty[5]], 21)));
    const d = await run(LIST, dup);
    assert.deepEqual(d.json().duplicateIds, ['74000000000000000067300000000000000006']);
    assert.equal(d.json().complete, false);
    const same = await run(LIST, fakeTransport(() => listAnswer(twenty, 60)));
    assert.equal(same.code, 1);
    assert.match(same.err, /same first row/);
});

test('limitsales-activities: a changed answer is SCHEMA_MISMATCH with one request — never an empty listing', async () => {
    const bad = {
        'no data': { code: 0, msg: 'success', total: 0 },
        'data is a list': { code: 0, msg: 'success', data: [], total: 0 },
        'neither a row list nor a total': { code: 0, msg: 'success', data: {} },
        'only the new-merchant flag': listAnswer(null, NO_TOTAL),
        'flash_list is an object': listAnswer({}, 1),
        'flash_list is null': { code: 0, msg: 'success', data: { flash_list: null }, total: 0 },
        'total is text': listAnswer([row(1)], 'one'),
        'total negative': listAnswer([], -2),
        'total 0 with rows': listAnswer([row(1)], 0),
        'first page empty with a positive total': listAnswer(null, 7),
        'is_newcome is text': listAnswer([], 0, { isNewcome: 'no' }),
        'a row that is not an object': listAnswer([row(1), null], 2),
        'a row without campaign_status': listAnswer([row(1, { campaign_status: undefined })], 1),
        'a row whose campaign_status is text': listAnswer([row(1, { campaign_status: '2' })], 1),
        'a row without any id': listAnswer([row(1, { merchant_activity_id: '', campaign_id: undefined })], 1),
        'a row whose id is an object': listAnswer([row(1, { merchant_activity_id: {} })], 1),
        'a row whose campaign id is a fraction': listAnswer([row(1, { campaign_id: 1.5 })], 1),
        'products are an object': listAnswer([row(1, { products: {} })], 1),
        'a product that is not an object': listAnswer([row(1, { products: [7] })], 1),
        'shop_stype is text': listAnswer([row(1, { shop_stype: '2' })], 1),
        'title is a number': listAnswer([row(1, { title: 5 })], 1),
        'has_risk_block is text': listAnswer([row(1, { has_risk_block: 'no' })], 1),
        'has_failed_operation is text': listAnswer([row(1, { has_failed_operation: 'no' })], 1),
        'begin_time is an object': listAnswer([row(1, { begin_time: {} })], 1),
    };
    for (const [label, answer] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => answer);
            const r = await run([...LIST, ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(fake.sent.length, 1, `${label}: no retry`);
        }
    }
});

test('limitsales-activities: --raw keeps the rows as sent; the common paths close the transport; usage errors come before any transport', async () => {
    const rows = [row(1, { unseen: [1] })];
    const raw = await run([...LIST, '--raw'], fakeTransport(() => listAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows);
    await assertCommonPaths(COMMANDS, LIST, listAnswer([row(1)]));
    for (const [argv, message] of [
        [[...LIST, '--status', 'ongoing'], /--status must be one of: all, not-started, active, processing, expired, disabled/],
        [[...LIST, '--status', '2'], /--status must be one of/],
        [[...LIST, '--discount-type', 'cheap'], /--discount-type must be one of: all, fixed-price, straight-down, discount/],
        [[...LIST, '--business-code', 'LimitTime'], /--business-code must be one of: limit-time, limit-quantity, ordinary, aweme-lite/],
        [[...LIST, '--business-code', '__proto__'], /--business-code must be one of/],
        [[...LIST, '--title', ''], /--title must be the text/],
        [[...LIST, '--product-id', '1,2'], /takes at most 1/],
        [[...LIST, '--product-id', 'x'], /is not an id/],
        [[...LIST, '--page-size', '50'], /--page-size must be at most 20/],
        [[...LIST, '--name', 'x'], /unknown option --name/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
});

test('limitsales-activities over HTTP: the same GET, no token step, no browser; a 0-byte 200 is SCHEMA_MISMATCH with one request', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => listAnswer([row(1)]));
    const r = await runHttp([...LIST, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /marketing/promotion/v1/listFlashWithTimeLimit']);
    assert.equal(r.json().transport.kind, 'http');
    const empty = emptyOk();
    const bad = await runHttp([...LIST, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1);
});

test('help: grade B, never seen on the wire, the legacy rows, the times as sent', () => {
    assert.match(activities.help.split('\n')[0], /^dy fxg limitsales-activities — .*\(read only\)$/);
    const text = activities.help.replace(/\s+/g, ' ');
    for (const word of ['listFlashWithTimeLimit', 'campaign_status all ""', 'shop_stype all ""', 'merchant_activity_id', 'legacy', 'AS THE PLATFORM SENDS THEM', 'Evidence grade B',
        'sent no list request', 'end time is within half a year of now', 'SCHEMA_MISMATCH', 'neither a data.flash_list nor a total', 'data.is_newcome of the first page']) {
        assert.ok(text.includes(word), word);
    }
});

test('findActivity: by activity id page after page; a campaign id is returned as byCampaign only when no activity id matches; the page cap and a changed answer', async () => {
    const t = (handler) => { const f = fakeTransport(handler); return { f, tr: f.make() }; };
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const target = row(21, { merchant_activity_id: '7399000000000000001', campaign_id: '7499000000000000001' });
    const paged = t((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([target], 21)));
    const found = await findActivity(paged.tr, SITES.fxg, '7399000000000000001');
    assert.deepEqual([found.row.title, found.byCampaign, found.pages, found.complete], ['测试直降21', false, 2, true]);
    assert.deepEqual(paged.f.sent.map((q) => [new URL(q.url).searchParams.get('campaign_status'), new URL(q.url).searchParams.get('shop_stype')]), [['', ''], ['', '']]);
    const byCampaign = t(() => listAnswer([row(1), target], 2));
    const c = await findActivity(byCampaign.tr, SITES.fxg, '7499000000000000001');
    assert.deepEqual([c.row.merchant_activity_id, c.byCampaign], ['7399000000000000001', true]);
    const none = t(() => listAnswer([row(1)], 1));
    assert.deepEqual(Object.values(await findActivity(none.tr, SITES.fxg, '7399000000000000009')).slice(0, 2), [null, false]);
    const capped = t((req) => listAnswer(Array.from({ length: 20 }, (_, i) => row(Number(new URL(req.url).searchParams.get('page')) * 20 + i)), 999));
    const cap = await findActivity(capped.tr, SITES.fxg, '7399000000000000009', { maxPages: 2 });
    assert.deepEqual([cap.row, cap.complete, capped.f.sent.length], [null, false, 2]);
    // a campaign-id match on page 1 is kept when a later page has neither the activity id nor that campaign id
    const early = t((req) => (new URL(req.url).searchParams.get('page') === '1'
        ? listAnswer(twenty.map((x, i) => (i === 7 ? { ...x, campaign_id: '7499000000000000003' } : x)), 21)
        : listAnswer([row(21)], 21)));
    const e = await findActivity(early.tr, SITES.fxg, '7499000000000000003');
    assert.deepEqual([e.row?.title, e.byCampaign, e.pages, e.complete, early.f.sent.length], ['测试直降8', true, 2, true, 2]);
    // a full page that reaches the total ends the read: no request for the empty page after it
    const exact = t(() => listAnswer(twenty, 20));
    const x = await findActivity(exact.tr, SITES.fxg, '7399000000000000009');
    assert.deepEqual([x.row, x.complete, x.pages, x.scanned, exact.f.sent.length], [null, true, 1, 20, 1]);
    const changed = t(() => ({ code: 0, msg: '', data: { flash_list: 'x' } }));
    await assert.rejects(findActivity(changed.tr, SITES.fxg, '7399000000000000001'), /flash_list/);
});
