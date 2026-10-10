import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as rankShop from '../src/commands/compass/rank-shop.mjs';
import { shopRow } from '../src/commands/compass/rank-shop.mjs';
import * as rankTalent from '../src/commands/compass/rank-talent.mjs';
import * as rankVideo from '../src/commands/compass/rank-video.mjs';
import { videoRow } from '../src/commands/compass/rank-video.mjs';
import * as rankLive from '../src/commands/compass/rank-live.mjs';
import { liveRow } from '../src/commands/compass/rank-live.mjs';
import * as rankProduct from '../src/commands/compass/rank-product.mjs';
import * as cardRank from '../src/commands/compass/card-rank.mjs';
import * as rankCategories from '../src/commands/compass/rank-categories.mjs';
import { cellValue, flagOf, last7Days, metric, nameOf, PRODUCT_STATUS, productsOf, rankOf, valueRange, windowQuery } from '../src/commands/compass/market-common.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, RANGE, RANGE_LIVE_RANK, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';
import { pickerCommandTests } from './compass-market-picker-tests.mjs';

// The platform is a stand-in. Every id, name and figure below is made up; the shapes are the ones the 2026-09-28 page
// captures showed (page 1 of each board only).
const COMMANDS = { compass: { 'rank-shop': rankShop, 'rank-talent': rankTalent, 'rank-video': rankVideo, 'rank-live': rankLive, 'rank-product': rankProduct, 'card-rank': cardRank, 'rank-categories': rankCategories } };
// 2026-09-29 10:00 Beijing time: the page's 近7天 window is then 2026-09-22 … 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

/** A recording transport: `sent` holds the requests, `box` counts the transports opened (made) and closed. */
function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return withPickerConfig({
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    });
}

/**
 * Runs one command. Every run also checks the transport's lifecycle: whatever the outcome (a result, SCHEMA_MISMATCH, a platform
 * refusal, a login answer, a failed default-category lookup) every transport the run opened is closed again, and a usage error
 * (exit 2) opened none — a bad option must not open a background tab.
 */
async function run(argv, fake) {
    const out = [];
    const err = [];
    if (fake) fake.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make,
        commands: COMMANDS, now: NOW,
    });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;
const CATE_PATH = '/compass_api/config_center/category/cate_list';

/**
 * Damage cases for the metric columns a board projects: for each name in `metrics`, the cell of the first row deleted, null, text,
 * an empty object, or an object without its payload. The captured rows all carried every one of them, so a row that lacks one is a
 * changed answer (SCHEMA_MISMATCH), never a row of null metrics that reads as "the platform has no number". `cellsOf(answer)` is the
 * object that holds a row's cells.
 */
const metricDamage = (metrics, cellsOf, { payload = { cell_type: 2 } } = {}) => Object.fromEntries(metrics.flatMap((m) => [
    [`metric ${m} deleted`, (a) => { delete cellsOf(a)[m]; }],
    [`metric ${m} null`, (a) => { cellsOf(a)[m] = null; }],
    [`metric ${m} is text`, (a) => { cellsOf(a)[m] = 'x'; }],
    [`metric ${m} is an empty object`, (a) => { cellsOf(a)[m] = {}; }],
    [`metric ${m} without its payload`, (a) => { cellsOf(a)[m] = { ...payload }; }],
    [`metric ${m} with index_values that is text`, (a) => { cellsOf(a)[m] = { cell_type: 2, index_values: 'x' }; }],
    [`metric ${m} with a bare number as its value`, (a) => { cellsOf(a)[m] = { cell_type: 1, value: 5 }; }],
]));

const FIRST = '2000000011';
const SECOND = '2000000022';
const cateList = (over = {}) => ({
    st: 0, msg: '',
    data: {
        cate_id: SECOND, cate_name: '测试类目', industry_id: '9', industry_name: '测试行业',
        cate_list: [{ cate_id: '9', cate_name: '测试行业', children: [
            { cate_id: FIRST, cate_name: '一级A', children: [{ cate_id: SECOND, cate_name: '二级A', children: [] }] },
        ] }],
        ...over,
    },
});

const exact = (value, unit) => ({ cell_type: 2, index_values: { value: { unit, value } } });
const ranged = (lower, upper, unit) => ({ cell_type: 2, index_values: { extra_value: { lower: { unit, value: lower }, upper: { unit, value: upper } } } });
const rankCell = (rank, last) => ({
    cell_type: 2,
    index_values: {
        value: { unit: 5, value: rank },
        last_value: last === null ? { unit: 6 } : { unit: 5, value: last },
        last_period_change: last === null ? { unit: 6 } : { unit: 5, value: last - rank },
        extra_value: { first_on_rank: { unit: 5, value: last === null ? 1 : 0 } },
    },
});
const product = (id) => ({
    product_id: id, product_name: `测试商品${id.slice(-1)}`, product_status: 0, product_audit_status: 3, is_low_price_product: false,
    product_image: 'https://example.invalid/p.png', detail_h5_url: 'https://example.invalid/p', qr_code: 'https://example.invalid/q',
});

// ---- rank-shop -------------------------------------------------------------------------------------------------------

function shopRowFixture(rank, shopId, { self = false, last = rank + 2 } = {}) {
    const m = self ? exact : (a, b, u) => ranged(a, b, u);
    return {
        cell_info: {
            is_self: { cell_type: 1, value: { unit: 5, value: self ? 1 : 0 } },
            rank: rankCell(rank, last),
            shop: { cell_type: 54, shop: { shop_id: shopId, shop_name: `测试店铺${rank}`, shop_logo: 'https://example.invalid/l.png', qr_code: 'https://example.invalid/qr' } },
            pay_amt: self ? exact(123400, 3) : m(100000, 200000, 3),
            pay_cnt: self ? exact(12, 5) : m(10, 20, 5),
            product_show_ucnt: self ? exact(900, 5) : m(800, 900, 5),
            pay_user_unit_price: self ? exact(5000, 3) : m(4000, 6000, 3),
            product_click_ucnt: self ? exact(70, 5) : m(60, 80, 5),
            pay_ucnt: self ? exact(11, 5) : m(9, 12, 5),
            product_list: { cell_type: 70, product_list: [product('3000000000000000001'), product('3000000000000000002')] },
            rank_position_tag_list: { cell_type: 6 },
        },
        extra: { is_addible: 'true', is_viewable: 'true', not_addible_reason: '', not_viewable_reason: '' },
    };
}
const shopAnswer = (rows, total, pageNo = 1, size = 20) => ({
    st: 0, msg: '',
    data: { module_data: { search_shop_rank: {
        compass_general_table_value: {
            basic_meta: [], data: rows, data_key_list: [], extra: { has_comp_permission: 'true', show_comp: 'true' }, meta: [],
            page_result: { page_no: pageNo, page_size: size, total },
        },
        data_type: 601,
    } } },
});
const SHOP_PATH = '/compass_api/shop/mall/market/shop_rank';
const shopId = (rank) => `${10000000 + rank}`;
const OWN = '10009999';

/** A transport for the shop board: cate_list, and pages of `total` board shops, page 1 opening with the caller's own row. */
function shopTransport({ total = 3, cate = cateList(), ownEveryPage = false } = {}) {
    return fakeTransport((req) => {
        if (pathOf(req) === CATE_PATH) return cate;
        const query = q(req);
        const size = Number(query.page_size);
        const page = Number(query.page_no);
        const rows = [];
        if (page === 1 || ownEveryPage) rows.push(shopRowFixture(88, OWN, { self: true, last: 90 }));
        for (let i = (page - 1) * size + 1; i <= Math.min(total, page * size); i += 1) rows.push(shopRowFixture(i, shopId(i)));
        return shopAnswer(rows, total, page, size);
    });
}

test('rank-shop: reads the default category (one id, scene 6), sends the page\'s request, returns the own row apart', async () => {
    const fake = shopTransport({ total: 3 });
    const r = await run(['compass', 'rank-shop'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, SHOP_PATH]);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '6', default_cate_to_level: '2' });
    assert.equal(fake.sent[1].method, 'GET');
    assert.equal(fake.sent[1].body, null);
    assert.deepEqual(q(fake.sent[1]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        index_selected: 'pay_amt,pay_cnt,product_show_ucnt,pay_user_unit_price,product_click_ucnt,pay_ucnt', rank_type: '0',
        industry_id: '9', category_id: SECOND, content_type: '0', brand_type: '0', pay_amt_lower: '-1', pay_amt_upper: '-1',
        page_size: '20', page_no: '1', sort_field: 'pay_amt',
    });
    const res = r.json();
    assert.equal(res.command, 'rank-shop');
    assert.deepEqual(res.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave');
    assert.deepEqual(res.category, { industryId: '9', categoryId: SECOND, source: 'default (cate_list scene 6)', industryName: '测试行业', categoryName: '测试类目' });
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3, 'the own row is not a board row');
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows.map((x) => [x.rank, x.shopId, x.isSelf]), [[1, shopId(1), false], [2, shopId(2), false], [3, shopId(3), false]]);
    assert.deepEqual(res.rows[0], {
        rank: 1, lastRank: 3, rankChange: 2, firstOnRank: 0, newInRank: null, isSelf: false, shopId: shopId(1), shopName: '测试店铺1',
        metrics: {
            pay_amt: { unit: 'fen', unitCode: 3, value: null, lower: 100000, upper: 200000 },
            pay_cnt: { unit: 'count', unitCode: 5, value: null, lower: 10, upper: 20 },
            product_show_ucnt: { unit: 'count', unitCode: 5, value: null, lower: 800, upper: 900 },
            pay_user_unit_price: { unit: 'fen', unitCode: 3, value: null, lower: 4000, upper: 6000 },
            product_click_ucnt: { unit: 'count', unitCode: 5, value: null, lower: 60, upper: 80 },
            pay_ucnt: { unit: 'count', unitCode: 5, value: null, lower: 9, upper: 12 },
        },
        products: [
            { productId: '3000000000000000001', name: '测试商品1', status: 0, statusName: 'ONSALE', auditStatus: 3 },
            { productId: '3000000000000000002', name: '测试商品2', status: 0, statusName: 'ONSALE', auditStatus: 3 },
        ],
    });
    assert.equal(res.self.isSelf, true);
    assert.equal(res.self.shopId, OWN);
    assert.equal(res.self.rank, 88);
    assert.deepEqual(res.self.metrics.pay_amt, { unit: 'fen', unitCode: 3, value: 123400, lower: null, upper: null }, 'the own row has exact values, no range');
    assert.doesNotMatch(r.out, /example\.invalid/, 'logos, images, QR codes and page links are not projected');
});

test('rank-shop: a shop with no previous rank has lastRank null and the platform\'s first-on-rank flag; a rank change may be negative', () => {
    const fresh = shopRow(shopRowFixture(5, shopId(5), { last: null }));
    assert.equal(fresh.lastRank, null);
    assert.equal(fresh.rankChange, null);
    assert.equal(fresh.firstOnRank, 1);
    const down = shopRow(shopRowFixture(5, shopId(5), { last: 3 }));
    assert.equal(down.rankChange, -2, 'lastRank − rank: negative = moved down');
});

test('rank-shop: --industry-id and one --category-id skip the lookup; a pair or two ids is a usage error', async () => {
    const fake = shopTransport({ total: 1 });
    const r = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1234567891'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [SHOP_PATH]);
    assert.deepEqual([q(fake.sent[0]).industry_id, q(fake.sent[0]).category_id], ['7', '1234567891']);
    assert.deepEqual(r.json().category, { industryId: '7', categoryId: '1234567891', source: 'given' });
    const none = fakeTransport(() => { throw new Error('must not send'); });
    for (const argv of [['--industry-id', '7', '--category-id', '1,2'], ['--industry-id', '7', '--category-id', 'x'], ['--industry-id', '7'], ['--category-id', '2']]) {
        const bad = await run(['compass', 'rank-shop', ...argv], none);
        assert.equal(bad.code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});

test('rank-shop: a legit empty board (no rows, total 0) is a complete empty result with no own row', async () => {
    const r = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1'], fakeTransport(() => shopAnswer([], 0)));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.self, null, 'no own row was seen: unknown, not an empty row');
    assert.equal(res.total, 0);
    assert.equal(res.complete, true);
});

test('rank-shop: a changed answer is SCHEMA_MISMATCH, never an empty board', async () => {
    const good = shopAnswer([shopRowFixture(88, OWN, { self: true }), shopRowFixture(1, shopId(1))], 1);
    const tableOf = (a) => a.data.module_data.search_shop_rank.compass_general_table_value;
    const damage = {
        'module missing': (a) => { delete a.data.module_data.search_shop_rank; },
        'table missing': (a) => { delete a.data.module_data.search_shop_rank.compass_general_table_value; },
        'row list missing': (a) => { delete tableOf(a).data; },
        'row list is an object': (a) => { tableOf(a).data = {}; },
        'row without cell_info': (a) => { tableOf(a).data.push({}); },
        'row without a shop': (a) => { delete tableOf(a).data[1].cell_info.shop; },
        'row without a rank': (a) => { delete tableOf(a).data[1].cell_info.rank; },
        'rank without a number': (a) => { tableOf(a).data[1].cell_info.rank = { cell_type: 2, index_values: { value: { unit: 6 } } }; },
        'rank is a unit-6 cell carrying a 0 (no rank, not rank 0)': (a) => { tableOf(a).data[1].cell_info.rank = { cell_type: 2, index_values: { value: { unit: 6, value: 0 } } }; },
        'shop without an id': (a) => { delete tableOf(a).data[1].cell_info.shop.shop.shop_id; },
        'row without is_self': (a) => { delete tableOf(a).data[1].cell_info.is_self; },
        'is_self is 2': (a) => { tableOf(a).data[1].cell_info.is_self.value.value = 2; },
        'is_self is a unit-6 cell carrying 0 (no flag, not "0")': (a) => { tableOf(a).data[1].cell_info.is_self.value = { unit: 6, value: 0 }; },
        'two own rows': (a) => { tableOf(a).data.push(shopRowFixture(89, '10008888', { self: true })); },
        'total is text': (a) => { tableOf(a).page_result.total = 'lots'; },
        'page_result missing': (a) => { delete tableOf(a).page_result; },
        // every row, the own one too, carries its six metric cells
        ...metricDamage(['pay_amt', 'pay_cnt', 'product_show_ucnt', 'pay_user_unit_price', 'product_click_ucnt', 'pay_ucnt'], (a) => tableOf(a).data[1].cell_info),
        'the own row lacks pay_amt': (a) => { delete tableOf(a).data[0].cell_info.pay_amt; },
    };
    for (const [name, apply] of Object.entries(damage)) {
        const a = JSON.parse(JSON.stringify(good));
        apply(a);
        const r = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('rank-shop: a page holding only the own row is not an empty page; no row at all while the total counts some is SCHEMA_MISMATCH', async () => {
    const ids = ['--industry-id', '7', '--category-id', '1'];
    const own = await run(['compass', 'rank-shop', ...ids], fakeTransport(() => shopAnswer([shopRowFixture(88, OWN, { self: true })], 40)));
    assert.equal(own.code, 0, own.err);
    assert.equal(own.json().self.shopId, OWN);
    assert.deepEqual(own.json().rows, []);
    assert.equal(own.json().complete, false, 'the board rows the total counts were not read');
    const none = await run(['compass', 'rank-shop', ...ids], fakeTransport(() => shopAnswer([], 40)));
    assert.equal(none.code, 1);
    assert.match(none.err, /SCHEMA_MISMATCH.*page 1 carries no rows although "total" counts 40/);
    assert.equal(none.out, '');
});

test('rank-shop: a default category the tree does not confirm stops before the board request; refusals and a login answer pass through', async () => {
    const fake = shopTransport({ cate: cateList({ cate_id: '2999999999' }) });
    const r = await run(['compass', 'rank-shop'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH]);
    const refused = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    const login = await run(['compass', 'rank-shop'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
});

test('rank-shop: paging — pages of board rows (the own row leaves the count alone), --limit, the page cap, the default one page', async () => {
    const all = shopTransport({ total: 5, ownEveryPage: true });
    const r = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1', '--page-size', '2', '--max-pages', '9'], all);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(all.sent.map((x) => q(x).page_no), ['1', '2', '3']);
    assert.deepEqual(r.json().rows.map((x) => x.rank), [1, 2, 3, 4, 5]);
    assert.equal(r.json().complete, true);
    assert.equal(r.json().self.shopId, OWN, 'the own row repeated on every page is reported once');

    const capped = shopTransport({ total: 5 });
    const c = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1', '--page-size', '2', '--max-pages', '2'], capped);
    assert.equal(c.json().returned, 4);
    assert.equal(c.json().complete, false);

    const limited = shopTransport({ total: 50 });
    const l = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1', '--page-size', '2', '--limit', '3'], limited);
    assert.equal(limited.sent.length, 2);
    assert.deepEqual(l.json().rows.map((x) => x.rank), [1, 2, 3]);

    const dflt = shopTransport({ total: 50 });
    const d = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1'], dflt);
    assert.equal(dflt.sent.length, 1);
    assert.equal(d.json().returned, 20);
    assert.equal(d.json().complete, false);

    const again = fakeTransport(() => shopAnswer([shopRowFixture(1, shopId(1)), shopRowFixture(2, shopId(2))], 9));
    const rep = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1', '--page-size', '2', '--max-pages', '3'], again);
    assert.equal(rep.code, 1);
    assert.match(rep.err, /SCHEMA_MISMATCH.*same first row as page 1/);

    const shifted = fakeTransport((req) => shopAnswer(Number(q(req).page_no) === 1
        ? [shopRowFixture(1, shopId(1)), shopRowFixture(2, shopId(2))] : [shopRowFixture(3, shopId(2)), shopRowFixture(4, shopId(4))], 4));
    const s = await run(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1', '--page-size', '2', '--max-pages', '2'], shifted);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, [shopId(2)]);
});

test('rank-shop: usage errors are raised before anything is sent', async () => {
    const fake = fakeTransport(() => { throw new Error('must not send'); });
    for (const argv of [['--page-size', '21'], ['--page-size', '0'], ['--limit', '-1'], ['--max-pages', '0'], ['--date', '2026-09-27'], ['--transport', 'nope'], ['--rank-type', '1']]) {
        const r = await run(['compass', 'rank-shop', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
});

test('rank-shop: --raw returns the board rows and the own row as the platform sent them', async () => {
    const own = shopRowFixture(88, OWN, { self: true });
    const row = shopRowFixture(1, shopId(1));
    const r = await run(['compass', 'rank-shop', '--raw', '--industry-id', '7', '--category-id', '1'], fakeTransport(() => shopAnswer([own, row], 1)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [row]);
    assert.deepEqual(r.json().self, own);
});

test('rank-shop over HTTP: the date configuration, then the same request through fetch (cookies, GET, no token step); an empty 200 is SCHEMA_MISMATCH after exactly one data request', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withPickerFetch(() => shopAnswer([shopRowFixture(88, OWN, { self: true }), shopRowFixture(1, shopId(1))], 1)));
    const a = await runHttp(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1234567891', '--transport', 'http', '--session-file', file],
        { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE, SHOP_PATH], 'the configuration first, then the board');
    assert.deepEqual([...new URL(ok.calls[0].url).searchParams], [['data_type', 'market_shop_rank_abnormal_gmv'], ['path', '/shop/chance/rank-shop']]);
    assert.equal(dataCalls(ok).length, 1);
    const url = new URL(dataCalls(ok)[0].url);
    assert.equal(dataCalls(ok)[0].method, 'GET');
    assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${SHOP_PATH}`);
    assert.equal(url.searchParams.get('category_id'), '1234567891');
    assert.equal(url.searchParams.get('date_type'), '21');
    assert.match(dataCalls(ok)[0].headers.cookie, /sessionid=/);
    assert.equal(a.json().transport.kind, 'http');
    assert.equal(a.json().transport.platformRequests, 2, 'the configuration read is one request more than the board alone');
    assert.equal(a.json().rows.length, 1);
    assert.equal(a.json().self.isSelf, true);

    const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const b = await runHttp(['compass', 'rank-shop', '--industry-id', '7', '--category-id', '1234567891', '--transport', 'http', '--session-file', file],
        { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(empty).length, 1, 'no retry');
    assert.equal(b.out, '');

    // the default category is one more GET, and it is the cate_list lookup - nothing else is sent, nothing is retried
    const lookup = fakeFetch(withPickerFetch(({ url }) => (url.pathname === CATE_PATH ? cateList() : shopAnswer([shopRowFixture(1, shopId(1))], 1))));
    const c = await runHttp(['compass', 'rank-shop', '--transport', 'http', '--session-file', file], { fetch: lookup, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(c.code, 0, c.err);
    assert.deepEqual(lookup.calls.map((x) => new URL(x.url).pathname), [RANGE, CATE_PATH, SHOP_PATH]);
    assert.equal(c.json().transport.platformRequests, 3);
});

// --- compass rank-shop reads its page's date picker first --------------------------------------------------------------------
// The 店铺榜 page (/shop/chance/rank-shop) asks GET data_range_v2 with data_type market_shop_rank_abnormal_gmv and path /shop/chance/rank-shop once on load (capture rank-shop.json, 2026-09-28: record 79),
// then cate_list (98), shop_benchmark_list (99) and shop_rank (101). It has this one picker only; the page code agrees: the 总榜 tab's picker is built with bizType "market_shop_rank_abnormal_gmv" (the
// default of the picker component; the 搜索榜 tab has market_shop_rank_search_abnormal_gmv), its dateValue goes into the page's store, and the board request is built from that dateValue first
// (shop_market/static/js/shop_rank_shop.17d5d2f6.js @155742, @161777). At 02:38 on 2026-10-10 `dy compass rank-shop` answered [PLATFORM_ERROR] st 100008 「日期校验失败」 on page 1.

const SHOP_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/market/shop_rank?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_selected=pay_amt%2Cpay_cnt%2Cproduct_show_ucnt%2Cpay_user_unit_price%2Cproduct_click_ucnt%2Cpay_ucnt&rank_type=0&industry_id=9&category_id=2000000022&content_type=0&brand_type=0&pay_amt_lower=-1&pay_amt_upper=-1&page_size=20&page_no=1&sort_field=pay_amt';
const shopOk = () => shopAnswer([shopRowFixture(88, OWN, { self: true }), shopRowFixture(1, shopId(1))], 1);
// fakeTransport above is wrapped by withPickerConfig (compass-picker-fixtures.mjs): it answers the date configuration that rank-shop, rank-talent and rank-live read first - the usual one, whose last day with data is
// yesterday of NOW, from data_range_v2 or, for the 直播榜 page, live_rank/data_range - without it reaching `sent` or the handler, so a test written before a command read the configuration keeps its indexes;
// fake.order lists every request, configuration first. The other commands of this file never ask. `configured` is the fake the picker tests use: `config` is what withPickerConfig takes, { config, status } (a second wrap only changes the answer).
const configured = (handler, config) => withPickerConfig(fakeTransport(handler), config);

pickerCommandTests({
    name: 'compass rank-shop', run, fakeOf: configured, argv: ['compass', 'rank-shop', '--industry-id', '9', '--category-id', '2000000022'], ok: shopOk,
    picker: { biz: 'market_shop_rank_abnormal_gmv', path: '/shop/chance/rank-shop' }, mod: rankShop, label: '店铺榜', windowName: '近7天',
    dataPaths: [SHOP_PATH], before: { url: SHOP_URL_BEFORE, headers: [] }, result: 'market', rawKey: 'rows', otherShape: shopOk(),
});

test('compass rank-shop: the date configuration comes before the default-category lookup, and both before the board; paging reads it once', async () => {
    const early = shopTransport({ total: 5 });
    withPickerConfig(early, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'rank-shop', '--page-size', '2', '--max-pages', '3'], early);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(early.order), [RANGE, CATE_PATH, SHOP_PATH, SHOP_PATH, SHOP_PATH]);
    for (const req of early.sent.slice(1)) assert.deepEqual([q(req).begin_date, q(req).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
    // a configuration that cannot be read ends the run before the category is looked up
    const refused = configured(() => { throw new Error('must not send'); }, { config: { st: 7, msg: '测试拒绝' } });
    const f = await run(['compass', 'rank-shop'], refused);
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 店铺榜 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
    assert.deepEqual(pathsOf(refused.order), [RANGE]);
});

test('market cells: metric() keeps a range apart from an exact value and never turns one into the other', () => {
    assert.deepEqual(metric(exact(0, 5)), { unit: 'count', unitCode: 5, value: 0, lower: null, upper: null });
    assert.deepEqual(metric(ranged(0, 10, 3)), { unit: 'fen', unitCode: 3, value: null, lower: 0, upper: 10 });
    assert.deepEqual(metric({ cell_type: 1, value: { unit: 5, value: 7 } }), { unit: 'count', unitCode: 5, value: 7, lower: null, upper: null });
    assert.deepEqual(metric({ cell_type: 2, index_values: { value: { unit: 6 } } }), { unit: 'none', unitCode: 6, value: null, lower: null, upper: null });
    assert.deepEqual(metric({ cell_type: 2, index_values: { value: { unit: 99, value: 1 } } }), { unit: null, unitCode: 99, value: 1, lower: null, upper: null }, 'an unknown code stays as its code, its name is null');
    assert.deepEqual(metric({ cell_type: 2, index_values: { value: { unit: 'toString', value: 1 } } }), { unit: null, unitCode: 'toString', value: 1, lower: null, upper: null }, 'a unit name is looked up among the table\'s own keys only');
    assert.equal(valueRange(vr(1, 2, 'constructor')).unit, null);
    assert.equal(metric(undefined), null);
    assert.equal(metric(null), null);
    assert.equal(metric([]), null);
    // a hidden range: no value, no range, the platform's unauthorized flag kept
    const hidden = metric({ cell_type: 2, index_values: { extra_value: { unauthorized: { unit: 5, value: 1 } }, value: { unit: 6 } } });
    assert.deepEqual(hidden, { unit: 'none', unitCode: 6, value: null, lower: null, upper: null, unauthorized: 1 });
    // out_period_ratio becomes changeRatio, a real 0 stays 0
    const withRatio = metric({ cell_type: 2, index_values: { extra_value: { lower: { unit: 5, value: 1 }, upper: { unit: 5, value: 2 } }, out_period_ratio: { unit: 4, value: 0 } } });
    assert.equal(withRatio.changeRatio, 0);
});

test('market cells: a cell whose unit is 6 carries no number even when the platform sends one ({ unit: 6, value: 0 } is "-", not zero)', () => {
    const none = { unit: 6, value: 0 };
    // the one reader of a cell's number
    assert.equal(cellValue({ unit: 5, value: 0 }), 0, 'a real zero stays 0');
    for (const cell of [{ unit: 6, value: 0 }, { unit: 6, value: 5 }, { unit: '6', value: 1 }, { unit: 'nan', value: 1 }, { unit: 5, value: '7' }, { unit: 5 }, {}, null, undefined, [], 'x']) {
        assert.equal(cellValue(cell), null, JSON.stringify(cell));
    }
    // an exact value, a range, the unauthorized flag and 较上周期
    assert.deepEqual(metric({ cell_type: 2, index_values: { value: none, out_period_ratio: none } }), { unit: 'none', unitCode: 6, value: null, lower: null, upper: null, changeRatio: null });
    assert.deepEqual(metric({ cell_type: 2, index_values: { extra_value: { lower: none, upper: none, unauthorized: none } } }), { unit: 'none', unitCode: 6, value: null, lower: null, upper: null, unauthorized: null });
    assert.deepEqual(metric({ cell_type: 1, value: none }), { unit: 'none', unitCode: 6, value: null, lower: null, upper: null });
    assert.equal(metric({ cell_type: 2, index_values: { value: { unit: 5, value: 3 }, out_period_ratio: none } }).changeRatio, null, 'only the unit-6 figure is unknown');
    assert.equal(metric({ cell_type: 2, index_values: { value: { unit: 5, value: 3 }, out_period_ratio: { unit: 4, value: 0 } } }).changeRatio, 0);
    // the rank cell: no previous rank, no change, no first-on-board flag
    assert.deepEqual(rankOf({ cell_type: 2, index_values: { value: { unit: 5, value: 4 }, last_value: none, last_period_change: none, extra_value: { first_on_rank: none } } }),
        { rank: 4, lastRank: null, rankChange: null, firstOnRank: null, newInRank: null });
    assert.equal(rankOf({ cell_type: 1, value: none }).rank, null, 'a rank of a unit-6 cell is no rank');
    // the 0/1 flags kept in index_values.value
    assert.equal(flagOf({ index_values: { value: none } }), null);
    assert.equal(flagOf({ index_values: { value: { unit: 5, value: 0 } } }), false);
    assert.equal(flagOf({ index_values: { value: { unit: 5, value: 1 } } }), true);
    assert.equal(flagOf({ index_values: { value: { unit: 5, value: 2 } } }), null);
    assert.equal(flagOf(undefined), null);
    // the value_range bounds' string form of the same unit
    assert.deepEqual(valueRange({ value_range: [{ unit: 'nan', value: 0 }, { unit: 'price', value: 7 }] }), { unit: null, unitCode: 'nan', value: null, lower: null, upper: 7 });
    assert.deepEqual(valueRange({ value_range: [{ unit: 'price', value: 0 }, { unit: 'price', value: 7 }] }), { unit: 'fen', unitCode: 'price', value: null, lower: 0, upper: 7 }, 'a real 0 bound stays 0');
});

test('market cells: rankOf reads both rank encodings and the platform\'s new-on-board signals', () => {
    assert.deepEqual(rankOf(rankCell(3, 5)), { rank: 3, lastRank: 5, rankChange: 2, firstOnRank: 0, newInRank: null });
    assert.deepEqual(rankOf({ cell_type: 1, value: { unit: 5, value: 7 } }), { rank: 7, lastRank: null, rankChange: null, firstOnRank: null, newInRank: null });
    const labelled = rankOf({ cell_type: 2, index_values: {
        value: { unit: 5, value: 4 }, last_value: { unit: 6 }, last_period_change: { unit: 6 }, extra_value: { new_in_rank: { unit: 1, value_str: '新上榜' } },
    } });
    assert.deepEqual(labelled, { rank: 4, lastRank: null, rankChange: null, firstOnRank: null, newInRank: '新上榜' });
    assert.deepEqual(rankOf(undefined), { rank: null, lastRank: null, rankChange: null, firstOnRank: null, newInRank: null });
});

// ---- rank-talent -----------------------------------------------------------------------------------------------------

const hiddenCell = () => ({ cell_type: 2, index_values: { value: { unit: 6 }, extra_value: { unauthorized: { unit: 5, value: 1 } } } });
const shownRange = (lower, upper, unit) => ({
    cell_type: 2, index_values: { extra_value: { lower: { unit, value: lower }, upper: { unit, value: upper }, unauthorized: { unit: 6 } } },
});
const authorRowFixture = (rank, authorId, { hidden = false, last = rank + 1, brand = null } = {}) => ({
    cell_info: {
        rank: rankCell(rank, last),
        author: { cell_type: 55, author: {
            author_id: authorId, nick_name: `测试达人${rank}`, short_id: `dy${rank}`, fans_cnt: 12345,
            cover_url: 'https://example.invalid/c.png', qr_code: 'https://example.invalid/q',
        } },
        brand_name: brand ? { cell_type: 1, value: { unit: 1, value_str: brand } } : { cell_type: 1, value: { unit: 6 } },
        inst_name: { cell_type: 1, value: { unit: 6 } },
        pay_amt: hidden ? hiddenCell() : shownRange(100000, 200000, 3),
        pay_combo_cnt: hidden ? hiddenCell() : shownRange(20, 40, 5),
        product_click_cnt: ranged(50, 80, 5),
        pay_amt_incr: exact(0.25, 4),
    },
});
const talentAnswer = (rows, total, pageNo = 1, size = 20) => ({
    st: 0, msg: '',
    data: { module_data: { market_author_rank: {
        compass_general_table_value: { basic_meta: [], data: rows, data_key_list: [], meta: [], page_result: { page_no: pageNo, page_size: size, total } },
        data_type: 604,
    } } },
});
const TALENT_PATH = '/compass_api/shop/mall/market/author_rank';
const authorId = (n) => `${6000000000000000 + n}`;

function talentTransport({ total = 3, cate = cateList(), rowOf = (n) => authorRowFixture(n, authorId(n)) } = {}) {
    return fakeTransport((req) => {
        if (pathOf(req) === CATE_PATH) return cate;
        const query = q(req);
        const size = Number(query.page_size);
        const page = Number(query.page_no);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(total, page * size); i += 1) rows.push(rowOf(i));
        return talentAnswer(rows, total, page, size);
    });
}

test('rank-talent: the default category is a pair (scene 4); the page\'s request; ranges, hidden figures and author fields are projected', async () => {
    const fake = talentTransport({
        total: 3, rowOf: (n) => authorRowFixture(n, authorId(n), { hidden: n === 2, brand: n === 3 ? '测试品牌' : null, last: n === 1 ? null : n + 1 }),
    });
    const r = await run(['compass', 'rank-talent'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, TALENT_PATH]);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '4', default_cate_to_level: '2' });
    assert.equal(fake.sent[1].method, 'GET');
    assert.deepEqual(q(fake.sent[1]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', trade_grow_shop_rank_type: '0',
        industry_id: '9', category_id: `${FIRST},${SECOND}`, keyword: '', operate_type: '0', page_size: '20', page_no: '1',
    });
    const res = r.json();
    assert.equal(res.command, 'rank-talent');
    assert.deepEqual(res.category, { industryId: '9', categoryId: `${FIRST},${SECOND}`, source: 'default (cate_list scene 4)', industryName: '测试行业', categoryName: '测试类目' });
    assert.equal(res.total, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        rank: 1, lastRank: null, rankChange: null, firstOnRank: 1, newInRank: null,
        authorId: authorId(1), name: '测试达人1', shortId: 'dy1', fansCnt: 12345, brandName: null, institutionName: null,
        metrics: {
            pay_amt: { unit: 'fen', unitCode: 3, value: null, lower: 100000, upper: 200000, unauthorized: null },
            pay_combo_cnt: { unit: 'count', unitCode: 5, value: null, lower: 20, upper: 40, unauthorized: null },
            product_click_cnt: { unit: 'count', unitCode: 5, value: null, lower: 50, upper: 80 },
            pay_amt_incr: { unit: 'ratio', unitCode: 4, value: 0.25, lower: null, upper: null },
        },
    });
    assert.deepEqual(res.rows[1].metrics.pay_amt, { unit: 'none', unitCode: 6, value: null, lower: null, upper: null, unauthorized: 1 }, 'a hidden figure has no number and says so');
    assert.equal(res.rows[1].metrics.product_click_cnt.lower, 50, 'the other columns of a hidden row are unaffected');
    assert.equal(res.rows[2].brandName, '测试品牌');
    assert.doesNotMatch(r.out, /example\.invalid/, 'covers and QR codes are not projected');
});

test('rank-talent: --industry-id and a pair skip the lookup; one id is a usage error', async () => {
    const fake = talentTransport({ total: 1 });
    const r = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1234567890,1234567891'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [TALENT_PATH]);
    assert.equal(q(fake.sent[0]).category_id, '1234567890,1234567891');
    const none = fakeTransport(() => { throw new Error('must not send'); });
    const bad = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1234567891'], none);
    assert.equal(bad.code, 2);
    assert.equal(none.sent.length, 0);
});

test('rank-talent: a legit empty board is complete and empty', async () => {
    const r = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => talentAnswer([], 0)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, []);
    assert.equal(r.json().total, 0);
    assert.equal(r.json().complete, true);
});

test('rank-talent: a first page with no rows while the platform counts some is SCHEMA_MISMATCH, not an empty board', async () => {
    const r = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => talentAnswer([], 4711)));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*page 1 carries no rows although "total" counts 4711/);
    assert.equal(r.out, '');
});

test('rank-talent: a changed answer is SCHEMA_MISMATCH', async () => {
    const good = talentAnswer([authorRowFixture(1, authorId(1))], 1);
    const tableOf = (a) => a.data.module_data.market_author_rank.compass_general_table_value;
    const damage = {
        'module missing': (a) => { delete a.data.module_data.market_author_rank; },
        'table missing': (a) => { delete a.data.module_data.market_author_rank.compass_general_table_value; },
        'row list missing': (a) => { delete tableOf(a).data; },
        'row list is null': (a) => { tableOf(a).data = null; },
        'row without cell_info': (a) => { tableOf(a).data = [{}]; },
        'row without an author': (a) => { delete tableOf(a).data[0].cell_info.author; },
        'author without an id': (a) => { delete tableOf(a).data[0].cell_info.author.author.author_id; },
        'author id is empty': (a) => { tableOf(a).data[0].cell_info.author.author.author_id = ''; },
        'row without a rank': (a) => { delete tableOf(a).data[0].cell_info.rank; },
        'total is null': (a) => { tableOf(a).page_result.total = null; },
        'page_result is a list': (a) => { tableOf(a).page_result = []; },
        // a hidden figure is a cell (with unauthorized 1); an absent, null or empty cell is not
        ...metricDamage(['pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'pay_amt_incr'], (a) => tableOf(a).data[0].cell_info),
    };
    for (const [name, apply] of Object.entries(damage)) {
        const a = JSON.parse(JSON.stringify(good));
        apply(a);
        const r = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('rank-talent: refusals and a login answer pass through; usage errors send nothing; --raw keeps the rows', async () => {
    const refused = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'rank-talent'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const fake = fakeTransport(() => { throw new Error('must not send'); });
    for (const argv of [['--page-size', '21'], ['--keyword', 'x'], ['--date', '2026-09-27'], ['--limit', 'x']]) {
        assert.equal((await run(['compass', 'rank-talent', ...argv], fake)).code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    const row = authorRowFixture(1, authorId(1));
    const raw = await run(['compass', 'rank-talent', '--raw', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => talentAnswer([row], 1)));
    assert.deepEqual(raw.json().rows, [row]);
});

test('rank-talent: paging — pages, --limit, the page cap, the default one page, a repeated first row', async () => {
    const all = talentTransport({ total: 5 });
    const r = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '9'], all);
    assert.deepEqual(all.sent.map((x) => q(x).page_no), ['1', '2', '3']);
    assert.deepEqual(r.json().rows.map((x) => x.rank), [1, 2, 3, 4, 5]);
    assert.equal(r.json().complete, true);
    const dflt = talentTransport({ total: 50 });
    const d = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2'], dflt);
    assert.equal(dflt.sent.length, 1);
    assert.equal(d.json().returned, 20);
    assert.equal(d.json().complete, false);
    const limited = talentTransport({ total: 50 });
    const l = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2', '--page-size', '5', '--limit', '7'], limited);
    assert.equal(limited.sent.length, 2);
    assert.equal(l.json().returned, 7);
    const again = fakeTransport(() => talentAnswer([authorRowFixture(1, authorId(1)), authorRowFixture(2, authorId(2))], 9));
    const rep = await run(['compass', 'rank-talent', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '3'], again);
    assert.equal(rep.code, 1);
    assert.match(rep.err, /SCHEMA_MISMATCH.*same first row as page 1/);
});

// --- compass rank-talent reads its page's date picker first -------------------------------------------------------------------
// The 达人榜 page (/shop/chance/rank-talent) asks GET data_range_v2 with data_type market_author_rank and path /shop/chance/rank-talent once on load (capture rank-talent.json, 2026-09-28: record 75), then
// cate_list (91) and author_rank (97). The page code agrees: the tabs 带货总榜 / 直播带货榜 / 短视频带货榜 each carry a picker with bizType "market_author_rank" (the 成长榜 has market_author_dark_house_rank), the
// picker's dateValue goes into the page's store and the list request is built from it (shop_market/static/js/async/9248.5522b54a.js @23264). At 02:38 on 2026-10-10 `dy compass rank-talent` answered
// [PLATFORM_ERROR] st 100003 「参数校验失败」 (not the date refusal st 100008). The command has no HTTP form (HTTP_UNSUPPORTED).

const TALENT_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/market/author_rank?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&trade_grow_shop_rank_type=0&industry_id=9&category_id=2000000011%2C2000000022&keyword=&operate_type=0&page_size=20&page_no=1';
const talentOk = () => talentAnswer([authorRowFixture(1, authorId(1)), authorRowFixture(2, authorId(2), { hidden: true })], 2);

pickerCommandTests({
    name: 'compass rank-talent', run, fakeOf: configured, argv: ['compass', 'rank-talent', '--industry-id', '9', '--category-id', '2000000011,2000000022'], ok: talentOk,
    picker: { biz: 'market_author_rank', path: '/shop/chance/rank-talent' }, mod: rankTalent, label: '达人榜', windowName: '近7天',
    dataPaths: [TALENT_PATH], before: { url: TALENT_URL_BEFORE, headers: [] }, result: 'market', rawKey: 'rows', otherShape: talentOk(),
});

test('compass rank-talent: the date configuration comes before the default-category lookup, and both before the board; paging reads it once', async () => {
    const early = talentTransport({ total: 5 });
    withPickerConfig(early, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'rank-talent', '--page-size', '2', '--max-pages', '3'], early);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(early.order), [RANGE, CATE_PATH, TALENT_PATH, TALENT_PATH, TALENT_PATH]);
    for (const req of early.sent.slice(1)) assert.deepEqual([q(req).begin_date, q(req).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
    const refused = configured(() => { throw new Error('must not send'); }, { config: { st: 7, msg: '测试拒绝' } });
    const f = await run(['compass', 'rank-talent'], refused);
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 达人榜 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
    assert.deepEqual(pathsOf(refused.order), [RANGE]);
});

test('compass rank-talent over HTTP (none in the field - HTTP_UNSUPPORTED - but the form is exercised): the configuration first through fetch, then the board with its window', async () => {
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch(() => talentOk(), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'rank-talent', '--industry-id', '9', '--category-id', '1,2', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, TALENT_PATH]);
    assert.deepEqual([...new URL(f.calls[0].url).searchParams], [['data_type', 'market_author_rank'], ['path', '/shop/chance/rank-talent']]);
    assert.equal(new URL(f.calls[1].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more');
    assert.equal(r.json().window.endsYesterday, false);
});

// ---- the checks every board command owes (rank-video, rank-live, and the product boards below) --------------------------

/**
 * Registers the standard tests for one board command: a legit empty answer, a changed answer, refusals and a login answer,
 * usage errors that send nothing, --raw, and paging (pages, the cap, --limit, the one-page default, a repeated first row).
 * `cfg`: name, categoryArgs (the caller's own ids, shaped for the command), answer(rows, total, page, size), rowOf(n),
 * damage (name → function that damages a good answer), rowsPath (where the answer keeps the rows), pageSize, dupKey(row, n).
 */
function boardSuite(cfg) {
    const base = ['compass', cfg.name, ...cfg.categoryArgs];
    const good = () => cfg.answer([cfg.rowOf(1)], 1);
    // a board that reads its page's date picker first (cfg.picker: the picker-window.mjs way) gets the configuration answered by the stand-in: `sent` keeps the board's own requests (the default category's, the pages)
    const ft = (handler) => (cfg.picker ? withPickerConfig(fakeTransport(handler)) : fakeTransport(handler));
    const transport = (total) => ft((req) => {
        const query = q(req);
        const size = Number(query.page_size);
        const page = Number(query.page_no);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(total, page * size); i += 1) rows.push(cfg.rowOf(i));
        return cfg.answer(rows, total, page, size);
    });

    test(`${cfg.name}: a legit empty board is complete and empty`, async () => {
        const r = await run(base, ft(() => cfg.answer([], 0)));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows, []);
        assert.equal(r.json().total, 0);
        assert.equal(r.json().complete, true);
    });

    test(`${cfg.name}: a changed answer is SCHEMA_MISMATCH, never an empty board`, async () => {
        for (const [name, damage] of Object.entries(cfg.damage)) {
            const a = JSON.parse(JSON.stringify(good()));
            damage(a);
            const r = await run(base, ft(() => a));
            assert.equal(r.code, 1, name);
            assert.match(r.err, /SCHEMA_MISMATCH/, name);
            assert.equal(r.out, '', `${name}: nothing is printed as a result`);
        }
    });

    test(`${cfg.name}: a first page with no rows while the platform counts some is SCHEMA_MISMATCH, not an empty board; a later empty page ends the read incomplete`, async () => {
        const r = await run(base, ft(() => cfg.answer([], 4711)));
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH.*page 1 carries no rows although "total" counts 4711/);
        assert.equal(r.out, '');
        const dry = ft((req) => cfg.answer(Number(q(req).page_no) === 1 ? [cfg.rowOf(1), cfg.rowOf(2)] : [], 99));
        const e = await run([...base, '--page-size', '2', '--max-pages', '9'], dry);
        assert.equal(e.code, 0, e.err);
        assert.equal(e.json().returned, 2);
        assert.equal(e.json().total, 99);
        assert.equal(e.json().complete, false);
    });

    test(`${cfg.name}: refusals and a login answer pass through, usage errors send nothing, --raw keeps the rows`, async () => {
        const refused = await run(base, ft(() => ({ st: 100704, msg: '服务器错误' })));
        assert.equal(refused.code, 1);
        assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
        assert.equal((await run(['compass', cfg.name], ft(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
        const none = ft(() => { throw new Error('must not send'); });
        for (const argv of [['--page-size', String(cfg.pageSize + 1)], ['--page-size', '0'], ['--date', '2026-09-27'], ['--limit', 'x'], ['--industry-id', '7'], ['--category-id', '1,2'], ['--transport', 'nope']]) {
            assert.equal((await run(['compass', cfg.name, ...argv], none)).code, 2, argv.join(' '));
        }
        assert.equal(none.sent.length, 0);
        const row = cfg.rowOf(1);
        const raw = await run([...base, '--raw'], ft(() => cfg.answer([row], 1)));
        assert.equal(raw.code, 0, raw.err);
        assert.deepEqual(raw.json().rows, [row]);
    });

    test(`${cfg.name}: paging — pages, the cap, --limit, the one-page default, a repeated first row, a duplicate id`, async () => {
        const all = transport(5);
        const r = await run([...base, '--page-size', '2', '--max-pages', '9'], all);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(all.sent.map((x) => q(x).page_no), ['1', '2', '3']);
        assert.equal(r.json().returned, 5);
        assert.equal(r.json().complete, true);
        assert.equal(r.json().pages, 3);
        const capped = transport(5);
        const c = await run([...base, '--page-size', '2', '--max-pages', '2'], capped);
        assert.equal(c.json().returned, 4);
        assert.equal(c.json().complete, false);
        const dflt = transport(500);
        const d = await run(base, dflt);
        assert.equal(dflt.sent.length, 1, 'conservative default: the first page only');
        assert.equal(d.json().returned, cfg.pageSize);
        assert.equal(d.json().complete, false);
        const limited = transport(500);
        const l = await run([...base, '--page-size', '2', '--limit', '3'], limited);
        assert.equal(limited.sent.length, 2);
        assert.equal(l.json().returned, 3);
        assert.equal(l.json().complete, false);
        const again = ft(() => cfg.answer([cfg.rowOf(1), cfg.rowOf(2)], 9));
        const rep = await run([...base, '--page-size', '2', '--max-pages', '3'], again);
        assert.equal(rep.code, 1);
        assert.match(rep.err, /SCHEMA_MISMATCH.*same first row as page 1/);
        const shifted = ft((req) => cfg.answer(Number(q(req).page_no) === 1 ? [cfg.rowOf(1), cfg.rowOf(2)] : [cfg.rowOf(2, { rank: 3 }), cfg.rowOf(4)], 4));
        const s = await run([...base, '--page-size', '2', '--max-pages', '2'], shifted);
        assert.equal(s.code, 0, s.err);
        assert.equal(s.json().complete, false);
        assert.equal(s.json().duplicateIds.length, 1);
    });
}

// ---- rank-video ------------------------------------------------------------------------------------------------------

const vTable = (a) => a.data.module_data.video_bring_goods_rank.compass_general_table_value;
const videoId = (n) => `70000000000000000${String(n).padStart(2, '0')}`;
const newOnBoard = (rank) => ({
    cell_type: 2,
    index_values: { value: { unit: 5, value: rank }, last_value: { unit: 6 }, last_period_change: { unit: 6 }, extra_value: { new_in_rank: { unit: 1, value_str: '新上榜' } } },
});
function videoRowFixture(n, over = {}) {
    const rank = over.rank ?? n;
    const id = over.id ?? videoId(n);
    return {
        cell_info: {
            rank: over.fresh ? newOnBoard(rank) : rankCell(rank, rank + 2),
            index: exact(rank, 5), is_my_rank: exact(0, 5),
            shop_id: { cell_type: 1, value: { unit: 5, value: 10000000 + n } },
            is_viewable: { cell_type: 1, value: { unit: 5, value: over.hidden ? 0 : 1 } },
            not_viewable_reason: over.hidden ? { cell_type: 1, value: { unit: 1, value_str: '无权限' } } : { cell_type: 1, value: { unit: 1 } },
            video: { cell_type: 52, video: {
                video_id: id, video_title: `测试视频${n}`, publish_time: 1790000000, duration: 45.25, is_ecom: true, video_status: 1,
                tags: [{ tag_code: 'c1', tag_name: '测试分类', tag_desc: 'd', tag_type: 'classification', extra: { material_type: 'video' } }],
                author: { author_id: `60000000${n}`, nick_name: `测试作者${n}`, short_id: `dy${n}`, fans_cnt: 4321, cover_url: 'https://example.invalid/a', qr_code: 'https://example.invalid/q' },
                play_url: 'https://example.invalid/v', video_cover: 'https://example.invalid/c',
            } },
            watch_cnt: ranged(1000, 2000, 5), pay_amt: ranged(100000, 200000, 3),
            like_cnt: exact(10, 5), comment_cnt: exact(2, 5), share_video_cnt: exact(0, 5),
            product_list: { cell_type: 70, product_list: [{
                product_id: '3000000000000000009', product_name: '测试商品Z', product_status: 0, product_audit_status: 3, sale_price: 1999,
                product_image: 'https://example.invalid/p', detail_h5_url: 'https://example.invalid/d',
            }] },
        },
    };
}
const videoAnswer = (rows, total, pageNo = 1, size = 20) => ({
    st: 0, msg: '',
    data: { module_data: { video_bring_goods_rank: {
        compass_general_table_value: { basic_meta: [], data: rows, data_key_list: [], meta: [], page_result: { page_no: pageNo, page_size: size, total } },
        data_type: 605,
    } } },
});
const VIDEO_PATH = '/compass_api/shop/video/video_rank/bring_good_flow_hot_v2';

test('rank-video: the page\'s request (scene 4 pair), projection with times, tags, author, ranges and exact counts', async () => {
    const fake = fakeTransport((req) => (pathOf(req) === CATE_PATH ? cateList() : videoAnswer([videoRowFixture(1), videoRowFixture(2, { fresh: true, hidden: true })], 2)));
    const r = await run(['compass', 'rank-video'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, VIDEO_PATH]);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '4', default_cate_to_level: '2' });
    assert.equal(fake.sent[1].method, 'GET');
    assert.deepEqual(q(fake.sent[1]), {
        page_no: '1', page_size: '20', date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '',
        ranking_type: '1', search_type: '1', account_type: '1', industry_id: '9', category_id: `${FIRST},${SECOND}`,
    });
    const res = r.json();
    assert.equal(res.command, 'rank-video');
    assert.equal(res.category.categoryId, `${FIRST},${SECOND}`);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        rank: 1, lastRank: 3, rankChange: 2, firstOnRank: 0, newInRank: null, isMyRank: false, shopId: '10000001', viewable: true, notViewableReason: null,
        video: {
            videoId: videoId(1), title: '测试视频1', publishTime: '2026-09-21 22:13:20', duration: 45.25, status: 1, statusName: 'PUBLIC', isEcom: true,
            tags: [{ code: 'c1', name: '测试分类' }], author: { authorId: '600000001', name: '测试作者1', shortId: 'dy1', fansCnt: 4321 },
        },
        metrics: {
            watch_cnt: { unit: 'count', unitCode: 5, value: null, lower: 1000, upper: 2000 },
            pay_amt: { unit: 'fen', unitCode: 3, value: null, lower: 100000, upper: 200000 },
            like_cnt: { unit: 'count', unitCode: 5, value: 10, lower: null, upper: null },
            comment_cnt: { unit: 'count', unitCode: 5, value: 2, lower: null, upper: null },
            share_video_cnt: { unit: 'count', unitCode: 5, value: 0, lower: null, upper: null },
        },
        products: [{ productId: '3000000000000000009', name: '测试商品Z', status: 0, statusName: 'ONSALE', auditStatus: 3, salePriceFen: 1999 }],
    });
    assert.equal(res.rows[0].metrics.share_video_cnt.value, 0, 'a real zero stays 0');
    assert.equal(res.rows[1].newInRank, '新上榜');
    assert.equal(res.rows[1].lastRank, null);
    assert.equal(res.rows[1].viewable, false);
    assert.equal(res.rows[1].notViewableReason, '无权限');
    assert.doesNotMatch(r.out, /example\.invalid/, 'play links, covers and QR codes are not projected');
});

boardSuite({
    name: 'rank-video', categoryArgs: ['--industry-id', '7', '--category-id', '1,2'], pageSize: 20,
    answer: videoAnswer, rowOf: (n, over) => videoRowFixture(n, over),
    damage: {
        'module missing': (a) => { delete a.data.module_data.video_bring_goods_rank; },
        'row list missing': (a) => { delete vTable(a).data; },
        'row list is an object': (a) => { vTable(a).data = {}; },
        'row without cell_info': (a) => { vTable(a).data = [{}]; },
        'row without a video': (a) => { delete vTable(a).data[0].cell_info.video; },
        'video without an id': (a) => { delete vTable(a).data[0].cell_info.video.video.video_id; },
        'row without a rank': (a) => { delete vTable(a).data[0].cell_info.rank; },
        'total missing': (a) => { delete vTable(a).page_result.total; },
        'total is text': (a) => { vTable(a).page_result.total = 'x'; },
        ...metricDamage(['watch_cnt', 'pay_amt', 'like_cnt', 'comment_cnt', 'share_video_cnt'], (a) => vTable(a).data[0].cell_info),
    },
});

test('rank-video / rank-live: is_viewable and shop_id of a unit-6 cell carrying 0 are unknown (null), not false and not shop "0"', () => {
    const none = { cell_type: 1, value: { unit: 6, value: 0 } };
    const video = videoRow({ cell_info: { ...videoRowFixture(1).cell_info, is_viewable: none, shop_id: none } });
    assert.deepEqual([video.viewable, video.shopId], [null, null]);
    const live = liveRow({ cell_info: { ...liveRowFixture(1).cell_info, is_viewable: none, is_self: none, shop_id: none } });
    assert.deepEqual([live.viewable, live.isSelf, live.shopId], [null, null, null]);
    const ok = videoRow(videoRowFixture(1));
    assert.deepEqual([ok.viewable, ok.shopId], [true, '10000001']);
});

test('rank-video: a sale_price of 0 is no price (the page shows "-"), a positive one is fen; the own-video flag of a unit-6 cell is unknown, not false', () => {
    const row = videoRowFixture(1);
    const first = row.cell_info.product_list.product_list[0];
    row.cell_info.product_list.product_list.push({ ...first, product_id: '3000000000000000010', sale_price: 0 }, { ...first, product_id: '3000000000000000011', sale_price: '5' });
    assert.deepEqual(videoRow(row).products.map((p) => p.salePriceFen), [1999, null, null]);
    const mine = videoRowFixture(1);
    mine.cell_info.is_my_rank = { cell_type: 2, index_values: { value: { unit: 6, value: 0 } } };
    assert.equal(videoRow(mine).isMyRank, null);
    assert.equal(videoRow(videoRowFixture(1)).isMyRank, false);
    mine.cell_info.is_my_rank = exact(1, 5);
    assert.equal(videoRow(mine).isMyRank, true);
});

test('rank-video: the duration is passed on as sent (fractional), and the help says what the values read as — seconds, unverified — not milliseconds', () => {
    const row = videoRowFixture(1);
    row.cell_info.video.video.duration = 61.125;
    assert.equal(videoRow(row).video.duration, 61.125);
    row.cell_info.video.video.duration = '91';
    assert.equal(videoRow(row).video.duration, null, 'not a number: unknown');
    assert.doesNotMatch(rankVideo.help, /fit milliseconds/);
    assert.match(rankVideo.help, /fractional/);
    assert.match(rankVideo.help, /read as seconds/);
    assert.match(rankVideo.help, /not checked against the page's display/);
});

// The 短视频榜 page (/shop/chance/video-rank) asks GET data_range_v2 with data_type video_rank and that path before it asks the category list and the board (video-rank.json: the configuration at record 76,
// cate_list at 83, bring_good_flow_hot_v2 at 89). At 02:38 on 2026-10-10 `dy compass rank-video` with no arguments, which sent the 7 days ending "yesterday" by the clock, answered
// [PLATFORM_ERROR] 短视频榜 page 1: st 100008 — 日期校验失败.
// This file's fakeTransport is wrapped by withPickerConfig (compass-picker-fixtures.mjs): the date configuration (GET data_range_v2) that a board reading its page's date picker first asks (rank-video does) is answered
// there and does not reach `sent` or the handler, so a test written before the board read it keeps its indexes; `fake.order` lists every request, configuration first. No command of this file reads the configuration
// as its OWN request, so a global wrap is safe - the boards that do not read it never ask.
test('rank-video: the date configuration comes first, before the category lookup; with a last day with data two days before today the board is asked with the 7 days it gives, and the result and ONE note say so', async () => {
    const fake = fakeTransport((req) => (pathOf(req) === CATE_PATH ? cateList() : videoAnswer([videoRowFixture(1)], 1)));
    withPickerConfig(fake, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'rank-video'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.order.map(pathOf), [RANGE, CATE_PATH, VIDEO_PATH]);
    assertConfigRequest(fake.order[0], { biz: 'video_rank', path: '/shop/chance/video-rank' });
    assert.deepEqual(rankVideo.PICKER, { biz: 'video_rank', path: '/shop/chance/video-rank' });
    assert.deepEqual([q(fake.sent[1]).begin_date, q(fake.sent[1]).end_date, q(fake.sent[1]).date_type], ['2026/09/21 00:00:00', '2026/09/27 00:00:00', '21']);
    assert.deepEqual(r.json().window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 短视频榜: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('rank-video: with a last day with data of yesterday the board request is byte for byte the one sent before the configuration was read (no header), the result says the window ends yesterday, and the run is silent', async () => {
    const fake = fakeTransport(() => videoAnswer([videoRowFixture(1)], 1));
    const r = await run(['compass', 'rank-video', '--industry-id', '7', '--category-id', '1,2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.order.map(pathOf), [RANGE, VIDEO_PATH], 'a category given by hand skips the category lookup, not the date configuration');
    assert.equal(fake.sent[0].url, 'https://compass.jinritemai.com/compass_api/shop/video/video_rank/bring_good_flow_hot_v2?page_no=1&page_size=20&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&ranking_type=1&search_type=1&account_type=1&industry_id=7&category_id=1%2C2');
    assert.deepEqual(fake.sent[0].headers, []);
    assert.deepEqual(r.json().window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(r.err, '');
});

test('rank-video: a paging run reads the configuration once and gives every page the same window; --raw keeps the whole answer', async () => {
    const pool = Array.from({ length: 5 }, (_, i) => videoRowFixture(i + 1));
    const fake = fakeTransport((req) => {
        const page = Number(q(req).page_no);
        const size = Number(q(req).page_size);
        return videoAnswer(pool.slice((page - 1) * size, page * size), pool.length, page, size);
    });
    withPickerConfig(fake, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'rank-video', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '9'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.configs.length, 1);
    assert.equal(fake.sent.length, 3);
    assert.equal(new Set(fake.sent.map((req) => `${q(req).begin_date}-${q(req).end_date}`)).size, 1, 'every page carries the same window');
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
    const raw = await run(['compass', 'rank-video', '--industry-id', '7', '--category-id', '1,2', '--raw'], fakeTransport(() => videoAnswer([videoRowFixture(1)], 1)));
    assert.equal(raw.code, 0, raw.err);
    assert.equal(raw.json().window.endsYesterday, true);
});

test('rank-video over HTTP: the date configuration is read first as a GET, then the category lookup, then the board; the configuration is a platform request of its own', async () => {
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch(({ url }) => (url.pathname === CATE_PATH ? cateList() : videoAnswer([videoRowFixture(1)], 1))));
    const r = await runHttp(['compass', 'rank-video', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((x) => new URL(x.url).pathname), [RANGE, CATE_PATH, VIDEO_PATH]);
    assert.equal(dataCalls(f).length, 2);
    assert.equal(r.json().transport.platformRequests, 3);
});

// ---- rank-live -------------------------------------------------------------------------------------------------------

const lTable = (a) => a.data.module_data.live_trade_flow_rank.compass_general_table_value;
const roomId = (n) => `80000000000000000${String(n).padStart(2, '0')}`;
function liveRowFixture(n, over = {}) {
    const rank = over.rank ?? n;
    const id = over.id ?? roomId(n);
    return {
        cell_info: {
            rank: over.fresh ? newOnBoard(rank) : rankCell(rank, rank + 1), index: exact(rank, 5),
            top_channel: { cell_type: 1, value: { unit: 1, value_str: '测试渠道' } },
            shop_id: { cell_type: 1, value: { unit: 5, value: 10000000 + n } },
            is_self: { cell_type: 1, value: { unit: 5, value: 0 } }, is_viewable: { cell_type: 1, value: { unit: 5, value: 1 } },
            not_viewable_reason: { cell_type: 1, value: { unit: 1 } },
            room: { cell_type: 51, room: {
                live_room_id: id, live_room_title: `测试直播${n}`, live_status: 4, live_start_ts: 1790000000, live_end_ts: 1790003600, live_duration: 3600,
                author: { author_id: `61000000${n}`, nick_name: `测试主播${n}`, short_id: `zb${n}`, fans_cnt: 999, cover_url: 'https://example.invalid/a', qr_code: 'https://example.invalid/q' },
                cover_url: 'https://example.invalid/c',
            } },
            pay_amt: ranged(100000, 200000, 3), watch_cnt: ranged(5000, 6000, 5), product_click_cnt: ranged(100, 200, 5), click_pay_rate: ranged(0.01, 0.02, 4),
            drainage_video_list: over.noVideos ? { cell_type: 72 } : { cell_type: 72, video_list: [{
                video_id: '9000000000000000001', video_title: '测试引流视频', publish_time: 1790000000, video_status: 1,
                play_url: 'https://example.invalid/v', video_cover: 'https://example.invalid/vc',
            }] },
        },
    };
}
const liveAnswer = (rows, total, pageNo = 1, size = 20) => ({
    st: 0, msg: '',
    data: { module_data: { live_trade_flow_rank: {
        compass_general_table_value: { basic_meta: [], data: rows, data_key_list: [], meta: [], page_result: { page_no: pageNo, page_size: size, total } },
        data_type: 606,
    } } },
});
const LIVE_PATH = '/compass_api/shop/live/live_rank/board_list_v2';

test('rank-live: the page\'s request (scene 4 pair), projection with times, author, ranges; a row without a video list has videos null', async () => {
    const fake = fakeTransport((req) => (pathOf(req) === CATE_PATH ? cateList() : liveAnswer([liveRowFixture(1), liveRowFixture(2, { noVideos: true, fresh: true })], 2)));
    const r = await run(['compass', 'rank-live'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, LIVE_PATH]);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '4', default_cate_to_level: '2' });
    assert.deepEqual(q(fake.sent[1]), {
        page_no: '1', page_size: '20', date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '',
        search_type: '2', live_type: '0', industry_id: '9', category_id: `${FIRST},${SECOND}`,
    });
    const res = r.json();
    assert.equal(res.command, 'rank-live');
    assert.deepEqual(res.rows[0], {
        rank: 1, lastRank: 2, rankChange: 1, firstOnRank: 0, newInRank: null, isSelf: false, shopId: '10000001', viewable: true, notViewableReason: null,
        topChannel: '测试渠道',
        room: {
            roomId: roomId(1), title: '测试直播1', status: 4, statusName: 'FINISH', startTime: '2026-09-21 22:13:20', endTime: '2026-09-21 23:13:20', duration: 3600,
            author: { authorId: '610000001', name: '测试主播1', shortId: 'zb1', fansCnt: 999 },
        },
        metrics: {
            pay_amt: { unit: 'fen', unitCode: 3, value: null, lower: 100000, upper: 200000 },
            watch_cnt: { unit: 'count', unitCode: 5, value: null, lower: 5000, upper: 6000 },
            product_click_cnt: { unit: 'count', unitCode: 5, value: null, lower: 100, upper: 200 },
            click_pay_rate: { unit: 'ratio', unitCode: 4, value: null, lower: 0.01, upper: 0.02 },
        },
        videos: [{ videoId: '9000000000000000001', title: '测试引流视频', publishTime: '2026-09-21 22:13:20', status: 1, statusName: 'PUBLIC' }],
    });
    assert.equal(res.rows[1].videos, null, 'a cell without its list is unknown, not "no videos"');
    assert.equal(res.rows[1].newInRank, '新上榜');
    assert.doesNotMatch(r.out, /example\.invalid/);
});

boardSuite({
    name: 'rank-live', categoryArgs: ['--industry-id', '7', '--category-id', '1,2'], pageSize: 20,
    answer: liveAnswer, rowOf: (n, over) => liveRowFixture(n, over),
    damage: {
        'module missing': (a) => { delete a.data.module_data.live_trade_flow_rank; },
        'row list missing': (a) => { delete lTable(a).data; },
        'row list is an object': (a) => { lTable(a).data = {}; },
        'row without cell_info': (a) => { lTable(a).data = [{}]; },
        'row without a room': (a) => { delete lTable(a).data[0].cell_info.room; },
        'room without an id': (a) => { delete lTable(a).data[0].cell_info.room.room.live_room_id; },
        'row without a rank': (a) => { delete lTable(a).data[0].cell_info.rank; },
        'total missing': (a) => { delete lTable(a).page_result.total; },
        'page_result is null': (a) => { lTable(a).page_result = null; },
        ...metricDamage(['pay_amt', 'watch_cnt', 'product_click_cnt', 'click_pay_rate'], (a) => lTable(a).data[0].cell_info),
    },
});

// --- compass rank-live reads its page's date picker first ---------------------------------------------------------------------
// The 直播榜 page (/shop/chance/rank-video) does not ask data_range_v2: its picker is the same hook with requestUrl set, GET /compass_api/shop/live/live_rank/data_range with data_type content_rank and path
// /shop/chance/rank-video (capture rank-video.json, 2026-09-28: record 68, then cate_list 85 and board_list_v2 89; the page code, shop_market/static/js/7849.bc915db2.js @6141, builds the picker of the tab
// 直播交易榜 with bizType "content_rank" and requestUrl "/compass_api/shop/live/live_rank/data_range", and that tab's board - live_trade_flow_rank, the module this command reads - takes the window from it
// @70353, @50913). The captured answer holds the data_range_v2 contract (checked against date-windows.mjs dateWindowsOf), and the hook reads it the way the data_range_v2 hook does (the same fields, @8136).
// At 02:38 on 2026-10-10 `dy compass rank-live` answered [PLATFORM_ERROR] st 621000601 「参数校验失败」 (not the date refusal st 100008). The configuration read of THIS page was not looked at then; read at 03:46 the same night (live_rank/data_range, st 0) it had data_range_v2's answer shape and max_date 2026-10-08, and with the
// picker's window the command exited 0 at 03:52 and at 04:08 (read only, page transport, default arguments).

const LIVE_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/live/live_rank/board_list_v2?page_no=1&page_size=20&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&search_type=2&live_type=0&industry_id=9&category_id=2000000011%2C2000000022';
// the configuration request as this command has always sent it (the bytes of the capture, rank-video.json record 68: data_type then path, Agw-Js-Conv alone, no x-e2e-platform)
const LIVE_CONFIG_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/live/live_rank/data_range?data_type=content_rank&path=%2Fshop%2Fchance%2Frank-video';
const liveOk = () => liveAnswer([liveRowFixture(1), liveRowFixture(2)], 2);

pickerCommandTests({
    name: 'compass rank-live', run, fakeOf: configured, argv: ['compass', 'rank-live', '--industry-id', '9', '--category-id', '2000000011,2000000022'], ok: liveOk,
    picker: { endpoint: 'live_rank/data_range', biz: 'content_rank', path: '/shop/chance/rank-video' }, configBefore: { url: LIVE_CONFIG_BEFORE, headers: [['Agw-Js-Conv', 'str']] },
    mod: rankLive, label: '直播榜', windowName: '近7天',
    dataPaths: [LIVE_PATH], before: { url: LIVE_URL_BEFORE, headers: [] }, result: 'market', rawKey: 'rows', otherShape: liveOk(),
});

test('compass rank-live: the date configuration (live_rank/data_range, NOT data_range_v2) comes before the default-category lookup, and both before the board', async () => {
    const early = configured((req) => (pathOf(req) === CATE_PATH ? cateList() : liveOk()), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'rank-live'], early);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(early.order), [RANGE_LIVE_RANK, CATE_PATH, LIVE_PATH]);
    assert.equal(early.order.some((req) => pathOf(req) === RANGE), false, 'the generic data_range_v2 is never asked for this page');
    assert.deepEqual([q(early.sent[1]).begin_date, q(early.sent[1]).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1);
    const refused = configured(() => { throw new Error('must not send'); }, { config: { st: 7, msg: '测试拒绝' } });
    const f = await run(['compass', 'rank-live'], refused);
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 直播榜 date configuration \(live_rank\/data_range\): st 7 — 测试拒绝/, 'the error names the endpoint that was asked');
    assert.deepEqual(pathsOf(refused.order), [RANGE_LIVE_RANK]);
});

test('compass rank-live: paging reads the configuration once - every page carries the same window, one note', async () => {
    const pages = configured((req) => {
        const query = q(req);
        const size = Number(query.page_size);
        const page = Number(query.page_no);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(5, page * size); i += 1) rows.push(liveRowFixture(i));
        return liveAnswer(rows, 5, page, size);
    }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'rank-live', '--industry-id', '9', '--category-id', '2000000011,2000000022', '--page-size', '2', '--max-pages', '3'], pages);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(pages.order), [RANGE_LIVE_RANK, LIVE_PATH, LIVE_PATH, LIVE_PATH]);
    assert.equal(pages.configs.length, 1);
    for (const req of pages.sent) assert.deepEqual([q(req).begin_date, q(req).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
});

test('compass rank-live over HTTP (the HTTP form of the configuration read was not checked live): the configuration first through fetch, then the board with its window', async () => {
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch((c) => (c.url.pathname === CATE_PATH ? cateList() : liveOk()), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'rank-live', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE_LIVE_RANK, CATE_PATH, LIVE_PATH]);
    assert.deepEqual([...new URL(f.calls[0].url).searchParams], [['data_type', 'content_rank'], ['path', '/shop/chance/rank-video']]);
    assert.equal(new URL(f.calls[2].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.platformRequests, 3, 'the configuration read is one request more');
});

// ---- rank-product (market_hot_sale) and card-rank (product_card_hot_v2): value_range boards -------------------------------

/** A stand-in that also answers the date configuration the two boards read first (compass-picker-fixtures.mjs): `sent` keeps the boards' own requests, `order` every request. */
const picked = (handler, config = null) => withPickerConfig(fakeTransport(handler), config === null ? {} : { config });

const vr = (lower, upper, unit) => ({ value_range: [{ unit, value: lower }, { unit, value: upper }] });
const productIdOf = (n) => `30000000000000000${String(n).padStart(2, '0')}`;
const shopAuthor = { author_id: '', author_logo: '', author_nick_name: '', aweme_id: '', fans_count: 0, url_list: [] };

function hotRowFixture(n, over = {}) {
    return {
        is_addible: true, is_comparable: true, is_viewable: true, key_point_list: [], flow_index: '', hot_index: '', trade_index: '',
        not_addible_reason: '', not_comparable_reason: '', not_viewable_reason: '',
        new_pay_amt: vr(1000000, 2000000, 'price'), pay_combo_cnt: vr(100, 200, 'number'),
        product_click_cnt: vr(5000, 6000, 'number'), product_click_pay_cnt_ratio: vr(0.01, 0.02, 'ratio'),
        product_info: {
            id: over.id ?? productIdOf(n), name: `测试商品${n}`, rank: over.rank ?? n, price_bin: over.band ? '¥100-¥200' : '¥88',
            newly_on_ranking: n === 2, is_follow: false, brand_type: 0, category_id: 1000000001, second_category_id: 1000000002,
            third_category_id: 1000000003, leaf_category_id: 1000000004, spu_id: '', uri: '',
            shop_list: [{ shop_id: `9000${n}`, shop_name: `测试店铺${n}`, image: 'https://example.invalid/s', author_info: shopAuthor }],
            image_url: 'https://example.invalid/i', url_list: ['https://example.invalid/u'], product_detail_h5_url: 'https://example.invalid/d',
        },
    };
}
const hotAnswer = (rows, total, pageNo = 1, size = 10) => ({
    st: 0, msg: '',
    data: {
        data_result: rows, page_result: { page_no: pageNo, page_size: size, total }, has_comp_permission: false, show_comp: false,
        main_industry: { industry_id: 9, industry_name: '' }, up_rank_num: 0, version: 0,
    },
});
const HOT_PATH = '/compass_api/shop/product/product_rank/market_hot_sale';

test('rank-product: the page\'s request (scene 4 pair, 不限, empty search), projection with price text, categories, shops and ranges', async () => {
    const fake = picked((req) => (pathOf(req) === CATE_PATH ? cateList() : hotAnswer([hotRowFixture(1), hotRowFixture(2, { band: true })], 2)));
    const r = await run(['compass', 'rank-product'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, HOT_PATH]);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '4', default_cate_to_level: '2' });
    assert.equal(fake.sent[1].method, 'GET');
    assert.deepEqual(q(fake.sent[1]), {
        page_no: '1', page_size: '10', industry_id: '9', category_id: `${FIRST},${SECOND}`, brand_type: '-1', price_bin: '不限', search_info: '',
        rank_data_type: '1', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '',
    });
    const res = r.json();
    assert.equal(res.command, 'rank-product');
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        rank: 1, productId: productIdOf(1), name: '测试商品1', price: '¥88', newlyOnRanking: false,
        categoryIds: { category: 1000000001, second: 1000000002, third: 1000000003, leaf: 1000000004 },
        shops: [{ shopId: '90001', shopName: '测试店铺1' }],
        metrics: {
            new_pay_amt: { unit: 'fen', unitCode: 'price', value: null, lower: 1000000, upper: 2000000 },
            pay_combo_cnt: { unit: 'count', unitCode: 'number', value: null, lower: 100, upper: 200 },
            product_click_cnt: { unit: 'count', unitCode: 'number', value: null, lower: 5000, upper: 6000 },
            product_click_pay_cnt_ratio: { unit: 'ratio', unitCode: 'ratio', value: null, lower: 0.01, upper: 0.02 },
        },
    });
    assert.equal(res.rows[1].price, '¥100-¥200', 'a price band is passed on as the platform\'s text');
    assert.equal(res.rows[1].newlyOnRanking, true);
    assert.doesNotMatch(r.out, /example\.invalid/);
});

test('rank-product: an unknown unit string keeps its name null and stays visible; a malformed range or a missing cell is SCHEMA_MISMATCH', async () => {
    assert.deepEqual(valueRange(vr(1, 2, 'weird')), { unit: null, unitCode: 'weird', value: null, lower: 1, upper: 2 });
    assert.equal(valueRange({}), null, 'the empty object a board sends for a column it does not fill');
    assert.equal(valueRange(undefined), null);
    assert.throws(() => valueRange({ value_range: [{ unit: 'price', value: 1 }] }), /SCHEMA_MISMATCH|two \{ unit, value \} bounds/);
    assert.throws(() => valueRange({ value_range: [{ unit: 'price', value: '1' }, { unit: 'price', value: 2 }] }), /two \{ unit, value \} bounds/);
    assert.throws(() => valueRange('x'), /not an object/);
    const odd = hotRowFixture(1);
    odd.new_pay_amt = vr(1, 2, 'yuan');
    const r = await run(['compass', 'rank-product', '--industry-id', '7', '--category-id', '1,2'], picked(() => hotAnswer([odd], 1)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows[0].metrics.new_pay_amt, { unit: null, unitCode: 'yuan', value: null, lower: 1, upper: 2 });
});

const hData = (a) => a.data;
boardSuite({
    name: 'rank-product', picker: true, categoryArgs: ['--industry-id', '7', '--category-id', '1,2'], pageSize: 10,
    answer: hotAnswer, rowOf: (n, over) => hotRowFixture(n, over),
    damage: {
        'data missing': (a) => { delete a.data; },
        'row list missing': (a) => { delete hData(a).data_result; },
        'row list is an object': (a) => { hData(a).data_result = {}; },
        'row list is null': (a) => { hData(a).data_result = null; },
        'row without product_info': (a) => { delete hData(a).data_result[0].product_info; },
        'product without an id': (a) => { delete hData(a).data_result[0].product_info.id; },
        'product without a rank': (a) => { delete hData(a).data_result[0].product_info.rank; },
        'a figure cell missing': (a) => { delete hData(a).data_result[0].pay_combo_cnt; },
        'a value_range of one bound': (a) => { hData(a).data_result[0].new_pay_amt.value_range.pop(); },
        'a value_range bound without a number': (a) => { hData(a).data_result[0].new_pay_amt.value_range[0].value = null; },
        'shop_list is an object': (a) => { hData(a).data_result[0].product_info.shop_list = {}; },
        'page_result missing': (a) => { delete hData(a).page_result; },
        'total is text': (a) => { hData(a).page_result.total = 'x'; },
        // the empty object is what a board sends for a column it does not fill: not for a projected one
        ...metricDamage(['new_pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'product_click_pay_cnt_ratio'], (a) => hData(a).data_result[0], { payload: { note: 'no value_range' } }),
    },
});

function cardRowFixture(n, over = {}) {
    return {
        rank: over.rank ?? n, is_addible: true, is_comparable: true, is_viewable: true, newly_on_ranking: false,
        not_addible_reason: '', not_comparable_reason: '', not_viewable_reason: '',
        pay_amt: vr(500000, 900000, 'price'), pay_combo_cnt: vr(30, 60, 'number'), product_click_cnt: vr(700, 800, 'number'),
        click_pay_rate: vr(0.02, 0.03, 'ratio'), pay_cnt: {}, show_cnt: {}, promote: { unit: 'number', value: 3 },
        product_info: {
            id: over.id ?? productIdOf(n), name: `测试商品${n}`, price_bin: '¥199', desc: '', image: 'https://example.invalid/i', price: {}, leaf_category_id: 1000000004,
            product_detail_h5_url: 'https://example.invalid/d', qr_code: ['https://example.invalid/q'],
        },
        shop_info: { shop_id: `9200${n}`, shop_name: `测试店铺${n}`, shop_logo: 'https://example.invalid/l', author_info: shopAuthor },
    };
}
const cardAnswer = (rows, total, pageNo = 1, size = 10) => ({
    st: 0, msg: '',
    data: {
        card_list: rows, data_head: [{ index_name: 'pay_amt', index_display: '用户支付金额' }],
        page_result: { page_no: pageNo, page_size: size, total }, has_comp_permission: false, show_comp: false,
    },
});
const CARD_PATH = '/compass_api/shop/mall/product_rank/product_card_hot_v2';

test('card-rank: the page\'s request (scene 4 pair, sorted by pay_amt, 不限), projection with shop, promote and ranges', async () => {
    const fake = picked((req) => (pathOf(req) === CATE_PATH ? cateList() : cardAnswer([cardRowFixture(1), cardRowFixture(2)], 2)));
    const r = await run(['compass', 'card-rank'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, CARD_PATH]);
    assert.equal(fake.sent[1].method, 'GET');
    assert.deepEqual(q(fake.sent[1]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', category_id: `${FIRST},${SECOND}`,
        sort_field: 'pay_amt', is_asc: 'false', rank_data_type: '1', brand_type: '-1', industry_id: '9', page_no: '1', page_size: '10',
        top_myshop: 'false', price_bin: '不限', search_info: '',
    });
    const res = r.json();
    assert.equal(res.command, 'card-rank');
    assert.deepEqual(res.rows[0], {
        rank: 1, productId: productIdOf(1), name: '测试商品1', price: '¥199', shop: { shopId: '92001', shopName: '测试店铺1' }, newlyOnRanking: false, promote: 3,
        metrics: {
            pay_amt: { unit: 'fen', unitCode: 'price', value: null, lower: 500000, upper: 900000 },
            pay_combo_cnt: { unit: 'count', unitCode: 'number', value: null, lower: 30, upper: 60 },
            product_click_cnt: { unit: 'count', unitCode: 'number', value: null, lower: 700, upper: 800 },
            click_pay_rate: { unit: 'ratio', unitCode: 'ratio', value: null, lower: 0.02, upper: 0.03 },
        },
    });
    assert.doesNotMatch(r.out, /example\.invalid/);
    // rows that share a shop are still different products
    const same = await run(['compass', 'card-rank', '--industry-id', '7', '--category-id', '1,2'], picked(() => cardAnswer(
        [cardRowFixture(1), { ...cardRowFixture(2), shop_info: cardRowFixture(1).shop_info }], 2)));
    assert.equal(same.code, 0, same.err);
    assert.equal(same.json().complete, true);
    assert.equal(same.json().rows[0].shop.shopId, same.json().rows[1].shop.shopId);
});

const cData = (a) => a.data;
boardSuite({
    name: 'card-rank', picker: true, categoryArgs: ['--industry-id', '7', '--category-id', '1,2'], pageSize: 10,
    answer: cardAnswer, rowOf: (n, over) => cardRowFixture(n, over),
    damage: {
        'data missing': (a) => { delete a.data; },
        'row list missing': (a) => { delete cData(a).card_list; },
        'row list is an object': (a) => { cData(a).card_list = {}; },
        'row without product_info': (a) => { delete cData(a).card_list[0].product_info; },
        'product without an id': (a) => { delete cData(a).card_list[0].product_info.id; },
        'row without a rank': (a) => { delete cData(a).card_list[0].rank; },
        'a figure cell missing': (a) => { delete cData(a).card_list[0].pay_amt; },
        'a value_range of three bounds': (a) => { cData(a).card_list[0].click_pay_rate.value_range.push({ unit: 'ratio', value: 1 }); },
        'shop_info is a list': (a) => { cData(a).card_list[0].shop_info = []; },
        'page_result missing': (a) => { delete cData(a).page_result; },
        'total is negative': (a) => { cData(a).page_result.total = -3; },
        ...metricDamage(['pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'click_pay_rate'], (a) => cData(a).card_list[0], { payload: { note: 'no value_range' } }),
    },
});


// ---- rank-product and card-rank read their page's date picker first --------------------------------------------------------------
// Both boards sit on the 商品榜 component of the 市场 app (shop_market/static/js/1244.608677c8.js): its date picker is chosen by the board tab that is open (the hook at @13956 returns product_refund_rank for the refund tabs,
// search_product_rank for 搜索榜, multi_product_live_rank for 直播榜, product_rank_author for 达人带货榜 and multi_product_rank for every other tab, @14661), and the board's request carries the picker's date (api_params.date_value,
// @79859). rank-product's market_hot_sale is the tab 总榜 (the component with apiFunc Oe9, @41147, rendered when rank_type is "1", @76790) and card-rank's product_card_hot_v2 the tab 商品卡榜 (rank_type "3" @76991, the component that
// calls module 2280's aA1, @7984): both take multi_product_rank. The captures asked all five configurations at load (card-rank.json records 74 … 78, rank-product.json 74 … 78, product-rank.json 67 … 71), each before the
// board's first request (100, 102, 98). At 02:38 on 2026-10-10 card-rank, which sent a window ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」; rank-product answered st 621000704 「调用下游失败，请稍后重试」.

const BOARD_PICKERS = {
    'rank-product': {
        mod: rankProduct, picker: { biz: 'multi_product_rank', path: '/shop/chance/rank-product' }, label: '商品榜', path: HOT_PATH, ok: () => hotAnswer([hotRowFixture(1), hotRowFixture(2)], 2),
        // the first page's request this command sent before it read the configuration, with the test clock and --industry-id 9 --category-id 1,2 (captured from the parent commit)
        before: 'https://compass.jinritemai.com/compass_api/shop/product/product_rank/market_hot_sale?page_no=1&page_size=10&industry_id=9&category_id=1%2C2&brand_type=-1&price_bin=%E4%B8%8D%E9%99%90&search_info=&rank_data_type=1&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=',
    },
    'card-rank': {
        mod: cardRank, picker: { biz: 'multi_product_rank', path: '/shop/chance/merchandise-product-rank' }, label: '商品卡榜', path: CARD_PATH, ok: () => cardAnswer([cardRowFixture(1), cardRowFixture(2)], 2),
        before: 'https://compass.jinritemai.com/compass_api/shop/mall/product_rank/product_card_hot_v2?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&category_id=1%2C2&sort_field=pay_amt&is_asc=false&rank_data_type=1&brand_type=-1&industry_id=9&page_no=1&page_size=10&top_myshop=false&price_bin=%E4%B8%8D%E9%99%90&search_info=',
    },
};
const GIVEN_9 = ['--industry-id', '9', '--category-id', '1,2'];

for (const [name, b] of Object.entries(BOARD_PICKERS)) {
    const answerOf = (req) => (pathOf(req) === CATE_PATH ? cateList() : b.ok());

    test(`${name}: the first request is the page's date configuration (${b.picker.biz}, ${b.picker.path}); the default category is looked up second and the board third, with the 7 days the configuration gives - a last day with data two days before today, and the request does not carry yesterday`, async () => {
        const fake = picked(answerOf, pickerConfig({ latest: LATEST_EARLY }));
        const r = await run(['compass', name], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, CATE_PATH, b.path], 'the configuration alone first, then the category lookup, then page 1');
        assertConfigRequest(fake.order[0], b.picker);
        assert.deepEqual(b.mod.PICKER, b.picker);
        assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, b.path], 'the configuration is answered by the stand-in and is not in `sent`');
        assert.deepEqual([q(fake.sent[1]).date_type, q(fake.sent[1]).begin_date, q(fake.sent[1]).end_date], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00']);
        assert.doesNotMatch(fake.sent[1].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        const res = r.json();
        assert.deepEqual([res.dateType, res.dateTypeName], ['21', '近7天']);
        assert.deepEqual(res.window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
        // the caller's own category skips the lookup: the configuration, then the board
        const given = picked(answerOf, pickerConfig({ latest: LATEST_EARLY }));
        const g = await run(['compass', name, ...GIVEN_9], given);
        assert.equal(g.code, 0, g.err);
        assert.deepEqual(pathsOf(given.order), [RANGE, b.path]);
    });

    test(`${name}: the window not ending yesterday is said once on stderr, before anything else is asked; a window ending yesterday says nothing`, async () => {
        const e = await run(['compass', name], picked(answerOf, pickerConfig({ latest: LATEST_EARLY })));
        assert.equal(e.code, 0, e.err);
        assert.equal(e.err, `[WINDOW_NOT_YESTERDAY] ${b.label}: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
        const u = await run(['compass', name], picked(answerOf));
        assert.equal(u.code, 0, u.err);
        assert.equal(u.err, '');
        assert.equal(u.json().window.endsYesterday, true);
        assert.deepEqual(u.json().window, { begin: '2026-09-22', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 21' });
    });

    test(`${name}: with a last day with data of yesterday the board request is byte-for-byte the one sent before the configuration was read (but for the read itself, one request earlier)`, async () => {
        const fake = picked(answerOf);
        const r = await run(['compass', name, ...GIVEN_9], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, b.path]);
        assert.equal(fake.sent[0].url, b.before);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, []);
        // the picker's own rule when its configuration has no entry for 近7天: the 7 days ending the last day with data - the same window
        const bare = picked(answerOf, pickerConfig({ without: [21] }));
        const w = await run(['compass', name, ...GIVEN_9], bare);
        assert.equal(bare.sent[0].url, b.before);
        assert.equal(w.json().window.from, 'max_date − 6 days');
    });

    test(`${name}: a configuration that cannot be read ends the run with its own error before the category lookup and the board - nothing falls back to yesterday, nothing is sent twice`, async () => {
        for (const [what, c] of Object.entries(configFailures(b.label, { otherShape: b.ok() }))) {
            for (const argv of [[], GIVEN_9]) {
                const fake = picked(() => { throw new Error('must not send'); }, c.config);
                if (c.status) fake.configAnswer.code = c.status;
                const r = await run(['compass', name, ...argv], fake);
                assert.equal(r.code, c.code, `${what} ${argv.join(' ')}: ${r.err}`);
                assert.match(r.err, c.error, what);
                assert.equal(r.out, '', `${what}: nothing is printed as a result`);
                assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it, not even the category`);
                assert.equal(fake.sent.length, 0, what);
                assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
            }
        }
    });

    test(`${name}: several pages read the configuration once, then the category, then page 1 and the rest - every page with the same window, one note; --raw keeps the rows`, async () => {
        const fake = picked((req) => {
            if (pathOf(req) === CATE_PATH) return cateList();
            const page = Number(q(req).page_no);
            const rows = [1, 2, 3, 4, 5].slice((page - 1) * 2, page * 2).map((n) => (name === 'card-rank' ? cardRowFixture(n) : hotRowFixture(n)));
            return (name === 'card-rank' ? cardAnswer : hotAnswer)(rows, 5, page, 2);
        }, pickerConfig({ latest: LATEST_EARLY }));
        const r = await run(['compass', name, '--page-size', '2', '--max-pages', '9'], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, CATE_PATH, b.path, b.path, b.path]);
        assert.deepEqual(fake.sent.slice(1).map((x) => [q(x).page_no, q(x).begin_date, q(x).end_date]), [
            ['1', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['2', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['3', '2026/09/21 00:00:00', '2026/09/27 00:00:00'],
        ]);
        assert.deepEqual([r.json().returned, r.json().complete], [5, true]);
        assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
        const raw = picked((req) => answerOf(req), pickerConfig({ latest: LATEST_EARLY }));
        const w = await run(['compass', name, '--raw', ...GIVEN_9], raw);
        assert.equal(w.code, 0, w.err);
        assert.equal(w.json().window.endsYesterday, false);
        assert.deepEqual(pathsOf(raw.order), [RANGE, b.path]);
    });
}

test('rank-product over HTTP: the configuration is read first through fetch in the picker\'s form, then the board with its window; a wall on the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: COMMANDS, now: NOW };
    const early = fakeFetch(withPickerFetch(() => hotAnswer([hotRowFixture(1)], 1), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'rank-product', ...GIVEN_9, '--transport', 'http', '--session-file', file], { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [RANGE, HOT_PATH]);
    const [first, second] = early.calls;
    assert.equal(first.method, 'GET');
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'multi_product_rank'], ['path', '/shop/chance/rank-product']]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().window.endsYesterday, false);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the board alone');
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp(['compass', 'rank-product', ...GIVEN_9, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    const emptyBoard = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const e = await runHttp(['compass', 'rank-product', ...GIVEN_9, '--transport', 'http', '--session-file', file], { fetch: emptyBoard, extra });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*商品榜 page 1: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(emptyBoard).length, 1, 'the configuration, then one board request: no retry');
});

test('card-rank has no HTTP form (HTTP_UNSUPPORTED): --transport http is refused before anything is sent, the date configuration included, and the help does not claim an HTTP read', async () => {
    const fake = picked(() => { throw new Error('must not send'); });
    const r = await run(['compass', 'card-rank', '--transport', 'http'], fake);
    assert.equal(r.code, 2);
    assert.match(r.err, /compass card-rank has no HTTP form yet/);
    assert.deepEqual([fake.order.length, fake.box.made], [0, 0]);
    assert.match(cardRank.help, /--transport http is refused for this command before\s+anything is sent\s+-\s+HTTP_UNSUPPORTED/);
    assert.doesNotMatch(cardRank.help, /Over --transport http the same read goes first/);
    // the form of the read is still exercised over a stand-in fetch, which the offline helper lets through
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch(() => cardAnswer([cardRowFixture(1)], 1)));
    const h = await runHttp(['compass', 'card-rank', ...GIVEN_9, '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, CARD_PATH]);
    assert.equal(h.json().transport.platformRequests, 2);
});

test('rank-product and card-rank: the help says what the window is, where it comes from, the live refusal, the note, what a configuration that cannot be read does, and what was not seen', () => {
    for (const [name, b] of Object.entries(BOARD_PICKERS)) {
        const h = b.mod.help;
        assert.match(h, /Window: /, name);
        assert.match(h, new RegExp(`data_type\\s+${b.picker.biz},\\s+path\\s+${b.picker.path.replace(/\//g, '\\/')}`), `${name}: the picker's data_type and path`);
        assert.match(h, /data_range_map|min_date/, name);
        assert.match(h, /found\s+live\s+at\s+02:38\s+on\s+2026-10-10/i, name);
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/, name);
        assert.match(h, /latestDate/, name);
        assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/, name);
        assert.match(h, /compass date-windows --biz multi_product_rank --path/, name);
        assert.match(h, /Not verified: .*other\s+days\s+than\s+those\s+runs/s, name);
    }
    assert.match(rankProduct.help, /st 621000704/, 'rank-product: its own line of the night sweep');
    assert.match(rankProduct.help, /not known/i, 'rank-product: whether the window was the cause of that answer is not known');
    assert.match(cardRank.help, /st 100008/);
});

// ---- rank-categories -------------------------------------------------------------------------------------------------------

const bigTree = () => cateList({ cate_list: [{ cate_id: '9', cate_name: '测试行业', children: [
    { cate_id: FIRST, cate_name: '一级A', children: [
        { cate_id: SECOND, cate_name: '二级A', children: [{ cate_id: '2000000101', cate_name: '三级a', children: [{ cate_id: '2000000201', cate_name: '四级a', children: [] }] }] },
        { cate_id: '2000000023', cate_name: '二级B', children: [] },
    ] },
    { cate_id: '2000000012', cate_name: '一级B', children: [{ cate_id: '2000000031', cate_name: '二级C', children: [{ cate_id: '2000000102', cate_name: '三级b', children: [] }] }] },
] }] });

test('rank-categories: the page\'s cate_list request, the default in both id shapes, industry → first → second level with ready pairs', async () => {
    const fake = fakeTransport(() => bigTree());
    const r = await run(['compass', 'rank-categories'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(pathOf(fake.sent[0]), CATE_PATH);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '4', default_cate_to_level: '2' });
    const res = r.json();
    assert.equal(res.command, 'rank-categories');
    assert.equal(res.scene, 4);
    assert.deepEqual(res.default, {
        industryId: '9', industryName: '测试行业', firstLevelId: FIRST, secondLevelId: SECOND, categoryName: '测试类目', pair: `${FIRST},${SECOND}`,
    });
    assert.deepEqual(res.industries, [{ id: '9', name: '测试行业', firstLevel: [
        { id: FIRST, name: '一级A', secondLevel: [
            { id: SECOND, name: '二级A', pair: `${FIRST},${SECOND}` }, { id: '2000000023', name: '二级B', pair: `${FIRST},2000000023` },
        ] },
        { id: '2000000012', name: '一级B', secondLevel: [{ id: '2000000031', name: '二级C', pair: '2000000012,2000000031' }] },
    ] }]);
    assert.equal(res.deeperNodes, 3, 'the nodes below the second level are counted, not listed');
});

test('rank-categories: --scene picks the scene the pages use; another scene is a usage error before any request', async () => {
    const fake = fakeTransport(() => bigTree());
    for (const scene of ['6', '9']) {
        const r = await run(['compass', 'rank-categories', '--scene', scene], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(q(fake.sent.at(-1)).scene, scene);
        assert.equal(r.json().scene, Number(scene));
    }
    const none = fakeTransport(() => { throw new Error('must not send'); });
    // the scene is looked up among SCENES' own keys: a name every object inherits is not a scene
    for (const argv of [['--scene', '5'], ['--scene', 'x'], ['--scene', '2'], ['--scene', '04'], ['--scene', ''], ['--scene', 'constructor'], ['--scene', 'toString'], ['--scene', '__proto__'], ['--scene', 'hasOwnProperty'], ['--date', '2026-09-27'], ['--transport', 'nope']]) {
        assert.equal((await run(['compass', 'rank-categories', ...argv], none)).code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});

test('rank-categories: a changed tree is SCHEMA_MISMATCH; refusals and a login answer pass through; --raw keeps the answer', async () => {
    const damage = {
        'data missing': () => ({ st: 0, msg: '' }),
        'cate_list is an object': () => cateList({ cate_list: {} }),
        'default not in the tree': () => cateList({ cate_id: '2999999999' }),
        'default only at the first level': () => cateList({ cate_id: FIRST }),
        'industry id not numeric': () => cateList({ industry_id: 'x' }),
        'a first-level node without an id': () => { const a = bigTree(); delete a.data.cate_list[0].children[0].cate_id; return a; },
        'a second-level node without a name': () => { const a = bigTree(); delete a.data.cate_list[0].children[0].children[1].cate_name; return a; },
        'children is not a list': () => { const a = bigTree(); a.data.cate_list[0].children[1].children = {}; return a; },
    };
    for (const [name, build] of Object.entries(damage)) {
        const r = await run(['compass', 'rank-categories'], fakeTransport(() => build()));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', name);
    }
    const refused = await run(['compass', 'rank-categories'], fakeTransport(() => ({ st: 5, msg: '没有权限' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 5 — 没有权限/);
    assert.equal((await run(['compass', 'rank-categories'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const answer = bigTree();
    const raw = await run(['compass', 'rank-categories', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().industries, undefined);
});


test('every command here has help that names it, says read only and carries the transport help, and takes the shared options', async () => {
    for (const [name, mod] of Object.entries(COMMANDS.compass)) {
        assert.match(mod.help, new RegExp(`^dy compass ${name} — .*\\(read only\\)`), name);
        assert.match(mod.help, /--transport <t>/, name);
        assert.match(mod.help, /--out <file>/, name);
        assert.match(mod.help, /--no-open/, name);
        for (const k of ['transport', 'session-file', 'session-from', 'no-open', 'out', 'raw']) assert.ok(k in mod.options, `${name} takes --${k}`);
        assert.equal(typeof mod.run, 'function', name);
        const r = await run(['compass', name, '--help'], fakeTransport(() => { throw new Error('must not send'); }));
        assert.equal(r.code, 0, name);
        assert.equal(r.out, mod.help, `${name}: --help prints the module's help`);
    }
});


test('the 近7天 window: the 7 days ending yesterday in Beijing time, across a month and a year boundary, as the page writes it', () => {
    assert.deepEqual(last7Days('2026-09-29'), { dateType: '21', begin: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(last7Days('2026-01-01'), { dateType: '21', begin: '2025-12-25', end: '2025-12-31' });
    assert.deepEqual(last7Days('2026-03-01'), { dateType: '21', begin: '2026-02-22', end: '2026-02-28' });
    assert.deepEqual(last7Days('2028-03-01'), { dateType: '21', begin: '2028-02-23', end: '2028-02-29' }, 'a leap day is a day');
    assert.deepEqual(windowQuery(last7Days('2026-09-29')), { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' });
});


test('status codes carry the front end\'s enum names; a code that is not in the enum stays a code with a null name', () => {
    assert.deepEqual([0, 1, 2, 3].map((c) => nameOf(PRODUCT_STATUS, c)), ['ONSALE', 'BLOCKED', 'OFFSHELVE', 'DELETED']);
    assert.equal(nameOf(PRODUCT_STATUS, 9), null);
    assert.equal(nameOf(PRODUCT_STATUS, undefined), null);
    assert.equal(nameOf(PRODUCT_STATUS, null), null);
    assert.equal(nameOf(PRODUCT_STATUS, 'toString'), null, 'a name the table does not own is not looked up on the prototype');
    assert.deepEqual(productsOf({ product_list: [{ product_id: '1', product_name: 'x', product_status: 2, product_audit_status: 0 }, { product_id: '2', product_status: 9 }] }), [
        { productId: '1', name: 'x', status: 2, statusName: 'OFFSHELVE', auditStatus: 0 },
        { productId: '2', name: null, status: 9, statusName: null, auditStatus: null },
    ]);
    const video = videoRow(videoRowFixture(1));
    assert.equal(video.video.statusName, 'PUBLIC');
    const odd = videoRowFixture(1);
    odd.cell_info.video.video.video_status = 7;
    assert.deepEqual([videoRow(odd).video.status, videoRow(odd).video.statusName], [7, null]);
    const room = liveRow(liveRowFixture(1));
    assert.deepEqual([room.room.status, room.room.statusName], [4, 'FINISH']);
    const oddRoom = liveRowFixture(1);
    oddRoom.cell_info.room.room.live_status = 8;
    assert.deepEqual([liveRow(oddRoom).room.status, liveRow(oddRoom).room.statusName], [8, null]);
});
