import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as bands from '../src/commands/compass/category-price-bands.mjs';
import * as products from '../src/commands/compass/category-price-products.mjs';
import { COLUMNS, METRICS } from '../src/commands/compass/category-price-bands.mjs';
import { priceBandOption, requiredCategory } from '../src/commands/compass/category-market-common.mjs';
import { damaged, fakeTransport as baseFakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';

// 罗盘 类目概览 › 价格带分析 (category-price-bands, category-price-products). Every id, name and number is made up; the shapes are the ones the 2026-09-28 captures of
// category_overview_price_band_distribution (5 bands) and category_overview_price_analysis_product (15 products) showed. The clock is the harness's (2026-09-29 10:00 Beijing).

// Both commands read their page's date picker first (picker-window.mjs): the stand-in answers the configuration (compass-picker-fixtures.mjs; the last day with data is yesterday of the harness's clock unless a
// test says otherwise), `fake.sent` keeps the command's own requests and `fake.order` lists every request.
const fakeTransport = (handler, picker = true) => baseFakeTransport(handler, { picker });
const CATEGORY_PICKER = { biz: 'shop_market_category_overview', path: '/shop/chance/category-overview' };
const INDUSTRY = '9';
const CATEGORY = '2000000011,2000000021';
const GIVEN = ['--industry-id', INDUSTRY, '--category-id', CATEGORY];
const WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };
const APP = { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' };
const BANDS = ['40以上', '23-40', '13-23', '7-13', '0-7'];
const id19 = (base, i) => String(BigInt(base) + BigInt(i));

const textC = (name, s) => ({ [name]: { [`${name}_value`]: { cell_type: 1, children: [], value: { unit: 1, value_str: s } } } });
const groupC = (fields) => Object.fromEntries(Object.entries(fields).map(([k, s]) => [`${k}_value`, { cell_type: 1, children: [], value: { unit: 1, value_str: s } }]));
const rangeC = (name, unit, lo, hi, chg) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: { extra_value: { lower_range: { unit, value: lo }, upper_range: { unit, value: hi } }, out_period_ratio: chg === undefined ? { unit: 6 } : { unit: 4, value: chg } } } } });

// ---- category-price-bands --------------------------------------------------------------------------------------------------------

function bandRow(i) {
    const k = i + 1;
    const cells = {};
    METRICS.forEach(([name, unit], m) => Object.assign(cells, rangeC(name, unit, unit === 4 ? 0.01 * k : 100 * k + m, unit === 4 ? 0.01 * k + 0.004 : 100 * k + m + 50, unit === 4 ? undefined : 0.1 * k + m / 100)));
    return { cell_info: { ...textC('rank_no', String(k)), ...textC('price_band', BANDS[i % 5]), ...cells } };
}
const LABELS = { rank_no: '排名', price_band: '价格带', cate_pay_amt: '用户支付金额', cate_pay_amt_ratio: '成交占比', cate_pay_combo_cnt: '成交件数', cate_pay_ucnt: '成交人数', cate_pay_cnt: '成交订单量', cate_pay_product_cnt: '动销商品数', cate_per_pay_combo_cnt: '件单价', cate_per_pay_ucnt: '客单价' };
const bandsAnswer = (rows, page = 1, size = 5) => ({
    st: 0, msg: '', data: rows,
    extra: { default_selected_price_band: BANDS[0] },
    meta: COLUMNS.map((c) => ({ children: [], index_display: `测试${LABELS[c]}`, index_name: c, index_tip: c === 'cate_pay_amt_ratio' ? '测试成交占比定义' : '', ...(c === 'cate_pay_amt' ? { sorted: -1 } : {}) })),
});
const edit = (fn) => (a) => fn(a.data[0].cell_info);
const cmds = { compass: { 'category-price-bands': bands } };
const goB = (argv, fake) => run(['compass', 'category-price-bands', ...argv], fake, cmds);

test('category-price-bands: the columns and the unit each carried on the capture are pinned here by hand — not taken from the module — so a changed table cannot follow the fixture', () => {
    assert.deepEqual(METRICS.map(([name, unit]) => `${name}=${unit}`), [
        'cate_pay_amt=3', 'cate_pay_amt_ratio=4', 'cate_pay_combo_cnt=5', 'cate_pay_ucnt=5', 'cate_pay_cnt=5', 'cate_pay_product_cnt=5', 'cate_per_pay_combo_cnt=3', 'cate_per_pay_ucnt=3',
    ]);
    assert.deepEqual([...COLUMNS], ['rank_no', 'price_band', 'cate_pay_amt', 'cate_pay_amt_ratio', 'cate_pay_combo_cnt', 'cate_pay_ucnt', 'cate_pay_cnt', 'cate_pay_product_cnt', 'cate_per_pay_combo_cnt', 'cate_per_pay_ucnt']);
});

test('category-price-bands: the page\'s request — one GET with exactly the fields the page sends, both app headers, the category as given', async () => {
    const fake = fakeTransport(() => bandsAnswer([bandRow(0), bandRow(1)]));
    const r = await goB(GIVEN, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1, 'a bare run is one request: the page\'s first view, and there is no category read (the category is given)');
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution');
    assert.deepEqual(query(req), { sort_field: 'cate_pay_amt', is_asc: 'false', page_no: '1', page_size: '5', industry_id: INDUSTRY, category_id: CATEGORY, price_band_type: '1', ...WINDOW, activity_id: '' });
    assert.equal(headerOf(req, 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(req, 'agw-js-conv'), 'str');
    assert.deepEqual(r.json().category, { industryId: INDUSTRY, categoryId: CATEGORY, source: 'given' });
});

test('category-price-bands: the projection — every column of a row is read as itself, ranges stay ranges, units per column, change ratios, the platform\'s labels and the default band', async () => {
    const r = await goB(GIVEN, fakeTransport(() => bandsAnswer([bandRow(0), bandRow(1)])));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.returned, 2);
    assert.equal(j.total, null, 'the answer carries no total');
    assert.equal(j.complete, true, 'a page of 2 rows when 5 are allowed is a short page: the end');
    const full = await goB(GIVEN, fakeTransport(() => bandsAnswer([0, 1, 2, 3, 4].map(bandRow))));
    assert.equal(full.json().returned, 5);
    assert.equal(full.json().complete, false, 'a full page of 5 bands, and nothing says it was the last');
    assert.equal(j.defaultSelectedPriceBand, '40以上');
    assert.deepEqual(Object.keys(j.columns), COLUMNS);
    assert.deepEqual(j.columns.cate_pay_amt_ratio, { label: '测试成交占比', definition: '测试成交占比定义' });
    assert.deepEqual(j.columns.rank_no, { label: '测试排名', definition: null });
    assert.deepEqual([j.rows[0].rank, j.rows[0].priceBand, j.rows[1].rank, j.rows[1].priceBand], [1, '40以上', 2, '23-40']);
    assert.deepEqual(j.rows[0].metrics.cate_pay_amt, { unit: 'fen', unitCode: 3, lower: 100, upper: 150, changeRatio: 0.1 });
    assert.deepEqual(j.rows[0].metrics.cate_pay_amt_ratio, { unit: 'ratio', unitCode: 4, lower: 0.01, upper: 0.014, changeRatio: null }, 'the ratio column has no change figure (unit none)');
    assert.deepEqual(j.rows[0].metrics.cate_pay_ucnt, { unit: 'count', unitCode: 5, lower: 103, upper: 153, changeRatio: 0.13 });
    assert.deepEqual(j.rows[1].metrics.cate_per_pay_ucnt, { unit: 'fen', unitCode: 3, lower: 207, upper: 257, changeRatio: 0.27 });
    assert.deepEqual(Object.keys(j.rows[0].metrics), METRICS.map(([n]) => n));
    const lows = Object.values(j.rows[0].metrics).map((m) => m.lower);
    assert.equal(new Set(lows).size, lows.length, 'every column of the fixture has its own value');
});

test('category-price-bands: a legitimately empty list is empty and complete; a short page ends the read; --limit, --max-pages and a repeated page behave like the other lists', async () => {
    const empty = await goB(GIVEN, fakeTransport(() => bandsAnswer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, true);
    const pool = [0, 1, 2, 3, 4].map(bandRow);
    const pager = () => fakeTransport((req) => { const p = Number(query(req).page_no); const size = Number(query(req).page_size); return bandsAnswer(pool.slice((p - 1) * size, p * size), p, size); });
    const all = pager();
    const r = await goB([...GIVEN, '--page-size', '2', '--max-pages', '9'], all);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.rank), [1, 2, 3, 4, 5]);
    assert.equal(r.json().complete, true, 'a short last page shows the end');
    assert.deepEqual(all.sent.map((q) => query(q).page_no), ['1', '2', '3']);
    const limited = pager();
    const l = await goB([...GIVEN, '--page-size', '2', '--limit', '3'], limited);
    assert.equal(l.json().rows.length, 3);
    assert.equal(l.json().complete, false);
    assert.equal(limited.sent.length, 2);
    const full = pager();
    const two = await goB([...GIVEN, '--max-pages', '2'], full);
    assert.equal(two.json().complete, true, 'page 2 of size 5 is empty: the end');
    assert.equal(full.sent.length, 2);
    const repeat = await goB([...GIVEN, '--page-size', '2', '--max-pages', '3'], fakeTransport(() => bandsAnswer(pool.slice(0, 2))));
    assert.equal(repeat.code, 1);
    assert.match(repeat.err, /opens with the same first row as page 1/);
});

test('bandRow: the projection itself refuses a row whose price_band cell is empty — an empty band must never be offered as a --price-band for category-price-products (in a run the page check refuses it first) — finding F4', () => {
    assert.equal(bands.bandRow(bandRow(0)).priceBand, BANDS[0]);
    const empty = bandRow(0);
    Object.assign(empty.cell_info, textC('price_band', ''));
    assert.throws(() => bands.bandRow(empty), (e) => e.code === 'SCHEMA_MISMATCH' && /the "price_band" cell is empty/.test(e.message));
    const gone = bandRow(0);
    delete gone.cell_info.price_band;
    assert.throws(() => bands.bandRow(gone), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('category-price-bands: a changed answer is SCHEMA_MISMATCH (exit 1, nothing printed), never "no data"', async () => {
    const good = bandsAnswer([bandRow(0), bandRow(1)]);
    const cases = {
        'data missing': (a) => { delete a.data; }, 'data an object': (a) => { a.data = {}; }, 'data null': (a) => { a.data = null; }, 'a row that is null': (a) => { a.data[0] = null; }, 'a row without cell_info': (a) => { delete a.data[0].cell_info; },
        'meta missing': (a) => { delete a.meta; }, 'meta in another order': (a) => { a.meta.reverse(); }, 'meta missing a column': (a) => { a.meta.pop(); }, 'meta naming another column': (a) => { a.meta[4].index_name = 'other'; },
        'extra missing': (a) => { delete a.extra; }, 'extra an array': (a) => { a.extra = []; }, 'default band missing': (a) => { delete a.extra.default_selected_price_band; }, 'default band a number': (a) => { a.extra.default_selected_price_band = 40; },
        'a row without the band': edit((c) => { delete c.price_band; }), 'an empty band': edit((c) => { Object.assign(c, textC('price_band', '')); }), 'a band as a number cell': edit((c) => { c.price_band = { price_band_value: { cell_type: 1, children: [], value: { unit: 5, value: 40 } } }; }),
        'a row without the rank': edit((c) => { delete c.rank_no; }), 'a rank that is not a number': edit((c) => { Object.assign(c, textC('rank_no', 'first')); }), 'a rank of 0': edit((c) => { Object.assign(c, textC('rank_no', '0')); }), 'a rank with a leading zero': edit((c) => { Object.assign(c, textC('rank_no', '01')); }),
        'a metric cell missing': edit((c) => { delete c.cate_pay_ucnt; }), 'a metric cell of cell_type 1': edit((c) => { c.cate_pay_ucnt.cate_pay_ucnt_index_values.cell_type = 1; }), 'a metric without index_values': edit((c) => { delete c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values; }),
        'a metric without extra_value': edit((c) => { delete c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value; }), 'a metric without its upper bound': edit((c) => { delete c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value.upper_range; }),
        'a metric with the rank-board key names (lower / upper)': edit((c) => { const e = c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value; e.lower = e.lower_range; e.upper = e.upper_range; delete e.lower_range; delete e.upper_range; }),
        'bounds in different units': edit((c) => { c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value.upper_range.unit = 3; }),
        'an amount in the unit count': edit((c) => { const e = c.cate_pay_amt.cate_pay_amt_index_values.index_values.extra_value; e.lower_range.unit = 5; e.upper_range.unit = 5; }),
        'a count in the unit fen': edit((c) => { const e = c.cate_pay_cnt.cate_pay_cnt_index_values.index_values.extra_value; e.lower_range.unit = 3; e.upper_range.unit = 3; }),
        'a bound as text': edit((c) => { c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value.lower_range.value = '5'; }), 'a bound missing': edit((c) => { delete c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value.lower_range.value; }),
        'the lower bound above the upper': edit((c) => { const e = c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.extra_value; e.lower_range.value = e.upper_range.value + 1; }),
        'out_period_ratio missing': edit((c) => { delete c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.out_period_ratio; }),
        'out_period_ratio in unit 3': edit((c) => { c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.out_period_ratio = { unit: 3, value: 0.1 }; }),
        'out_period_ratio in unit 4 without a number': edit((c) => { c.cate_pay_ucnt.cate_pay_ucnt_index_values.index_values.out_period_ratio = { unit: 4 }; }),
    };
    for (const [what, fn] of Object.entries(cases)) {
        const r = await goB(GIVEN, fakeTransport(() => damaged(good, fn)));
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
    }
});

test('category-price-bands: the platform\'s own refusal passes through with its code and words; a login answer is 77; --raw keeps the rows untouched (and the answer is still checked)', async () => {
    const refused = await goB(GIVEN, fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
    const login = await goB(GIVEN, fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    const answer = bandsAnswer([bandRow(0), bandRow(1)]);
    const raw = await goB([...GIVEN, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().rows, answer.data);
    const broken = await goB([...GIVEN, '--raw'], fakeTransport(() => damaged(answer, (a) => { a.data[1] = 'x'; })));
    assert.equal(broken.code, 1);
});

test('category-price-bands: usage errors send nothing and open no transport — the category is required whole, ids are digits, no filter, sort or window option exists', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    const argvs = [
        [], ['--industry-id', INDUSTRY], ['--category-id', CATEGORY], ['--industry-id', 'x', '--category-id', CATEGORY], ['--industry-id', INDUSTRY, '--category-id', '2000000011'], ['--industry-id', INDUSTRY, '--category-id', '1,2,3'],
        ['--industry-id', INDUSTRY, '--category-id', 'a,b'], ['--industry-id', INDUSTRY, '--category-id', ''], [...GIVEN, '--page-size', '0'], [...GIVEN, '--page-size', '6'], [...GIVEN, '--limit', '0'], [...GIVEN, '--max-pages', '-1'],
        [...GIVEN, '--price-band', '40以上'], [...GIVEN, '--sort', 'cate_pay_amt'], [...GIVEN, '--date', '2026-09-27'], [...GIVEN, '--transport', 'browser'], [...GIVEN, '--transport', 'page', '--session-file', 'x'], [...GIVEN, 'extra'],
    ];
    for (const argv of argvs) assert.equal((await goB(argv, fake)).code, 2, argv.join(' '));
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('category-price-bands over HTTP: the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withPickerFetch(() => bandsAnswer([bandRow(0)])));
    const a = await runHttpMain(['compass', 'category-price-bands', ...GIVEN, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(a.code, 0, a.err);
    assert.equal(dataCalls(ok).length, 1);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE, '/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution'], 'the configuration first');
    const url = new URL(dataCalls(ok)[0].url);
    assert.equal(url.origin + url.pathname, 'https://compass.jinritemai.com/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution');
    assert.deepEqual(Object.fromEntries(url.searchParams), { sort_field: 'cate_pay_amt', is_asc: 'false', page_no: '1', page_size: '5', industry_id: INDUSTRY, category_id: CATEGORY, price_band_type: '1', ...WINDOW, activity_id: '' });
    const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const b = await runHttpMain(['compass', 'category-price-bands', ...GIVEN, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: cmds, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(empty).length, 1, 'no retry');
});

// ---- category-price-products -----------------------------------------------------------------------------------------------------

function productRow(i, { addable = true } = {}) {
    const k = i + 1;
    return {
        cell_info: {
            ...textC('rank_no', String(k)),
            product_info: groupC({ product_id: id19('6000000000000000001', i), product_image: 'https://example.invalid/p.png', product_name: `测试商品${k}` }),
            ...rangeC('cate_pay_amt', 3, 5000 * k, 9000 * k),
            add_competition_info: groupC({ is_addable: addable ? 'true' : 'false', not_addable_reason: addable ? '' : '测试：目标商品已下架' }),
        },
    };
}
const productsAnswer = (rows) => ({
    st: 0, msg: '', data: rows,
    meta: [{ children: [], index_display: '排名', index_name: 'rank_no', index_tip: '', sorted: 0 }, { children: [], index_display: '商品基础信息', index_name: 'product_info', index_tip: '' },
        { children: [], index_display: '用户支付金额', index_name: 'cate_pay_amt', index_tip: '', sorted: 0 }, { children: [], index_display: '添加竞对信息', index_name: 'add_competition_info', index_tip: '' }],
});
const pe = (fn) => (a) => fn(a.data[0].cell_info);
const BAND = '40以上';

readMatrix({
    picker: CATEGORY_PICKER, pickerLabel: '罗盘价格带商品',
    command: 'category-price-products', mod: products, path: '/compass_api/shop/product/product_chance_market/category_overview_price_analysis_product', argv: [...GIVEN, '--price-band', BAND],
    expectedQuery: () => ({ ...WINDOW, activity_id: '', industry_id: INDUSTRY, category_id: CATEGORY, price_band: BAND }), expectedHeaders: APP,
    answer: () => productsAnswer([productRow(0), productRow(1, { addable: false })]), noData: true, rawBreak: (a) => { delete a.data; },
    emptyAnswer: () => productsAnswer([]), expectEmpty: (r) => { assert.equal(r.count, 0); assert.deepEqual(r.rows, []); },
    extraUsage: [['--price-band', ''], ['--price-band', 'a,b'], ['--category-id', '1,2,3'], ['--category-id', 'a,b'], ['--industry-id', 'x']],
    expectResult: (r) => {
        assert.deepEqual([r.category.industryId, r.category.categoryId, r.priceBand, r.count], [INDUSTRY, CATEGORY, BAND, 2]);
        assert.deepEqual(r.columns, { rank_no: '排名', product_info: '商品基础信息', cate_pay_amt: '用户支付金额', add_competition_info: '添加竞对信息' });
        assert.deepEqual(r.rows[0], {
            rank: 1, product: { productId: '6000000000000000001', name: '测试商品1' }, payAmount: { unit: 'fen', unitCode: 3, lower: 5000, upper: 9000, changeRatio: null },
            addable: { isAddable: true, reason: null },
        });
        assert.deepEqual(r.rows[1].addable, { isAddable: false, reason: '测试：目标商品已下架' });
        assert.deepEqual([r.rows[1].rank, r.rows[1].product.productId, r.rows[1].payAmount.lower], [2, '6000000000000000002', 10000]);
        assert.equal(JSON.stringify(r).includes('example.invalid'), false, 'the image is not in the default projection');
    },
    breakers: {
        'data empty objects': (a) => { a.data = [{}]; }, 'a row that is null': (a) => { a.data[0] = null; }, 'a row without cell_info': (a) => { delete a.data[0].cell_info; },
        'meta missing': (a) => { delete a.meta; }, 'meta in another order': (a) => { a.meta.reverse(); }, 'meta missing a column': (a) => { a.meta.pop(); }, 'meta naming another column': (a) => { a.meta[3].index_name = 'other'; },
        'a rank missing': pe((c) => { delete c.rank_no; }), 'a rank not a number': pe((c) => { Object.assign(c, textC('rank_no', 'x')); }), 'a rank out of order': pe((c) => { Object.assign(c, textC('rank_no', '2')); }),
        'product_info missing': pe((c) => { delete c.product_info; }), 'a product id missing': pe((c) => { delete c.product_info.product_id_value; }), 'a product id not digits': pe((c) => { c.product_info = groupC({ product_id: 'abc', product_image: 'x', product_name: 'y' }); }),
        'a product id of the wrong cell type': pe((c) => { c.product_info.product_id_value.value = { unit: 5, value: 1 }; }), 'a product name missing': pe((c) => { delete c.product_info.product_name_value; }), 'a product image missing': pe((c) => { delete c.product_info.product_image_value; }),
        'the same product twice': (a) => { a.data[1].cell_info.product_info = JSON.parse(JSON.stringify(a.data[0].cell_info.product_info)); },
        'the pay range missing': pe((c) => { delete c.cate_pay_amt; }), 'the pay range in the unit count': pe((c) => { const e = c.cate_pay_amt.cate_pay_amt_index_values.index_values.extra_value; e.lower_range.unit = 5; e.upper_range.unit = 5; }),
        'the pay range reversed': pe((c) => { const e = c.cate_pay_amt.cate_pay_amt_index_values.index_values.extra_value; e.lower_range.value = 99999999; }),
        'add_competition_info missing': pe((c) => { delete c.add_competition_info; }), 'is_addable missing': pe((c) => { delete c.add_competition_info.is_addable_value; }), 'is_addable "yes"': pe((c) => { c.add_competition_info.is_addable_value.value.value_str = 'yes'; }),
        'is_addable "True"': pe((c) => { c.add_competition_info.is_addable_value.value.value_str = 'True'; }), 'is_addable empty': pe((c) => { c.add_competition_info.is_addable_value.value.value_str = ''; }), 'the reason missing': pe((c) => { delete c.add_competition_info.not_addable_reason_value; }),
    },
});

test('category-price-products: --price-band goes into the request as the platform names it; the category and the band are required; a band of another shape is a usage error', async () => {
    assert.equal(priceBandOption('23-40'), '23-40');
    assert.equal(priceBandOption('40以上'), '40以上');
    for (const bad of [undefined, '', ' 40以上', '40以上 ', 'a,b', 'a&b', 'a=b', 'a#b', 'a?b', 'x'.repeat(31), '40\n以上', '\u0000']) assert.throws(() => priceBandOption(bad), /--price-band/, JSON.stringify(bad));
    const c = requiredCategory({ 'industry-id': INDUSTRY, 'category-id': CATEGORY });
    assert.deepEqual(c, { industryId: INDUSTRY, categoryId: CATEGORY, source: 'given' });
    assert.throws(() => requiredCategory({}), /--industry-id and --category-id are required/);
    const fake = fakeTransport((req) => productsAnswer([productRow(0)]));
    const r = await run(['compass', 'category-price-products', ...GIVEN, '--price-band', '23-40'], fake, { compass: { 'category-price-products': products } });
    assert.equal(r.code, 0, r.err);
    assert.equal(query(fake.sent[0]).price_band, '23-40');
    for (const argv of [[...GIVEN], ['--price-band', BAND], ['--industry-id', INDUSTRY, '--price-band', BAND], [...GIVEN, '--price-band', 'a,b'], [...GIVEN, '--price-band', '']]) {
        const f = fakeTransport(() => { throw new Error('nothing may be sent'); });
        const u = await run(['compass', 'category-price-products', ...argv], f, { compass: { 'category-price-products': products } });
        assert.equal(u.code, 2, argv.join(' '));
        assert.equal(f.box.made, 0);
    }
});

test('category-price-products: the is_addable gate is read as itself — true and false, with the platform\'s words; a band of fewer than 15 products is fine; the fixture tells its fields apart', async () => {
    const rows = [productRow(0), productRow(1, { addable: false }), productRow(2)];
    const r = await run(['compass', 'category-price-products', ...GIVEN, '--price-band', BAND], fakeTransport(() => productsAnswer(rows)), { compass: { 'category-price-products': products } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.addable.isAddable), [true, false, true]);
    assert.equal(r.json().count, 3);
    const ids = rows.map((x) => x.cell_info.product_info.product_id_value.value.value_str);
    assert.equal(new Set(ids).size, 3);
    const lows = rows.map((x) => x.cell_info.cate_pay_amt.cate_pay_amt_index_values.index_values.extra_value.lower_range.value);
    assert.equal(new Set(lows).size, 3);
});

test('the two category helps are read commands\' — they name the page\'s request, the window, the ranges and what was not verified', () => {
    for (const [name, mod] of [['category-price-bands', bands], ['category-price-products', products]]) {
        const h = mod.help;
        assert.match(h.split('\n')[0], new RegExp(`^dy compass ${name} — .* \\(read only\\)$`), name);
        assert.match(h, /近7天/, name);
        assert.match(h, /RANGE/, name);
        assert.match(h, /Not verified/, name);
        assert.match(h, /--industry-id <n>/, name);
        assert.match(h, /--transport <t>/, name);
        assert.equal(Object.hasOwn(mod.options, 'execute'), false, name);
    }
    assert.match(bands.help, /--page-size <n>/);
    assert.equal((bands.help.match(/--raw/g) ?? []).length, 1, 'the --raw line is listed once');
    assert.match(products.help, /defaultSelectedPriceBand/);
    assert.match(products.help, /加入竞对/);
});

// ---- both commands read their page's date picker first -----------------------------------------------------------------------------------
// The 类目概览 page (/shop/chance/category-overview) asks GET data_range_v2 once, with data_type shop_market_category_overview and that path (capture category.json, 2026-09-28: record 75, before the price-band requests at
// 99 and 101 and the product request at 102). The page's code (shop_market/static/js/async/shop_category_mining.3e7d4002.js) says the same: the picker is made with bizType shop_market_category_overview (@48471, @105284),
// its onChange writes the store's date_value (@105999 / @106097), and both the price-band request (@36121) and the product request (@37516) are asked with that date_value spread in. At 03:18 on 2026-10-10
// category-price-bands (with a category from rank-categories) answered st 100008 「日期校验失败」; category-price-products was not run (it needs a band from category-price-bands).

const BANDS_PATH = '/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution';
const PRODUCTS_PATH = '/compass_api/shop/product/product_chance_market/category_overview_price_analysis_product';
/** The first request of each command before it read the configuration, with the test clock, --industry-id 9 --category-id 2000000011,2000000021 (and --price-band 40以上) (captured from the parent commit): the usual case must still send exactly this. */
const CATEGORY_BEFORE = {
    'category-price-bands': 'https://compass.jinritemai.com/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution?sort_field=cate_pay_amt&is_asc=false&page_no=1&page_size=5&industry_id=9&category_id=2000000011%2C2000000021&price_band_type=1&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=',
    'category-price-products': 'https://compass.jinritemai.com/compass_api/shop/product/product_chance_market/category_overview_price_analysis_product?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&industry_id=9&category_id=2000000011%2C2000000021&price_band=40%E4%BB%A5%E4%B8%8A',
};
const CATEGORY_COMMANDS = {
    'category-price-bands': { mod: bands, label: '罗盘类目价格带', path: BANDS_PATH, argv: GIVEN, ok: () => bandsAnswer([bandRow(0), bandRow(1)]) },
    'category-price-products': { mod: products, label: '罗盘价格带商品', path: PRODUCTS_PATH, argv: [...GIVEN, '--price-band', BAND], ok: () => productsAnswer([productRow(0), productRow(1)]) },
};

for (const [name, c] of Object.entries(CATEGORY_COMMANDS)) {
    const go = (argv, fake) => run(['compass', name, ...argv], fake, { compass: { [name]: c.mod } });

    test(`${name}: the first request is the page's date configuration (shop_market_category_overview, /shop/chance/category-overview); the data request is second - a last day with data two days before today, the request does not carry yesterday, the note is exact`, async () => {
        const fake = fakeTransport(c.ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go(c.argv, fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.path], 'the configuration alone first, then the data request');
        assertConfigRequest(fake.order[0], CATEGORY_PICKER);
        assert.deepEqual(c.mod.PICKER, CATEGORY_PICKER);
        assert.deepEqual([query(fake.sent[0]).date_type, query(fake.sent[0]).begin_date, query(fake.sent[0]).end_date], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00']);
        assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
        assert.equal(r.err, `[WINDOW_NOT_YESTERDAY] ${c.label}: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
    });

    test(`${name}: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read (the app's two headers included), and the run is silent`, async () => {
        const fake = fakeTransport(c.ok);
        const r = await go(c.argv, fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.path]);
        assert.equal(fake.sent[0].url, CATEGORY_BEFORE[name]);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
        assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
        assert.equal(r.err, '');
        const bare = fakeTransport(c.ok, { config: pickerConfig({ without: [21] }) });
        const b = await go(c.argv, bare);
        assert.equal(bare.sent[0].url, CATEGORY_BEFORE[name], 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
        assert.equal(b.json().window.from, 'max_date − 6 days');
    });

    test(`${name}: a configuration that cannot be read ends the run with its own error before the data request - nothing falls back to yesterday, nothing is sent twice; a usage error reads not even the configuration`, async () => {
        for (const [what, cf] of Object.entries(configFailures(c.label, { otherShape: c.ok() }))) {
            const fake = fakeTransport(() => { throw new Error('must not send'); }, { config: cf.config, status: cf.status ?? 200 });
            const r = await go(c.argv, fake);
            assert.equal(r.code, cf.code, `${what}: ${r.err}`);
            assert.match(r.err, cf.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
            assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
            assert.equal(fake.sent.length, 0, what);
        }
        const none = fakeTransport(() => { throw new Error('nothing may be sent'); });
        assert.equal((await go([], none)).code, 2);
        assert.deepEqual([none.order.length, none.box.made], [0, 0]);
    });

    test(`${name}: --raw changes nothing about the window; the configuration is read once and the note is one`, async () => {
        const fake = fakeTransport(c.ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([...c.argv, '--raw'], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.path]);
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.err.split('\n').filter(Boolean).length, 1);
    });

    test(`${name}: help says where the window comes from - the picker, the live refusal, the note, a configuration that cannot be read - and what was not seen`, () => {
        const h = c.mod.help;
        assert.match(h, /data_type\s+shop_market_category_overview,\s+path\s+\/shop\/chance\/category-overview/, 'the picker\'s data_type and path');
        assert.match(h, /data_range_map|min_date/);
        if (name === 'category-price-bands') assert.match(h, /found\s+live\s+at\s+03:18\s+on\s+2026-10-10/i, 'seen at 03:18 with a category: the sweep of 02:38 could not run it');
        else assert.match(h, /was\s+not\s+run\s+at\s+night/, 'the old category-price-products (the clock\'s window) was not run at night: its own refusal is not seen');
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
        assert.match(h, /latestDate/);
        assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
        assert.match(h, /compass date-windows --biz shop_market_category_overview --path \/shop\/chance\/category-overview/);
        assert.match(h, /Not verified: .*other\s+days\s+than\s+th(at|ose)\s+runs?/s);
    });
}

test('category-price-bands: several pages read the configuration once, then page 1 and the rest - every page with the same window, one note', async () => {
    const pool = [0, 1, 2, 3, 4].map(bandRow);
    const fake = fakeTransport((req) => {
        const p = Number(query(req).page_no);
        const size = Number(query(req).page_size);
        return bandsAnswer(pool.slice((p - 1) * size, p * size), p, size);
    }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await goB([...GIVEN, '--page-size', '2', '--max-pages', '9'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, BANDS_PATH, BANDS_PATH, BANDS_PATH]);
    assert.deepEqual(fake.sent.map((x) => [query(x).page_no, query(x).begin_date, query(x).end_date]), [
        ['1', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['2', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['3', '2026/09/21 00:00:00', '2026/09/27 00:00:00'],
    ]);
    assert.deepEqual([r.json().returned, r.json().complete], [5, true]);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
});

test('category-price-bands and category-price-products over HTTP: the configuration is read first through fetch in the picker\'s form, then the data request with its window; a wall on the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    for (const [name, c] of Object.entries(CATEGORY_COMMANDS)) {
        const extra = { commands: { compass: { [name]: c.mod } }, now: () => Date.parse('2026-09-29T10:00:00+08:00') };
        const early = fakeFetch(withPickerFetch(c.ok, () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttpMain(['compass', name, ...c.argv, '--transport', 'http', '--session-file', file], { fetch: early, extra });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.deepEqual(early.calls.map((x) => new URL(x.url).pathname), [RANGE, c.path], name);
        const [first, second] = early.calls;
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_market_category_overview'], ['path', '/shop/chance/category-overview']], name);
        assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00', name);
        assert.equal(r.json().window.endsYesterday, false, name);
        assert.equal(r.json().transport.platformRequests, 2, `${name}: the configuration read is one request more than the data request alone`);
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttpMain(['compass', name, ...c.argv, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, `${name}: a wall on the configuration: nothing is asked after it, nothing is retried`);
    }
});
