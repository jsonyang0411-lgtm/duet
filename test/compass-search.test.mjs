import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as searchOverview from '../src/commands/compass/search-overview.mjs';
import { indicatorRows } from '../src/commands/compass/search-overview.mjs';
import * as searchTrend from '../src/commands/compass/search-trend.mjs';
import * as searchShopRank from '../src/commands/compass/search-shop-rank.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, RANGE, addDays, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';
import { pickerCommandTests } from './compass-market-picker-tests.mjs';

// The platform is a stand-in. Every value below is made up; the shapes are the ones the 2026-09-28 page captures showed.
const COMMANDS = { compass: { 'search-overview': searchOverview, 'search-trend': searchTrend, 'search-shop-rank': searchShopRank } };
// 2026-09-29 10:00 Beijing time: the page's 近7天 window is then 2026-09-22 … 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

/**
 * A recording transport: `sent` holds the requests, `box` counts the transports opened (made) and closed. `search-overview`, `search-trend` and `search-terms` read their page's date picker
 * first (src/commands/compass/picker-window.mjs): this stand-in answers that read itself (`config`: what withPickerConfig takes - by default the usual configuration, whose last day with data is
 * yesterday of NOW). The configuration's requests do not reach `sent`, which keeps the commands' own requests, so every test written before the conversion keeps its indexes; fake.order lists
 * every request, configuration first, and fake.configs the configuration requests. (`search-shop-rank` never asks for it, and nothing here changes for it.)
 */
function fakeTransport(handler, config = {}) {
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
    }, config);
}

/**
 * Runs one command. Every run also checks the transport's lifecycle: whatever the outcome (a result, SCHEMA_MISMATCH, a platform
 * refusal, a login answer) every transport the run opened is closed again, and a usage error (exit 2) opened none — a bad option
 * must not open a background tab.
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

// ---- search-overview -------------------------------------------------------------------------------------------------

const iv = (value, unit, last, ratio) => ({ index_value: {
    value: { unit, value }, last_value: { unit, value: last }, out_period_ratio: { unit: 4, value: ratio },
} });
const overviewAnswer = (values, named = Object.keys(values)) => ({
    st: 0, msg: '',
    data: { module_data: { mall_search_core_data: {
        compass_general_multi_index_card_value: { basic_meta: named.map((index_name) => ({ index_name })), data: [values], meta: [] },
        data_type: 602,
    } } },
});
const OVERVIEW_VALUES = {
    pay_amt: iv(120000, 3, 100000, 0.2),
    pay_cnt: iv(30, 5, 40, -0.25),
    search_show_ucnt: iv(5000, 5, 5000, 0),
    search_click_ratio: iv(0.031, 4, 0.02, 0.55),
    search_click_pay_ucnt_ratio: iv(0.05, 4, 0.05, 0),
};
// The captured card named a sixth indicator it did not carry.
const NAMED = ['pay_amt', 'pay_cnt', 'pay_amt_ratio', 'search_show_ucnt', 'search_click_ratio', 'search_click_pay_ucnt_ratio'];

test('search-overview: the page request (近7天 ending yesterday), rows with units, a named-but-absent indicator is listed, not zeroed', async () => {
    const fake = fakeTransport(() => overviewAnswer(OVERVIEW_VALUES, NAMED));
    const r = await run(['compass', 'search-overview'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/mall/search_analysis/overview_data');
    assert.deepEqual(q(req), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', operate_type: '0', content_type: '0',
    });
    const res = r.json();
    assert.equal(res.command, 'search-overview');
    assert.equal(res.dateType, '21');
    assert.equal(res.dateTypeName, '近7天');
    assert.deepEqual(res.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave');
    assert.deepEqual(res.missing, ['pay_amt_ratio']);
    assert.deepEqual(res.rows.map((x) => x.indicator), NAMED);
    assert.deepEqual(res.rows[0], { indicator: 'pay_amt', label: '搜索用户支付金额', present: true, unit: 'fen', unitCode: 3, value: 120000, lastValue: 100000, changeRatio: 0.2 });
    assert.deepEqual(res.rows[1], { indicator: 'pay_cnt', label: '搜索订单量', present: true, unit: 'count', unitCode: 5, value: 30, lastValue: 40, changeRatio: -0.25 });
    assert.deepEqual(res.rows[2], { indicator: 'pay_amt_ratio', label: null, present: false, unit: null, unitCode: null, value: null, lastValue: null, changeRatio: null });
    assert.deepEqual(res.rows.map((x) => x.label), ['搜索用户支付金额', '搜索订单量', null, '搜索曝光人数', '搜索点击率', '搜索点击成交率']);
    assert.equal(res.rows[4].unit, 'ratio');
    // a real zero stays 0 (search_show_ucnt changeRatio is 0, not null)
    assert.equal(res.rows[3].changeRatio, 0);
});

test('search-overview: an indicator the card carries beyond the named ones follows them; a cell with no number stays null', () => {
    const values = { ...OVERVIEW_VALUES, extra_metric: { index_value: { value: { unit: 6 } } } };
    const { rows, missing } = indicatorRows(overviewAnswer(values, ['pay_amt']));
    assert.deepEqual(rows.map((x) => x.indicator), ['pay_amt', 'pay_cnt', 'search_show_ucnt', 'search_click_ratio', 'search_click_pay_ucnt_ratio', 'extra_metric']);
    assert.deepEqual(missing, []);
    assert.deepEqual(rows[5], { indicator: 'extra_metric', label: null, present: true, unit: 'none', unitCode: 6, value: null, lastValue: null, changeRatio: null });
});

test('search-overview: a cell whose unit is 6 has no value even when the platform sends a number next to it ({ unit: 6, value: 0 } is "-", not zero)', async () => {
    const none = { unit: 6, value: 0 };
    const values = {
        ...OVERVIEW_VALUES,
        pay_amt: { index_value: { value: none, last_value: none, out_period_ratio: none } },
        // ... while a genuine zero of a real unit stays 0
        pay_cnt: iv(0, 5, 0, 0),
    };
    const r = await run(['compass', 'search-overview'], fakeTransport(() => overviewAnswer(values, NAMED)));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().rows.map((x) => [x.indicator, x]));
    assert.deepEqual(by.pay_amt, { indicator: 'pay_amt', label: '搜索用户支付金额', present: true, unit: 'none', unitCode: 6, value: null, lastValue: null, changeRatio: null });
    assert.deepEqual(by.pay_cnt, { indicator: 'pay_cnt', label: '搜索订单量', present: true, unit: 'count', unitCode: 5, value: 0, lastValue: 0, changeRatio: 0 });
    // a ratio cell of unit 6 beside a real value: only that one figure is unknown
    const mixed = { ...OVERVIEW_VALUES, pay_amt: { index_value: { value: { unit: 3, value: 500 }, last_value: { unit: 3, value: 250 }, out_period_ratio: none } } };
    const m = await run(['compass', 'search-overview'], fakeTransport(() => overviewAnswer(mixed, NAMED)));
    assert.deepEqual([m.json().rows[0].value, m.json().rows[0].lastValue, m.json().rows[0].changeRatio], [500, 250, null]);
});

test('search-overview: a legit empty card (one empty row) lists every named indicator as absent, exit 0', async () => {
    const r = await run(['compass', 'search-overview'], fakeTransport(() => overviewAnswer({}, ['pay_amt', 'pay_cnt'])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().missing, ['pay_amt', 'pay_cnt']);
    assert.deepEqual(r.json().rows.map((x) => x.present), [false, false]);
});

test('search-overview: a changed answer is SCHEMA_MISMATCH, never "no search data"', async () => {
    const good = overviewAnswer(OVERVIEW_VALUES);
    const cases = {
        'empty data list': (a) => { a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value.data = []; },
        'data is an object': (a) => { a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value.data = {}; },
        'data row is a string': (a) => { a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value.data = ['x']; },
        'two data rows (which one is the shop\'s?)': (a) => { const c = a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value; c.data.push(JSON.parse(JSON.stringify(c.data[0]))); },
        'basic_meta missing': (a) => { delete a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value.basic_meta; },
        'basic_meta row without a name': (a) => { a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value.basic_meta = [{}]; },
        'index_value missing': (a) => { a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value.data[0].pay_cnt = {}; },
        'card missing': (a) => { delete a.data.module_data.mall_search_core_data.compass_general_multi_index_card_value; },
        'module missing': (a) => { a.data.module_data = {}; },
        'data missing': (a) => { delete a.data; },
    };
    for (const [name, damage] of Object.entries(cases)) {
        const a = JSON.parse(JSON.stringify(good));
        damage(a);
        const r = await run(['compass', 'search-overview'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('search-overview: the platform\'s own refusal passes through with its code and words; a login answer is 77', async () => {
    const refused = await run(['compass', 'search-overview'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    const login = await run(['compass', 'search-overview'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('search-overview: --raw keeps the whole answer (and still checks it)', async () => {
    const answer = overviewAnswer(OVERVIEW_VALUES, NAMED);
    const r = await run(['compass', 'search-overview', '--raw'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, answer);
    assert.equal(r.json().rows, undefined);
    const broken = await run(['compass', 'search-overview', '--raw'], fakeTransport(() => ({ st: 0, msg: '', data: {} })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('search-overview: usage errors send nothing (no other window is offered, so --date is an unknown option)', async () => {
    const fake = fakeTransport(() => { throw new Error('must not send'); });
    for (const argv of [
        ['--date', '2026-09-27'], ['--date-type', '20'], ['--days', '1'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra'],
    ]) {
        const r = await run(['compass', 'search-overview', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
});

test('search-overview over HTTP: the date configuration, then the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one data request', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withPickerFetch(() => overviewAnswer(OVERVIEW_VALUES, NAMED)));
    const a = await runHttp(['compass', 'search-overview', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE, '/compass_api/shop/mall/search_analysis/overview_data'], 'the configuration first, then the page\'s request');
    assert.deepEqual([...new URL(ok.calls[0].url).searchParams], [['data_type', 'compass_search_core_data'], ['path', '/shop/search/traffic-analysis']]);
    assert.equal(Object.fromEntries(Object.entries(ok.calls[0].headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.equal(dataCalls(ok).length, 1);
    const url = new URL(dataCalls(ok)[0].url);
    assert.equal(dataCalls(ok)[0].method, 'GET');
    assert.equal(url.origin + url.pathname, 'https://compass.jinritemai.com/compass_api/shop/mall/search_analysis/overview_data');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', operate_type: '0', content_type: '0',
    });
    assert.equal(a.json().transport.kind, 'http');
    assert.equal(a.json().transport.platformRequests, 2, 'the configuration read is one request more than the page\'s request alone');
    assert.equal(a.json().rows.length, 6);

    const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const b = await runHttp(['compass', 'search-overview', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(empty).length, 1, 'no retry');
    assert.equal(b.out, '');

    // an early-hours configuration over HTTP: the data request carries the picker's last day, and the note is there
    const early = fakeFetch(withPickerFetch(() => overviewAnswer(OVERVIEW_VALUES, NAMED), () => pickerConfig({ latest: LATEST_EARLY })));
    const c = await runHttp(['compass', 'search-overview', '--transport', 'http', '--session-file', file], { fetch: early, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(c.code, 0, c.err);
    assert.equal(new URL(dataCalls(early)[0].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.match(c.err, /\[WINDOW_NOT_YESTERDAY\]/);

    // a wall on the configuration: nothing is asked after it, nothing is retried
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp(['compass', 'search-overview', '--transport', 'http', '--session-file', file], { fetch: wall, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1);
});

// --- compass search-overview reads its page's date picker first --------------------------------------------------------
// The 搜索 › 流量分析 page (/shop/search/traffic-analysis) asks GET data_range_v2 three times on load (capture search-overview.json, 2026-09-28: records 163 and 165 with data_type search_operation_diagnosis,
// 166 with compass_search_core_data) and then overview_data (170) and overview_data_trend (171). The page code says which picker the core data follows: the context provider of the page builds
// its picker with bizType "compass_search_core_data" (search_traffic_analysis.ad0bff86.js @17731), the picker's onChange writes its dateValue into the page's core-data store (@193612), and
// the store's getCoreData / getDetailData send overview_data / overview_data_trend with that dateValue (@132568); the diagnosis section has its own picker, search_operation_diagnosis (@126431).
// At 02:38 on 2026-10-10 `dy compass search-overview` answered [PLATFORM_ERROR] st 621100702 「系统内部异常，请稍后重试」 (not the date refusal st 100008).

const OVERVIEW_PATH = '/compass_api/shop/mall/search_analysis/overview_data';
const OVERVIEW_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/search_analysis/overview_data?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&operate_type=0&content_type=0';

pickerCommandTests({
    name: 'compass search-overview', run, fakeOf: fakeTransport, argv: ['compass', 'search-overview'], ok: () => overviewAnswer(OVERVIEW_VALUES, NAMED),
    picker: { biz: 'compass_search_core_data', path: '/shop/search/traffic-analysis' }, mod: searchOverview, label: '罗盘搜索概况', windowName: '近7天',
    dataPaths: [OVERVIEW_PATH], before: { url: OVERVIEW_URL_BEFORE, headers: [] }, result: 'market', otherShape: overviewAnswer(OVERVIEW_VALUES, NAMED),
});

// ---- search-terms ----------------------------------------------------------------------------------------------------

import * as searchTerms from '../src/commands/compass/search-terms.mjs';
import { termRow } from '../src/commands/compass/search-terms.mjs';
COMMANDS.compass['search-terms'] = searchTerms;

const FIRST = '2000000011';
const SECOND = '2000000022';
const cateList = (over = {}) => ({
    st: 0, msg: '',
    data: {
        cate_id: SECOND, cate_name: '测试类目', industry_id: '9', industry_name: '测试行业',
        cate_list: [{ cate_id: '9', cate_name: '测试行业', children: [
            { cate_id: FIRST, cate_name: '一级A', children: [{ cate_id: SECOND, cate_name: '二级A', children: [] }, { cate_id: '2000000023', cate_name: '二级B', children: [] }] },
            { cate_id: '2000000012', cate_name: '一级B', children: [{ cate_id: '2000000031', cate_name: '二级C', children: [] }] },
        ] }],
        ...over,
    },
});
const range = (lower, upper, unit, ratio) => ({
    cell_type: 2, index_values: { extra_value: { lower: { unit, value: lower }, upper: { unit, value: upper } }, out_period_ratio: { unit: 4, value: ratio } },
});
const termRowFixture = (rank, query, extra = {}) => ({
    cell_info: {
        rank: { cell_type: 1, value: { unit: 5, value: rank } },
        query: { cell_type: 1, value: { unit: 1, value_str: query } },
        search_show_ucnt: range(1000, 2000, 5, 0.1), search_ucnt: range(500, 800, 5, -0.2), pay_amt: range(100000, 200000, 3, 0),
        product_show_ucnt: range(300, 600, 5, 0.5), prod_show_click_ratio: range(0.1, 0.2, 4, 0.01), prod_click_pay_ratio: range(0.01, 0.02, 4, -0.05),
        is_cate_query: { cell_type: 2, index_values: { value: { unit: 5, value: 1 } } },
        hot_product: { cell_type: 70, product_list: [{
            product_id: '3000000000000000001', product_name: '测试商品A', product_status: 0, product_audit_status: 3,
            product_image: 'https://example.invalid/a.png', detail_h5_url: 'https://example.invalid/a',
        }] },
        shop_show_product: { cell_type: 70 }, shop_product_diagnosis: { cell_type: 62 },
        origin_search_cate_id: { cell_type: 1, value: { unit: 1 } },
        ...extra,
    },
});
const termsAnswer = (rows, total, pageNo = 1, pageSize = 10) => ({
    st: 0, msg: '',
    data: { module_data: { info_list: {
        compass_general_table_value: { basic_meta: [], data: rows, data_key_list: [], meta: [], page_result: { page_no: pageNo, page_size: pageSize, total } },
        data_type: 600,
    } } },
});
const pathOf = (req) => new URL(req.url).pathname;
const CATE_PATH = '/compass_api/config_center/category/cate_list';
const TERMS_PATH = '/compass_api/shop/mall/search_analysis/industry_words/compass_rank_v3';

/** A transport for the word list: answers cate_list and pages of words (`total` words in all, ranks 1…). */
function termsTransport({ total = 3, cate = cateList(), rowsOf = (rank) => termRowFixture(rank, `词${rank}`) } = {}) {
    return fakeTransport((req) => {
        if (pathOf(req) === CATE_PATH) return cate;
        const query = q(req);
        const size = Number(query.page_size);
        const from = (Number(query.page_no) - 1) * size;
        const rows = [];
        for (let i = from + 1; i <= Math.min(total, from + size); i += 1) rows.push(rowsOf(i));
        return termsAnswer(rows, total, Number(query.page_no), size);
    });
}

test('search-terms: reads the default category first, then sends the page\'s request; rows carry ranges, units and hot products', async () => {
    const fake = termsTransport({ total: 3 });
    const r = await run(['compass', 'search-terms'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH, TERMS_PATH]);
    assert.deepEqual(q(fake.sent[0]), { level: '4', scene: '9', default_cate_to_level: '2' });
    assert.equal(fake.sent[1].method, 'GET');
    assert.equal(fake.sent[1].body, null);
    assert.deepEqual(q(fake.sent[1]), {
        page_no: '1', page_size: '10', rank_type: '1', search_intent: '0', sort_field: '', is_asc: 'false',
        date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '', is_activity: 'false',
        industry_id: '9', cate_id: SECOND, category_id: SECOND, total_cate_id: `${FIRST},${SECOND}`,
        index_selected: 'search_show_ucnt,search_ucnt,pay_amt,product_show_ucnt,prod_show_click_ratio,prod_click_pay_ratio',
    });
    const res = r.json();
    assert.equal(res.command, 'search-terms');
    assert.deepEqual(res.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave');
    assert.deepEqual(res.category, {
        industryId: '9', categoryId: `${FIRST},${SECOND}`, source: 'default (cate_list scene 9)', industryName: '测试行业', categoryName: '测试类目',
    });
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.deepEqual(res.rows.map((x) => [x.rank, x.query]), [[1, '词1'], [2, '词2'], [3, '词3']]);
    assert.deepEqual(res.rows[0].metrics.pay_amt, { unit: 'fen', unitCode: 3, value: null, lower: 100000, upper: 200000, changeRatio: 0 });
    assert.deepEqual(res.rows[0].metrics.search_ucnt, { unit: 'count', unitCode: 5, value: null, lower: 500, upper: 800, changeRatio: -0.2 });
    assert.deepEqual(res.rows[0].metrics.prod_show_click_ratio, { unit: 'ratio', unitCode: 4, value: null, lower: 0.1, upper: 0.2, changeRatio: 0.01 });
    assert.deepEqual(Object.keys(res.rows[0].metrics), ['search_show_ucnt', 'search_ucnt', 'pay_amt', 'product_show_ucnt', 'prod_show_click_ratio', 'prod_click_pay_ratio']);
    assert.equal(res.rows[0].isCategoryQuery, true);
    assert.deepEqual(res.rows[0].hotProducts, [{ productId: '3000000000000000001', name: '测试商品A', status: 0, statusName: 'ONSALE', auditStatus: 3 }]);
    assert.doesNotMatch(r.out, /example\.invalid/, 'images and page links are not projected');
});

test('search-terms: --industry-id and --category-id skip the category lookup and are sent as given', async () => {
    const fake = termsTransport({ total: 1 });
    const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1234567890,1234567891'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [TERMS_PATH]);
    const query = q(fake.sent[0]);
    assert.deepEqual([query.industry_id, query.cate_id, query.category_id, query.total_cate_id], ['7', '1234567891', '1234567891', '1234567890,1234567891']);
    assert.deepEqual(r.json().category, { industryId: '7', categoryId: '1234567890,1234567891', source: 'given' });
});

test('search-terms: a legit empty list (rows [] and total 0) is a complete, empty result', async () => {
    const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => termsAnswer([], 0)));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.complete, true);
});

test('search-terms: a missing value is null, a real zero stays 0, a cell with no number keeps unit none', () => {
    const row = termRow(termRowFixture(4, '词', {
        pay_amt: { cell_type: 2, index_values: { extra_value: { lower: { unit: 3, value: 0 }, upper: { unit: 3, value: 500 } } } },
        search_ucnt: { cell_type: 2, index_values: { value: { unit: 6 } } },
        is_cate_query: { cell_type: 2, index_values: { value: { unit: 5, value: 0 } } },
        hot_product: { cell_type: 70 },
    }));
    assert.deepEqual(row.metrics.pay_amt, { unit: 'fen', unitCode: 3, value: null, lower: 0, upper: 500 });
    assert.deepEqual(row.metrics.search_ucnt, { unit: 'none', unitCode: 6, value: null, lower: null, upper: null });
    assert.equal(row.isCategoryQuery, false);
    assert.equal(row.hotProducts, null, 'a cell without its list is unknown, not "no products"');
    const bare = termRow({ cell_info: { query: { value: { unit: 1, value_str: 'x' } } } });
    assert.equal(bare.rank, null);
    assert.equal(bare.metrics.pay_amt, null);
    assert.equal(bare.isCategoryQuery, null);
});

test('search-terms: a cell whose unit is 6 has no number even when the platform sends one ({ unit: 6, value: 0 }); its flag is unknown, not false', () => {
    const none = { unit: 6, value: 0 };
    const row = termRow(termRowFixture(4, '词', {
        pay_amt: { cell_type: 2, index_values: { extra_value: { lower: none, upper: none }, out_period_ratio: none } },
        search_ucnt: { cell_type: 2, index_values: { value: none, out_period_ratio: { unit: 4, value: 0 } } },
        is_cate_query: { cell_type: 2, index_values: { value: none } },
    }));
    assert.deepEqual(row.metrics.pay_amt, { unit: 'none', unitCode: 6, value: null, lower: null, upper: null, changeRatio: null });
    assert.deepEqual(row.metrics.search_ucnt, { unit: 'none', unitCode: 6, value: null, lower: null, upper: null, changeRatio: 0 }, 'a real 0 ratio beside it stays 0');
    assert.equal(row.isCategoryQuery, null);
    assert.equal(termRow(termRowFixture(4, '词', { is_cate_query: { cell_type: 2, index_values: { value: { unit: 5, value: 0 } } } })).isCategoryQuery, false);
});

test('search-terms: a metric cell in the other encoding the tables use (cell_type 1, value { unit, value }) is a metric cell too', async () => {
    const a = termsAnswer([termRowFixture(1, '词1', { search_ucnt: { cell_type: 1, value: { unit: 5, value: 777 } } })], 1);
    const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows[0].metrics.search_ucnt, { unit: 'count', unitCode: 5, value: 777, lower: null, upper: null });
});

test('search-terms: a row that lacks one of its six metric cells is SCHEMA_MISMATCH (deleted, null, text, empty), never a row of null metrics', async () => {
    for (const m of ['search_show_ucnt', 'search_ucnt', 'pay_amt', 'product_show_ucnt', 'prod_show_click_ratio', 'prod_click_pay_ratio']) {
        for (const [form, bad] of [['deleted', undefined], ['null', null], ['text', 'x'], ['empty', {}], ['without its payload', { cell_type: 2 }]]) {
            const a = termsAnswer([termRowFixture(1, '词1'), termRowFixture(2, '词2')], 2);
            const cells = a.data.module_data.info_list.compass_general_table_value.data[1].cell_info;
            if (bad === undefined) delete cells[m]; else cells[m] = bad;
            const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => a));
            assert.equal(r.code, 1, `${m} ${form}`);
            assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*row 1 of "data" has no "${m}" cell`), `${m} ${form}`);
            assert.equal(r.out, '', `${m} ${form}: nothing is printed as a result`);
        }
    }
});

test('search-terms: a first page with no rows while the platform counts some is SCHEMA_MISMATCH, not an empty list', async () => {
    const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => termsAnswer([], 4711)));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*page 1 carries no rows although "total" counts 4711/);
    assert.equal(r.out, '');
});

test('search-terms: a changed answer is SCHEMA_MISMATCH, never an empty list', async () => {
    const good = termsAnswer([termRowFixture(1, '词1')], 1);
    const damage = {
        'data missing': (a) => { delete a.data; },
        'module_data missing': (a) => { delete a.data.module_data; },
        'info_list missing': (a) => { delete a.data.module_data.info_list; },
        'table missing': (a) => { delete a.data.module_data.info_list.compass_general_table_value; },
        'row list missing': (a) => { delete a.data.module_data.info_list.compass_general_table_value.data; },
        'row list is an object': (a) => { a.data.module_data.info_list.compass_general_table_value.data = {}; },
        'row list is null': (a) => { a.data.module_data.info_list.compass_general_table_value.data = null; },
        'row without cell_info': (a) => { a.data.module_data.info_list.compass_general_table_value.data = [{}]; },
        'row without the word': (a) => { delete a.data.module_data.info_list.compass_general_table_value.data[0].cell_info.query; },
        'row without a rank': (a) => { delete a.data.module_data.info_list.compass_general_table_value.data[0].cell_info.rank; },
        'word cell without text': (a) => { a.data.module_data.info_list.compass_general_table_value.data[0].cell_info.query = { value: { unit: 1 } }; },
        'page_result missing': (a) => { delete a.data.module_data.info_list.compass_general_table_value.page_result; },
        'total missing': (a) => { delete a.data.module_data.info_list.compass_general_table_value.page_result.total; },
        'total is text': (a) => { a.data.module_data.info_list.compass_general_table_value.page_result.total = 'many'; },
        'total is negative': (a) => { a.data.module_data.info_list.compass_general_table_value.page_result.total = -1; },
    };
    for (const [name, apply] of Object.entries(damage)) {
        const a = JSON.parse(JSON.stringify(good));
        apply(a);
        const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('search-terms: a default category the tree does not confirm is SCHEMA_MISMATCH and no word request is sent', async () => {
    const bad = {
        'cate_id not in the tree': cateList({ cate_id: '2999999999' }),
        'cate_id at the first level only': cateList({ cate_id: FIRST }),
        'industry differs from the tree root': cateList({ industry_id: '5' }),
        'industry id not numeric': cateList({ industry_id: 'x' }),
        'cate_id missing': cateList({ cate_id: undefined }),
        'cate_list is an object': cateList({ cate_list: {} }),
        'the default occurs under two first-level parents': cateList({ cate_list: [{ cate_id: '9', cate_name: 'x', children: [
            { cate_id: FIRST, cate_name: 'a', children: [{ cate_id: SECOND, cate_name: 'b', children: [] }] },
            { cate_id: '2000000012', cate_name: 'c', children: [{ cate_id: SECOND, cate_name: 'b', children: [] }] },
        ] }] }),
    };
    for (const [name, cate] of Object.entries(bad)) {
        const fake = termsTransport({ cate });
        const r = await run(['compass', 'search-terms'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.deepEqual(fake.sent.map(pathOf), [CATE_PATH], `${name}: only the lookup was sent`);
    }
});

test('search-terms: a platform business error passes through with its code and words; a login answer is 77 (either request)', async () => {
    const refused = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    const login = await run(['compass', 'search-terms'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const lookupRefused = await run(['compass', 'search-terms'], fakeTransport((req) => (pathOf(req) === CATE_PATH ? { st: 5, msg: '没有权限' } : termsAnswer([], 0))));
    assert.equal(lookupRefused.code, 1);
    assert.match(lookupRefused.err, /PLATFORM_ERROR.*st 5 — 没有权限/);
});

test('search-terms: paging — several pages, --max-pages, --limit, a page cap ends the read incomplete, default is one page', async () => {
    const two = termsTransport({ total: 5 });
    const all = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '5'], two);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(two.sent.map((x) => q(x).page_no), ['1', '2', '3']);
    assert.deepEqual(two.sent.map((x) => q(x).page_size), ['2', '2', '2']);
    assert.deepEqual(all.json().rows.map((x) => x.rank), [1, 2, 3, 4, 5]);
    assert.equal(all.json().complete, true);
    assert.equal(all.json().pages, 3);

    const capped = termsTransport({ total: 5 });
    const c = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '2'], capped);
    assert.equal(capped.sent.length, 2);
    assert.equal(c.json().returned, 4);
    assert.equal(c.json().total, 5);
    assert.equal(c.json().complete, false, 'the cap ended it');

    const limited = termsTransport({ total: 50 });
    const l = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--limit', '3'], limited);
    assert.equal(limited.sent.length, 2, '--limit 3 at 2 a page needs two requests, not the default one');
    assert.deepEqual(l.json().rows.map((x) => x.rank), [1, 2, 3]);
    assert.equal(l.json().complete, false);

    const dflt = termsTransport({ total: 50 });
    const d = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2'], dflt);
    assert.equal(dflt.sent.length, 1, 'conservative default: the first page only');
    assert.equal(d.json().returned, 10);
    assert.equal(d.json().complete, false);

    // a short last page: the total is reached, the read is complete
    const short = fakeTransport((req) => termsAnswer(Number(q(req).page_no) === 1 ? [termRowFixture(1, 'a'), termRowFixture(2, 'b')] : [termRowFixture(3, 'c')], 3));
    const s = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '9'], short);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().returned, 3);
    assert.equal(s.json().complete, true);
    // an empty page while the platform's own total says more: the read stops, and says it is not complete
    const dry = fakeTransport((req) => termsAnswer(Number(q(req).page_no) === 1 ? [termRowFixture(1, 'a'), termRowFixture(2, 'b')] : [], 99));
    const e = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '9'], dry);
    assert.equal(e.code, 0, e.err);
    assert.equal(e.json().returned, 2);
    assert.equal(e.json().total, 99);
    assert.equal(e.json().complete, false);
});

test('search-terms: a page that repeats the first row of an earlier page is refused; the same word on two pages is listed as a duplicate', async () => {
    const again = fakeTransport(() => termsAnswer([termRowFixture(1, 'a'), termRowFixture(2, 'b')], 9));
    const r = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '3'], again);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*opens with the same first row as page 1/);
    assert.equal(r.out, '');

    const shifted = fakeTransport((req) => termsAnswer(Number(q(req).page_no) === 1
        ? [termRowFixture(1, 'a'), termRowFixture(2, 'b')] : [termRowFixture(3, 'b'), termRowFixture(4, 'c')], 4));
    const s = await run(['compass', 'search-terms', '--industry-id', '7', '--category-id', '1,2', '--page-size', '2', '--max-pages', '2'], shifted);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, ['b']);
});

test('search-terms: usage errors are raised before anything is sent', async () => {
    const fake = fakeTransport(() => { throw new Error('must not send'); });
    const cases = [
        [['--industry-id', '7'], /together/],
        [['--category-id', '1,2'], /together/],
        [['--industry-id', 'x', '--category-id', '1,2'], /--industry-id must be digits/],
        [['--industry-id', '7', '--category-id', '12'], /first-level id>,<second-level id>/],
        [['--industry-id', '7', '--category-id', '1,2,3'], /first-level id>,<second-level id>/],
        [['--industry-id', '7', '--category-id', '1,x'], /first-level id>,<second-level id>/],
        [['--page-size', '11'], /at most 10/],
        [['--page-size', '0'], /positive integer/],
        [['--limit', '0'], /positive integer/],
        [['--max-pages', 'abc'], /positive integer/],
        [['--date', '2026-09-27'], /unknown option --date/],
    ];
    for (const [argv, message] of cases) {
        const r = await run(['compass', 'search-terms', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
});

test('search-terms: --raw returns the rows as the platform sent them', async () => {
    const row = termRowFixture(1, '词1');
    const r = await run(['compass', 'search-terms', '--raw', '--industry-id', '7', '--category-id', '1,2'], fakeTransport(() => termsAnswer([row], 1)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [row]);
});


// --- compass search-terms reads its page's date picker first -----------------------------------------------------------
// Both pages that show this list (搜索 › 搜索词, /shop/search/drainage-terms, and 市场 › 搜索榜, /shop/chance/rank-search) ask GET data_range_v2 with data_type search_operation_word_rank (and their
// own path) once, then cate_list, then compass_rank_v3 (captures search-terms.json: records 194, 215, 225; rank-search.json: 65, 85, 86). The list is one component embedded in both pages
// (shop_market/static/js/8222.cd6290d2.js @76888): its picker has bizType "search_operation_word_rank" and its request takes date_value from that picker. The command takes the 搜索词 page's path.
// At 02:38 on 2026-10-10 `dy compass search-terms` answered [PLATFORM_ERROR] st 100008 「日期校验失败」 on page 1. The command has no HTTP form (HTTP_UNSUPPORTED).

const TERMS_ARGV = ['compass', 'search-terms', '--industry-id', '9', '--category-id', `${FIRST},${SECOND}`];
const TERMS_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/search_analysis/industry_words/compass_rank_v3?page_no=1&page_size=10&rank_type=1&search_intent=0&sort_field=&is_asc=false&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&industry_id=9&cate_id=2000000022&category_id=2000000022&total_cate_id=2000000011%2C2000000022&index_selected=search_show_ucnt%2Csearch_ucnt%2Cpay_amt%2Cproduct_show_ucnt%2Cprod_show_click_ratio%2Cprod_click_pay_ratio';
const termsOk = (req) => (pathOf(req) === CATE_PATH ? cateList() : termsAnswer([termRowFixture(1, '词1'), termRowFixture(2, '词2')], 2, 1, 10));

pickerCommandTests({
    name: 'compass search-terms', run, fakeOf: fakeTransport, argv: TERMS_ARGV, ok: termsOk,
    picker: { biz: 'search_operation_word_rank', path: '/shop/search/drainage-terms' }, mod: searchTerms, label: '搜索词榜', windowName: '近7天',
    dataPaths: [TERMS_PATH], before: { url: TERMS_URL_BEFORE, headers: [] }, result: 'market', rawKey: 'rows', otherShape: termsAnswer([termRowFixture(1, '词1')], 1, 1, 10),
});

test('compass search-terms: the date configuration comes before the default-category lookup, and both before the list', async () => {
    const early = fakeTransport(termsOk, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'search-terms'], early);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(early.order), [RANGE, CATE_PATH, TERMS_PATH]);
    assert.deepEqual(q(early.sent[0]), { level: '4', scene: '9', default_cate_to_level: '2' });
    assert.deepEqual([q(early.sent[1]).begin_date, q(early.sent[1]).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1);
    // a configuration that cannot be read ends the run before the category is looked up
    const refused = fakeTransport(() => { throw new Error('must not send'); }, { config: { st: 7, msg: '测试拒绝' } });
    const f = await run(['compass', 'search-terms'], refused);
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 搜索词榜 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
    assert.deepEqual(pathsOf(refused.order), [RANGE]);
});

test('compass search-terms: paging reads the configuration once - every page carries the same window, one note', async () => {
    const fake = termsTransport({ total: 25 });
    const withEarly = withPickerConfig(fake, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run([...TERMS_ARGV, '--max-pages', '3'], withEarly);
    assert.equal(r.code, 0, r.err);
    assert.equal(withEarly.configs.length, 1);
    assert.deepEqual(withEarly.sent.map((x) => q(x).page_no), ['1', '2', '3']);
    for (const req of withEarly.sent) assert.deepEqual([q(req).begin_date, q(req).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.json().pages, 3);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
});

test('compass search-terms over HTTP (the command has none in the field - HTTP_UNSUPPORTED - but the form is exercised): the configuration first through fetch, then the list with its window', async () => {
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch(({ url }) => (url.pathname === CATE_PATH ? cateList() : termsAnswer([termRowFixture(1, '词1')], 1, 1, 10)), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'search-terms', '--transport', 'http', '--session-file', file, '--industry-id', '9', '--category-id', `${FIRST},${SECOND}`], { fetch: f, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, TERMS_PATH]);
    assert.deepEqual([...new URL(f.calls[0].url).searchParams], [['data_type', 'search_operation_word_rank'], ['path', '/shop/search/drainage-terms']]);
    assert.equal(new URL(f.calls[1].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more');
    assert.equal(r.json().window.endsYesterday, false);
});

// ---- search-trend ----------------------------------------------------------------------------------------------------

const DAYS = ['09/22', '09/23', '09/24', '09/25', '09/26', '09/27', '09/28'];
const trendPoints = (name, ys, days = DAYS) => ys.map((y, i) => ({ index_name: name, x_str: days[i], y }));
const trendAnswer = (over = {}, days = DAYS) => ({
    st: 0, msg: '',
    data: { module_data: {
        mall_search_core_data: { compass_general_multi_index_card_value: {
            basic_meta: [{ index_name: 'pay_amt' }], data: [{ pay_amt: { index_value: { value: { unit: 4, value: 0.25 }, benchmark: { unit: 3, value: 5 }, extra_value: {} } } }], meta: [],
        }, data_type: 602 },
        mall_search_core_data_trend: { data_type: 603, unify_chart_info: {
            axis_config: [
                { index_name: 'pay_amt', index_display: '本店搜索用户支付金额', index_tip: '' },
                { index_name: 'pay_amt_medium_benchmark', index_display: '同行基准', index_tip: '说明' },
                { index_name: 'pay_amt_good_benchmark', index_display: '同行标杆', index_tip: '说明' },
                { index_name: 'pay_amt_top_benchmark', index_display: '同行顶尖', index_tip: '说明' },
            ],
            axis_data: {
                pay_amt: trendPoints('pay_amt', [100, 0, 300, 400, 500, 600, 700], days),
                pay_amt_good_benchmark: trendPoints('pay_amt_good_benchmark', [2000, 2000, 2100, 2100, 2200, 2200, 2300], days),
                pay_amt_medium_benchmark: trendPoints('pay_amt_medium_benchmark', [1000, 1000, 1100, 1100, 1200, 1200, 1300], days),
                pay_amt_top_benchmark: trendPoints('pay_amt_top_benchmark', [3000, 3000, 3100, 3100, 3200, 3200, 3300], days),
            },
            chart_type: 1, item_type: 0, unit_type: { pay_amt: 3, pay_amt_good_benchmark: 3, pay_amt_medium_benchmark: 3, pay_amt_top_benchmark: 3 },
            extra: { diagnosis: '测试诊断', pay_amt_self: '2800' },
            ...over,
        } },
    } },
});
const chartOf = (a) => a.data.module_data.mall_search_core_data_trend.unify_chart_info;
const TREND_PATH = '/compass_api/shop/mall/search_analysis/overview_data_trend';

test('search-trend: the page request (pay_amt only, 近7天), four series with the page\'s labels, units and window dates', async () => {
    const fake = fakeTransport(() => trendAnswer());
    const r = await run(['compass', 'search-trend'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(new URL(fake.sent[0].url).pathname, TREND_PATH);
    assert.deepEqual(q(fake.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', operate_type: '0', content_type: '0',
        index_name: 'pay_amt', version: '1', trend_type: 'pay_amt',
    });
    const res = r.json();
    assert.equal(res.command, 'search-trend');
    assert.equal(res.indicator, 'pay_amt');
    assert.deepEqual(res.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave');
    assert.deepEqual(res.series.map((x) => x.name), ['pay_amt', 'pay_amt_good_benchmark', 'pay_amt_medium_benchmark', 'pay_amt_top_benchmark']);
    assert.deepEqual(res.series.map((x) => x.label), ['本店搜索用户支付金额', '同行标杆', '同行基准', '同行顶尖']);
    assert.deepEqual(res.series[0], {
        name: 'pay_amt', label: '本店搜索用户支付金额', unit: 'fen', unitCode: 3,
        points: [
            { date: '2026-09-22', label: '09/22', value: 100 }, { date: '2026-09-23', label: '09/23', value: 0 }, { date: '2026-09-24', label: '09/24', value: 300 },
            { date: '2026-09-25', label: '09/25', value: 400 }, { date: '2026-09-26', label: '09/26', value: 500 }, { date: '2026-09-27', label: '09/27', value: 600 },
            { date: '2026-09-28', label: '09/28', value: 700 },
        ],
    });
    assert.equal(res.series[0].points[1].value, 0, 'a real zero day stays 0');
    assert.doesNotMatch(r.out, /测试诊断|2800/, 'the page\'s diagnosis texts and figures are not projected');
});

test('search-trend: a point whose MM/DD is not a window day has date null; an empty PEER line is legit (passed through); an unmapped unit keeps its code', async () => {
    const a = trendAnswer();
    chartOf(a).axis_data.pay_amt[0].x_str = '01/01';
    chartOf(a).axis_data.pay_amt_top_benchmark = [];
    chartOf(a).unit_type.pay_amt_good_benchmark = 99;
    const r = await run(['compass', 'search-trend'], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().series.map((x) => [x.name, x]));
    assert.equal(by.pay_amt.points[0].date, null);
    assert.equal(by.pay_amt.points[0].label, '01/01');
    assert.deepEqual(by.pay_amt_top_benchmark.points, []);
    assert.deepEqual([by.pay_amt_good_benchmark.unit, by.pay_amt_good_benchmark.unitCode], [null, 99]);
});

test('search-trend: the points of a series whose unit_type is 6 (no value) carry no number, whatever y says; the other series keep theirs', async () => {
    const a = trendAnswer();
    chartOf(a).unit_type.pay_amt_medium_benchmark = 6;
    const r = await run(['compass', 'search-trend'], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().series.map((x) => [x.name, x]));
    assert.deepEqual([by.pay_amt_medium_benchmark.unit, by.pay_amt_medium_benchmark.unitCode], ['none', 6]);
    assert.deepEqual(by.pay_amt_medium_benchmark.points.map((p) => p.value), Array(7).fill(null));
    assert.deepEqual(by.pay_amt.points.map((p) => p.value), [100, 0, 300, 400, 500, 600, 700], 'a real zero of a real unit stays 0');
});

test('search-trend: a changed answer is SCHEMA_MISMATCH', async () => {
    const damage = {
        'data missing': (a) => { delete a.data; },
        'module_data missing': (a) => { a.data.module_data = {}; },
        'chart missing': (a) => { delete a.data.module_data.mall_search_core_data_trend.unify_chart_info; },
        'axis_data missing': (a) => { delete chartOf(a).axis_data; },
        'axis_data is a list': (a) => { chartOf(a).axis_data = []; },
        'the requested series missing': (a) => { delete chartOf(a).axis_data.pay_amt; },
        'a series is an object': (a) => { chartOf(a).axis_data.pay_amt_good_benchmark = {}; },
        'a point without y': (a) => { delete chartOf(a).axis_data.pay_amt[3].y; },
        'a point y is text': (a) => { chartOf(a).axis_data.pay_amt[3].y = '5'; },
        'a point without x_str': (a) => { delete chartOf(a).axis_data.pay_amt[3].x_str; },
        'unit_type missing': (a) => { delete chartOf(a).unit_type; },
        'axis_config missing': (a) => { delete chartOf(a).axis_config; },
        'axis_config entry without a name': (a) => { chartOf(a).axis_config = [{}]; },
        'the requested series has six days for a seven-day window': (a) => { chartOf(a).axis_data.pay_amt.pop(); },
        'the requested series has eight days': (a) => { chartOf(a).axis_data.pay_amt.push({ index_name: 'pay_amt', x_str: '09/29', y: 1 }); },
        'the requested series is empty': (a) => { chartOf(a).axis_data.pay_amt = []; },
        'a peer line with three of the seven days': (a) => { chartOf(a).axis_data.pay_amt_top_benchmark = chartOf(a).axis_data.pay_amt_top_benchmark.slice(0, 3); },
    };
    for (const [name, apply] of Object.entries(damage)) {
        const a = trendAnswer();
        apply(a);
        const r = await run(['compass', 'search-trend'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('search-trend: refusals and a login answer pass through, --raw keeps the whole answer (checked too), usage errors send nothing', async () => {
    const refused = await run(['compass', 'search-trend'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'search-trend'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const answer = trendAnswer();
    const raw = await run(['compass', 'search-trend', '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().series, undefined);
    const broken = trendAnswer();
    delete chartOf(broken).axis_data.pay_amt;
    assert.equal((await run(['compass', 'search-trend', '--raw'], fakeTransport(() => broken))).code, 1);
    const none = fakeTransport(() => { throw new Error('must not send'); });
    for (const argv of [['--index', 'pay_cnt'], ['--date', '2026-09-27'], ['--days', '1'], ['--transport', 'nope'], ['x']]) {
        assert.equal((await run(['compass', 'search-trend', ...argv], none)).code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});


// --- compass search-trend reads its page's date picker first -----------------------------------------------------------
// The same picker as search-overview (compass_search_core_data, /shop/search/traffic-analysis): the page's core-data store sends overview_data_trend with the dateValue it holds
// (search_traffic_analysis.ad0bff86.js @132568, getDetailData), the capture has it right after overview_data (search-overview.json: records 170, 171).
// At 02:38 on 2026-10-10 `dy compass search-trend` answered [PLATFORM_ERROR] st 621100702 「系统内部异常，请稍后重试」 (not the date refusal st 100008).

const TREND_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/search_analysis/overview_data_trend?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&operate_type=0&content_type=0&index_name=pay_amt&version=1&trend_type=pay_amt';
/** The chart for the window the request asked for: seven points, labelled with the window's days (MM/DD), as the page's chart is. */
const trendFor = (req) => {
    const end = q(req).end_date.slice(0, 10).replace(/\//g, '-');
    return trendAnswer({}, Array.from({ length: 7 }, (_, i) => addDays(end, i - 6).slice(5).replace('-', '/')));
};

pickerCommandTests({
    name: 'compass search-trend', run, fakeOf: fakeTransport, argv: ['compass', 'search-trend'], ok: trendFor,
    picker: { biz: 'compass_search_core_data', path: '/shop/search/traffic-analysis' }, mod: searchTrend, label: '罗盘搜索概况趋势', windowName: '近7天',
    dataPaths: [TREND_PATH], before: { url: TREND_URL_BEFORE, headers: [] }, result: 'market', otherShape: trendAnswer(),
});

test('compass search-trend: the chart\'s points are labelled with the picker\'s days - a window ending two days before today has its own seven days', async () => {
    const fake = fakeTransport(trendFor, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'search-trend'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().series[0].points.map((p) => p.date), ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27']);
    assert.equal(r.json().series[0].points.every((p) => p.date !== null), true);
});

test('compass search-trend over HTTP: the configuration first through fetch, then the trend with its window', async () => {
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch(({ url }) => trendFor({ url: url.href }), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'search-trend', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, TREND_PATH]);
    assert.deepEqual([...new URL(f.calls[0].url).searchParams], [['data_type', 'compass_search_core_data'], ['path', '/shop/search/traffic-analysis']]);
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more');
    assert.equal(r.json().window.end, '2026-09-27');
});

// ---- search-shop-rank ------------------------------------------------------------------------------------------------------

const sec = (day) => String(Math.floor(Date.parse(`${day}T00:00:00+08:00`) / 1000));
const rangeM = (lower, upper, unit) => ({ cell_type: 2, index_values: { extra_value: { lower: { unit, value: lower }, upper: { unit, value: upper } } } });
const exactM = (value, unit) => ({ cell_type: 2, index_values: { value: { unit, value } } });
function shopRankRow(rank, shopId, { self = false, last = rank + 1 } = {}) {
    return { cell_info: {
        is_self: { cell_type: 1, value: { unit: 5, value: self ? 1 : 0 } },
        rank: { cell_type: 2, index_values: {
            value: { unit: 5, value: rank }, last_value: last === null ? { unit: 6 } : { unit: 5, value: last },
            last_period_change: last === null ? { unit: 6 } : { unit: 5, value: last - rank }, extra_value: { first_on_rank: { unit: 6 } },
        } },
        shop: { cell_type: 54, shop: { shop_id: shopId, shop_name: `测试店铺${rank}`, shop_logo: 'https://example.invalid/l', qr_code: 'https://example.invalid/q' } },
        word: { cell_type: 1, value: { unit: 1, value_str: `测试词${rank}` } },
        pay_amt: self ? exactM(123400, 3) : rangeM(100000, 200000, 3),
        search_show_ucnt: self ? exactM(900, 5) : rangeM(800, 900, 5),
        search_pay_amt_ratio: exactM(0.3, 4),
    } };
}
const shopRankAnswer = (rows, extra = {}) => ({
    st: 0, msg: '',
    data: { module_data: { search_shop_rank: {
        compass_general_table_value: {
            basic_meta: [], data: rows, data_key_list: [],
            extra: { default_cate_id: '2000000022', default_cate_name: '测试类目', default_industry_id: '9', main_first_cid: '9', main_industry_id: '9',
                show_ellipses: 'true', start_timestamp: sec('2026-09-21'), end_timestamp: sec('2026-09-27'), ...extra },
            meta: [], page_result: { page_no: 0, page_size: 0, total: rows.length },
        },
        data_type: 600,
    } } },
});
const SHOP_RANK_PATH = '/compass_api/shop/mall/search_analysis/overview_data/shop_rank';
const sTable = (a) => a.data.module_data.search_shop_rank.compass_general_table_value;

test('search-shop-rank: the page\'s request (no date, no category), the window the platform reports, rows with the own row and ranges', async () => {
    const fake = fakeTransport(() => shopRankAnswer([shopRankRow(1, '10000001'), shopRankRow(2, '10000002'), shopRankRow(7, '10000009', { self: true, last: null })]));
    const r = await run(['compass', 'search-shop-rank'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(new URL(fake.sent[0].url).pathname, SHOP_RANK_PATH);
    assert.deepEqual(q(fake.sent[0]), { source_biz_type: '3', sort_field: 'pay_amt' });
    const res = r.json();
    assert.equal(res.command, 'search-shop-rank');
    assert.deepEqual(res.answerWindow, { begin: '2026-09-21', end: '2026-09-27' });
    assert.equal(res.dateType, undefined, 'no window was requested');
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        rank: 1, lastRank: 2, rankChange: 1, firstOnRank: null, newInRank: null, isSelf: false, shopId: '10000001', shopName: '测试店铺1', word: '测试词1',
        metrics: {
            pay_amt: { unit: 'fen', unitCode: 3, value: null, lower: 100000, upper: 200000 },
            search_show_ucnt: { unit: 'count', unitCode: 5, value: null, lower: 800, upper: 900 },
            search_pay_amt_ratio: { unit: 'ratio', unitCode: 4, value: 0.3, lower: null, upper: null },
        },
    });
    const own = res.rows[2];
    assert.equal(own.isSelf, true);
    assert.equal(own.lastRank, null);
    assert.deepEqual(own.metrics.pay_amt, { unit: 'fen', unitCode: 3, value: 123400, lower: null, upper: null });
    assert.doesNotMatch(r.out, /example\.invalid|2000000022|测试类目/, 'logos, QR codes and the shop\'s own category ids are not projected');
});

test('search-shop-rank: a rank or metric cell of unit 6 carrying a 0 has no number ({ unit: 6, value: 0 } is "-")', async () => {
    const none = { unit: 6, value: 0 };
    const row = shopRankRow(4, '10000004');
    row.cell_info.rank.index_values.last_value = none;
    row.cell_info.rank.index_values.last_period_change = none;
    row.cell_info.rank.index_values.extra_value.first_on_rank = none;
    row.cell_info.pay_amt = { cell_type: 2, index_values: { extra_value: { lower: none, upper: none } } };
    const r = await run(['compass', 'search-shop-rank'], fakeTransport(() => shopRankAnswer([row])));
    assert.equal(r.code, 0, r.err);
    const got = r.json().rows[0];
    assert.deepEqual([got.rank, got.lastRank, got.rankChange, got.firstOnRank], [4, null, null, null]);
    assert.deepEqual(got.metrics.pay_amt, { unit: 'none', unitCode: 6, value: null, lower: null, upper: null });
});

test('search-shop-rank: the help says the rows are the platform\'s excerpt of the board (ranks not contiguous), not the whole board', () => {
    assert.match(searchShopRank.help, /EXCERPT/);
    assert.match(searchShopRank.help, /not contiguous/);
    assert.match(searchShopRank.help, /complete.*only means every row the platform\s+answered was read/s);
});

test('search-shop-rank: the window is null when the answer does not say; a legit empty board is complete and empty; duplicates are listed', async () => {
    const noWindow = shopRankAnswer([shopRankRow(1, '10000001')]);
    delete sTable(noWindow).extra.start_timestamp;
    const r = await run(['compass', 'search-shop-rank'], fakeTransport(() => noWindow));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().answerWindow, null);
    const empty = await run(['compass', 'search-shop-rank'], fakeTransport(() => shopRankAnswer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().total, 0);
    assert.equal(empty.json().complete, true);
    const dup = await run(['compass', 'search-shop-rank'], fakeTransport(() => shopRankAnswer([shopRankRow(1, '10000001'), shopRankRow(2, '10000001')])));
    assert.equal(dup.code, 0, dup.err);
    assert.equal(dup.json().complete, false);
    assert.deepEqual(dup.json().duplicateIds, ['10000001']);
});

test('search-shop-rank: a changed answer is SCHEMA_MISMATCH; refusals and a login answer pass through; --raw keeps the rows; usage errors send nothing', async () => {
    const damage = {
        'module missing': (a) => { delete a.data.module_data.search_shop_rank; },
        'table missing': (a) => { delete a.data.module_data.search_shop_rank.compass_general_table_value; },
        'row list missing': (a) => { delete sTable(a).data; },
        'row list is an object': (a) => { sTable(a).data = {}; },
        'row without cell_info': (a) => { sTable(a).data = [{}]; },
        'row without a shop id': (a) => { delete sTable(a).data[0].cell_info.shop.shop.shop_id; },
        'row without a rank': (a) => { delete sTable(a).data[0].cell_info.rank; },
        'row without is_self': (a) => { delete sTable(a).data[0].cell_info.is_self; },
        'is_self is 2': (a) => { sTable(a).data[0].cell_info.is_self.value.value = 2; },
        'is_self is a unit-6 cell carrying 0 (no flag, not "0")': (a) => { sTable(a).data[0].cell_info.is_self.value = { unit: 6, value: 0 }; },
        'total missing': (a) => { delete sTable(a).page_result.total; },
        'total is text': (a) => { sTable(a).page_result.total = 'x'; },
        'pay_amt cell missing': (a) => { delete sTable(a).data[0].cell_info.pay_amt; },
        'pay_amt cell null': (a) => { sTable(a).data[0].cell_info.pay_amt = null; },
        'search_show_ucnt cell is text': (a) => { sTable(a).data[0].cell_info.search_show_ucnt = 'x'; },
        'search_pay_amt_ratio cell empty': (a) => { sTable(a).data[0].cell_info.search_pay_amt_ratio = {}; },
        'no rows although the total counts some': (a) => { sTable(a).data = []; sTable(a).page_result.total = 5; },
    };
    for (const [name, apply] of Object.entries(damage)) {
        const a = shopRankAnswer([shopRankRow(1, '10000001')]);
        apply(a);
        const r = await run(['compass', 'search-shop-rank'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', name);
    }
    const refused = await run(['compass', 'search-shop-rank'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'search-shop-rank'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const row = shopRankRow(1, '10000001');
    const raw = await run(['compass', 'search-shop-rank', '--raw'], fakeTransport(() => shopRankAnswer([row])));
    assert.deepEqual(raw.json().rows, [row]);
    const none = fakeTransport(() => { throw new Error('must not send'); });
    for (const argv of [['--date', '2026-09-27'], ['--limit', '1'], ['--page-size', '5'], ['--category-id', '1'], ['--transport', 'nope']]) {
        assert.equal((await run(['compass', 'search-shop-rank', ...argv], none)).code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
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
