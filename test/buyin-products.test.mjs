import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as delivered from '../src/commands/buyin/delivered-products.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 百应 delivered-products. The page path uses a fake transport answering canned JSON; the HTTP path an injected fetch.
// `commands` is the test hook that runs a command module through the real dispatch, whether or not it is registered.
// Every id, title, name and number below is made up; the structure is the one captured on 2026-09-28.

const COMMANDS = { buyin: { 'delivered-products': delivered } };

function fakeTransport(handler) {
    const sent = [];
    const state = { made: 0, closed: 0 };
    return {
        sent,
        state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(['buyin', 'delivered-products', ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const pid = (n) => String(1000000000000000000n + BigInt(n));
const promo = (n) => String(2000000000000000000n + BigInt(n));

/** A row with the keys the answer carries (values made up). */
const row = (n, over = {}) => ({
    promotion_id: promo(n), product_id: pid(n), title: `测试商品${n}`, cover: 'https://example.invalid/cover.jpg',
    first_cate_v2: { id: 20000, name: '测试类目' }, price: 12345, origin_price: 23456, is_haitao: false, status: 2,
    return_ratio: -10000, cover_kol_level: 1, cos_ratio: 12, strategy_id: '3000000000000000001', cos_ratio_low: 10,
    cos_ratio_up: 30, cos_ratio_sug: '15', similar_prd_count: '3', apply_sample_conf: { apply_style: 1, can_apply_style: true },
    text_high_light: '', video_high_light: '', seven_day_gmv: 111, seven_day_order_num: 2, seven_day_kol_num: 3,
    cos_info: {
        cos_ratio: 12, exist_ladder_cos: false, exist_fixed_cos: true, edit_cos: '', cos_ratio_low: 10, cos_ratio_up: 30,
        cos_ratio_level: {}, cos_ratio_sug: '15', similar_prd_count: '3', product_level: '', cos_ratio_types: [1], all_cos_ratio_type: 1, cos_ratio_sug_ad: 0,
    },
    strategy_info: {
        kol_type: [1], all_strategy_id: '3000000000000000001', strategy_kol_num: 1,
        kol_infos: [{ uid: '90000000001', img_url: 'https://example.invalid/a.jpg', u_name: '测试达人' }],
    },
    over_limit: false, is_channel_main_product: false, open_status: 2,
    all_cos_ratio_data: [{ cos_range: [10, 30], cos_ratio_type: 1, cos_ratio_range_normal: [10, 30], cos_ratio_range_ad: [] }],
    is_next_day_close: false, is_one_day_close: false,
    low_cos_limit_info: { has_low_cos_strategy: false, low_cos_limit: 0, is_low_cos_all_strategy: false },
    ...over,
});

const answer = (rows, { total = rows.length, page = 1, size = 20 } = {}) => ({
    st: 0, code: 0, msg: '', data: rows, total, current: page, page_size: size, extra: { log_id: 'log-made-up', now: 1790000000 },
});

/** An answering handler for a listing of `total` rows, `size` per page, pages from 1. */
const paged = (total, { rowOf = (n) => row(n) } = {}) => (req) => {
    const q = new URL(req.url).searchParams;
    const page = Number(q.get('page'));
    const size = Number(q.get('pageSize'));
    const from = (page - 1) * size;
    const rows = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => rowOf(from + i + 1));
    return answer(rows, { total, page, size });
};

const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;

test('delivered-products: the main table is the page\'s request (GET, page 1, status 0, the ten filters at 0) and rows are projected', async () => {
    const fake = fakeTransport(() => answer([row(1), row(2, { status: 4, strategy_id: undefined, is_next_day_close: undefined, is_one_day_close: undefined, low_cos_limit_info: undefined })], { total: 2 }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/pc/api/promotion/getDeliveredProductList');
    // The page's key order, and exactly its keys (nothing the page SDK adds: a_bogus, verifyFp, fp).
    assert.deepEqual([...new URL(req.url).searchParams.keys()], [
        'page', 'pageSize', 'page_size', 'status', 'apply_filter', 'buy_filter', 'flow_filter', 'strategy_kol_filter', 'strategy_cos_filter',
        'promotion_kol_filter', 'product_tag_filter', 'product_info', 're_open_filter', 'traction_benefit_filter', 'rights_status_filter',
    ]);
    assert.deepEqual(queryOf(req), {
        page: '1', pageSize: '20', page_size: '20', status: '0', apply_filter: '0', buy_filter: '0', flow_filter: '0', strategy_kol_filter: '0',
        strategy_cos_filter: '0', promotion_kol_filter: '0', product_tag_filter: '0', product_info: '', re_open_filter: '0',
        traction_benefit_filter: '0', rights_status_filter: '0',
    });
    const res = r.json();
    assert.equal(res.view, 'all');
    assert.equal(res.total, 2);
    assert.equal(res.returned, 2);
    assert.equal(res.complete, true);
    // The result names the filters that were sent (everything but the paging keys).
    assert.deepEqual(res.filters, {
        status: '0', apply_filter: '0', buy_filter: '0', flow_filter: '0', strategy_kol_filter: '0', strategy_cos_filter: '0',
        promotion_kol_filter: '0', product_tag_filter: '0', product_info: '', re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0',
    });
    assert.deepEqual(res.rows[0], {
        promotionId: promo(1), productId: pid(1), title: '测试商品1', cover: 'https://example.invalid/cover.jpg',
        category: { id: 20000, name: '测试类目' }, price: 12345, originPrice: 23456, isHaitao: false,
        status: 2, statusName: '推广中', openStatus: 2,
        cosRatio: 12, cosRatioLow: 10, cosRatioUp: 30, cosRatioSuggested: '15', returnRatio: -10000,
        sevenDay: { gmv: 111, orderNum: 2, kolNum: 3 },
        cos: { ladder: false, fixed: true, types: [1] },
        allCosRatio: [{ type: 1, range: [10, 30], normalRange: [10, 30], adRange: [] }],
        strategy: { id: '3000000000000000001', allStrategyId: '3000000000000000001', kolTypes: [1], kolCount: 1 },
        lowCosLimit: { has: false, limit: 0, allStrategy: false },
        overLimit: false, isChannelMainProduct: false, hasAllianceChannel: null, isNextDayClose: false, isOneDayClose: false,
        promotionTag: null, tractionRights: null,
    });
    // A row without the keys some rows lack: null, never 0 or false; a status in the page's map gets its name.
    const second = res.rows[1];
    assert.equal(second.status, 4);
    assert.equal(second.statusName, '抖店下架');
    assert.equal(second.lowCosLimit, null);
    assert.equal(second.isNextDayClose, null);
    assert.equal(second.isOneDayClose, null);
    assert.equal(second.strategy.id, null, 'no strategy_id on the row: null');
    assert.doesNotMatch(r.out, /example\.invalid\/a\.jpg/, 'the author picture URL is not projected');
    // The directed creators of a strategy (uid, name) are not what a product list is for: their number and types are projected, the entries are --raw only.
    assert.equal('kols' in res.rows[0].strategy, false);
    assert.doesNotMatch(r.out, /90000000001|测试达人/, 'no creator uid or name in the default projection');
});

test('delivered-products: a status code the page\'s map does not know keeps its number and no invented name; -1 and 0 stay as sent', async () => {
    const fake = fakeTransport(() => answer([
        row(1, { status: 9, cos_ratio: -1, seven_day_gmv: 0, seven_day_order_num: 0, seven_day_kol_num: 0, promotion_tag: 0, open_status: 1 }),
        row(2, { status: 6 }),
        row(3, { status: 1 }),
    ]));
    const res = (await run([], fake)).json();
    assert.deepEqual(res.rows.map((x) => [x.status, x.statusName]), [[9, null], [6, '平台清退'], [1, '运营封禁']]);
    // The whole map is the page's status tag map (front end of the 2026-09-28 capture); 0 is only the "不限" filter, not a row status.
    assert.deepEqual(delivered.STATUS_NAMES, { 1: '运营封禁', 2: '推广中', 3: '策略关闭', 4: '抖店下架', 5: '平台清退', 6: '平台清退' });
    const all = (await run([], fakeTransport(() => answer([1, 2, 3, 4, 5, 6, 0].map((s, i) => row(i + 1, { status: s })))))).json();
    assert.deepEqual(all.rows.map((x) => x.statusName), ['运营封禁', '推广中', '策略关闭', '抖店下架', '平台清退', '平台清退', null]);
    assert.equal(res.rows[0].cosRatio, -1);
    assert.deepEqual(res.rows[0].sevenDay, { gmv: 0, orderNum: 0, kolNum: 0 });
    assert.equal(res.rows[0].promotionTag, 0);
    assert.equal(res.rows[0].openStatus, 1);
});

test('delivered-products: each view sends exactly the query its captured request had', async () => {
    const cases = [
        ['qianchuan-benefit', ['--page-size', '10'], { page: '1', pageSize: '10', status: '2', qianchuan_benefit_filter: 'true' }],
        ['ad-cost', [], { page: '1', status: '2', pageSize: '20', ad_cost_filter: '1' }],
        ['price-level', ['--page-size', '50'], { status: '0', price_level_filter: '1', page: '1', pageSize: '50' }],
    ];
    for (const [view, extra, expected] of cases) {
        const fake = fakeTransport(() => answer([row(1)]));
        const r = await run(['--view', view, ...extra], fake);
        assert.equal(r.code, 0, `${view}: ${r.err}`);
        assert.deepEqual(queryOf(fake.sent[0]), expected, view);
        assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], Object.keys(expected), `${view}: the page's key order`);
        const { page, pageSize, ...filters } = expected;
        assert.deepEqual(r.json().filters, filters, view);
        assert.equal(r.json().view, view);
    }
});

test('delivered-products: --product is the page\'s product_info search, on the main table only', async () => {
    const fake = fakeTransport(() => answer([]));
    const r = await run(['--product', ` ${pid(7)},${pid(8)} `], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(queryOf(fake.sent[0]).product_info, `${pid(7)},${pid(8)}`);
    assert.equal(r.json().filters.product_info, `${pid(7)},${pid(8)}`);
});

test('delivered-products: a legitimate empty answer is an empty, complete listing (and still passes the shape check)', async () => {
    const r = await run([], fakeTransport(() => answer([], { total: 0 })));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
});

test('delivered-products: a row of a product without any strategy (status 3, kol_type []) carries neither cos_info.cos_ratio_types nor all_cos_ratio_data (33 of 917 rows of the whole table, 2026-10-21): it is read, both are null; a list of another kind is still refused', async () => {
    const bare = row(2);
    delete bare.cos_info.cos_ratio_types;
    delete bare.all_cos_ratio_data;
    bare.status = 3;
    bare.strategy_info.kol_type = [];
    const r = await run([], fakeTransport(() => answer([row(1), bare], { total: 2 })));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.rows.length, 2);
    assert.equal(res.rows[1].cos.types, null);
    assert.equal(res.rows[1].allCosRatio, null);
    const odd = row(2);
    odd.cos_info.cos_ratio_types = { a: 1 };
    const o = await run([], fakeTransport(() => answer([odd], { total: 1 })));
    assert.equal(o.code, 1);
    assert.match(o.err, /has "cos_info\.cos_ratio_types" as an object, not a list/);
});

test('delivered-products: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1), never an empty list', async () => {
    const good = answer([row(1)]);
    const { data, ...noList } = good;
    const { total, ...noTotal } = good;
    const noId = (key) => answer([row(1), (({ [key]: _, ...rest }) => rest)(row(2))], { total: 2 });
    const bad = {
        'list missing': noList,
        'list is an object': { ...good, data: { list: [row(1)] } },
        'list is a string': { ...good, data: 'rows' },
        'list is null': { ...good, data: null },
        'row 1 has no promotion_id': noId('promotion_id'),
        'row 1 has no product_id': noId('product_id'),
        'row is not an object': answer(['x'], { total: 1 }),
        'total missing': noTotal,
        'total null': { ...good, total: null },
        'total is text': { ...good, total: 'many' },
        'total negative': { ...good, total: -1 },
        'total fractional': { ...good, total: 1.5 },
    };
    for (const [label, body] of Object.entries(bad)) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', `${label}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, `${label}: one request, no retry`);
    }
    // The wording names what is wrong.
    assert.match((await run([], fakeTransport(() => noList))).err, /"data" is missing, not a list/);
    assert.match((await run([], fakeTransport(() => noId('promotion_id')))).err, /row 1 of "data" has no promotion_id/);
    assert.match((await run([], fakeTransport(() => noTotal))).err, /"total" is missing/);
});

// ---- the row contract: what every captured row carried is required; a retyped or dropped part is a changed answer, never a null ----

/** A page of three rows in which row 1 (the second) is changed by `change`. */
const withRow1 = (change) => {
    const rows = [row(1), row(2), row(3)];
    change(rows[1]);
    return answer(rows);
};

/** [what changed, how, what the error says]: parts every captured row carried (and the optional containers, which must still be objects). */
const CHANGED_PARTS = [
    ['first_cate_v2 is a string', (r) => { r.first_cate_v2 = 'x'; }, /has "first_cate_v2" as a string, not an object/],
    ['first_cate_v2 is null', (r) => { r.first_cate_v2 = null; }, /has "first_cate_v2" as null, not an object/],
    ['first_cate_v2 is missing', (r) => { delete r.first_cate_v2; }, /has no "first_cate_v2" object/],
    ['first_cate_v2 lost its name', (r) => { delete r.first_cate_v2.name; }, /has no "first_cate_v2.name"/],
    ['cos_info is a JSON string', (r) => { r.cos_info = '{"exist_ladder_cos":false}'; }, /has "cos_info" as a string, not an object/],
    ['cos_info is an array', (r) => { r.cos_info = []; }, /has "cos_info" as a list, not an object/],
    ['cos_info is null', (r) => { r.cos_info = null; }, /has "cos_info" as null, not an object/],
    ['cos_info is missing', (r) => { delete r.cos_info; }, /has no "cos_info" object/],
    ['cos_info.cos_ratio_types is an object', (r) => { r.cos_info.cos_ratio_types = { a: 1 }; }, /has "cos_info.cos_ratio_types" as an object, not a list/],
    ['cos_info lost exist_fixed_cos', (r) => { delete r.cos_info.exist_fixed_cos; }, /has no "cos_info.exist_fixed_cos"/],
    ['strategy_info is missing while strategy_id stays', (r) => { delete r.strategy_info; }, /has no "strategy_info" object/],
    ['strategy_info is a string', (r) => { r.strategy_info = 'x'; }, /has "strategy_info" as a string, not an object/],
    ['strategy_info is an array', (r) => { r.strategy_info = []; }, /has "strategy_info" as a list, not an object/],
    ['strategy_info.kol_type is missing', (r) => { delete r.strategy_info.kol_type; }, /has no "strategy_info.kol_type" list/],
    ['strategy_info.kol_infos is an object', (r) => { r.strategy_info.kol_infos = {}; }, /has "strategy_info.kol_infos" as an object, not a list/],
    ['strategy_info.kol_infos holds a null', (r) => { r.strategy_info.kol_infos = [null]; }, /has "strategy_info.kol_infos\[0\]" as null, not an object/],
    ['strategy_info.kol_infos holds a text', (r) => { r.strategy_info.kol_infos = ['x']; }, /has "strategy_info.kol_infos\[0\]" as a string, not an object/],
    ['strategy_info lost strategy_kol_num', (r) => { delete r.strategy_info.strategy_kol_num; }, /has no "strategy_info.strategy_kol_num"/],
    ['all_cos_ratio_data is an object', (r) => { r.all_cos_ratio_data = { a: 1 }; }, /has "all_cos_ratio_data" as an object, not a list/],
    ['all_cos_ratio_data is a text (it may be absent, never another type)', (r) => { r.all_cos_ratio_data = '[]'; }, /has "all_cos_ratio_data" as a string, not a list/],
    ['cos_info.cos_ratio_types is a text (it may be absent, never another type)', (r) => { r.cos_info.cos_ratio_types = '1'; }, /has "cos_info.cos_ratio_types" as a string, not a list/],
    ['all_cos_ratio_data holds a null', (r) => { r.all_cos_ratio_data = [null]; }, /has "all_cos_ratio_data\[0\]" as null, not an object/],
    ['all_cos_ratio_data holds a text', (r) => { r.all_cos_ratio_data = ['x']; }, /has "all_cos_ratio_data\[0\]" as a string, not an object/],
    ['an all_cos_ratio_data entry lost cos_range', (r) => { delete r.all_cos_ratio_data[0].cos_range; }, /has no "all_cos_ratio_data\[0\].cos_range" list/],
    ['an all_cos_ratio_data entry has cos_range as an object', (r) => { r.all_cos_ratio_data[0].cos_range = {}; }, /has "all_cos_ratio_data\[0\].cos_range" as an object, not a list/],
    ['an all_cos_ratio_data entry lost cos_ratio_type', (r) => { delete r.all_cos_ratio_data[0].cos_ratio_type; }, /has no "all_cos_ratio_data\[0\].cos_ratio_type"/],
    ['low_cos_limit_info is a text (optional, but not of another type)', (r) => { r.low_cos_limit_info = 'x'; }, /has "low_cos_limit_info" as a string, not an object/],
    ['low_cos_limit_info is a list', (r) => { r.low_cos_limit_info = []; }, /has "low_cos_limit_info" as a list, not an object/],
    ['low_cos_limit_info lost low_cos_limit', (r) => { delete r.low_cos_limit_info.low_cos_limit; }, /has no "low_cos_limit_info.low_cos_limit"/],
    ['traction_rights_info is a number', (r) => { r.traction_rights_info = 7; }, /has "traction_rights_info" as a number, not an object/],
];

test('delivered-products: a container or list that every captured row carried and that changes type is SCHEMA_MISMATCH (never a null), --raw included', async () => {
    for (const [label, change, message] of CHANGED_PARTS) {
        for (const flags of [[], ['--raw']]) {
            const name = `${label} ${flags.join(' ')}`.trim();
            const fake = fakeTransport(() => withRow1(change));
            const r = await run(flags, fake);
            assert.equal(r.code, 1, `${name}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
            assert.match(r.err, /row 1 of "data"/, name);
            assert.match(r.err, message, name);
            assert.equal(r.out, '', `${name}: nothing is printed as a result`);
            assert.equal(fake.sent.length, 1, `${name}: one request, no retry`);
            assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], `${name}: the transport was closed`);
        }
    }
    assert.ok(CHANGED_PARTS.length >= 30);
});

/** The value columns every captured row of all five captures carried (and the projection reads). */
const VALUE_COLUMNS = ['title', 'cover', 'price', 'origin_price', 'is_haitao', 'status', 'open_status', 'cos_ratio', 'cos_ratio_low', 'cos_ratio_up',
    'cos_ratio_sug', 'return_ratio', 'seven_day_gmv', 'seven_day_order_num', 'seven_day_kol_num', 'over_limit', 'is_channel_main_product'];

test('delivered-products: a value column every captured row carried and one row lacks is SCHEMA_MISMATCH; null, "" and 0 are values; the keys the captures show absent on some rows stay optional', async () => {
    for (const key of VALUE_COLUMNS) {
        const fake = fakeTransport(() => withRow1((r) => { delete r[key]; }));
        const r = await run([], fake);
        assert.equal(r.code, 1, `${key}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, key);
        assert.match(r.err, new RegExp(`row 1 of "data" has no "${key}"`), key);
        assert.equal(r.out, '', key);
        assert.equal(fake.sent.length, 1, key);
    }
    // A renamed set of columns is one error naming them, not a page of nulls.
    const renamed = await run([], fakeTransport(() => answer([Object.fromEntries(Object.entries(row(1)).filter(([k]) => !VALUE_COLUMNS.includes(k)))])));
    assert.equal(renamed.code, 1);
    assert.match(renamed.err, /\[SCHEMA_MISMATCH\].*row 0 of "data" has no "title", "cover", "price", "origin_price"/);
    // A key that is there with a null, "", 0 or false value is a value and is passed on as one.
    const nulls = Object.fromEntries(VALUE_COLUMNS.map((k) => [k, null]));
    const ok = await run([], fakeTransport(() => withRow1((r) => Object.assign(r, nulls, { title: '', price: 0, is_haitao: false }))));
    assert.equal(ok.code, 0, ok.err);
    const got = ok.json().rows[1];
    assert.deepEqual([got.title, got.price, got.isHaitao, got.status, got.statusName, got.cosRatio, got.sevenDay.gmv, got.overLimit], ['', 0, false, null, null, null, null, null]);
    // What the captures show absent on some rows is optional: absent or null (the two optional containers included) is null in the projection.
    const optional = ['strategy_id', 'is_next_day_close', 'is_one_day_close', 'is_has_alliance_channel', 'promotion_tag', 'low_cos_limit_info', 'traction_rights_info'];
    const absent = await run([], fakeTransport(() => answer([row(1, Object.fromEntries(optional.map((k) => [k, undefined])))])));
    const isNull = await run([], fakeTransport(() => answer([row(1, Object.fromEntries(optional.map((k) => [k, null])))])));
    for (const r of [absent, isNull]) {
        assert.equal(r.code, 0, r.err);
        const x = r.json().rows[0];
        assert.deepEqual([x.lowCosLimit, x.tractionRights, x.isNextDayClose, x.isOneDayClose, x.hasAllianceChannel, x.promotionTag, x.strategy.id], [null, null, null, null, null, null, null]);
    }
});

test('delivered-products: a total smaller than the rows read is SCHEMA_MISMATCH (0 next to rows is what other 百应 endpoints answer); a total equal to them ends the read as complete', async () => {
    for (const [label, body] of [['total 0 next to 3 rows', answer([row(1), row(2), row(3)], { total: 0 })], ['total 2 next to 3 rows', answer([row(1), row(2), row(3)], { total: 2 })]]) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*"total" is \d but 3 rows have been read; it is not a row count in this answer/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: one request, no retry, no claim that the read is complete`);
        assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], label);
    }
    // Across pages: the total drops from 20 to 5 after 20 rows were read.
    const shrinking = fakeTransport((req) => {
        const page = Number(queryOf(req).page);
        return answer(Array.from({ length: 10 }, (_, i) => row((page - 1) * 10 + i + 1)), { total: page === 1 ? 20 : 5, page });
    });
    const s = await run(['--page-size', '10'], shrinking);
    assert.equal(s.code, 1);
    assert.match(s.err, /\[SCHEMA_MISMATCH\] 已推广商品 all page 2: "total" is 5 but 20 rows have been read/);
    assert.equal(s.out, '');
    assert.equal(shrinking.sent.length, 2);
    assert.deepEqual([shrinking.state.made, shrinking.state.closed], [1, 1]);
    // A total equal to the rows read ends the read, complete; a total above them is still "more" (the page cap then ends it incomplete).
    const exact = fakeTransport(paged(20));
    const e = await run(['--page-size', '20'], exact);
    assert.equal(e.code, 0, e.err);
    assert.equal(exact.sent.length, 1);
    assert.equal(e.json().complete, true);
    const more = await run(['--page-size', '10', '--max-pages', '1'], fakeTransport(paged(100)));
    assert.equal(more.code, 0, more.err);
    assert.equal(more.json().complete, false);
});

test('delivered-products: a status that names a property of Object.prototype keeps no invented name and does not lose the key', async () => {
    const names = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'];
    const r = await run([], fakeTransport(() => answer(names.map((s, i) => row(i + 1, { status: s })))));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.status), names);
    for (const x of r.json().rows) {
        assert.equal(Object.hasOwn(x, 'statusName'), true, `${x.status}: the key is there`);
        assert.equal(x.statusName, null, `${x.status}: and it is null`);
    }
});

test('delivered-products: the transport it opens is closed on success, SCHEMA_MISMATCH (also on a later page), platform error, login answer and empty body; a usage error opens none', async () => {
    const cases = [
        ['success', () => answer([row(1)])],
        ['schema mismatch', () => answer([row(1, { cos_info: 'x' })])],
        ['platform error', () => ({ st: 100, code: 100, msg: '参数错误', data: null })],
        ['login answer', () => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })],
        ['empty body', () => ''],
        ['mismatch on page 2', (req) => (queryOf(req).page === '1' ? answer([row(1), row(2)], { total: 4 }) : answer([row(3), row(4, { status: undefined })], { total: 4, page: 2 }))],
    ];
    for (const [label, handler] of cases) {
        const fake = fakeTransport(handler);
        const r = await run(['--page-size', '10'], fake);
        assert.equal(r.code === 0, label === 'success', `${label}: ${r.err}`);
        assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], label);
    }
    const usage = fakeTransport(() => { throw new Error('must not send'); });
    assert.equal((await run(['--view', 'everything'], usage)).code, 2);
    assert.deepEqual([usage.state.made, usage.state.closed], [0, 0]);
});

test('delivered-products: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const err = await run([], fakeTransport(() => ({ st: 100, code: 100, msg: '参数错误', data: null })));
    assert.equal(err.code, 1);
    assert.match(err.err, /\[PLATFORM_ERROR\].*code 100 — 参数错误/);
    const login = await run([], fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\].*登录信息已失效/);
    assert.equal(login.out, '');
});

test('delivered-products: several pages, a short last page, and the answer\'s own total decide the end', async () => {
    const fake = fakeTransport(paged(25));
    const r = await run(['--page-size', '10'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => queryOf(x).page), ['1', '2', '3']);
    assert.deepEqual(fake.sent.map((x) => queryOf(x).pageSize), ['10', '10', '10']);
    const res = r.json();
    assert.equal(res.returned, 25);
    assert.equal(res.total, 25);
    assert.equal(res.pages, 3);
    assert.equal(res.complete, true);
    assert.equal(new Set(res.rows.map((x) => x.promotionId)).size, 25);
    // page_size travels next to pageSize on the main table on every page.
    assert.deepEqual(fake.sent.map((x) => queryOf(x).page_size), ['10', '10', '10']);
});

test('delivered-products: a short page does not end the read while the total says more; the result is then not complete', async () => {
    const fake = fakeTransport((req) => {
        const page = Number(queryOf(req).page);
        return answer(page === 1 ? [row(1), row(2), row(3), row(4), row(5), row(6), row(7), row(8), row(9), row(10)] : page === 2 ? [row(11), row(12), row(13)] : [], { total: 30, page });
    });
    const r = await run(['--page-size', '10'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 3, 'the short second page did not stop the read; the empty third did');
    const res = r.json();
    assert.equal(res.returned, 13);
    assert.equal(res.total, 30);
    assert.equal(res.complete, false, '13 of the platform\'s 30 were read');
});

test('delivered-products: --limit and --max-pages stop the read and say it is not complete', async () => {
    const limited = fakeTransport(paged(100));
    const a = await run(['--page-size', '10', '--limit', '15'], limited);
    assert.equal(a.code, 0, a.err);
    assert.equal(limited.sent.length, 2, '15 rows need two pages of 10');
    assert.equal(a.json().returned, 15);
    assert.equal(a.json().complete, false);
    const capped = fakeTransport(paged(100));
    const b = await run(['--page-size', '10', '--max-pages', '2'], capped);
    assert.equal(capped.sent.length, 2);
    assert.equal(b.json().returned, 20);
    assert.equal(b.json().complete, false);
    assert.equal(b.json().pages, 2);
});

test('delivered-products: a page that opens with the first row of an earlier page is refused, and the same id on two pages makes the result incomplete', async () => {
    const same = fakeTransport(() => answer([row(1), row(2)], { total: 10 }));
    const a = await run(['--page-size', '10'], same);
    assert.equal(a.code, 1);
    assert.match(a.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
    assert.equal(a.out, '');
    const shifted = fakeTransport((req) => answer(queryOf(req).page === '1' ? [row(1), row(2)] : [row(3), row(2)], { total: 4 }));
    const b = await run(['--page-size', '10'], shifted);
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().duplicateIds, [promo(2)]);
    assert.equal(b.json().complete, false);
});

test('delivered-products: usage errors happen before any request or browser', async () => {
    const cases = [
        [['--view', 'everything'], /--view must be all, qianchuan-benefit, ad-cost, price-level/],
        [['--page-size', '30'], /--page-size must be 10, 20, 50/],
        [['--page-size', '100'], /--page-size must be at most 50/],
        [['--page-size', '0'], /--page-size must be a positive integer/],
        [['--limit', '0'], /--limit must be a positive integer/],
        [['--max-pages', 'x'], /--max-pages must be a positive integer/],
        [['--view', 'ad-cost', '--product', 'x'], /--product applies to the all view only/],
        [['--product', '  '], /--product needs a text/],
        [['--status', '2'], /unknown option --status/],
        [['--transport', 'carrier-pigeon'], /--transport must be one of: page, http/],
    ];
    for (const [argv, message] of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing was sent`);
        assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport was opened`);
        assert.equal(r.out, '');
    }
});

test('delivered-products: --raw returns the platform\'s rows untouched, including fields the projection drops', async () => {
    const rows = [row(1, { extra_platform_key: { keep: true } }), row(2)];
    const r = await run(['--raw'], fakeTransport(() => answer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.equal(r.json().rows[0].apply_sample_conf.apply_style, 1);
    // --raw is where the directed creators of a strategy are (the projection keeps only their number and types).
    assert.deepEqual(r.json().rows[0].strategy_info.kol_infos, [{ uid: '90000000001', img_url: 'https://example.invalid/a.jpg', u_name: '测试达人' }]);
    // The projection is a different thing: it has no apply_sample_conf.
    const projected = (await run([], fakeTransport(() => answer(rows)))).json().rows[0];
    assert.equal(projected.apply_sample_conf, undefined);
});

test('delivered-products: help says what is and is not verified, and the transport options are there', async () => {
    const r = await run(['--help']);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy buyin delivered-products — .*\(read only\)/);
    assert.match(r.out, /--transport <t>/);
    assert.match(r.out, /unit unverified/);
    assert.match(r.out, /Not verified:/);
    assert.match(r.out, /An empty result means/);
    const flat = r.out.replace(/\s+/g, ' '); // the help is wrapped: match across its line breaks
    assert.match(flat, /directed creators' uid and name are only in --raw/);
    assert.match(flat, /SCHEMA_MISMATCH, never a null; so is a total smaller than the rows read/);
});

// HTTP: the same request through fetch. Whether 百应 answers this endpoint unsigned has not been tried live.

test('delivered-products over HTTP: the same request through fetch, with the session cookies and no body', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(({ url }) => answer([row(1)], { total: 1, page: Number(url.searchParams.get('page')) }));
    const r = await runHttp(['buyin', 'delivered-products', '--transport', 'http', '--session-file', file, '--view', 'qianchuan-benefit'], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    const call = fetch.calls[0];
    const url = new URL(call.url);
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    assert.equal(url.origin, 'https://buyin.jinritemai.com');
    assert.equal(url.pathname, '/pc/api/promotion/getDeliveredProductList');
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '1', pageSize: '20', status: '2', qianchuan_benefit_filter: 'true' });
    assert.match(call.headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.pageSignature, false);
    assert.equal(r.json().rows[0].statusName, '推广中');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
});

test('delivered-products over HTTP: a 200 with an empty body is SCHEMA_MISMATCH with exactly one request, not "no data"', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => new Response('', { status: 200 }));
    const r = await runHttp(['buyin', 'delivered-products', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(r.err, /empty 200 is how 百应 answers a request without the page signature/);
    assert.match(r.err, /--transport page/);
    assert.equal(r.out, '', 'nothing is printed as a result');
    assert.equal(fetch.calls.length, 1, 'no retry, no second page, no fallback');
});

test('delivered-products: a traction_rights_info that carries only some of its columns is accepted, the missing ones are null (found on a real row, 2026-09-29)', async () => {
    const some = fakeTransport(() => withRow1((r) => { r.traction_rights_info = { excellent_cos_ratio: 11 }; }));
    const a = await run([], some);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.json().rows[1].tractionRights, { excellentCosRatio: 11, estimateExposureKolNum: null, rightsType: null, rightsUnlock: null });
    const none = fakeTransport(() => withRow1((r) => { r.traction_rights_info = {}; }));
    const b = await run([], none);
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().rows[1].tractionRights, { excellentCosRatio: null, estimateExposureKolNum: null, rightsType: null, rightsUnlock: null });
});
