import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as activities from '../src/commands/fxg/moneyoff-activities.mjs';
import * as detail from '../src/commands/fxg/moneyoff-detail.mjs';
import { readFilters } from '../src/commands/fxg/moneyoff-activities.mjs';
import { findActivity, secondsText, shiftDown, tierText } from '../src/commands/fxg/moneyoff-common.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LOGIN, assertCommonPaths, assertUntouched, emptyOk, fakeTransport, neverSent, pathOf, queryPairs, runWith } from './fxg-promo-helpers.mjs';

// fxg moneyoff-activities and fxg moneyoff-detail: the 满减 list with its rows and one activity in full. The rows have never been seen on the wire: the fake answers in the shapes the page's
// code reads (moneyoff-common.mjs names the places). Every id, name, number and time here is made up.

const COMMANDS = { fxg: { 'moneyoff-activities': activities, 'moneyoff-detail': detail } };
const LIST = ['fxg', 'moneyoff-activities'];
const DETAIL = ['fxg', 'moneyoff-detail'];
const run = (argv, fake) => runWith(COMMANDS, argv, fake);

const A1 = '7100000000000000001';
const A2 = '7100000000000000002';
const T0 = 1893456000; // 2030-01-01 00:00:00 UTC, a made-up time

const row = (n, over = {}) => ({
    activity_id: `71000000000000000${String(n).padStart(2, '0')}`, merchant_activity_id: `72000000000000000${String(n).padStart(2, '0')}`,
    activity_name: `测试满减${n}`, activity_type: 2, discount_type: 1, discounts: [{ condition_value: '2', discount: '95' }, { condition_value: '3', discount: '90' }],
    start_time: T0, end_time: T0 + 86400, activity_status: 2, has_failed_operation: false, last_operate_failed: false, ...over,
});
const listAnswer = (rows, total = rows.length, extra = {}) => ({ code: 0, msg: 'success', st: 0, data: { total, page: 1, size: 20, ...(rows === null ? {} : { data: rows }), ...extra } });
/** The one answer of this endpoint ever captured: empty, no row list at all. */
const EMPTY = { code: 0, msg: 'success', st: 0, data: { total: 0, page: 1, size: 20 } };

// ---------------------------------------------------------------------------------------------------------------------
// moneyoff-activities

test('moneyoff-activities sends the captured request (GET; activity_status 0, page 1, pageSize 20, _bid, appid; no from_platform, no _ / s / signature) and projects the rows the page reads', async () => {
    const rows = [
        row(1),
        row(2, { activity_type: 1, discount_type: 3, discounts: [{ condition_value: 10000, discount: 1000 }, { condition_value: '19950', discount: '250' }], activity_status: 1 }),
        row(3, { activity_name: undefined, discounts: undefined, start_time: undefined, end_time: String(T0), has_failed_operation: undefined, merchant_activity_id: '', activity_status: 4 }),
    ];
    const fake = fakeTransport(() => listAnswer(rows));
    const r = await run(LIST, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/marketing/activity/v1/query_full_discount_activity');
    assert.deepEqual(queryPairs(req), [['activity_status', '0'], ['page', '1'], ['pageSize', '20'], ['_bid', 'ecom_market_shop'], ['appid', '1']]);
    const res = r.json();
    assert.deepEqual(res.request, { status: 'all', activityStatus: 0, name: null });
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [3, 3, true, 1]);
    assert.deepEqual(res.rows[0], {
        activityId: '7100000000000000001', merchantActivityId: '7200000000000000001', name: '测试满减1', status: 2, statusName: '进行中', type: 2, typeName: '满N件优惠',
        discountType: 1, discountTypeName: 'Discount',
        tiers: [{ conditionValue: '2', discount: '95', text: '满2件打9.5折' }, { conditionValue: '3', discount: '90', text: '满3件打9折' }],
        startTime: '2030-01-01 08:00:00', endTime: '2030-01-02 08:00:00', hasFailedOperation: false, lastOperateFailed: false,
    });
    assert.deepEqual(res.rows[1].tiers, [{ conditionValue: 10000, discount: 1000, text: '满100元减10元' }, { conditionValue: '19950', discount: '250', text: '满199.5元减2.5元' }]);
    assert.deepEqual([res.rows[1].typeName, res.rows[1].discountTypeName, res.rows[1].statusName], ['满N元优惠', 'ReducePrice', '未开始']);
    const third = res.rows[2];
    assert.deepEqual([third.name, third.tiers, third.startTime, third.endTime, third.hasFailedOperation, third.merchantActivityId, third.statusName],
        [null, null, null, '2030-01-01 08:00:00', null, null, '已失效'], 'a field the row lacks is null, never a guess; a time in digit text is read like a number');
    assert.equal(res.note, undefined);
});

test('moneyoff-activities --status and --name: the page\'s filter numbers (all 0, not-started 1, active 2, expired 3, disabled 4, processing 7) and the name search as the first key', async () => {
    for (const [name, n] of [['all', 0], ['not-started', 1], ['active', 2], ['expired', 3], ['disabled', 4], ['processing', 7]]) {
        const fake = fakeTransport(() => EMPTY);
        const r = await run([...LIST, '--status', name], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(new URL(fake.sent[0].url).searchParams.get('activity_status'), String(n), name);
        assert.deepEqual(r.json().request, { status: name, activityStatus: n, name: null });
    }
    const fake = fakeTransport(() => EMPTY);
    const r = await run([...LIST, '--status', 'active', '--name', '测试 满减&甲'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(queryPairs(fake.sent[0]), [['activity_name', '测试 满减&甲'], ['activity_status', '2'], ['page', '1'], ['pageSize', '20'], ['_bid', 'ecom_market_shop'], ['appid', '1']]);
    assert.match(r.json().note, /activity_status 2, the name search/);
});

test('moneyoff-activities: the captured empty answer (total 0, no row list) is an empty, complete listing with a note; an empty list beside total 0 is the same', async () => {
    for (const answer of [EMPTY, listAnswer([], 0)]) {
        const r = await run(LIST, fakeTransport(() => answer));
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.deepEqual([res.total, res.returned, res.complete, res.rows], [0, 0, true, []]);
        assert.match(res.note, /no 满减 activity for this request \(activity_status 0\)/);
        assert.match(res.note, /the page's own "all"/);
    }
});

test('moneyoff-activities pages from 1 at 20 rows: a second page, --limit, --max-pages, the default stop after 5 requests, a smaller --page-size', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const five = Array.from({ length: 5 }, (_, i) => row(i + 21));
    const fake = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 25) : listAnswer(five, 25)));
    const r = await run(LIST, fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).searchParams.get('page')), ['1', '2']);
    assert.deepEqual([r.json().returned, r.json().complete, r.json().pages], [25, true, 2]);
    const limited = fakeTransport(() => listAnswer(twenty, 25));
    const l = await run([...LIST, '--limit', '3'], limited);
    assert.deepEqual([l.json().returned, l.json().complete, limited.sent.length], [3, false, 1]);
    const capped = fakeTransport((req) => listAnswer(Array.from({ length: 20 }, (_, i) => row(Number(new URL(req.url).searchParams.get('page')) * 20 + i)), 400));
    const c = await run([...LIST, '--max-pages', '2'], capped);
    assert.deepEqual([capped.sent.length, c.json().complete], [2, false]);
    const endless = fakeTransport((req) => listAnswer(Array.from({ length: 20 }, (_, i) => row(Number(new URL(req.url).searchParams.get('page')) * 20 + i)), 400));
    const e = await run(LIST, endless);
    assert.equal(endless.sent.length, 5, 'without --limit or --max-pages a run stops after 5 requests');
    assert.equal(e.json().complete, false);
    const small = fakeTransport(() => listAnswer([row(1)], 1));
    await run([...LIST, '--page-size', '10'], small);
    assert.equal(new URL(small.sent[0].url).searchParams.get('pageSize'), '10');
});

test('moneyoff-activities: an id on two pages, a page that repeats the first row, an empty later page before the total — never a complete listing', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const dup = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([row(21, { activity_id: twenty[3].activity_id })], 21)));
    const d = await run(LIST, dup);
    assert.equal(d.code, 0, d.err);
    assert.deepEqual(d.json().duplicateIds, [twenty[3].activity_id]);
    assert.equal(d.json().complete, false);
    const same = fakeTransport(() => listAnswer(twenty, 40));
    const s = await run(LIST, same);
    assert.equal(s.code, 1);
    assert.match(s.err, /\[SCHEMA_MISMATCH\].*same first row/);
    const short = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 30) : listAnswer([], 30)));
    const h = await run(LIST, short);
    assert.equal(h.code, 0, h.err);
    assert.deepEqual([h.json().returned, h.json().complete], [20, false]);
});

test('moneyoff-activities: a changed answer is SCHEMA_MISMATCH with one request — never an empty listing', async () => {
    const bad = {
        'no data': { code: 0, msg: 'success', st: 0 },
        'data is a list': { code: 0, msg: 'success', st: 0, data: [] },
        'total missing': { code: 0, msg: 'success', st: 0, data: { page: 1 } },
        'total is text': listAnswer([], 'many'),
        'total negative': listAnswer([], -1),
        'page is text': listAnswer([], 0, { page: 'x' }),
        'rows are an object': listAnswer({}, 1),
        'rows are null': { code: 0, msg: 'success', st: 0, data: { total: 0, data: null } },
        'rows are text': listAnswer('x', 1),
        'total 0 with rows': listAnswer([row(1)], 0),
        'first page empty with a positive total': listAnswer(null, 4),
        'a row that is not an object': listAnswer([row(1), 'x'], 2),
        'a row without activity_id': listAnswer([row(1, { activity_id: undefined })], 1),
        'a row with an empty activity_id': listAnswer([row(1, { activity_id: '' })], 1),
        'a row with an unsafe numeric activity_id': listAnswer([row(1, { activity_id: 2 ** 60 })], 1),
        'a row without activity_status': listAnswer([row(1, { activity_status: undefined })], 1),
        'a row whose status is text': listAnswer([row(1, { activity_status: '2' })], 1),
        'discounts are an object': listAnswer([row(1, { discounts: {} })], 1),
        'a tier that is not an object': listAnswer([row(1, { discounts: [null] })], 1),
        'activity_type is text': listAnswer([row(1, { activity_type: '2' })], 1),
        'a start time that is not seconds': listAnswer([row(1, { start_time: '2030-01-01' })], 1),
        'has_failed_operation is text': listAnswer([row(1, { has_failed_operation: 'no' })], 1),
        'the name is a number': listAnswer([row(1, { activity_name: 5 })], 1),
    };
    for (const [label, answer] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => answer);
            const r = await run([...LIST, ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '', label);
            assert.equal(fake.sent.length, 1, `${label}: no retry`);
        }
    }
    for (const body of ['', '<html>x</html>']) {
        const r = await run(LIST, fakeTransport(() => body));
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON/);
    }
});

test('moneyoff-activities: --raw keeps the platform\'s rows as sent (still checked); the common paths (platform error, login 77, wall 76) close the transport', async () => {
    const rows = [row(1, { unseen_field: { a: 1 } })];
    const raw = await run([...LIST, '--raw'], fakeTransport(() => listAnswer(rows)));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().rows, rows);
    await assertCommonPaths(COMMANDS, LIST, listAnswer([row(1)]));
});

test('moneyoff-activities: usage errors come before any transport is made', async () => {
    for (const [argv, message] of [
        [[...LIST, '--status', 'running'], /--status must be one of: all, not-started, active, expired, disabled, processing/],
        [[...LIST, '--status', '2'], /--status must be one of/],
        [[...LIST, '--status', 'constructor'], /--status must be one of/],
        [[...LIST, '--name', ''], /--name must be the text of an activity name/],
        [[...LIST, '--name', 'x'.repeat(101)], /--name must be the text/],
        [[...LIST, '--name', 'a\tb'], /--name must be the text/],
        [[...LIST, '--page-size', '21'], /--page-size must be at most 20/],
        [[...LIST, '--limit', '0'], /--limit/],
        [[...LIST, '--id', A1], /unknown option --id/],
        [[...LIST, 'extra'], /unexpected argument "extra"/],
        [[...LIST, '--transport', 'ftp'], /--transport must be one of/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
    assert.deepEqual(readFilters({}), { statusName: 'all', status: 0, name: null });
    assert.deepEqual(readFilters({ status: 'processing', name: '甲' }), { statusName: 'processing', status: 7, name: '甲' });
});

test('moneyoff-activities over HTTP: the same GET without a token step, no browser; a 0-byte 200 is SCHEMA_MISMATCH with one request, not an empty listing', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => listAnswer([row(1)]));
    const r = await runHttp([...LIST, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /marketing/activity/v1/query_full_discount_activity']);
    assert.deepEqual([...new URL(fetch.calls[0].url).searchParams], [['activity_status', '0'], ['page', '1'], ['pageSize', '20'], ['_bid', 'ecom_market_shop'], ['appid', '1']]);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().rows[0].activityId, '7100000000000000001');
    const empty = emptyOk();
    const bad = await runHttp([...LIST, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'one request, not retried');
});

test('help: what the command reads, the units it takes from the page\'s code, and that the rows were never seen on the wire', () => {
    assert.match(activities.help.split('\n')[0], /^dy fxg moneyoff-activities — .*\(read only\)$/);
    const text = activities.help.replace(/\s+/g, ' ');
    for (const word of ['query_full_discount_activity', 'data.data', 'activity_status all 0', 'only 0 has been sent on the wire', '活动名称', '1 未开始, 2 进行中, 3 已结束, 4 已失效, 7 处理中',
        '满2件打9.5折', 'in 分', 'tenths', 'an EMPTY answer', 'grade B', 'no row has ever been seen', 'SCHEMA_MISMATCH', '仅支持查看结束时间距今半年内的活动']) {
        assert.ok(text.includes(word), word);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// the page's tier formula and the list scan the write uses

test('tierText and shiftDown: the page\'s formula exactly — 分 / 100, tenths of a 折, counts as they are; "--" without both values; null for what is not a whole number', () => {
    assert.equal(shiftDown(9950, 2), '99.5');
    assert.equal(shiftDown('5', 2), '0.05');
    assert.equal(shiftDown(100, 2), '1');
    assert.equal(shiftDown('0', 2), '0');
    assert.equal(shiftDown('95', 1), '9.5');
    assert.equal(shiftDown(1234567, 2), '12345.67');
    for (const bad of [1.5, '1.5', 'abc', null, undefined, 2 ** 60, '']) assert.equal(shiftDown(bad, 2), null, String(bad));
    assert.equal(tierText(2, 1, { condition_value: '2', discount: '95' }), '满2件打9.5折');
    assert.equal(tierText(1, 3, { condition_value: 10000, discount: 500 }), '满100元减5元');
    assert.equal(tierText(2, 3, { condition_value: 3, discount: '1050' }), '满3件减10.5元');
    assert.equal(tierText(1, 1, { condition_value: '15000', discount: 80 }), '满150元打8折');
    assert.equal(tierText(2, 1, { condition_value: 2 }), '--');
    assert.equal(tierText(2, 1, { condition_value: 0, discount: 90 }), '--', 'the number 0 is "no value" to the page (JavaScript truthiness)');
    assert.equal(tierText(2, 1, { condition_value: '0', discount: 90 }), '满0件打9折', 'the text "0" is a value to the page');
    assert.equal(tierText(3, 1, { condition_value: '200', discount: '90' }), '满2件打9折', 'any type but 满N件 has its condition divided by 100, as the page\'s list does; only 满N元 says 元');
    assert.equal(tierText(undefined, 3, { condition_value: 500, discount: 100 }), '满5件减1元');
    assert.equal(tierText(2, 1, { condition_value: '2.5', discount: 90 }), null);
    assert.equal(tierText(1, 3, { condition_value: 100, discount: 'x' }), null);
});

test('secondsText: unix seconds (a number or digit text) as Beijing time; 0 — an unset time — and anything that is not a positive whole number are null, never a 1970 date', () => {
    assert.equal(secondsText(T0), '2030-01-01 08:00:00');
    assert.equal(secondsText(String(T0)), '2030-01-01 08:00:00');
    assert.equal(secondsText(1), '1970-01-01 08:00:01');
    for (const bad of [0, '0', -1, '-1', 1.5, '1.5', '', null, undefined, 'x', 2 ** 60, {}]) assert.equal(secondsText(bad), null, String(bad));
});

test('findActivity: page after page of the whole list (activity_status 0) until the row is found, the list ends, or the page cap; a wall or a changed answer is thrown', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const t = (handler) => { const f = fakeTransport(handler); return { f, tr: f.make() }; };
    const FAR = '7199000000000000001';
    const second = t((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([row(21, { activity_id: FAR })], 21)));
    const found = await findActivity(second.tr, SITES.fxg, FAR);
    assert.deepEqual([found.row.activity_id, found.pages, found.scanned, found.complete], [FAR, 2, 21, true]);
    assert.deepEqual(second.f.sent.map((q) => new URL(q.url).searchParams.get('activity_status')), ['0', '0']);
    const absent = t(() => listAnswer([row(1)], 1));
    const none = await findActivity(absent.tr, SITES.fxg, FAR);
    assert.deepEqual([none.row, none.complete, none.pages], [null, true, 1]);
    const capped = t((req) => listAnswer(Array.from({ length: 20 }, (_, i) => row(Number(new URL(req.url).searchParams.get('page')) * 20 + i)), 1000));
    const unknown = await findActivity(capped.tr, SITES.fxg, FAR, { maxPages: 3 });
    assert.deepEqual([unknown.row, unknown.complete, unknown.pages, capped.f.sent.length], [null, false, 3, 3]);
    // a full page that reaches the total ends the read: no request for the empty page after it
    const exact = t(() => listAnswer(twenty, 20));
    const e = await findActivity(exact.tr, SITES.fxg, FAR);
    assert.deepEqual([e.row, e.complete, e.pages, e.scanned, exact.f.sent.length], [null, true, 1, 20, 1]);
    const repeated = t(() => listAnswer(twenty, 100));
    await assert.rejects(findActivity(repeated.tr, SITES.fxg, FAR), /same first row as page 1/);
    const changed = t(() => ({ code: 0, msg: '', data: [] }));
    await assert.rejects(findActivity(changed.tr, SITES.fxg, FAR), /SCHEMA_MISMATCH|not an object/);
});

// ---------------------------------------------------------------------------------------------------------------------
// moneyoff-detail

const detailAnswer = (activity) => ({ code: 0, msg: 'success', data: { full_discount_activity: activity } });
const activity = (over = {}) => ({
    activity_id: A1, merchant_activity_id: '7200000000000000001', activity_name: '测试满减详情', activity_type: 2, discount_type: 1,
    discounts: [{ condition_value: '2', discount: '95' }], start_time: T0, end_time: T0 + 3600, enable_use_coupon: false,
    activity_products: [
        { product_id: '3000000000000000001', name: '测试商品甲', img: 'https://img.example.invalid/a.png', stock_num: 12, max_price: 1990, min_price: 990, channel_id: '0', channel_type: 0 },
        { product_id: 3000000000000002, name: '测试商品乙' },
    ],
    ...over,
});

test('moneyoff-detail sends the activity-data page\'s GET (activity_id, _bid, from_platform, appid) and projects the activity: tiers, times, coupon stacking, products without the image', async () => {
    const fake = fakeTransport(() => detailAnswer(activity()));
    const r = await run([...DETAIL, '--id', A1], fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), '/marketing/activity/v1/get_full_discount_activity');
    assert.deepEqual(queryPairs(req), [['activity_id', A1], ['_bid', 'ecom_market_shop'], ['from_platform', 'pc'], ['appid', '1']]);
    const res = r.json();
    assert.deepEqual(res.activity, {
        activityId: A1, merchantActivityId: '7200000000000000001', name: '测试满减详情', type: 2, typeName: '满N件优惠', discountType: 1, discountTypeName: 'Discount',
        tiers: [{ conditionValue: '2', discount: '95', text: '满2件打9.5折' }], startTime: '2030-01-01 08:00:00', endTime: '2030-01-01 09:00:00', enableUseCoupon: false,
        products: [
            { productId: '3000000000000000001', name: '测试商品甲', stockNum: 12, minPrice: 990, maxPrice: 1990, channelId: '0', channelType: 0 },
            { productId: '3000000000000002', name: '测试商品乙', stockNum: null, minPrice: null, maxPrice: null, channelId: null, channelType: null },
        ],
    });
    assert.doesNotMatch(r.out, /img\.example/, 'no image link in the projection');
    const bare = await run([...DETAIL, '--id', A1], fakeTransport(() => detailAnswer({})));
    assert.equal(bare.code, 0, bare.err);
    assert.deepEqual(bare.json().activity, {
        activityId: A1, merchantActivityId: null, name: null, type: null, typeName: null, discountType: null, discountTypeName: null, tiers: null, startTime: null, endTime: null,
        enableUseCoupon: null, products: null,
    }, 'what the answer does not carry is null');
});

test('moneyoff-detail: --raw returns the whole answer (still checked); a changed answer, another activity or a bad field is SCHEMA_MISMATCH with one request', async () => {
    const answer = detailAnswer(activity({ unseen: 1 }));
    const raw = await run([...DETAIL, '--id', A1, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    const bad = {
        'no data': { code: 0, msg: '' },
        'data is a list': { code: 0, msg: '', data: [] },
        'no full_discount_activity': { code: 0, msg: '', data: {} },
        'the activity is a list': detailAnswer([]),
        'the activity is null': detailAnswer(null),
        'another activity': detailAnswer(activity({ activity_id: A2 })),
        'discounts are text': detailAnswer(activity({ discounts: 'x' })),
        'enable_use_coupon is text': detailAnswer(activity({ enable_use_coupon: 'yes' })),
        'products are an object': detailAnswer(activity({ activity_products: {} })),
        'a product without product_id': detailAnswer(activity({ activity_products: [{ name: 'x' }] })),
        'a product that is not an object': detailAnswer(activity({ activity_products: ['x'] })),
        'end_time is text': detailAnswer(activity({ end_time: 'tomorrow' })),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run([...DETAIL, '--id', A1, ...extra], fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(fake.sent.length, 1, label);
        }
    }
    await assertCommonPaths(COMMANDS, [...DETAIL, '--id', A1], detailAnswer(activity()));
});

test('moneyoff-detail: a refusal keeps the platform\'s words; usage errors come before any transport is made', async () => {
    const refused = await run([...DETAIL, '--id', A1], fakeTransport(() => ({ code: 40004, msg: '活动不存在' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 40004 — 活动不存在/);
    assert.equal((await run([...DETAIL, '--id', A1], fakeTransport(() => LOGIN))).code, 77);
    for (const [argv, message] of [
        [DETAIL, /--id <activity id> is required/],
        [[...DETAIL, '--id', `${A1},${A2}`], /names 2 ids; this command takes at most 1/],
        [[...DETAIL, '--id', 'abc'], /is not an id/],
        [[...DETAIL, '--id', '0123'], /no leading zeros/],
        [[...DETAIL, '--id', A1, '--status', 'all'], /unknown option --status/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, message);
        assertUntouched(fake, argv.join(' '));
    }
});

test('moneyoff-detail over HTTP: the same GET, no token step; help says grade B and what it reads', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => detailAnswer(activity()));
    const r = await runHttp([...DETAIL, '--id', A1, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /marketing/activity/v1/get_full_discount_activity']);
    assert.equal(r.json().activity.name, '测试满减详情');
    assert.match(detail.help.split('\n')[0], /^dy fxg moneyoff-detail — .*\(read only\)$/);
    const text = detail.help.replace(/\s+/g, ' ');
    for (const word of ['get_full_discount_activity', 'activity-data page', '「不允许」', 'no image', 'Evidence grade B', 'nothing of either was ever captured on the wire', 'SCHEMA_MISMATCH']) {
        assert.ok(text.includes(word), word);
    }
});
