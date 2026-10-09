import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as coupons from '../src/commands/fxg/coupons.mjs';
import * as detail from '../src/commands/fxg/coupon-detail.mjs';
import { readFilters } from '../src/commands/fxg/coupons.mjs';
import { withoutAccounts } from '../src/commands/fxg/coupon-detail.mjs';
import { discountText, exceedOf, findCoupon, withoutAccountKeys } from '../src/commands/fxg/coupon-common.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { assertCommonPaths, assertUntouched, emptyOk, fakeTransport, neverSent, pathOf, queryPairs, runWith } from './fxg-promo-helpers.mjs';

// fxg coupons and fxg coupon-detail: the 优惠券 list and one coupon. Nothing of either was ever seen on the wire: the fake answers in the shapes the page's code reads (coupon-common.mjs names
// the places). Every id, name, number and time here is made up.

const COMMANDS = { fxg: { coupons, 'coupon-detail': detail } };
const LIST = ['fxg', 'coupons'];
const DETAIL = ['fxg', 'coupon-detail'];
const run = (argv, fake) => runWith(COMMANDS, argv, fake);
const K1 = '7500000000000000001';
const K2 = '7500000000000000002';
const T0 = 1893456000;

const row = (n, over = {}) => ({
    coupon_meta_id: `75000000000000000${String(n).padStart(2, '0')}`, coupon_name: `测试券${n}`, status: 3, support_type: 1, favoured_type: 43, threshold: 10000, credit: 1000, coupon_source: 1,
    start_apply_time: T0, end_apply_time: T0 + 86400, period_type: 1, start_time: T0, expire_time: T0 + 172800, valid_period_second: 0, total_amount: 100, max_apply_times: 1, used_amount: 4,
    apply_record: null, disable_business_edit: false, has_failed_operation: false, ...over,
});
const listAnswer = (rows, total = rows.length, top = {}) => ({ code: 0, msg: 'success', data: rows, total, exceed: false, max_amount_limit: 0, ...top });

// ---------------------------------------------------------------------------------------------------------------------
// coupons

test('coupons sends the page\'s list request (GET; coupon_type_group 0, favoured_type 0, status 0, page 1, size 20, sort_by_stock false, _bid, appid) and projects the rows', async () => {
    const rows = [
        row(1),
        row(2, { favoured_type: 21, discount: 95, threshold: undefined, credit: undefined, status: 13, support_type: 5, start_apply_time: String(T0) }),
        row(3, { favoured_type: 22, credit: '550', threshold: undefined, status: 2, apply_record: [{ activity_info: { name: '测试平台活动', activity_id: '7600000000000000001' } }] }),
        row(4, { favoured_type: 22, is_dynamic: true, status: 4, coupon_name: undefined, period_type: undefined, used_amount: undefined }),
        row(5, { favoured_type: 99, status: 12, support_type: 999 }),
    ];
    const fake = fakeTransport(() => listAnswer(rows));
    const r = await run(LIST, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), '/marketing/coupons/v1/list');
    assert.deepEqual(queryPairs(req), [['coupon_type_group', '0'], ['favoured_type', '0'], ['status', '0'], ['page', '1'], ['size', '20'], ['sort_by_stock', 'false'], ['_bid', 'ecom_market_shop'], ['appid', '1']]);
    const res = r.json();
    assert.deepEqual(res.request, { status: 'all', statusCode: 0, name: null, ids: null });
    assert.deepEqual([res.total, res.returned, res.complete], [5, 5, true]);
    assert.deepEqual(res.rows[0], {
        couponId: K1, name: '测试券1', status: 3, statusName: '生效中', supportType: 1, supportTypeName: '商品优惠券', favouredType: 43, favouredTypeName: '指定商品-满减券',
        threshold: 10000, credit: 1000, discount: null, discountText: '满100减10', dynamic: null, couponSource: 1,
        applyStart: '2030-01-01 08:00:00', applyEnd: '2030-01-02 08:00:00', periodType: 1, useStart: '2030-01-01 08:00:00', useEnd: '2030-01-03 08:00:00', validPeriodSecond: 0,
        totalAmount: 100, maxApplyTimes: 1, disableBusinessEdit: false, usedAmount: 4, inPlatformActivity: false, hasFailedOperation: false,
        autoRenew: null, renewStatus: null, renewStatusName: null,
    });
    assert.deepEqual([res.rows[1].discountText, res.rows[1].statusName, res.rows[1].supportTypeName, res.rows[1].applyStart], ['打9.5折', '未开始', '全店通用券', '2030-01-01 08:00:00']);
    assert.deepEqual([res.rows[2].discountText, res.rows[2].statusName, res.rows[2].inPlatformActivity], ['减5.5元', '已作废', true]);
    assert.deepEqual([res.rows[3].discountText, res.rows[3].dynamic, res.rows[3].name, res.rows[3].usedAmount, res.rows[3].statusName], [null, true, null, null, '已过期'], 'a dynamic coupon\'s range is not made into text');
    assert.deepEqual([res.rows[4].discountText, res.rows[4].statusName, res.rows[4].favouredTypeName, res.rows[4].supportTypeName], ['-', '创建中', null, null]);
    assert.doesNotMatch(r.out, /测试平台活动/, 'the platform activity\'s own text is not copied out');
});

test('coupons filters: the page\'s status options, the name search (coupon_info) and the id search (templateIds) in the order the page\'s qs writes them', async () => {
    const fake = fakeTransport(() => listAnswer([]));
    const r = await run([...LIST, '--status', 'abolished', '--name', '测试 券&甲', '--id', `${K1},${K2}`], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(queryPairs(fake.sent[0]), [
        ['coupon_info', '测试 券&甲'], ['templateIds', `${K1},${K2}`], ['coupon_type_group', '0'], ['favoured_type', '0'], ['status', '2'], ['page', '1'], ['size', '20'], ['sort_by_stock', 'false'],
        ['_bid', 'ecom_market_shop'], ['appid', '1'],
    ]);
    assert.deepEqual(r.json().request, { status: 'abolished', statusCode: 2, name: '测试 券&甲', ids: [K1, K2] });
    for (const [name, code] of [['all', 0], ['active', 3], ['not-started', 13], ['abolished', 2], ['expired', 4]]) assert.equal(readFilters({ status: name }).status, code, name);
});

test('coupons: an empty list is empty and complete (with or without a total); paging from 1 by the total; --limit; repeated ids are never complete', async () => {
    for (const answer of [listAnswer([], 0), { code: 0, msg: 'success', data: [] }]) {
        const r = await run(LIST, fakeTransport(() => answer));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([r.json().returned, r.json().rows], [0, []]);
    }
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const fake = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([row(21)], 21)));
    const r = await run(LIST, fake);
    assert.deepEqual([fake.sent.length, r.json().returned, r.json().complete], [2, 21, true]);
    const l = fakeTransport(() => listAnswer(twenty, 21));
    assert.deepEqual([(await run([...LIST, '--limit', '2'], l)).json().returned, l.sent.length], [2, 1]);
    const dup = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([twenty[0]], 21)));
    const d = await run(LIST, dup);
    assert.equal(d.code, 1, 'page 2 opens with page 1\'s first row: refused');
    const dup2 = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([row(22, { coupon_meta_id: twenty[4].coupon_meta_id })], 21)));
    const d2 = await run(LIST, dup2);
    assert.deepEqual([d2.json().duplicateIds, d2.json().complete], [[twenty[4].coupon_meta_id], false]);
});

test('coupons: exceed, the platform\'s flag that the list covers only the latest 10000 coupons — true is never complete and says so in the page\'s words; false and absent are read as they are', async () => {
    const over = await run(LIST, fakeTransport(() => listAnswer([row(1)], 1, { exceed: true })));
    assert.equal(over.code, 0, over.err);
    assert.deepEqual([over.json().exceed, over.json().complete, over.json().returned, over.json().total], [true, false, 1, 1]);
    assert.match(over.json().note, /covers only the latest 10000 coupons .*「「管理优惠券」仅支持查询最近10000条优惠券数据，若需查看全部历史数据，可在「优惠券数据」中进行查找」/);
    const within = await run(LIST, fakeTransport(() => listAnswer([row(1)], 1)));
    assert.deepEqual([within.json().exceed, within.json().complete, within.json().note], [false, true, undefined]);
    const silent = await run(LIST, fakeTransport(() => ({ code: 0, msg: 'success', data: [row(1)], total: 1 })));
    assert.deepEqual([silent.json().exceed, silent.json().complete], [null, true]);
    // a later page that says true makes the whole listing incomplete
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const later = await run(LIST, fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '1' ? listAnswer(twenty, 21) : listAnswer([row(21)], 21, { exceed: true }))));
    assert.deepEqual([later.json().returned, later.json().exceed, later.json().complete], [21, true, false]);
    // an empty filtered listing is not "there is none" when the answer says it covers only the latest coupons
    const none = await run([...LIST, '--id', K1], fakeTransport(() => listAnswer([], 0, { exceed: true })));
    assert.deepEqual([none.json().returned, none.json().exceed, none.json().complete], [0, true, false]);
    assert.deepEqual([exceedOf([]), exceedOf([null]), exceedOf([null, false]), exceedOf([false, true, null]), exceedOf([true])], [null, null, false, true, true]);
});

test('coupons: a changed answer is SCHEMA_MISMATCH with one request — never an empty listing', async () => {
    const bad = {
        'no data': { code: 0, msg: 'success', total: 0 },
        'data is an object': { code: 0, msg: 'success', data: {}, total: 0 },
        'data is null': { code: 0, msg: 'success', data: null },
        'total is text': listAnswer([row(1)], 'one'),
        'total 0 with rows': listAnswer([row(1)], 0),
        'first page empty with a positive total': listAnswer([], 3),
        'exceed is text': listAnswer([], 0, { exceed: 'no' }),
        'max_amount_limit is text': listAnswer([], 0, { max_amount_limit: 'x' }),
        'a row that is not an object': listAnswer([row(1), 1], 2),
        'a row without coupon_meta_id': listAnswer([row(1, { coupon_meta_id: undefined })], 1),
        'a row without status': listAnswer([row(1, { status: undefined })], 1),
        'a row whose status is text': listAnswer([row(1, { status: '3' })], 1),
        'credit is a fraction': listAnswer([row(1, { credit: 10.5 })], 1),
        'threshold is text': listAnswer([row(1, { threshold: '100元' })], 1),
        'favoured_type is text': listAnswer([row(1, { favoured_type: '43' })], 1),
        'apply_record is an object': listAnswer([row(1, { apply_record: {} })], 1),
        'disable_business_edit is text': listAnswer([row(1, { disable_business_edit: 'no' })], 1),
        'a start time that is not seconds': listAnswer([row(1, { start_apply_time: '2030-01-01' })], 1),
        'renew_result is a list': listAnswer([row(1, { renew_result: [] })], 1),
        'renew_switch_on is text': listAnswer([row(1, { renew_result: { renew_switch_on: 'yes' } })], 1),
        'activity_renew_status is text': listAnswer([row(1, { renew_result: { renew_switch_on: true, activity_renew_status: '2' } })], 1),
    };
    for (const [label, answer] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => answer);
            const r = await run([...LIST, ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(fake.sent.length, 1, label);
        }
    }
});

test('coupons: --raw keeps rows as sent but for kol_uid / adv_id; common paths; usage errors before any transport; over HTTP the same GET', async () => {
    const rows = [row(1, { unseen: true })];
    assert.deepEqual((await run([...LIST, '--raw'], fakeTransport(() => listAnswer(rows)))).json().rows, rows);
    for (const extra of [['--raw'], []]) {
        const accounts = await run([...LIST, ...extra], fakeTransport(() => listAnswer([row(1, { kol_uid: '8800000000000000001', adv_id: 8900000000000001, unseen: true })])));
        assert.equal(accounts.code, 0, accounts.err);
        assert.doesNotMatch(accounts.out, /8800000000000000001|8900000000000001|kol_uid|adv_id/, `the account identifiers are never in a result ${extra.join(' ')}`);
        if (extra.length) assert.deepEqual(accounts.json().rows, [row(1, { unseen: true })], 'every other field as sent');
    }
    assert.deepEqual([withoutAccountKeys(null), withoutAccountKeys([1]), withoutAccountKeys({ a: 1, kol_uid: 'x', adv_id: 'y' })], [null, [1], { a: 1 }]);
    const noRecord = await run(LIST, fakeTransport(() => listAnswer([row(1, { apply_record: undefined }), row(2, { apply_record: [] })])));
    assert.deepEqual(noRecord.json().rows.map((x) => x.inPlatformActivity), [null, false], 'a row without apply_record says nothing; an empty list is none');
    const renewal = await run(LIST, fakeTransport(() => listAnswer([
        row(1, { renew_result: { renew_switch_on: true, activity_renew_status: 2, renew_core_activity_id: '7500000000000000901', renew_merchant_activity_id: '' } }),
        row(2, { renew_result: { renew_switch_on: false } }),
        row(3, { renew_result: { renew_switch_on: true, activity_renew_status: 9 } }),
        row(4, { renew_result: null }),
    ])));
    assert.equal(renewal.code, 0, renewal.err);
    assert.deepEqual(renewal.json().rows.map((x) => [x.autoRenew, x.renewStatus, x.renewStatusName]),
        [[true, 2, 'Success'], [false, null, null], [true, 9, null], [null, null, null]], 'the 自动续期 switch and status as sent; an unnamed status has no name; no renew_result says nothing');
    assert.doesNotMatch(renewal.out, /7500000000000000901/, 'the renewal coupon\'s id is not projected');
    const surprise = await run(LIST, fakeTransport(() => listAnswer([row(1, { coupon_source: 6, support_type: 4 })])));
    assert.deepEqual([surprise.json().rows[0].discountText, surprise.json().rows[0].couponSource, surprise.json().rows[0].credit, surprise.json().rows[0].threshold], [null, 6, 1000, 10000],
        'a 惊喜券: no text (the page makes it with another function), the values as sent');
    await assertCommonPaths(COMMANDS, LIST, listAnswer([row(1)]));
    for (const [argv, message] of [
        [[...LIST, '--status', 'unapplied'], /--status must be one of: all, active, not-started, abolished, expired/],
        [[...LIST, '--status', '3'], /--status must be one of/],
        [[...LIST, '--name', ''], /--name must be the text of a coupon name/],
        [[...LIST, '--id', 'abc'], /is not an id/],
        [[...LIST, '--id', Array.from({ length: 21 }, (_, i) => `7500000000000001${String(i).padStart(3, '0')}`).join(',')], /names 21 ids; this command takes at most 20/],
        [[...LIST, '--page-size', '21'], /--page-size must be at most 20/],
        [[...LIST, '--coupon-id', K1], /unknown option --coupon-id/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => listAnswer([row(1)]));
    const h = await runHttp([...LIST, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /marketing/coupons/v1/list']);
    const empty = emptyOk();
    const bad = await runHttp([...LIST, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1);
});

test('coupons help: grade B, what each row holds, the units from the page\'s code', () => {
    assert.match(coupons.help.split('\n')[0], /^dy fxg coupons — .*\(read only\)$/);
    const text = coupons.help.replace(/\s+/g, ' ');
    for (const word of ['/marketing/coupons/v1/list', 'templateIds', '优惠券名称', '1 未生效, 2 已作废, 3 生效中, 4 已过期, 12 创建中, 13 未开始', '满100减10', 'in 分', 'tenths of a 折',
        '「该优惠券已参与平台活动，无法作废」', 'Evidence grade B', 'nothing of either was captured on the wire', 'other endpoints', 'autoRenew', '2 Success',
        'exceed', 'covers only the latest 10000 coupons', 'complete is false', "the list fetcher's own fallback size; the page's table asks 10 first",
        "null for a dynamic coupon's range and for a 惊喜券 — coupon_source 6 —, whose text the page makes with another function", 'every field but kol_uid and adv_id']) {
        assert.ok(text.includes(word), word);
    }
});

test('discountText: the page\'s list function — 打{discount/10}折 for 21 / 41, 减{credit/100}元 for 22 / 42, 满{threshold/100}减{credit/100} for 23 / 43; "-" otherwise; null for a range or a non-integer', () => {
    assert.equal(discountText({ favoured_type: 41, discount: 90 }), '打9折');
    assert.equal(discountText({ favoured_type: 21, discount: '85' }), '打8.5折');
    assert.equal(discountText({ favoured_type: 42, credit: 300 }), '减3元');
    assert.equal(discountText({ favoured_type: 23, credit: 1000, threshold: 19900 }), '满199减10');
    assert.equal(discountText({ favoured_type: 43, credit: 1000 }), '-', 'no threshold: the page shows "-"');
    assert.equal(discountText({ favoured_type: 41 }), '-');
    assert.equal(discountText({ favoured_type: 2, credit: 100 }), '-', 'a 门店 type has no text in this function');
    assert.equal(discountText({ favoured_type: 23, credit: 1000, threshold: 19900, is_dynamic: true }), null);
    assert.equal(discountText({ favoured_type: 42, credit: 2.5 }), null);
    assert.equal(discountText({ favoured_type: 41, discount: 0 }), '打0折', 'the page tests discount >= 0');
    assert.equal(discountText({ favoured_type: 43, credit: 0, threshold: 10000 }), '满100减0', 'and credit >= 0 and threshold >= 0');
    assert.equal(discountText({ favoured_type: 23, credit: 500, threshold: 0 }), '满0减5');
    assert.equal(discountText({ favoured_type: 22, credit: 0 }), '减0元');
});

test('discountText: a 惊喜券 (coupon_source 6) is null — the list writes its text with another function, from dynamic_coupon_info; like the page\'s function, `type` wins over favoured_type when present', () => {
    assert.equal(discountText({ coupon_source: 6, favoured_type: 43, credit: 1000, threshold: 10000 }), null);
    assert.equal(discountText({ coupon_source: 6, favoured_type: 41, discount: 90 }), null);
    assert.equal(discountText({ coupon_source: 1, favoured_type: 41, discount: 90 }), '打9折', 'any other source goes through the list function');
    assert.equal(discountText({ type: 41, favoured_type: 43, discount: 90 }), '打9折', 'the page\'s function reads `type` when the object has that key');
    assert.equal(discountText({ type: null, favoured_type: 43, credit: 100, threshold: 1000 }), '-', 'a `type` key that is null is still the one read: "-"');
});

test('findCoupon: one coupon by the page\'s 优惠券ID search, with the answer\'s exceed flag; nothing listed is a null row; another coupon or the coupon twice is SCHEMA_MISMATCH', async () => {
    const t = (handler) => { const f = fakeTransport(handler); return { f, tr: f.make() }; };
    const one = t(() => listAnswer([row(1)]));
    const found = await findCoupon(one.tr, SITES.fxg, K1);
    assert.deepEqual([found.row.coupon_name, found.exceed], ['测试券1', false]);
    assert.deepEqual(queryPairs(one.f.sent[0]).slice(0, 2), [['templateIds', K1], ['coupon_type_group', '0']]);
    const none = t(() => listAnswer([], 0));
    assert.deepEqual(await findCoupon(none.tr, SITES.fxg, K1), { row: null, exceed: false });
    assert.deepEqual(await findCoupon(t(() => listAnswer([], 0, { exceed: true })).tr, SITES.fxg, K1), { row: null, exceed: true });
    assert.deepEqual(await findCoupon(t(() => ({ code: 0, msg: 'success', data: [] })).tr, SITES.fxg, K1), { row: null, exceed: null });
    await assert.rejects(findCoupon(t(() => listAnswer([row(1), row(2)])).tr, SITES.fxg, K1), /lists 1 other coupon\(s\); the templateIds filter may not have been honoured/);
    await assert.rejects(findCoupon(t(() => listAnswer([row(1), row(1)])).tr, SITES.fxg, K1), /more than once/);
});

// ---------------------------------------------------------------------------------------------------------------------
// coupon-detail

const detailAnswer = (data) => ({ code: 0, st: 0, msg: 'success', data });
const coupon = (over = {}) => ({
    coupon_meta_id: K1, coupon_name: '测试券详情', status: 3, support_type: 1, favoured_type: 41, discount: 90, coupon_source: 1, start_apply_time: T0, end_apply_time: T0 + 3600,
    period_type: 1, start_time: T0, expire_time: T0 + 7200, valid_period: 0, valid_period_second: 0, total_amount: 50, unlimited_stock: false, max_apply_times: 2, unlimited_user_apply_number: false,
    goods: [{ product_id: '3000000000000000001', name: '测试商品甲' }, { product_id: 3000000000000002 }, 'x'], disable_business_edit: false,
    kol_uid: '8800000000000000001', adv_id: '8900000000000000001', ...over,
});

test('coupon-detail sends the detail page\'s GET (/shopcoupons/<id>; _bid, from_platform, appid) and projects the coupon — never kol_uid or adv_id', async () => {
    const fake = fakeTransport(() => detailAnswer(coupon()));
    const r = await run([...DETAIL, '--id', K1], fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), `/marketing/coupons/v1/shopcoupons/${K1}`);
    assert.deepEqual(queryPairs(req), [['_bid', 'ecom_market_shop'], ['from_platform', 'pc'], ['appid', '1']]);
    const c = r.json().coupon;
    assert.deepEqual([c.couponId, c.name, c.statusName, c.favouredTypeName, c.discountText, c.useEnd, c.unlimitedStock, c.maxApplyTimes, c.goodsCount], [K1, '测试券详情', '生效中', '指定商品-折扣券', '打9折', '2030-01-01 10:00:00', false, 2, 3]);
    assert.deepEqual(c.goods, [{ productId: '3000000000000000001', name: '测试商品甲' }, { productId: '3000000000000002', name: null }, { productId: null, name: null }]);
    assert.doesNotMatch(r.out, /8800000000000000001|8900000000000000001|kol_uid|adv_id/, 'the account identifiers are never in the result');
    const raw = await run([...DETAIL, '--id', K1, '--raw'], fakeTransport(() => detailAnswer(coupon())));
    assert.equal(raw.code, 0, raw.err);
    assert.equal(raw.json().response.data.coupon_name, '测试券详情');
    assert.doesNotMatch(raw.out, /8800000000000000001|8900000000000000001|kol_uid|adv_id/, 'not even with --raw');
    assert.deepEqual(withoutAccounts({ code: 0, data: { a: 1, kol_uid: 'x', adv_id: 'y' } }), { code: 0, data: { a: 1 } });
    assert.equal(withoutAccounts(null), null);
});

test('coupon-detail: a changed answer, another coupon or no status is SCHEMA_MISMATCH with one request; a refusal keeps the platform\'s words; usage errors before any transport', async () => {
    const bad = {
        'no data': { code: 0, msg: '' },
        'data is a list': detailAnswer([]),
        'no status': detailAnswer(coupon({ status: undefined })),
        'status is text': detailAnswer(coupon({ status: '3' })),
        'another coupon': detailAnswer(coupon({ coupon_meta_id: K2 })),
        'goods is an object': detailAnswer(coupon({ goods: {} })),
        'credit is text': detailAnswer(coupon({ credit: 'ten' })),
    };
    for (const [label, body] of Object.entries(bad)) {
        const fake = fakeTransport(() => body);
        const r = await run([...DETAIL, '--id', K1], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(fake.sent.length, 1);
    }
    const refused = await run([...DETAIL, '--id', K1], fakeTransport(() => ({ code: 40004, st: 40004, msg: '优惠券不存在' })));
    assert.match(refused.err, /\[PLATFORM_ERROR\].*优惠券不存在/);
    await assertCommonPaths(COMMANDS, [...DETAIL, '--id', K1], detailAnswer(coupon()));
    for (const argv of [DETAIL, [...DETAIL, '--id', `${K1},${K2}`], [...DETAIL, '--id', 'x'], [...DETAIL, '--id', K1, '--status', 'all']]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assertUntouched(fake, argv.join(' '));
    }
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => detailAnswer(coupon()));
    const h = await runHttp([...DETAIL, '--id', K1, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [`GET /marketing/coupons/v1/shopcoupons/${K1}`]);
});

test('coupon-detail help: grade B, the account identifiers it never shows, the units', () => {
    assert.match(detail.help.split('\n')[0], /^dy fxg coupon-detail — .*\(read only\)$/);
    const text = detail.help.replace(/\s+/g, ' ');
    for (const word of ['/marketing/coupons/v1/shopcoupons/<id>', 'Never shown: kol_uid', 'adv_id', 'Evidence grade B', 'nothing of either was captured on the wire', 'in 分',
        'null for a dynamic coupon and for a 惊喜券, coupon_source 6']) assert.ok(text.includes(word), word);
});
