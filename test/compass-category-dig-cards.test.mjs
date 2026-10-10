import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as dig from '../src/commands/compass/category-dig-cards.mjs';
import { COLUMNS, digCardsOf, requiredIds } from '../src/commands/compass/category-dig-cards.mjs';
import { damaged, fakeTransport as baseFakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, NOW, RANGE, assertConfigRequest, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';

// 罗盘 商机 › 商品机会 (category-dig-cards). Every id, name and number is made up; the shapes are the ones the 2026-09-28 capture of dig_cate_cards (3 rows, 10 products each, one absent tag) showed.
// The clock is the harness's (2026-09-29 10:00 Beijing): the 近7天 window is 2026-09-22 … 2026-09-28.

// The command reads its page's date picker first (picker-window.mjs): the stand-in answers the configuration (compass-picker-fixtures.mjs; the last day with data is yesterday of the harness's clock unless a
// test says otherwise), `fake.sent` keeps the command's own request and `fake.order` lists every request.
const fakeTransport = (handler, picker = true) => baseFakeTransport(handler, { picker });
const PATH = '/compass_api/shop/product/product_chance_market/dig_cate_cards';
const T = 'data.module_data.core_data_0.compass_general_table_value';
const INDUSTRY = '9';
const FIRST = '2000000011';
const GIVEN = ['--industry-id', INDUSTRY, '--first-cate-id', FIRST];
const WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };
const cmds = { compass: { 'category-dig-cards': dig } };
const go = (argv, fake) => run(['compass', 'category-dig-cards', ...argv], fake, cmds);
const id19 = (base, i) => String(BigInt(base) + BigInt(i));

const metricCell = (iv) => ({ cell_type: 2, index_values: iv });
const figure = (unit, value) => metricCell({ value: { unit, value } });
const tagCell = (s) => metricCell(s === null ? {} : { value: { unit: 1, value_str: s } });
const product = (row, k) => ({
    detail_h5_url: `https://example.invalid/d/${row}/${k}`, product_id: id19('3000000000000000001', row * 10 + k), product_image: `https://example.invalid/i/${row}/${k}.png`,
    product_name: `测试商品${row}-${k}`, qr_code: `https://example.invalid/q/${row}/${k}`, sale_price: 1990 + row * 1000 + k * 10,
});
const row = (i, { products = 3 } = {}) => ({
    cell_info: {
        cate_info: { category: { category_id: 2000000101 + i, category_name: `测试类目${i + 1}` }, cell_type: 57 },
        rank: figure(5, i + 1),
        pay_amt: metricCell({ extra_value: { lower: { unit: 3, value: 5000000 * (i + 1) }, upper: { unit: 3, value: 7500000 * (i + 1) } }, value: { unit: 6 } }),
        pay_amt_incr_rate: figure(4, 0.11 + i / 100),
        demand_supply_rate: figure(5, 11.5 + i),
        pay_amt_tag: tagCell(`测试成交标签${i + 1}`),
        pay_amt_incr_rate_tag: tagCell(`测试增速标签${i + 1}`),
        demand_supply_rate_tag: tagCell(i === 2 ? null : `测试竞争标签${i + 1}`),
        top_product_list: { cell_type: 70, product_list: Array.from({ length: products }, (_, k) => product(i, k)) },
    },
});
const LABELS = { cate_info: '类目', rank: '排名', pay_amt: '成交金额', pay_amt_incr_rate: '成交增速', demand_supply_rate: '需求供给比', pay_amt_tag: '成交标签', pay_amt_incr_rate_tag: '增速标签', demand_supply_rate_tag: '竞争标签', top_product_list: '商品' };
const answer = (rows = [row(0), row(1), row(2)]) => ({
    st: 0, msg: '',
    data: {
        module_data: {
            core_data_0: {
                compass_general_table_value: {
                    basic_meta: COLUMNS.map((c) => ({ index_display: `测试${LABELS[c]}`, index_name: c, index_tip: c === 'demand_supply_rate' ? '测试需求供给比定义' : '', ...(c === 'cate_info' ? { children: { children: [{ index_name: 'cate_id' }, { index_name: 'cate_name' }] } } : {}) })),
                    data: rows, meta: [],
                },
                data_type: 600,
            },
        },
    },
});
const cellsOf = (a, i) => a.data.module_data.core_data_0.compass_general_table_value.data[i].cell_info;
const tableOf = (a) => a.data.module_data.core_data_0.compass_general_table_value;
const edit = (i, fn) => (a) => fn(cellsOf(a, i));

test('category-dig-cards: the nine columns are pinned here by hand — not taken from the module — so a changed table cannot follow the fixture', () => {
    assert.deepEqual([...COLUMNS], ['cate_info', 'rank', 'pay_amt', 'pay_amt_incr_rate', 'demand_supply_rate', 'pay_amt_tag', 'pay_amt_incr_rate_tag', 'demand_supply_rate_tag', 'top_product_list']);
});

readMatrix({
    picker: { biz: 'product_chance_market_cate_dig', path: '/shop/chance/product-chance' }, pickerLabel: '罗盘挖掘类目卡片',
    command: 'category-dig-cards', mod: dig, path: PATH, argv: GIVEN,
    expectedQuery: () => ({ ...WINDOW, activity_id: '', industry_id: INDUSTRY, first_cate_id: FIRST, content_type: '1' }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (j) => {
        assert.deepEqual(j.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
        assert.equal(j.industryId, INDUSTRY);
        assert.equal(j.firstCateId, FIRST);
        assert.equal(j.count, 3);
        assert.deepEqual(Object.keys(j.columns), COLUMNS);
        assert.deepEqual(j.columns.demand_supply_rate, { label: '测试需求供给比', definition: '测试需求供给比定义' });
        assert.deepEqual(j.columns.rank, { label: '测试排名', definition: null });
        assert.deepEqual(j.rows[0], {
            rank: 1, category: { categoryId: '2000000101', name: '测试类目1' },
            payAmount: { unit: 'fen', unitCode: 3, lower: 5000000, upper: 7500000 }, payAmountTag: '测试成交标签1',
            growth: { ratio: 0.11, tag: '测试增速标签1' }, demandSupply: { value: 11.5, tag: '测试竞争标签1' },
            topProducts: [{ productId: '3000000000000000001', name: '测试商品0-0', salePrice: 1990 }, { productId: '3000000000000000002', name: '测试商品0-1', salePrice: 2000 }, { productId: '3000000000000000003', name: '测试商品0-2', salePrice: 2010 }],
        });
        assert.deepEqual([j.rows[1].rank, j.rows[1].category.categoryId, j.rows[2].rank, j.rows[2].category.name], [2, '2000000102', 3, '测试类目3']);
        assert.equal(j.rows[2].demandSupply.tag, null, 'the empty "no tag" object is null');
        assert.equal(j.rows[2].demandSupply.value, 13.5);
        assert.equal(j.rows[1].payAmount.upper, 15000000, 'every row has its own range');
        const ids = j.rows.flatMap((r) => r.topProducts.map((p) => p.productId));
        assert.equal(new Set(ids).size, ids.length, 'every product of the fixture has its own id');
        assert.deepEqual(Object.keys(j.rows[0].topProducts[0]), ['productId', 'name', 'salePrice'], 'images, links and QR codes are left out');
    },
    emptyAnswer: () => answer([]),
    expectEmpty: (j) => { assert.equal(j.count, 0); assert.deepEqual(j.rows, []); assert.deepEqual(Object.keys(j.columns), COLUMNS); },
    extraUsage: [
        ['--industry-id', 'x', '--first-cate-id', FIRST], ['--industry-id', INDUSTRY, '--first-cate-id', 'x'], ['--industry-id', '0', '--first-cate-id', FIRST],
        ['--industry-id', INDUSTRY, '--first-cate-id', '01'], ['--industry-id', INDUSTRY, '--first-cate-id', '1,2'], ['--industry-id', INDUSTRY, '--first-cate-id', ''], ['--industry-id', INDUSTRY, '--first-cate-id', '9'.repeat(20)],
        ['--category-id', '1,2'], ['--content-type', '1'],
    ],
    rawBreak: (a) => { delete tableOf(a).basic_meta; },
    breakers: {
        'module_data missing': (a) => { delete a.data.module_data; }, 'the module missing': (a) => { delete a.data.module_data.core_data_0; }, 'the module another name': (a) => { a.data.module_data.core_data_1 = a.data.module_data.core_data_0; delete a.data.module_data.core_data_0; },
        'the table missing': (a) => { delete a.data.module_data.core_data_0.compass_general_table_value; }, 'the rows missing': (a) => { delete tableOf(a).data; }, 'the rows an object': (a) => { tableOf(a).data = {}; }, 'the rows null': (a) => { tableOf(a).data = null; },
        'basic_meta missing': (a) => { delete tableOf(a).basic_meta; }, 'basic_meta an object': (a) => { tableOf(a).basic_meta = {}; }, 'basic_meta short': (a) => { tableOf(a).basic_meta.pop(); }, 'basic_meta in another order': (a) => { tableOf(a).basic_meta.reverse(); },
        'basic_meta naming another column': (a) => { tableOf(a).basic_meta[4].index_name = 'other'; }, 'basic_meta with a column twice': (a) => { tableOf(a).basic_meta[1].index_name = 'cate_info'; }, 'basic_meta entry without a name': (a) => { delete tableOf(a).basic_meta[2].index_name; },
        'meta missing': (a) => { delete tableOf(a).meta; }, 'meta text': (a) => { tableOf(a).meta = 'x'; },
        'a row that is null': (a) => { tableOf(a).data[1] = null; }, 'a row without cell_info': (a) => { delete tableOf(a).data[1].cell_info; }, 'a row that is a list': (a) => { tableOf(a).data[1] = []; },
        ...Object.fromEntries(COLUMNS.map((c) => [`the cell ${c} missing`, edit(1, (x) => { delete x[c]; })])),
        ...Object.fromEntries(COLUMNS.map((c) => [`the cell ${c} null`, edit(1, (x) => { x[c] = null; })])),
        'rank in unit 4': edit(1, (x) => { x.rank.index_values.value.unit = 4; }), 'rank as text': edit(1, (x) => { x.rank.index_values.value.value = '2'; }), 'rank missing its number': edit(1, (x) => { delete x.rank.index_values.value.value; }),
        'rank without index_values': edit(1, (x) => { delete x.rank.index_values; }), 'rank of cell_type 1': edit(1, (x) => { x.rank.cell_type = 1; }), 'a rank that is not whole': edit(1, (x) => { x.rank.index_values.value.value = 2.5; }),
        'ranks that skip': edit(1, (x) => { x.rank.index_values.value.value = 3; }), 'ranks that repeat': edit(2, (x) => { x.rank.index_values.value.value = 2; }), 'ranks starting at 0': edit(0, (x) => { x.rank.index_values.value.value = 0; }),
        'cate_info of another cell_type': edit(1, (x) => { x.cate_info.cell_type = 2; }), 'cate_info without category': edit(1, (x) => { delete x.cate_info.category; }), 'cate_info category a list': edit(1, (x) => { x.cate_info.category = []; }),
        'category id missing': edit(1, (x) => { delete x.cate_info.category.category_id; }), 'category id not digits': edit(1, (x) => { x.cate_info.category.category_id = 'abc'; }), 'category id zero': edit(1, (x) => { x.cate_info.category.category_id = 0; }),
        'category id too large to be exact': edit(1, (x) => { x.cate_info.category.category_id = 9007199254740993; }), 'category id fractional': edit(1, (x) => { x.cate_info.category.category_id = 1.5; }),
        'category name missing': edit(1, (x) => { delete x.cate_info.category.category_name; }), 'category name a number': edit(1, (x) => { x.cate_info.category.category_name = 5; }),
        'the same category twice': edit(1, (x) => { x.cate_info.category.category_id = 2000000101; }), 'the same category as a text id twice': edit(1, (x) => { x.cate_info.category.category_id = '2000000101'; }),
        'pay_amt without extra_value': edit(1, (x) => { delete x.pay_amt.index_values.extra_value; }), 'pay_amt without its lower bound': edit(1, (x) => { delete x.pay_amt.index_values.extra_value.lower; }), 'pay_amt without its upper bound': edit(1, (x) => { delete x.pay_amt.index_values.extra_value.upper; }),
        'pay_amt lower in unit 5': edit(1, (x) => { x.pay_amt.index_values.extra_value.lower.unit = 5; }), 'pay_amt upper in unit 4': edit(1, (x) => { x.pay_amt.index_values.extra_value.upper.unit = 4; }),
        'pay_amt lower as text': edit(1, (x) => { x.pay_amt.index_values.extra_value.lower.value = '5'; }), 'pay_amt upper missing its number': edit(1, (x) => { delete x.pay_amt.index_values.extra_value.upper.value; }),
        'pay_amt lower above upper': edit(1, (x) => { x.pay_amt.index_values.extra_value.lower.value = 99000000; }), 'pay_amt with a point value': edit(1, (x) => { x.pay_amt.index_values.value = { unit: 3, value: 6000000 }; }),
        'pay_amt without value': edit(1, (x) => { delete x.pay_amt.index_values.value; }), 'pay_amt of cell_type 1': edit(1, (x) => { x.pay_amt.cell_type = 1; }),
        'growth in unit 3': edit(1, (x) => { x.pay_amt_incr_rate.index_values.value.unit = 3; }), 'growth as text': edit(1, (x) => { x.pay_amt_incr_rate.index_values.value.value = '0.1'; }), 'growth missing its number': edit(1, (x) => { delete x.pay_amt_incr_rate.index_values.value.value; }),
        'growth without value': edit(1, (x) => { delete x.pay_amt_incr_rate.index_values.value; }), 'growth infinite': edit(1, (x) => { x.pay_amt_incr_rate.index_values.value.value = null; }),
        'demand-supply in unit 4': edit(1, (x) => { x.demand_supply_rate.index_values.value.unit = 4; }), 'demand-supply as text': edit(1, (x) => { x.demand_supply_rate.index_values.value.value = '1'; }), 'demand-supply without value': edit(1, (x) => { delete x.demand_supply_rate.index_values.value; }),
        'a tag in unit 5': edit(1, (x) => { x.pay_amt_tag.index_values.value = { unit: 5, value: 3 }; }), 'a tag with value_str a number': edit(1, (x) => { x.pay_amt_tag.index_values.value.value_str = 3; }), 'a tag without value_str': edit(1, (x) => { delete x.pay_amt_tag.index_values.value.value_str; }),
        'a tag with another key and no value': edit(1, (x) => { x.pay_amt_tag.index_values = { extra_value: {} }; }), 'a tag that is not a metric cell': edit(1, (x) => { x.pay_amt_tag.cell_type = 1; }), 'a tag without index_values': edit(1, (x) => { delete x.pay_amt_incr_rate_tag.index_values; }),
        'a tag value that is a list': edit(1, (x) => { x.demand_supply_rate_tag.index_values.value = []; }),
        'top_product_list of another cell_type': edit(1, (x) => { x.top_product_list.cell_type = 2; }), 'product_list missing': edit(1, (x) => { delete x.top_product_list.product_list; }), 'product_list an object': edit(1, (x) => { x.top_product_list.product_list = {}; }),
        'a product that is null': edit(1, (x) => { x.top_product_list.product_list[1] = null; }), 'a product without id': edit(1, (x) => { delete x.top_product_list.product_list[1].product_id; }), 'a product id not digits': edit(1, (x) => { x.top_product_list.product_list[1].product_id = 'p1'; }),
        'a product id too large': edit(1, (x) => { x.top_product_list.product_list[1].product_id = 9007199254740993; }), 'a product without a name': edit(1, (x) => { delete x.top_product_list.product_list[1].product_name; }),
        'a product without a price': edit(1, (x) => { delete x.top_product_list.product_list[1].sale_price; }), 'a product price as text': edit(1, (x) => { x.top_product_list.product_list[1].sale_price = '1990'; }),
        'a product twice in one row': edit(1, (x) => { x.top_product_list.product_list[1].product_id = x.top_product_list.product_list[0].product_id; }),
    },
});

test('category-dig-cards: what the page may send without breaking the read — no tag, an empty tag text, a fall in payments, no products, a price of 0, digit-text ids, one card, unknown extra cells', async () => {
    const a = answer([row(0), row(1), row(2)]);
    cellsOf(a, 0).pay_amt_tag = tagCell(null);
    cellsOf(a, 0).pay_amt_incr_rate_tag = metricCell({ value: { unit: 1, value_str: '' } });
    cellsOf(a, 1).pay_amt_incr_rate.index_values.value.value = -0.25;
    cellsOf(a, 1).top_product_list.product_list = [];
    cellsOf(a, 2).top_product_list.product_list[0].sale_price = 0;
    cellsOf(a, 2).cate_info.category.category_id = '2000000999';
    cellsOf(a, 2).top_product_list.product_list[1].product_id = '3000000000000000777';
    cellsOf(a, 2).new_cell = { cell_type: 1 };
    const r = await go(GIVEN, fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual([j.rows[0].payAmountTag, j.rows[0].growth.tag], [null, null]);
    assert.equal(j.rows[1].growth.ratio, -0.25);
    assert.deepEqual(j.rows[1].topProducts, []);
    assert.equal(j.rows[2].topProducts[0].salePrice, 0, 'a real 0 stays 0');
    assert.equal(j.rows[2].category.categoryId, '2000000999');
    assert.equal(j.rows[2].topProducts[1].productId, '3000000000000000777');
    const one = await go(GIVEN, fakeTransport(() => answer([row(0)])));
    assert.equal(one.code, 0, one.err);
    assert.equal(one.json().count, 1);
});

test('category-dig-cards: a missing id is a usage error before anything is made — one id alone, none at all', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [[], ['--industry-id', INDUSTRY], ['--first-cate-id', FIRST], ['--raw'], ['--limit', '1']]) {
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    const r = await go(['--industry-id', INDUSTRY], fake);
    assert.match(r.err, /--industry-id and --first-cate-id are required/);
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0, 'no transport is opened for a usage error');
});

test('category-dig-cards: requiredIds — both ids, digits without a leading zero, nothing else; the flag names in the message', () => {
    assert.deepEqual(requiredIds({ 'industry-id': '4', 'first-cate-id': '2000000011' }), { industryId: '4', firstCateId: '2000000011' });
    assert.deepEqual(requiredIds({ 'industry-id': '9'.repeat(19), 'first-cate-id': '1' }), { industryId: '9'.repeat(19), firstCateId: '1' });
    assert.throws(() => requiredIds({}), /--industry-id and --first-cate-id are required/);
    assert.throws(() => requiredIds({ 'industry-id': '4' }), /--industry-id and --first-cate-id are required/);
    assert.throws(() => requiredIds({ 'first-cate-id': '4' }), /--industry-id and --first-cate-id are required/);
    assert.throws(() => requiredIds({ 'industry-id': 'a', 'first-cate-id': '4' }), /--industry-id must be digits/);
    assert.throws(() => requiredIds({ 'industry-id': '4', 'first-cate-id': '04' }), /--first-cate-id must be digits/);
    assert.throws(() => requiredIds({ 'industry-id': '4', 'first-cate-id': true }), /--first-cate-id must be digits/);
    assert.throws(() => requiredIds({ 'industry-id': '4', 'first-cate-id': '9'.repeat(20) }), /--first-cate-id must be digits/);
});

test('category-dig-cards: every run closes what it opens; the ids asked for are the ids sent (not defaults) and echoed', async () => {
    const fake = fakeTransport(() => answer());
    const r = await go(['--industry-id', '4', '--first-cate-id', '7000000001'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([fake.box.made, fake.box.closed], [1, 1]);
    assert.equal(query(fake.sent[0]).industry_id, '4');
    assert.equal(query(fake.sent[0]).first_cate_id, '7000000001');
    assert.equal(query(fake.sent[0]).content_type, '1');
    assert.deepEqual([r.json().industryId, r.json().firstCateId], ['4', '7000000001']);
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
    const bad = fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' }));
    await go(GIVEN, bad);
    assert.deepEqual([bad.box.made, bad.box.closed], [1, 1], 'also when the platform refuses');
    const broken = fakeTransport(() => damaged(answer(), (a) => { delete tableOf(a).data; }));
    await go(GIVEN, broken);
    assert.deepEqual([broken.box.made, broken.box.closed], [1, 1], 'also when the answer is a changed one');
});

test('category-dig-cards: digCardsOf is strict on its own — the exported reader refuses what the command refuses', () => {
    assert.equal(digCardsOf(answer()).count, 3);
    assert.throws(() => digCardsOf({ st: 0, data: {} }), /SCHEMA_MISMATCH|module_data/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { tableOf(a).data[1].cell_info.rank.index_values.value.value = 5; })), /ranks must run 1, 2, 3/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { cellsOf(a, 1).cate_info.category.category_id = 2000000101; })), /listed twice/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { tableOf(a).basic_meta.reverse(); })), /does not name cate_info, rank/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { cellsOf(a, 0).pay_amt.index_values.value = { unit: 3, value: 1 }; })), /carries a point value/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { cellsOf(a, 0).pay_amt.index_values.extra_value.lower.value = 9e9; })), /lower bound is above the upper/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { cellsOf(a, 0).pay_amt_tag.index_values = { extra_value: {} }; })), /not the empty "no tag" object/);
    assert.throws(() => digCardsOf(damaged(answer(), (a) => { cellsOf(a, 0).top_product_list.product_list[1].product_id = cellsOf(a, 0).top_product_list.product_list[0].product_id; })), /listed twice in one row/);
});

// ---- the command reads its page's date picker first ---------------------------------------------------------------------------------------
// The 商品机会 page (/shop/chance/product-chance) asks GET data_range_v2 once, with data_type product_chance_market_cate_dig and that path (capture product-chance.json, 2026-09-28: record 73, before dig_cate_list at 93 and
// dig_cate_cards at 98). The page's code (shop_market/static/js/async/6808.6283e986.js) says why that one: the page's picker is made with bizType product_chance_market_cate_dig when the tab is 潜力类目挖掘 -
// the default (useState(G.POTENTIAL_CATE_DIG), @3229) - and product_chance_market_cate_insight on the other tab (@168955); its onChange writes the shared date value (@170686) that the 潜力类目挖掘 content spreads into the
// dig_cate_cards request (@143731, @129432). At 02:38 on 2026-10-10 this command could not be run without ids, so its own refusal is from a later run (03:18, with ids from rank-categories): st 100008 「日期校验失败」.

const DIG_PICKER = { biz: 'product_chance_market_cate_dig', path: '/shop/chance/product-chance' };
/** The request this command sent before it read the configuration, with the test clock and --industry-id 9 --first-cate-id 2000000011 (captured from the parent commit): the usual case must still send exactly this. */
const DIG_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/product/product_chance_market/dig_cate_cards?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&industry_id=9&first_cate_id=2000000011&content_type=1';

test('category-dig-cards: the first request is the page\'s date configuration (product_chance_market_cate_dig, /shop/chance/product-chance); the cards are asked second with the dates it gives - a last day with data two days before today, and the request does not carry yesterday', async () => {
    const fake = fakeTransport(() => answer(), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go(GIVEN, fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH], 'the configuration alone first, then the cards');
    assertConfigRequest(fake.order[0], DIG_PICKER);
    assert.deepEqual(dig.PICKER, DIG_PICKER);
    assert.deepEqual(query(fake.sent[0]), { begin_date: '2026/09/21 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '21', activity_id: '', industry_id: INDUSTRY, first_cate_id: FIRST, content_type: '1' });
    assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘挖掘类目卡片: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('category-dig-cards: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read (the app\'s two headers included), and the run is silent', async () => {
    const fake = fakeTransport(() => answer());
    const r = await go(['--industry-id', INDUSTRY, '--first-cate-id', FIRST], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH]);
    assert.equal(fake.sent[0].url, DIG_URL_BEFORE);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(r.err, '');
    const bare = fakeTransport(() => answer(), { config: pickerConfig({ without: [21] }) });
    const b = await go(GIVEN, bare);
    assert.equal(bare.sent[0].url, DIG_URL_BEFORE, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('category-dig-cards over HTTP: the configuration read is a platform request of the same transport - the calls are the configuration, then the cards, and platformRequests is 2', async () => {
    const f = fakeFetch(withPickerFetch(() => answer()));
    const r = await runHttp(['compass', 'category-dig-cards', ...GIVEN, '--transport', 'http', '--session-file', sessionAt(['compass'])], { fetch: f, extra: { commands: cmds, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, PATH]);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 2, 'one transport carried both requests, and counted both');
});

test('category-dig-cards: --raw changes nothing about the window; a missing id is still a usage error that reads not even the configuration', async () => {
    const fake = fakeTransport(() => answer(), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go([...GIVEN, '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH]);
    assert.equal(r.json().window.endsYesterday, false);
    const none = fakeTransport(() => { throw new Error('nothing may be sent'); });
    assert.equal((await go(['--industry-id', INDUSTRY], none)).code, 2);
    assert.deepEqual([none.order.length, none.box.made], [0, 0]);
});

test('category-dig-cards: help says where the window comes from - the picker, the live refusal, the note, a configuration that cannot be read - and what was not seen', () => {
    const h = dig.help;
    assert.match(h, /data_type\s+product_chance_market_cate_dig,\s+path\s+\/shop\/chance\/product-chance/, 'the picker\'s data_type and path');
    assert.match(h, /data_range_map|min_date/);
    assert.match(h, /found\s+live\s+at\s+03:18\s+on\s+2026-10-10/i, 'seen at 03:18 with ids: the sweep of 02:38 could not run it');
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /latestDate/);
    assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
    assert.match(h, /compass date-windows --biz product_chance_market_cate_dig --path \/shop\/chance\/product-chance/);
    assert.match(h, /Not verified: .*other\s+days\s+than\s+that\s+run/s);
});

test('category-dig-cards: the page-code offset of the picker\'s tab state is cited the same way in the header and in the comment of this file (3229: the enum name in the bundle), and this file has no trailing whitespace and a blank line between its tests', () => {
    const own = readFileSync(new URL(import.meta.url), 'utf8');
    const header = readFileSync(new URL('../src/commands/compass/category-dig-cards.mjs', import.meta.url), 'utf8');
    const cited = (text) => [...text.matchAll(/useState\(G\.POTENTIAL_CATE_DIG\)\S*\s+@(\d+)/g)].map((m) => m[1]);
    assert.deepEqual(cited(header), ['3229'], 'the header cites the offset of POTENTIAL_CATE_DIG in the bundle');
    assert.deepEqual(cited(own), ['3229'], 'the comment above the picker tests cites the same offset');
    assert.doesNotMatch(own, /[ \t]+$/m, 'no line of this file ends in whitespace');
    assert.doesNotMatch(own, /^\}\);\ntest\(/m, 'a test is followed by a blank line');
});
