import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as aftersalesHandling from '../src/commands/compass/aftersales-handling.mjs';
import * as aftersalesOperators from '../src/commands/compass/aftersales-operators.mjs';
import * as aftersalesProducts from '../src/commands/compass/aftersales-products.mjs';
import * as customerIntent from '../src/commands/compass/customer-intent.mjs';
import * as customerIntentDetail from '../src/commands/compass/customer-intent-detail.mjs';
import * as customerStaff from '../src/commands/compass/customer-staff.mjs';
import * as experienceRights from '../src/commands/compass/experience-rights.mjs';
import {
    cell, fakeTransport, flatAnswer, flatCell, flatHolders, flatMetricCell, flatTextCell, listMatrix, query, readMatrix, run,
} from './compass-analysis-harness.mjs';
import { LATEST_EARLY, RANGE, assertConfigRequest, pathsOf, pickerConfig } from './compass-picker-fixtures.mjs';
import { windowCaseTests } from './compass-window-cases.mjs';
import { NOW } from './compass-analysis-harness.mjs';
import { dataCalls, withPickerFetch } from './compass-picker-fixtures.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// The 罗盘 体验 detail commands (CP-12: after-sales, customer service, experience rights) against a stand-in platform. Every id, name and number
// here is made up; the shapes are the ones the 2026-09-28 page captures showed. Window with the test clock: 近30天 = 2026-08-30 … 2026-09-28.

const WINDOW30 = { begin_date: '2026/08/30 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '23' };

// ---- the two cards: aftersales-handling and customer-intent --------------------------------------------------------------------------

const node = (name, { unit = 5, value, ratio, ahead, benchmark, share, extra } = {}) => ({
    [`${name}_index_values`]: { cell_type: 2, index_values: {
        value: value === undefined ? cell(6) : cell(unit, value), ...(ratio === undefined ? {} : { out_period_ratio: ratio }), ...(ahead === undefined ? {} : { ahead }),
        ...(benchmark === undefined ? {} : { benchmark }), ...(share === undefined ? {} : { value_ratio: share }), ...(extra === undefined ? {} : { extra_value: extra }),
    } },
});
const cardAnswer = (rows, names) => ({ st: 0, msg: '', data: rows, extra: { hit_grey: 'false' }, meta: names.map((n, i) => ({ index_name: n, index_display: `标签${n}`, index_tip: `说明${i}` })) });

const HANDLING = [
    'plat_agree_only_refund_aftsale_cnt', 'shop_agree_only_refund_aftsale_cnt', 'plat_agree_return_refund_aftsale_cnt', 'shop_agree_return_refund_aftsale_cnt',
    'plat_agree_before_ship_only_refund_aftsale_cnt', 'plat_agree_ship_not_sign_only_refund_aftsale_cnt', 'plat_agree_ship_and_sign_only_refund_aftsale_cnt',
    'shop_agree_before_ship_only_refund_aftsale_cnt', 'shop_agree_ship_not_sign_only_refund_aftsale_cnt', 'shop_agree_ship_and_sign_only_refund_aftsale_cnt',
];
const handlingValue = (n) => 40 + 3 * HANDLING.indexOf(n);
const handlingAnswer = () => cardAnswer(HANDLING.map((n, i) => ({ cell_info: { [n]: node(n, {
    value: handlingValue(n), ratio: i === 0 ? cell(4, 0.375) : cell(6), ahead: cell(6), benchmark: i < 4 ? cell(5, 9 + i) : undefined, share: i < 4 ? cell(4, 0.25 + i / 100) : cell(6),
    extra: { influence_interval: { unit: 1, value_str: '' } },
}) } })), HANDLING);
const editHandling = (fn) => (a) => fn(a.data[0].cell_info[HANDLING[0]][`${HANDLING[0]}_index_values`].index_values, a);

// aftersales-handling reads its page's date picker first (cfg.picker): the matrix answers that read and adds the tests every such command gets
const AFTERSALES_PICKER = { biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' };
const CUSTOMER_PICKER = { biz: 'shop_promise_customer_analysis', path: '/shop/service/customer-analysis' };
readMatrix({
    command: 'aftersales-handling', mod: aftersalesHandling, path: aftersalesHandling.PATH,
    window: 'last30', picker: AFTERSALES_PICKER, pickerLabel: '罗盘售后处理分布',
    expectedQuery: () => ({ ...WINDOW30, activity_id: '' }), answer: handlingAnswer,
    expectResult: (res) => {
        assert.deepEqual(res.window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 23' });
        assert.deepEqual(res.indicators.map((i) => i.indicator), HANDLING, 'in meta\'s order');
        const [a, b, , , , , , , , last] = res.indicators;
        assert.deepEqual([a.label, a.value, a.unit, a.changeRatio, a.valueRatio], ['标签plat_agree_only_refund_aftsale_cnt', 40, 'count', 0.375, 0.25]);
        assert.deepEqual(a.benchmark, { value: 9, unit: 'count', unitCode: 5 });
        assert.deepEqual([b.value, b.changeRatio, b.valueRatio, b.ahead.value, b.ahead.unit], [43, null, 0.26, null, 'none']);
        assert.deepEqual([last.value, last.valueRatio, last.benchmark], [67, null, null]);
        assert.equal(a.trend, undefined, 'no chart is part of this card');
        assert.deepEqual(a.extra, { influence_interval: { value: null, unit: 'text', unitCode: 1 } });
        const vals = HANDLING.map(handlingValue);
        assert.equal(new Set(vals).size, vals.length, 'the fixture tells its ten counts apart');
    },
    breakers: {
        'data an object': (a) => { a.data = {}; },
        'data empty': (a) => { a.data = []; },
        'a row without cell_info': (a) => { delete a.data[0].cell_info; },
        'a row with an empty cell_info': (a) => { a.data[0].cell_info = {}; },
        'the same indicator in two rows': (a) => { a.data[1].cell_info[HANDLING[0]] = a.data[0].cell_info[HANDLING[0]]; delete a.data[1].cell_info[HANDLING[1]]; },
        'meta missing': (a) => { delete a.meta; },
        'meta empty': (a) => { a.meta = []; },
        'meta names an indicator the rows lack': (a) => { a.meta.push({ index_name: 'extra_one', index_display: 'x' }); },
        'the rows carry an indicator meta does not name': (a) => { a.meta.pop(); },
        'no index_values wrapper': (a) => { delete a.data[0].cell_info[HANDLING[0]][`${HANDLING[0]}_index_values`]; },
        'no value cell': editHandling((iv) => { delete iv.value; }),
        'a value cell without unit': editHandling((iv) => { iv.value = { value: 5 }; }),
        'a value in text': editHandling((iv) => { iv.value = { unit: 5, value: '5' }; }),
        'a benchmark that is not a cell': editHandling((iv) => { iv.benchmark = 4; }),
        'an extra entry that is not a cell': editHandling((iv) => { iv.extra_value = { x: 3 }; }),
    },
});

// The 售后分析 page (/shop/service/aftersales-analysis) asks GET data_range_v2 with data_type shop_promise_after_sale_analysis and that path before it asks the card (re-read in the capture
// aftersales.json: record 70, the card at 90). At 02:38 on 2026-10-10 this command, which sent the 30 days ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」.
const HANDLING_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/promise/after_sale_analysis/core_data_scale_refund_v2?begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=';
const goHandling = (argv, fake) => run(['compass', 'aftersales-handling', ...argv], fake, { compass: { 'aftersales-handling': aftersalesHandling } });

test('aftersales-handling: the first request is the page\'s date configuration (shop_promise_after_sale_analysis, /shop/service/aftersales-analysis); the card is asked second with the 30 days the configuration gives - a last day with data two days before today, and the request does not carry yesterday', async () => {
    const fake = fakeTransport(handlingAnswer, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await goHandling([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, aftersalesHandling.PATH], 'the configuration alone first, then the card');
    assertConfigRequest(fake.order[0], { biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' });
    assert.deepEqual(aftersalesHandling.PICKER, { biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' });
    assert.deepEqual(query(fake.sent[0]), { begin_date: '2026/08/29 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '23', activity_id: '' });
    assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-29', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 23' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘售后处理分布: the platform has data up to 2026-09-27; the 近30天 window is 2026-08-29 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('aftersales-handling: with a last day with data of yesterday the card request is byte-for-byte the one sent before the configuration was read - the same URL and the same two app headers - and the run is silent', async () => {
    const fake = fakeTransport(handlingAnswer, { picker: true });
    const r = await goHandling([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, aftersalesHandling.PATH]);
    assert.equal(fake.sent[0].url, HANDLING_URL_BEFORE);
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'the card keeps the app headers; the configuration read carries Agw-Js-Conv alone, as the captured one did');
    assert.equal(r.err, '');
    // the picker's own rule when the configuration has no entry for 近30天: the 30 days ending the last day with data - the same window
    const bare = fakeTransport(handlingAnswer, { picker: { config: pickerConfig({ without: [23] }) } });
    const b = await goHandling([], bare);
    assert.equal(bare.sent[0].url, HANDLING_URL_BEFORE);
    assert.equal(b.json().window.from, 'max_date − 29 days');
});

test('aftersales-handling over HTTP: the configuration is read first through fetch, then the card with its window - the run counts both (platformRequests 2: one request more than the card alone) and says the window once', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: { compass: { 'aftersales-handling': aftersalesHandling } }, now: NOW };
    const early = fakeFetch(withPickerFetch(() => handlingAnswer(), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'aftersales-handling', '--transport', 'http', '--session-file', file], { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [RANGE, aftersalesHandling.PATH], 'the configuration, then the card');
    assert.equal(new URL(early.calls[1].url).searchParams.get('end_date'), '2026/09/27 00:00:00', 'the card carries the configuration\'s last day');
    assert.equal(r.json().transport.kind, 'http', 'one transport carried both requests');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one platform request more than the card alone');
    assert.equal(r.json().window.endsYesterday, false);
    assert.deepEqual(r.err.split('\n').filter(Boolean), ['[WINDOW_NOT_YESTERDAY] 罗盘售后处理分布: the platform has data up to 2026-09-27; the 近30天 window is 2026-08-29 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet']);
    // the usual case: the same two requests, the same count, a silent run
    const usual = fakeFetch(withPickerFetch(() => handlingAnswer()));
    const u = await runHttp(['compass', 'aftersales-handling', '--transport', 'http', '--session-file', file], { fetch: usual, extra });
    assert.equal(u.code, 0, u.err);
    assert.equal(u.json().transport.platformRequests, 2);
    assert.equal(u.err, '');
    // a configuration the platform refuses ends the run after that one request (the count says so), and nothing is retried
    const refused = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => ({ st: 7, msg: '测试拒绝' })));
    const f = await runHttp(['compass', 'aftersales-handling', '--transport', 'http', '--session-file', file], { fetch: refused, extra });
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 罗盘售后处理分布 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
    assert.equal(refused.calls.length, 1);
    assert.equal(dataCalls(refused).length, 0);
});

const INTENT = ['manual_conv_cnt', 'intent_product', 'intent_after_sale', 'intent_logistics', 'intent_shop_or_activity', 'intent_deal', 'intent_order', 'intent_no_classify', 'intent_other'];
const intentValue = (n) => 500 + 11 * INTENT.indexOf(n);
const intentAnswer = () => cardAnswer([{ cell_info: Object.fromEntries(INTENT.map((n) => [n, node(n, {
    value: n === 'intent_order' || n === 'intent_shop_or_activity' ? undefined : intentValue(n), ratio: cell(6), share: n === 'manual_conv_cnt' ? undefined : (n === 'intent_order' || n === 'intent_shop_or_activity' ? cell(6) : cell(4, Number((0.1 + INTENT.indexOf(n) / 100).toFixed(2)))), extra: {},
})])) }], INTENT);

readMatrix({
    command: 'customer-intent', mod: customerIntent, path: customerIntent.PATH, window: 'last30', picker: CUSTOMER_PICKER, pickerLabel: '罗盘客服意图分布',
    expectedQuery: () => ({ ...WINDOW30, activity_id: '', customer_type: '1' }), answer: intentAnswer,
    expectResult: (res) => {
        assert.deepEqual(res.indicators.map((i) => i.indicator), INTENT);
        const by = Object.fromEntries(res.indicators.map((i) => [i.indicator, i]));
        assert.deepEqual([by.manual_conv_cnt.value, by.manual_conv_cnt.valueRatio, by.manual_conv_cnt.label], [500, null, '标签manual_conv_cnt']);
        assert.deepEqual([by.intent_product.value, by.intent_product.valueRatio, by.intent_after_sale.valueRatio], [511, 0.11, 0.12]);
        assert.deepEqual([by.intent_order.value, by.intent_order.valueRatio, by.intent_order.unit], [null, null, 'none'], 'a unit-none intent has no figure');
        assert.equal(by.intent_product.changeRatio, null);
    },
    breakers: {
        'data empty': (a) => { a.data = []; },
        'two rows carrying the same indicator': (a) => { a.data.push({ cell_info: { [INTENT[0]]: a.data[0].cell_info[INTENT[0]] } }); },
        'meta lost one': (a) => { a.meta.pop(); },
        'an indicator dropped from the row': (a) => { delete a.data[0].cell_info.intent_other; },
        'value cell missing': (a) => { delete a.data[0].cell_info.intent_other.intent_other_index_values.index_values.value; },
    },
});

// ---- aftersales-operators ------------------------------------------------------------------------------------------------------------

const OP_COLS = aftersalesOperators.COLUMNS;
const OP_UNIT = (n) => (n === 'aftsale_rfsd_rate' || n === 'shop_blamed_rate' ? 4 : 5);
const opValue = (n, k) => (OP_UNIT(n) === 4 ? (OP_COLS.indexOf(n) + 1) / 100 + k / 1000 : 60 * (OP_COLS.indexOf(n) + 1) + 5 * k + OP_COLS.indexOf(n));
const operatorRow = (i) => ({ cell_info: { ...flatTextCell('operator_name', `测试客服${i + 1}`), ...Object.assign({}, ...OP_COLS.map((n) => flatCell(n, OP_UNIT(n), opValue(n, i + 1)))) } });
const opAnswer = (rows, total, page) => flatAnswer(rows, ['operator_name', ...OP_COLS], { total, page, pageSize: 5 });
const editOp = (fn) => (a) => fn(a.data[0].cell_info);

listMatrix({
    command: 'aftersales-operators', mod: aftersalesOperators, path: aftersalesOperators.PATH, pageSize: 5, window: 'last30', picker: AFTERSALES_PICKER, pickerLabel: '罗盘售后处理人明细',
    expectedQuery: (page, size) => ({ ...WINDOW30, activity_id: '', is_asc: 'false', page_no: String(page), page_size: String(size) }),
    row: operatorRow, answer: opAnswer, ...flatHolders,
    expectRows: (rows) => {
        assert.deepEqual(rows.map((r) => r.operatorName), ['测试客服1', '测试客服2']);
        for (const [row, k] of [[rows[0], 1], [rows[1], 2]]) for (const n of OP_COLS) assert.deepEqual([row.metrics[n].value, row.metrics[n].unitCode], [opValue(n, k), OP_UNIT(n)], `${n} of row ${k}`);
        assert.deepEqual([rows[0].metrics.aftsale_rfsd_rate.unit, rows[0].metrics.rfnd_only_selfdur.unit, rows[0].metrics.aftsale_cnt.unit], ['ratio', 'count', 'count']);
        const all = OP_COLS.map((n) => opValue(n, 1));
        assert.equal(new Set(all).size, all.length, 'the fixture tells its nine figures apart');
    },
    breakers: {
        'operator_name missing': editOp((c) => { delete c.operator_name; }),
        'operator_name a number cell': editOp((c) => Object.assign(c, flatCell('operator_name', 5, 3))),
        'operator_name empty': editOp((c) => Object.assign(c, flatTextCell('operator_name', ''))),
        'a column missing': editOp((c) => { delete c.shop_blamed_rate; }),
        'a column without its value cell': editOp((c) => { delete c.aftsale_cnt.aftsale_cnt_value.value; }),
        'a numeric column holding text': editOp((c) => Object.assign(c, flatTextCell('aftsale_cnt', '5'))),
        'meta missing': (a) => { delete a.meta; },
        'meta not naming a column': (a) => { a.meta = a.meta.filter((m) => m.index_name !== 'shop_blamed_rate'); },
    },
});

// ---- aftersales-products (products, then reasons) --------------------------------------------------------------------------------

const productListRow = (i) => ({ cell_info: {
    after_sale_cnt: flatCell('after_sale_cnt', 5, 30 + 4 * i).after_sale_cnt, operation: flatCell('operation', 6).operation, out_period_ratio: flatCell('out_period_ratio', 6).out_period_ratio,
    product_info: {
        product_id_value: { cell_type: 1, value: { unit: 1, value_str: String(3200000000000000001n + BigInt(i)) } },
        product_image_value: { cell_type: 1, value: { unit: 1, value_str: 'https://example.invalid/p.png' } },
        product_name_value: { cell_type: 1, value: { unit: 1, value_str: `测试售后商品${i + 1}` } },
    },
    ratio: flatCell('ratio', 4, 0.125 * (i + 1)).ratio,
} });
const SELECTORS = { after_sale_cnt_type: '3', detail_type: '2', refund_type: '2', refund_only_type: '1' };
const editProduct = (fn) => (a) => fn(a.data[0].cell_info);
listMatrix({
    command: 'aftersales-products', label: 'product list', mod: aftersalesProducts, path: aftersalesProducts.PATHS.products, pageSize: 10, window: 'last30', picker: AFTERSALES_PICKER, pickerLabel: '罗盘售后商品维度',
    expectedQuery: (page, size) => ({ ...WINDOW30, activity_id: '', ...SELECTORS, page_no: String(page), page_size: String(size) }),
    row: productListRow, answer: (rows, total, page) => flatAnswer(rows, ['product_info', 'after_sale_cnt', 'out_period_ratio', 'ratio', 'operation'], { total, page }), ...flatHolders,
    expectRows: (rows) => {
        assert.deepEqual(rows[0], {
            productId: '3200000000000000001', name: '测试售后商品1', afterSaleCnt: { value: 30, unit: 'count', unitCode: 5 }, ratio: { value: 0.125, unit: 'ratio', unitCode: 4 },
            changeRatio: { value: null, unit: 'none', unitCode: 6 },
        });
        assert.deepEqual([rows[1].productId, rows[1].afterSaleCnt.value, rows[1].ratio.value], ['3200000000000000002', 34, 0.25]);
    },
    breakers: {
        'product_info missing': editProduct((c) => { delete c.product_info; }),
        'product_id_value missing': editProduct((c) => { delete c.product_info.product_id_value; }),
        'product_id_value not digits': editProduct((c) => { c.product_info.product_id_value.value.value_str = 'abc'; }),
        'product_name_value a number cell': editProduct((c) => { c.product_info.product_name_value.value = { unit: 5, value: 3 }; }),
        'after_sale_cnt missing': editProduct((c) => { delete c.after_sale_cnt; }),
        'ratio missing': editProduct((c) => { delete c.ratio; }),
        'ratio text': editProduct((c) => Object.assign(c, flatTextCell('ratio', '0.1'))),
        'meta missing': (a) => { delete a.meta; },
    },
});

const reasonRow = (i) => ({ cell_info: {
    ...flatTextCell('after_sale_reason', `测试原因${i + 1}`), ...flatCell('after_sale_cnt', 5, 7 + 3 * i), ...flatCell('out_period_ratio', 4, 0.5 - i / 10), ...flatCell('ratio', 4, 0.2 + i / 100),
} });
listMatrix({
    command: 'aftersales-products', label: 'reasons (--product-id)', argv: ['--product-id', '3200000000000000009'], mod: aftersalesProducts, path: aftersalesProducts.PATHS.reasons, pageSize: 10, window: 'last30',
    picker: AFTERSALES_PICKER, pickerLabel: '罗盘售后商品原因',
    expectedQuery: (page, size) => ({ ...WINDOW30, activity_id: '', ...SELECTORS, product_id: '3200000000000000009', page_no: String(page), page_size: String(size) }),
    row: reasonRow, answer: (rows, total, page) => flatAnswer(rows, ['after_sale_reason', 'after_sale_cnt', 'out_period_ratio', 'ratio'], { total, page }), ...flatHolders,
    expectRows: (rows) => {
        assert.deepEqual(rows[0], {
            reason: '测试原因1', afterSaleCnt: { value: 7, unit: 'count', unitCode: 5 }, ratio: { value: 0.2, unit: 'ratio', unitCode: 4 }, changeRatio: { value: 0.5, unit: 'ratio', unitCode: 4 },
        });
        assert.deepEqual([rows[1].reason, rows[1].afterSaleCnt.value, rows[1].changeRatio.value], ['测试原因2', 10, 0.4]);
    },
    breakers: {
        'after_sale_reason missing': (a) => { delete a.data[0].cell_info.after_sale_reason; },
        'after_sale_reason a number cell': (a) => { Object.assign(a.data[0].cell_info, flatCell('after_sale_reason', 5, 2)); },
        'after_sale_cnt missing': (a) => { delete a.data[0].cell_info.after_sale_cnt; },
    },
    extraUsage: [['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', '1,2'], ['--product-id', '']],
});

test('aftersales-products: --product-id names the product in the result; a product id is checked before anything is opened', async () => {
    // the command reads its page's date picker first: the fake answers that read
    const fake = fakeTransport(() => flatAnswer([reasonRow(0)], ['after_sale_reason', 'after_sale_cnt', 'out_period_ratio', 'ratio']), { picker: true });
    const r = await run(['compass', 'aftersales-products', '--product-id', '3200000000000000009'], fake, { compass: { 'aftersales-products': aftersalesProducts } });
    assert.equal(r.json().productId, '3200000000000000009');
    assert.equal(query(fake.sent[0]).product_id, '3200000000000000009');
    const list = await run(['compass', 'aftersales-products'], fakeTransport(() => flatAnswer([productListRow(0)], ['product_info']), { picker: true }), { compass: { 'aftersales-products': aftersalesProducts } });
    assert.equal(list.json().productId, undefined);
});

// ---- customer-intent-detail (a pinned summary row) -----------------------------------------------------------------------------------

const intentDetailRow = (name, count, share, ratioOfOne) => ({ cell_info: {
    ...flatTextCell('intent_name', name),
    ...flatMetricCell('manual_conv_cnt', { extra_value: {}, out_period_ratio: cell(6), value: cell(5, count), value_ratio: cell(4, share) }),
    ...flatMetricCell('manual_conv_cnt_value_ratio', { extra_value: {}, value: cell(4, ratioOfOne) }),
} });
const detailRow = (i) => intentDetailRow(`测试意图${i + 1}`, 20 + 3 * i, 0.5 - i / 100, 0.25 + i / 100);
const SUMMARY = () => intentDetailRow('全部', 100, 1, 1);
const detailAnswer = (rows, total, page) => flatAnswer(page === 1 && rows.length > 0 ? [SUMMARY(), ...rows] : rows, ['intent_name', 'manual_conv_cnt', 'manual_conv_cnt_value_ratio'], { total, page });
listMatrix({
    command: 'customer-intent-detail', mod: customerIntentDetail, path: customerIntentDetail.PATH, pageSize: 10, window: 'last30', picker: CUSTOMER_PICKER, pickerLabel: '罗盘客服意图明细',
    expectedQuery: (page, size) => ({ ...WINDOW30, activity_id: '', customer_type: '1', first_intent_name: '人工会话量', intent_type: '2', page_no: String(page), page_size: String(size) }),
    row: detailRow, answer: detailAnswer, ...flatHolders,
    rawRows: (a) => a.data.filter((r) => r.cell_info.intent_name.intent_name_value.value.value_str !== '全部'),
    expectRows: (rows) => {
        assert.equal(rows.length, 2, 'the pinned summary row is not one of the rows');
        assert.deepEqual(rows[0].intentName, '测试意图1');
        assert.deepEqual([rows[0].manualConvCnt.value, rows[0].manualConvCnt.share, rows[0].share], [20, 0.5, 0.25]);
        assert.deepEqual([rows[1].intentName, rows[1].manualConvCnt.value, rows[1].manualConvCnt.share, rows[1].share], ['测试意图2', 23, 0.49, 0.26]);
    },
    breakers: {
        'intent_name missing': (a) => { delete a.data[1].cell_info.intent_name; },
        'intent_name a number cell': (a) => { Object.assign(a.data[1].cell_info, flatCell('intent_name', 5, 2)); },
        'manual_conv_cnt missing': (a) => { delete a.data[1].cell_info.manual_conv_cnt; },
        'the share column missing': (a) => { delete a.data[1].cell_info.manual_conv_cnt_value_ratio; },
        'meta not naming a column': (a) => { a.meta = a.meta.slice(0, 2); },
        'two pinned summary rows': (a) => { a.data.push(SUMMARY()); },
    },
});

test('customer-intent-detail: the pinned 「全部」 row is `summary` (first page), the total counts the OTHER rows, and a listing without the row has summary null', async () => {
    const rows = [detailRow(0), detailRow(1), detailRow(2)];
    const fake = fakeTransport(() => detailAnswer(rows, 3, 1), { picker: true }); // the command reads its page's date picker first: the fake answers that read
    const r = await run(['compass', 'customer-intent-detail'], fake, { compass: { 'customer-intent-detail': customerIntentDetail } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().rows.length, 3);
    assert.equal(r.json().total, 3);
    assert.equal(r.json().complete, true);
    assert.deepEqual([r.json().summary.intentName, r.json().summary.manualConvCnt.value, r.json().summary.share], ['全部', 100, 1]);
    const bare = await run(['compass', 'customer-intent-detail'], fakeTransport(() => flatAnswer(rows, ['intent_name', 'manual_conv_cnt', 'manual_conv_cnt_value_ratio'], { total: 3 }), { picker: true }), { compass: { 'customer-intent-detail': customerIntentDetail } });
    assert.equal(bare.json().summary, null);
    assert.equal(bare.json().rows.length, 3);
    // the summary row of the first page is kept when a later page repeats it
    const pool = [0, 1, 2, 3].map(detailRow);
    const paged = await run(['compass', 'customer-intent-detail', '--page-size', '2', '--max-pages', '4'], fakeTransport((req) => {
        const page = Number(query(req).page_no);
        return flatAnswer([SUMMARY(), ...pool.slice((page - 1) * 2, page * 2)], ['intent_name', 'manual_conv_cnt', 'manual_conv_cnt_value_ratio'], { total: 4, page });
    }, { picker: true }), { compass: { 'customer-intent-detail': customerIntentDetail } });
    assert.equal(paged.json().rows.length, 4);
    assert.equal(paged.json().complete, true);
    assert.equal(paged.json().summary.intentName, '全部');
});

// ---- customer-staff --------------------------------------------------------------------------------------------------------------------

const STAFF_COLS = customerStaff.COLUMNS;
const staffValue = (n, k) => (n === 'unsatisfied_convcmnt_rate' ? 0.03 + k / 1000 : 25 * (STAFF_COLS.indexOf(n) + 1) + 2 * k + STAFF_COLS.indexOf(n));
const staffRow = (i) => ({ cell_info: {
    ...flatTextCell('customer_id', String(6100000001 + i)), ...flatTextCell('customer_name', `测试客服人员${i + 1}`),
    ...Object.assign({}, ...STAFF_COLS.map((n) => flatCell(n, n === 'unsatisfied_convcmnt_rate' ? 4 : 5, staffValue(n, i + 1)))),
} });
const staffAnswer = (rows, total, page) => flatAnswer(rows, ['customer_id', 'customer_name', ...STAFF_COLS], { total, page });
listMatrix({
    command: 'customer-staff', mod: customerStaff, path: customerStaff.PATH, pageSize: 10, window: 'last30', picker: CUSTOMER_PICKER, pickerLabel: '罗盘客服明细',
    expectedQuery: (page, size) => ({ ...WINDOW30, activity_id: '', is_asc: 'false', page_no: String(page), page_size: String(size) }),
    row: staffRow, answer: staffAnswer, ...flatHolders,
    expectRows: (rows) => {
        assert.deepEqual([rows[0].customerId, rows[0].customerName, rows[1].customerId, rows[1].customerName], ['6100000001', '测试客服人员1', '6100000002', '测试客服人员2']);
        for (const [row, k] of [[rows[0], 1], [rows[1], 2]]) for (const n of STAFF_COLS) assert.deepEqual([row.metrics[n].value, row.metrics[n].unitCode], [staffValue(n, k), n === 'unsatisfied_convcmnt_rate' ? 4 : 5], `${n} of row ${k}`);
        assert.equal(rows[0].metrics.unsatisfied_convcmnt_rate.unit, 'ratio');
        const all = STAFF_COLS.map((n) => staffValue(n, 1));
        assert.equal(new Set(all).size, all.length, 'the fixture tells its fourteen figures apart');
    },
    breakers: {
        'customer_id missing': (a) => { delete a.data[0].cell_info.customer_id; },
        'customer_id not digits': (a) => { Object.assign(a.data[0].cell_info, flatTextCell('customer_id', 'abc')); },
        'customer_name missing': (a) => { delete a.data[0].cell_info.customer_name; },
        'a column missing': (a) => { delete a.data[0].cell_info.online_days; },
        'a column holding text': (a) => { Object.assign(a.data[0].cell_info, flatTextCell('avg_reply_dur', '5')); },
        'meta not naming a column': (a) => { a.meta.pop(); },
    },
});

// ---- experience-rights -----------------------------------------------------------------------------------------------------------------

const interval = (title, min, max, hitting) => ({ shortDescription: `短${title}`, isHitting: hitting, isLight: hitting, maxScore: max, minScore: min, nextLevelDescription: hitting ? '' : `下一档${title}`, title, description: `说明${title}` });
const rightNode = (name, hit) => ({
    darkIcon: 'https://example.invalid/d.png', lightIcon: 'https://example.invalid/l.png', name,
    hitIntervalDetail: hit ? interval('高档', 75, 79, true) : interval('低档', 60, 74, true), intervalDetails: [interval('低档', 60, 74, !hit), interval('高档', 75, 79, hit)],
});
const rightsAnswer = () => ({
    st: 0, msg: '', code: 0, page: 0, size: 0, total: 0,
    data: {
        ecologyOrder: {
            orderCount: 210, payOrderCount: 260, abnormalOrderCount: 9, statsBeginDate: '20260830', statsEndDate: '20260928',
            abnormalOrderDetails: [{ reason: '测试原因甲', count: 4 }, { reason: '测试原因乙', count: 5 }],
        },
        ecologyRights: { experienceScore: 77, scoreIntervals: [{ max: 59, min: 50 }, { max: 69, min: 60 }, { max: 79, min: 70 }], rights: [rightNode('权益一', true), rightNode('权益二', false)] },
    },
});
const eo = (a) => a.data.ecologyOrder;
const er = (a) => a.data.ecologyRights;
readMatrix({
    command: 'experience-rights', mod: experienceRights, path: experienceRights.PATH,
    expectedQuery: () => ({ module_id: '500229', page_id: '20906', expVersion: 'v10', needOrderInfo: 'true', needRightsInfo: 'true' }), answer: rightsAnswer,
    expectResult: (res) => {
        assert.deepEqual(res.orders, {
            orderCount: 210, payOrderCount: 260, abnormalOrderCount: 9, statsBegin: '2026-08-30', statsEnd: '2026-09-28',
            abnormal: [{ reason: '测试原因甲', count: 4 }, { reason: '测试原因乙', count: 5 }],
        });
        assert.equal(res.rights.experienceScore, 77);
        assert.deepEqual(res.rights.scoreIntervals, [{ min: 50, max: 59 }, { min: 60, max: 69 }, { min: 70, max: 79 }]);
        assert.deepEqual(res.rights.rights.map((r) => [r.name, r.hit.title, r.hit.isHitting, r.intervals.length]), [['权益一', '高档', true, 2], ['权益二', '低档', true, 2]]);
        assert.deepEqual(res.rights.rights[0].intervals.map((i) => [i.title, i.isHitting, i.isLight, i.minScore, i.maxScore, i.nextLevelDescription]), [['低档', false, false, 60, 74, '下一档低档'], ['高档', true, true, 75, 79, null]]);
        assert.equal(res.rights.rights[0].hit.description, '说明高档');
        assert.doesNotMatch(JSON.stringify(res), /example\.invalid/, 'the icon URLs are not projected');
        assert.equal(res.window, undefined, 'the request carries no window');
    },
    breakers: {
        'ecologyOrder missing': (a) => { delete a.data.ecologyOrder; },
        'ecologyRights missing': (a) => { delete a.data.ecologyRights; },
        'orderCount text': (a) => { eo(a).orderCount = '210'; },
        'payOrderCount missing': (a) => { delete eo(a).payOrderCount; },
        'abnormalOrderCount fractional': (a) => { eo(a).abnormalOrderCount = 1.5; },
        'statsBeginDate with dashes': (a) => { eo(a).statsBeginDate = '2026-08-30'; },
        'statsEndDate missing': (a) => { delete eo(a).statsEndDate; },
        'abnormalOrderDetails missing': (a) => { delete eo(a).abnormalOrderDetails; },
        'abnormalOrderDetails an object': (a) => { eo(a).abnormalOrderDetails = {}; },
        'an abnormal detail without a reason': (a) => { delete eo(a).abnormalOrderDetails[0].reason; },
        'an abnormal detail count text': (a) => { eo(a).abnormalOrderDetails[0].count = '4'; },
        'experienceScore text': (a) => { er(a).experienceScore = '77'; },
        'scoreIntervals missing': (a) => { delete er(a).scoreIntervals; },
        'an interval without min': (a) => { delete er(a).scoreIntervals[0].min; },
        'rights missing': (a) => { delete er(a).rights; },
        'a right without a name': (a) => { delete er(a).rights[0].name; },
        'a right without hitIntervalDetail': (a) => { delete er(a).rights[0].hitIntervalDetail; },
        'intervalDetails an object': (a) => { er(a).rights[0].intervalDetails = {}; },
        'an interval isHitting text': (a) => { er(a).rights[0].intervalDetails[0].isHitting = 'false'; },
        'an interval without title': (a) => { delete er(a).rights[0].intervalDetails[1].title; },
        'an interval minScore text': (a) => { er(a).rights[0].intervalDetails[1].minScore = '75'; },
        'the hit description missing': (a) => { delete er(a).rights[0].hitIntervalDetail.description; },
    },
});

test('experience-rights: an empty abnormal list is an empty list; the order counts are the platform\'s own numbers (no relation between them is assumed)', async () => {
    const a = rightsAnswer();
    eo(a).abnormalOrderDetails = [];
    eo(a).abnormalOrderCount = 0;
    const r = await run(['compass', 'experience-rights'], fakeTransport(() => a), { compass: { 'experience-rights': experienceRights } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().orders.abnormal, []);
    assert.equal(r.json().orders.payOrderCount > r.json().orders.orderCount, true, 'payOrderCount above orderCount is not refused: the capture had that too');
});

// ---- the 体验 detail commands read their page's date picker first (aftersales-operators, aftersales-products, customer-intent, customer-intent-detail, customer-staff) -----------------------------------------------------
// Both pages have exactly one date picker, which asks data_range_v2 once before the page's first data request (captures aftersales.json: the configuration at record 70, detail_operator 85 and 87,
// comment_scale_refund_left 91, comment_scale_refund_right 100; customer.json: the configuration at 77, get_tips_and_tools 86, customer_detail_list 91, core_data_intent 94, detail_intent 97 and 110), and
// every section reads the picker's window from the page context (promise-common.mjs has the page-code evidence). At 02:38 on 2026-10-10 each of these commands, which sent the 30 days ending
// "yesterday" by the clock, was refused: st 100008 「日期校验失败」. The matrices above give every command with a picker the generic tests (the configuration first, alone and once; the early window; the
// failures of the configuration; paging); what they cannot say by themselves is below: the picker's literal names, the request byte-for-byte as before, the note word for word, the HTTP accounting.

const CONV_HEADERS = [['Agw-Js-Conv', 'str']];
const BOTH_HEADERS = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];
const AFTER_BASE = 'https://compass.jinritemai.com/compass_api/shop/promise/after_sale_analysis/';
const CUSTOMER_BASE = 'https://compass.jinritemai.com/compass_api/shop/promise/customer_analysis/';
const DATES_BEFORE = 'begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=';
/**
 * The cases: each command's request as it was sent BEFORE it read the configuration (printed by the unconverted command with the test clock, nothing sent), its headers, the label that leads its
 * messages and a good answer. `argv` selects the variant of a command that has two requests.
 */
const WINDOW_CASES = [
    {
        command: 'aftersales-operators', mod: aftersalesOperators, argv: [], picker: AFTERSALES_PICKER, label: '罗盘售后处理人明细', headers: CONV_HEADERS, path: aftersalesOperators.PATH,
        before: `${AFTER_BASE}detail_operator?${DATES_BEFORE}&is_asc=false&page_no=1&page_size=5`, answer: () => opAnswer([operatorRow(0)], 1, 1),
    },
    {
        command: 'aftersales-products', mod: aftersalesProducts, argv: [], picker: AFTERSALES_PICKER, label: '罗盘售后商品维度', headers: BOTH_HEADERS, path: aftersalesProducts.PATHS.products,
        before: `${AFTER_BASE}comment_scale_refund_left?${DATES_BEFORE}&after_sale_cnt_type=3&detail_type=2&refund_type=2&refund_only_type=1&page_no=1&page_size=10`,
        answer: () => flatAnswer([productListRow(0)], ['product_info', 'after_sale_cnt', 'out_period_ratio', 'ratio', 'operation'], { total: 1, page: 1 }),
    },
    {
        command: 'aftersales-products', mod: aftersalesProducts, argv: ['--product-id', '3200000000000000009'], picker: AFTERSALES_PICKER, label: '罗盘售后商品原因', headers: BOTH_HEADERS, path: aftersalesProducts.PATHS.reasons,
        before: `${AFTER_BASE}comment_scale_refund_right?${DATES_BEFORE}&after_sale_cnt_type=3&detail_type=2&refund_type=2&refund_only_type=1&product_id=3200000000000000009&page_no=1&page_size=10`,
        answer: () => flatAnswer([reasonRow(0)], ['after_sale_reason', 'after_sale_cnt', 'out_period_ratio', 'ratio'], { total: 1, page: 1 }),
    },
    {
        command: 'customer-intent', mod: customerIntent, argv: [], picker: CUSTOMER_PICKER, label: '罗盘客服意图分布', headers: BOTH_HEADERS, path: customerIntent.PATH,
        before: `${CUSTOMER_BASE}core_data_intent?${DATES_BEFORE}&customer_type=1`, answer: intentAnswer,
    },
    {
        command: 'customer-intent-detail', mod: customerIntentDetail, argv: [], picker: CUSTOMER_PICKER, label: '罗盘客服意图明细', headers: BOTH_HEADERS, path: customerIntentDetail.PATH,
        before: `${CUSTOMER_BASE}detail_intent?${DATES_BEFORE}&customer_type=1&first_intent_name=%E4%BA%BA%E5%B7%A5%E4%BC%9A%E8%AF%9D%E9%87%8F&intent_type=2&page_no=1&page_size=10`,
        answer: () => detailAnswer([detailRow(0)], 1, 1),
    },
    {
        command: 'customer-staff', mod: customerStaff, argv: [], picker: CUSTOMER_PICKER, label: '罗盘客服明细', headers: BOTH_HEADERS, path: customerStaff.PATH,
        before: `${CUSTOMER_BASE}customer_detail_list?${DATES_BEFORE}&is_asc=false&page_no=1&page_size=10`, answer: () => staffAnswer([staffRow(0)], 1, 1),
    },
];

windowCaseTests(WINDOW_CASES);
