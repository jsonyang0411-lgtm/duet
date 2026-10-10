import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as settlement from '../src/commands/compass/settlement.mjs';
import * as settlementOverview from '../src/commands/compass/settlement-overview.mjs';
import * as settlementTrend from '../src/commands/compass/settlement-trend.mjs';
import * as settlementBreakdown from '../src/commands/compass/settlement-breakdown.mjs';
import * as settlementSummary from '../src/commands/compass/settlement-summary.mjs';
import * as settlementAds from '../src/commands/compass/settlement-ads.mjs';
import * as settlementAdItems from '../src/commands/compass/settlement-ad-items.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE_V3, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';
import { expectedNote, windowSuite } from './compass-window-suite.mjs';

// The 罗盘 结算分析 commands `compass settlement`, `settlement-overview`, `settlement-trend`, `settlement-breakdown`,
// `settlement-summary` (the home page's 收支 card), `settlement-ads` and `settlement-ad-items`, offline. Every value is made up. The modules run through the real dispatch with io.commands (a test hook of main()).

const COMMANDS = {
    compass: {
        settlement, 'settlement-overview': settlementOverview, 'settlement-trend': settlementTrend, 'settlement-breakdown': settlementBreakdown,
        'settlement-summary': settlementSummary, 'settlement-ads': settlementAds, 'settlement-ad-items': settlementAdItems,
    },
};
// 2026-09-29 10:00 in Beijing: the 近7天 window is then 2026-09-22 .. 2026-09-28.
const NOW = () => Date.parse('2026-09-29T02:00:00Z');
const WINDOW = { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' };
// ... and as the result of a command that took it from its page's date picker (the configuration the stand-in answers by default ends yesterday, with an entry of its own for 近7天)
const PICKED_WINDOW = { ...WINDOW, latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' };

// What the page sends in index_selected for the overview cards (copied from the 2026-09-28 capture; metric names only).
const OVERVIEW_INDEXES = 'settlement_amt_pay_time,ad_costed_amt,ad_costed_expense_ratio_with_refund,overall_ad_costed_expense_ratio_without_refund,'
    + 'shop_targeted_efficiency_ratio_without_refund,ad_costed_efficiency_ratio_without_refund';

// The 结算分析 commands read their page's date picker first, and that picker asks date_range_v3 with scene_key (the foundation's picker form { endpoint: 'date_range_v3', sceneKey };
// settlement-window.mjs names the two): this stand-in answers that read itself (`config`: what withPickerConfig takes - by default the usual configuration, whose last day with data is yesterday of NOW). The configuration's requests do not reach box.sent, which keeps the
// commands' own requests, so the older tests keep their indexes; box.order lists every request, configuration first, and box.configs the configuration's. settlement-summary (the home page's
// 实时 card) reads none.
function fakeTransport(handler, config = {}) {
    const box = { sent: [], made: 0, closed: 0 };
    box.make = () => {
        box.made += 1;
        return {
            async request(req) {
                box.sent.push(req);
                const out = handler(req, box.sent.length);
                const text = typeof out === 'string' ? out : JSON.stringify(out);
                return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
            },
            close() { box.closed += 1; },
        };
    };
    return withPickerConfig(box, config);
}

async function run(argv, box) {
    const out = [];
    const err = [];
    if (box) box.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, now: NOW,
        makeTransport: box?.make, commands: COMMANDS,
    });
    // Every transport a command opened is closed again, whatever the outcome (ok, SCHEMA_MISMATCH, refusal, login, usage error).
    if (box) assert.equal(box.closed, box.made, `${argv.join(' ')}: ${box.made} transport(s) made, ${box.closed} closed`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const query = (req) => Object.fromEntries(new URL(req.url).searchParams);
const cellOf = (unit, value) => (value === undefined ? { unit } : { unit, value });

// --- canned answers -------------------------------------------------------------------------------------------

function cardAnswer(moduleKey, entries, extra) {
    const values = structuredClone(entries);
    return { st: 0, msg: '', data: { module_data: { [moduleKey]: { data_type: 504, compass_general_multi_index_card_value: {
        basic_meta: Object.keys(values).map((index_name) => ({ index_name })), meta: [], data: [values], ...(extra ? { extra } : {}),
    } } } } };
}
const mv = (unit, value, extra = {}) => ({
    index_value: {
        value: cellOf(unit, value), last_value: cellOf(unit, value - 10), last_period_change: cellOf(unit, 10), out_period_ratio: cellOf(4, 0.1),
        benchmark: cellOf(unit, value + 5), extra_value: { benchmark_type: cellOf(5, 1) }, ...extra,
    },
});
const efficiency = (name, v) => ({ [name]: { cell_type: 2, index_values: { value: cellOf(5, v), last_value: cellOf(5, v - 0.5), last_period_change: cellOf(5, 0.5), out_period_ratio: cellOf(4, 0.2) } } });

const SEEN = ['income_amt', 'pay_amt', 'refund_amt_pay_time', 'rfndsuc_amt_pay_time', 'refund_amt_rate', 'real_commission', 'cost_amt', 'ad_costed_amt',
    'ad_costed_expense_ratio_with_refund', 'author_subsidy_amt', 'author_subsidy_refund_amt_pay_time', 'deposit_pay_amt', 'pay_plat_cost_amt',
    'pay_qc_plat_coupon_amt', 'platform_cost_refund_amt_pay_time', 'qianchuan_platform_coupon_refund_amt_pay_time', 'shop_serv_amt'];
function settlementEntries(names = SEEN) {
    const entries = Object.fromEntries(names.map((n, i) => [n, /rate$|ratio_with_refund$/.test(n) ? mv(4, 0.5) : mv(3, 1000 + i)]));
    if (entries.ad_costed_amt) entries.ad_costed_amt.extension = efficiency('ad_costed_efficiency_ratio_without_refund', 2.5);
    if (entries.cost_amt) entries.cost_amt.extension = { ...efficiency('shop_targeted_efficiency_ratio_without_refund', 3), some_chart: { cell_type: 5, chart: {} }, some_value: { cell_type: 1, value: { unit: 1, value_str: 'x' } } };
    return entries;
}

const OVERVIEW_ITEMS = {
    settlement_amt_pay_time: mv(3, 5000), ad_costed_amt: mv(3, 700), ad_costed_expense_ratio_with_refund: mv(4, 0.14),
    overall_ad_costed_expense_ratio_without_refund: mv(4, 0.12), shop_targeted_efficiency_ratio_without_refund: mv(5, 4.2), ad_costed_efficiency_ratio_without_refund: mv(5, 6.1),
};

const day = (i) => `09/${String(14 + i).padStart(2, '0')}`;
const dayPoints = (name, ys) => ys.map((y, i) => ({ index_name: name, x_str: day(i), x_timestamp: 0, ...(y === undefined ? {} : { y }) }));
function trendAnswer({ cur, bench, extra = { begin_date: '7', end_date: '13' } } = {}) {
    const ys = cur ?? [1, 2, 3, 4, 5, 6, 7, 10, 20, 30, 40, 50, 60, 70];
    return { st: 0, msg: '', data: { module_data: { trade_core_index_trend: { data_type: 504, unify_chart_info: {
        axis_config: [{ index_display: '广告消耗', index_name: 'ad_costed_amt', index_unit: 3 }, { index_display: '同行', index_name: 'ad_costed_amt_benchmark', index_unit: 3 }],
        axis_data: { ad_costed_amt: dayPoints('ad_costed_amt', ys), ad_costed_amt_benchmark: dayPoints('ad_costed_amt_benchmark', bench ?? ys.map((y) => y + 100)) },
        chart_type: 1, extra, item_type: 0, unit_type: { ad_costed_amt: 3, ad_costed_amt_benchmark: 3 }, y_type: 0,
    } } } } };
}
const PIE_ITEMS = {
    'bring_goods#live#ad_costed_amt': { index_value: { value: cellOf(3, 300), extra_value: { data_not_ready_flag: cellOf(6) } } },
    'bring_goods#total': { index_value: { value: cellOf(3, 300), value_ratio: cellOf(4, 0.3) } },
    'self_employed#video#ad_costed_amt': mv(3, 700), 'self_employed#total': { index_value: { value: cellOf(3, 700), value_ratio: cellOf(4, 0.7) } },
};

// --- compass settlement ---------------------------------------------------------------------------------------

test('compass settlement: the request is the page\'s (近7天, refund_type 1); every carried indicator becomes a row, with its efficiency ratios', async () => {
    const box = fakeTransport(() => cardAnswer('homepage_core_index', settlementEntries(), { refund_amt_rate_is_ready: '1', shop_serv_reduction_amt_total: 'x' }));
    const r = await run(['compass', 'settlement'], box);
    assert.equal(r.code, 0, r.err);
    const req = box.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/common/trade/income_expense_index_v3');
    assert.deepEqual(query(req), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        operate_type: '0', content_type: '0', traffic_channel: '1', refund_type: '1',
        select_ad_expense_ratio: 'ad_costed_expense_ratio_with_refund', select_ad_cost: 'ad_costed_amt',
    });
    assert.equal(req.body, null);
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    assert.deepEqual(res.filters, {
        operateType: 0, operateName: '全店', contentType: 0, contentName: '不限', trafficChannel: 1, trafficChannelName: '不限', refundType: 1, refundTypeName: 'PaymentDim',
    });
    assert.equal(res.rows.length, 17);
    assert.equal(res.missing, undefined);
    const by = Object.fromEntries(res.rows.map((x) => [x.indicator, x]));
    assert.deepEqual(by.income_amt, {
        indicator: 'income_amt', present: true, value: 1000, unit: 'fen', unitCode: 3, lastValue: 990, change: 10, changeRatio: 0.1, share: null,
        benchmark: 1005, benchmarkType: 1, benchmarkName: '同行标杆', extension: [],
    });
    assert.equal(by.refund_amt_rate.unit, 'ratio');
    assert.equal(by.ad_costed_expense_ratio_with_refund.unit, 'ratio');
    assert.deepEqual(by.ad_costed_amt.extension.map((e) => [e.name, e.value, e.unit, e.changeRatio]), [['ad_costed_efficiency_ratio_without_refund', 2.5, 'count', 0.2]]);
    assert.deepEqual(by.cost_amt.extension.map((e) => e.name), ['shop_targeted_efficiency_ratio_without_refund', 'some_value'], 'charts in an extension are not projected; a plain cell is');
    assert.deepEqual(by.cost_amt.extension[1], { name: 'some_value', value: 'x', unit: 'text', unitCode: 1 });
});

test('compass settlement: a usual indicator the answer lacks is listed, an extra one is kept; nothing is zeroed', async () => {
    const entries = settlementEntries(SEEN.filter((n) => n !== 'shop_serv_amt' && n !== 'deposit_pay_amt'));
    entries.brand_new_amt = mv(3, 42);
    const r = await run(['compass', 'settlement'], fakeTransport(() => cardAnswer('homepage_core_index', entries)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().missing.sort(), ['deposit_pay_amt', 'shop_serv_amt']);
    assert.equal(r.json().rows.length, 16);
    const extra = r.json().rows.find((x) => x.indicator === 'brand_new_amt');
    assert.deepEqual([extra.present, extra.value], [true, 42]);
    const zero = settlementEntries(['income_amt']);
    zero.income_amt.index_value.value = cellOf(3, 0);
    const z = await run(['compass', 'settlement'], fakeTransport(() => cardAnswer('homepage_core_index', zero)));
    assert.equal(z.json().rows[0].value, 0, 'a real 0 stays 0');
    const none = settlementEntries(['income_amt']);
    none.income_amt.index_value.value = cellOf(6);
    const n = await run(['compass', 'settlement'], fakeTransport(() => cardAnswer('homepage_core_index', none)));
    assert.deepEqual([n.json().rows[0].value, n.json().rows[0].unit], [null, 'none']);
});

test('compass settlement: a changed answer is SCHEMA_MISMATCH (exit 1); refusals and login keep their exits; usage errors send nothing; --raw', async () => {
    const card = (a) => a.data.module_data.homepage_core_index.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.homepage_core_index; },
        'card missing': (a) => { delete a.data.module_data.homepage_core_index.compass_general_multi_index_card_value; },
        'data missing': (a) => { delete card(a).data; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0].income_amt.index_value; },
        'value is a string': (a) => { card(a).data[0].income_amt.index_value.value.value = '1000'; },
        'extension is not an object': (a) => { card(a).data[0].ad_costed_amt.extension = 'x'; },
        'an extension metric is text': (a) => { card(a).data[0].ad_costed_amt.extension.ad_costed_efficiency_ratio_without_refund.index_values.value.value = 'x'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('homepage_core_index', settlementEntries());
        mutate(answer);
        const r = await run(['compass', 'settlement'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
    assert.match((await run(['compass', 'settlement'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).err, /\[PLATFORM_ERROR\].*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'settlement'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--indicators', 'income_amt'], ['--date', '2026-09-27'], ['--refund-type', '2'], ['--transport', 'x']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'settlement', ...argv], box)).code, 2, argv.join(' '));
        assert.equal(box.sent.length + box.made, 0, argv.join(' '));
    }
    const answer = cardAnswer('homepage_core_index', settlementEntries());
    const raw = await run(['compass', 'settlement', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().rows, undefined);
});

// --- compass settlement-overview ------------------------------------------------------------------------------

test('compass settlement-overview: the request is the page\'s (6 indicators); --indicators picks from them', async () => {
    const box = fakeTransport(() => cardAnswer('homepage_core_index', OVERVIEW_ITEMS, { expose_estimate_index_flag: 'false' }));
    const r = await run(['compass', 'settlement-overview'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/income_expense/overview/index_card');
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        index_selected: OVERVIEW_INDEXES, operate_type: '0', content_type: '0', traffic_channel: '1',
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    assert.deepEqual(res.rows.map((x) => [x.indicator, x.unit]), [
        ['settlement_amt_pay_time', 'fen'], ['ad_costed_amt', 'fen'], ['ad_costed_expense_ratio_with_refund', 'ratio'],
        ['overall_ad_costed_expense_ratio_without_refund', 'ratio'], ['shop_targeted_efficiency_ratio_without_refund', 'count'], ['ad_costed_efficiency_ratio_without_refund', 'count'],
    ]);
    assert.equal(res.rows[4].value, 4.2, 'a money-to-money ratio keeps the platform\'s own number');
    assert.equal(res.missing, undefined);

    const picked = fakeTransport(() => cardAnswer('homepage_core_index', { ad_costed_amt: OVERVIEW_ITEMS.ad_costed_amt }));
    const p = await run(['compass', 'settlement-overview', '--indicators', 'ad_costed_amt'], picked);
    assert.equal(query(picked.sent[0]).index_selected, 'ad_costed_amt');
    assert.deepEqual(p.json().rows.map((x) => x.indicator), ['ad_costed_amt']);
    const partial = await run(['compass', 'settlement-overview'], fakeTransport(() => cardAnswer('homepage_core_index', { ad_costed_amt: OVERVIEW_ITEMS.ad_costed_amt })));
    assert.equal(partial.json().missing.length, 5);
});

test('compass settlement-overview: contract violations, refusals, usage errors and --raw', async () => {
    const card = (a) => a.data.module_data.homepage_core_index.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.homepage_core_index; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0].ad_costed_amt.index_value; },
        'value is a string': (a) => { card(a).data[0].ad_costed_amt.index_value.value.value = '7'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('homepage_core_index', OVERVIEW_ITEMS);
        mutate(answer);
        const r = await run(['compass', 'settlement-overview'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.match((await run(['compass', 'settlement-overview'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).err, /st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'settlement-overview'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--indicators', 'income_amt'], ['--indicators', 'ad_costed_amt,ad_costed_amt'], ['--indicators', ''], ['--date', '2026-09-27']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'settlement-overview', ...argv], box)).code, 2, argv.join(' '));
        assert.equal(box.sent.length + box.made, 0, argv.join(' '));
    }
    const answer = cardAnswer('homepage_core_index', OVERVIEW_ITEMS);
    assert.deepEqual((await run(['compass', 'settlement-overview', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- compass settlement-trend ---------------------------------------------------------------------------------

test('compass settlement-trend: the request is the page\'s (no trend_benchmark_type); both periods and the peer series come back', async () => {
    const box = fakeTransport(() => trendAnswer());
    const r = await run(['compass', 'settlement-trend'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/income_expense/overview/index_trend');
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        index_selected: 'ad_costed_amt', trend_type: '1', operate_type: '0', content_type: '0', traffic_channel: '1',
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    assert.equal(res.index, 'ad_costed_amt');
    assert.deepEqual(res.windowPoints, { first: 7, last: 13 });
    assert.deepEqual(res.series.map((s) => [s.name, s.role, s.display, s.unit, s.points.length]),
        [['ad_costed_amt', 'value', '广告消耗', 'fen', 14], ['ad_costed_amt_benchmark', 'benchmark', '同行', 'fen', 14]]);
    assert.deepEqual(res.series[0].points[13], { label: '09/27', value: 70 });
    const gap = await run(['compass', 'settlement-trend'], fakeTransport(() => trendAnswer({ cur: [1, undefined, 3], bench: [] })));
    assert.deepEqual(gap.json().series[0].points.map((p) => p.value), [1, null, 3], 'a missing y is null, not 0');
    assert.deepEqual(gap.json().series[1].points, []);
});

test('compass settlement-trend: contract violations, refusals, usage errors and --raw', async () => {
    const info = (a) => a.data.module_data.trade_core_index_trend.unify_chart_info;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.trade_core_index_trend; },
        'chart missing': (a) => { delete a.data.module_data.trade_core_index_trend.unify_chart_info; },
        'axis_data is a list': (a) => { info(a).axis_data = []; },
        'asked-for series missing': (a) => { delete info(a).axis_data.ad_costed_amt; },
        'series is not a list': (a) => { info(a).axis_data.ad_costed_amt = {}; },
        'y is a string': (a) => { info(a).axis_data.ad_costed_amt[2].y = '3'; },
        'x_str missing': (a) => { delete info(a).axis_data.ad_costed_amt[2].x_str; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = trendAnswer();
        mutate(answer);
        const r = await run(['compass', 'settlement-trend'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'settlement-trend'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'settlement-trend'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--index', 'settlement_amt_pay_time'], ['--date', '2026-09-27']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'settlement-trend', ...argv], box)).code, 2);
        assert.equal(box.sent.length + box.made, 0);
    }
    const answer = trendAnswer();
    assert.deepEqual((await run(['compass', 'settlement-trend', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- compass settlement-breakdown -----------------------------------------------------------------------------

test('compass settlement-breakdown: the request is the page\'s; keys are split into operate group and content', async () => {
    const box = fakeTransport(() => cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS));
    const r = await run(['compass', 'settlement-breakdown'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/income_expense/overview/pie_chart');
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        index_name: 'ad_costed_amt', operate_type: '0', content_type: '0', traffic_channel: '1', first_dim: 'operate_type', second_dim: 'content_type',
    });
    const res = r.json();
    assert.deepEqual(res.view, { firstDim: 'operate_type', secondDim: 'content_type' });
    assert.deepEqual(res.rows.map((x) => [x.key, x.operateName, x.contentName, x.value, x.share]), [
        ['bring_goods#live#ad_costed_amt', '合作', '直播', 300, null], ['bring_goods#total', '合作', '合计', 300, 0.3],
        ['self_employed#video#ad_costed_amt', '自营', '短视频', 700, null], ['self_employed#total', '自营', '合计', 700, 0.7],
    ]);
    assert.equal(res.rows[0].lastValue, null);
    assert.equal(res.rows[2].lastValue, 690);
});

test('compass settlement-breakdown: contract violations, refusals, usage errors and --raw', async () => {
    const card = (a) => a.data.module_data.trade_core_index_pie_and_bar.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.trade_core_index_pie_and_bar; },
        'card missing': (a) => { delete a.data.module_data.trade_core_index_pie_and_bar.compass_general_multi_index_card_value; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0]['self_employed#total'].index_value; },
        'value is a string': (a) => { card(a).data[0]['self_employed#total'].index_value.value.value = '7'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS);
        mutate(answer);
        const r = await run(['compass', 'settlement-breakdown'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'settlement-breakdown'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'settlement-breakdown'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const box = fakeTransport(() => { throw new Error('must not send'); });
    assert.equal((await run(['compass', 'settlement-breakdown', '--index', 'income_amt'], box)).code, 2);
    assert.equal(box.sent.length + box.made, 0);
    const answer = cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS);
    assert.deepEqual((await run(['compass', 'settlement-breakdown', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- compass settlement-summary -------------------------------------------------------------------------------

const SUMMARY_REAL = ['income_amt', 'pay_amt', 'refund_amt_pay_time', 'refund_amt_rate', 'settlement_amt_pay_time', 'real_commission', 'cost_amt', 'ad_costed_amt',
    'ad_costed_expense_ratio_without_refund', 'overall_ad_costed_expense_ratio_without_refund', 'homepage_other_pay_amt', 'pay_plat_cost_amt',
    'pay_qc_plat_coupon_amt', 'shop_serv_amt'];
function summaryEntries(names = SUMMARY_REAL) {
    const entries = Object.fromEntries(names.map((n, i) => [n, /rate$|ratio/.test(n) ? mv(4, 0.5) : mv(3, 2000 + i)]));
    if (entries.ad_costed_amt) entries.ad_costed_amt.extension = efficiency('ad_costed_efficiency_ratio_without_refund', 2.5);
    if (entries.homepage_other_pay_amt) delete entries.homepage_other_pay_amt.index_value.benchmark;
    return entries;
}

test('compass settlement-summary: the request is the home page\'s (today, 实时); every carried indicator becomes a row', async () => {
    const box = fakeTransport(() => cardAnswer('homepage_core_index', summaryEntries(), { shop_serv_reduction_amt_total: 'x' }));
    const r = await run(['compass', 'settlement-summary'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/homepage/summary_core_index_v3');
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/29 00:00:00', end_date: '2026/09/29 00:00:00', date_type: '1', activity_id: '',
        select_ad_expense_ratio: 'ad_costed_expense_ratio_without_refund,overall_ad_costed_expense_ratio_without_refund',
        select_ad_cost: 'ad_costed_amt', select_settlement_amt: 'settlement_amt_pay_time', has_deposit_pay_amt: 'true', operate_type: '0',
    });
    const res = r.json();
    assert.deepEqual(res.window, { dateType: '1', dateTypeName: '实时', begin: '2026-09-29', end: '2026-09-29' });
    assert.equal(res.rows.length, 14);
    assert.equal(res.missing, undefined);
    const by = Object.fromEntries(res.rows.map((x) => [x.indicator, x]));
    assert.deepEqual([by.income_amt.value, by.income_amt.unit, by.income_amt.lastValue], [2000, 'fen', 1990]);
    assert.equal(by.homepage_other_pay_amt.benchmark, null, 'no peer figure sent is null');
    assert.equal(by.refund_amt_rate.unit, 'ratio');
    assert.deepEqual(by.ad_costed_amt.extension.map((e) => [e.name, e.value]), [['ad_costed_efficiency_ratio_without_refund', 2.5]]);
    assert.deepEqual(by.income_amt.extension, []);
});

test('compass settlement-summary: a usual indicator the answer lacks is listed; changed answers, refusals, usage errors and --raw', async () => {
    const partial = await run(['compass', 'settlement-summary'], fakeTransport(() => cardAnswer('homepage_core_index', summaryEntries(SUMMARY_REAL.slice(0, 12)))));
    assert.equal(partial.code, 0, partial.err);
    assert.deepEqual(partial.json().missing.sort(), ['pay_qc_plat_coupon_amt', 'shop_serv_amt'].sort());
    assert.equal(partial.json().rows.length, 12);
    const card = (a) => a.data.module_data.homepage_core_index.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.homepage_core_index; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0].income_amt.index_value; },
        'value is a string': (a) => { card(a).data[0].income_amt.index_value.value.value = '1'; },
        'an extension metric is text': (a) => { card(a).data[0].ad_costed_amt.extension.ad_costed_efficiency_ratio_without_refund.index_values.value.value = 'x'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('homepage_core_index', summaryEntries());
        mutate(answer);
        const r = await run(['compass', 'settlement-summary'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'settlement-summary'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'settlement-summary'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--date', '2026-09-28'], ['--indicators', 'income_amt']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'settlement-summary', ...argv], box)).code, 2);
        assert.equal(box.sent.length + box.made, 0);
    }
    const answer = cardAnswer('homepage_core_index', summaryEntries());
    assert.deepEqual((await run(['compass', 'settlement-summary', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- compass settlement-ads -----------------------------------------------------------------------------------

const adEntry = (value, over = {}, more = {}) => ({
    index_value: { value: cellOf(3, value), value_ratio: cellOf(4, 0.5) },
    extension: {
        'x_trend': { cell_type: 5, chart: {} },
        'x_efficiency': { cell_type: 2, index_values: { value: cellOf(5, 3.2), benchmark: cellOf(5, 2.9) } },
        'x_expense': { cell_type: 2, index_values: { value: cellOf(4, 0.31) } },
        'x_income_ratio': { cell_type: 2, value: cellOf(4, 0.7) },
        ...over,
    },
    ...more,
});
const AD_ITEMS_CARD = {
    'all#all#all_region_ad_costed_amt': adEntry(900), 'all#live#all_region_ad_costed_amt': adEntry(0, { x_income_ratio: { cell_type: 2, value: cellOf(6) } }),
    'bring_goods#video#all_region_ad_costed_amt': { index_value: { value: cellOf(6) } },
};

test('compass settlement-ads: the request is the page\'s (ad_view 2); keys are split and each entry carries its efficiency and expense ratios', async () => {
    const box = fakeTransport(() => cardAnswer('get_ad_analysis_index_card', AD_ITEMS_CARD));
    const r = await run(['compass', 'settlement-ads'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/income_expense/ad_analysis/index_card');
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false', author_id: '',
        operate_type: '0', ad_view: '2', data_key: 'trade_income_expense_ad_analysis',
    });
    const res = r.json();
    assert.deepEqual(res.filters, { operateType: 0, operateName: '全店', adView: 2, adViewName: 'AdCosted' });
    const by = Object.fromEntries(res.rows.map((x) => [x.key, x]));
    const all = by['all#all#all_region_ad_costed_amt'];
    assert.deepEqual([all.operateName, all.contentName, all.indicator, all.value, all.unit, all.share], ['全店', '不限', 'all_region_ad_costed_amt', 900, 'fen', 0.5]);
    assert.deepEqual(all.extension.map((e) => [e.name, e.value, e.unit]), [['x_efficiency', 3.2, 'count'], ['x_expense', 0.31, 'ratio'], ['x_income_ratio', 0.7, 'ratio']],
        'the trend chart is not projected; the metric and the plain cell are');
    assert.equal(all.extension[0].benchmark, 2.9);
    assert.equal(by['all#live#all_region_ad_costed_amt'].value, 0, 'a real 0 stays 0');
    assert.deepEqual(by['all#live#all_region_ad_costed_amt'].extension.find((e) => e.name === 'x_income_ratio'), { name: 'x_income_ratio', value: null, unit: 'none', unitCode: 6 });
    assert.deepEqual([by['bring_goods#video#all_region_ad_costed_amt'].operateName, by['bring_goods#video#all_region_ad_costed_amt'].value, by['bring_goods#video#all_region_ad_costed_amt'].extension], ['合作', null, []]);
});

test('compass settlement-ads: changed answers, refusals, usage errors and --raw', async () => {
    const card = (a) => a.data.module_data.get_ad_analysis_index_card.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.get_ad_analysis_index_card; },
        'card missing': (a) => { delete a.data.module_data.get_ad_analysis_index_card.compass_general_multi_index_card_value; },
        'data is empty': (a) => { card(a).data = []; },
        'index_value missing': (a) => { delete card(a).data[0]['all#all#all_region_ad_costed_amt'].index_value; },
        'value is a string': (a) => { card(a).data[0]['all#all#all_region_ad_costed_amt'].index_value.value.value = '9'; },
        'extension is not an object': (a) => { card(a).data[0]['all#all#all_region_ad_costed_amt'].extension = 5; },
        'an extension metric is text': (a) => { card(a).data[0]['all#all#all_region_ad_costed_amt'].extension.x_efficiency.index_values.value.value = 'x'; },
        'an extension cell is text': (a) => { card(a).data[0]['all#all#all_region_ad_costed_amt'].extension.x_income_ratio.value.value = 'x'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('get_ad_analysis_index_card', AD_ITEMS_CARD);
        mutate(answer);
        const r = await run(['compass', 'settlement-ads'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'settlement-ads'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'settlement-ads'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--ad-view', '1'], ['--author-id', '1']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'settlement-ads', ...argv], box)).code, 2);
        assert.equal(box.sent.length + box.made, 0);
    }
    const answer = cardAnswer('get_ad_analysis_index_card', AD_ITEMS_CARD);
    assert.deepEqual((await run(['compass', 'settlement-ads', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- compass settlement-ad-items ------------------------------------------------------------------------------

const AD_COLUMNS = 'ad_costed_amt,ad_receive_amt_ratio,ad_complex_com_amt,ad_watch_cnt,ad_prod_show_ucnt,ad_prod_show_click_ucnt_ratio,'
    + 'ad_receive_pay_refund_amt,ad_receive_refund_amt_ratio,ad_costed_efficiency_ratio_without_refund,comprehensive_ad_costed_expense_ratio_without_refund';
const adCell = (unit, value) => ({ cell_type: 2, index_values: { value: cellOf(unit, value) } });
const videoRow = (n, over = {}) => ({ cell_info: {
    entity_info: { cell_type: 52, video: { video_id: `300000000000000000${n}`, video_title: `测试视频${n}`, publish_time: 1790000000, duration: 35, video_status: 1, is_ecom: true, account_type: 1, play_url: 'https://example.invalid/v', video_cover: 'https://example.invalid/c', author: { author_id: '1', nick_name: 'x' } } },
    ad_costed_amt: adCell(3, 900 - n), ad_receive_amt_ratio: adCell(4, 0.2), ad_complex_com_amt: adCell(3, 50), ad_watch_cnt: adCell(5, 10), ad_prod_show_ucnt: adCell(5, 20),
    ad_prod_show_click_ucnt_ratio: adCell(4, 0.1), ad_receive_pay_refund_amt: adCell(3, 40), ad_receive_refund_amt_ratio: adCell(4, 0.05),
    ad_costed_efficiency_ratio_without_refund: adCell(5, 2.4), comprehensive_ad_costed_expense_ratio_without_refund: adCell(4, 0.4),
    viewable: { cell_type: 1, value: cellOf(5, 1) }, ...over,
} });
const adListAnswer = (rows, total = rows.length) => ({ st: 0, msg: '', data: { module_data: { ad_analysis_item_list: { data_type: 504, compass_general_table_value: {
    basic_meta: [], meta: [], data: structuredClone(rows), page_result: { page_no: 1, page_size: 5, total },
} } } } });

test('compass settlement-ad-items: the request is the page\'s (短视频, ad_view 2); a row is a video with its ad metrics', async () => {
    const box = fakeTransport(() => adListAnswer([videoRow(1), videoRow(2, { viewable: { cell_type: 1, value: cellOf(5, 0) } })]));
    const r = await run(['compass', 'settlement-ad-items'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/income_expense/ad_analysis/item_list');
    assert.deepEqual(query(box.sent[0]), {
        author_id: '', index_selected: AD_COLUMNS, page_no: '1', page_size: '5', ad_view: '2', operate_type: '0', content_type: '2',
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false', data_key: 'trade_income_expense_ad_analysis',
    });
    const res = r.json();
    assert.deepEqual(res.filters, { operateType: 0, operateName: '全店', adView: 2, adViewName: 'AdCosted', contentType: 2, contentName: '短视频' });
    assert.deepEqual([res.total, res.returned, res.complete], [2, 2, true]);
    const row = res.rows[0];
    // 1790000000 is 2026-09-21T14:13:20Z, 22:13:20 in Beijing.
    assert.deepEqual([row.videoId, row.title, row.publishTime, row.duration, row.status, row.accountType, row.ecom, row.viewable],
        ['3000000000000000001', '测试视频1', '2026-09-21 22:13:20', 35, 1, 1, true, true]);
    assert.equal(res.rows[1].viewable, false);
    assert.deepEqual(Object.keys(row.metrics), AD_COLUMNS.split(','));
    assert.deepEqual([row.metrics.ad_costed_amt.value, row.metrics.ad_costed_amt.unit, row.metrics.ad_receive_amt_ratio.unit, row.metrics.ad_watch_cnt.unit], [899, 'fen', 'ratio', 'count']);
    assert.doesNotMatch(r.out, /example\.invalid/, 'the cover and play link are not in the projection');
});

test('compass settlement-ad-items: empty, paging, changed answers, refusals, usage errors and --raw', async () => {
    const empty = await run(['compass', 'settlement-ad-items'], fakeTransport(() => adListAnswer([], 0)));
    assert.deepEqual([empty.code, empty.json().rows, empty.json().total, empty.json().complete], [0, [], 0, true]);
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) => videoRow(n));
    const box = fakeTransport((req) => { const p = Number(query(req).page_no); const s = Number(query(req).page_size); return adListAnswer(rows.slice((p - 1) * s, p * s), 7); });
    const paged = await run(['compass', 'settlement-ad-items', '--page-size', '3', '--max-pages', '10'], box);
    assert.deepEqual(box.sent.map((q) => query(q).page_no), ['1', '2', '3']);
    assert.deepEqual([paged.json().returned, paged.json().complete, paged.json().total], [7, true, 7]);
    const limited = fakeTransport((req) => { const p = Number(query(req).page_no); const s = Number(query(req).page_size); return adListAnswer(rows.slice((p - 1) * s, p * s), 7); });
    const lim = await run(['compass', 'settlement-ad-items', '--page-size', '3', '--limit', '4'], limited);
    assert.equal(limited.sent.length, 2);
    assert.deepEqual([lim.json().returned, lim.json().complete], [4, false]);
    const capped = fakeTransport((req) => { const p = Number(query(req).page_no); const s = Number(query(req).page_size); return adListAnswer(rows.slice((p - 1) * s, p * s), 7); });
    const cap = await run(['compass', 'settlement-ad-items', '--page-size', '3', '--max-pages', '2'], capped);
    assert.equal(capped.sent.length, 2);
    assert.deepEqual([cap.json().returned, cap.json().complete, cap.json().pages], [6, false, 2]);
    const repeat = await run(['compass', 'settlement-ad-items', '--page-size', '2', '--max-pages', '3'], fakeTransport(() => adListAnswer([videoRow(1), videoRow(2)], 9)));
    assert.equal(repeat.code, 1);
    assert.match(repeat.err, /same first row as page 1/);

    const table = (a) => a.data.module_data.ad_analysis_item_list.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.ad_analysis_item_list; },
        'data missing': (a) => { delete table(a).data; },
        'row without a video': (a) => { delete table(a).data[1].cell_info.entity_info.video; },
        'video without an id': (a) => { delete table(a).data[1].cell_info.entity_info.video.video_id; },
        'total is text': (a) => { table(a).page_result.total = 'x'; },
        'publish_time is a string': (a) => { table(a).data[0].cell_info.entity_info.video.publish_time = 'x'; },
        'a metric is a string': (a) => { table(a).data[0].cell_info.ad_costed_amt.index_values.value.value = '1'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = adListAnswer([videoRow(1), videoRow(2)]);
        mutate(answer);
        const r = await run(['compass', 'settlement-ad-items'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'settlement-ad-items'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'settlement-ad-items'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--page-size', '6'], ['--page-size', '21'], ['--content-type', '1'], ['--sort', 'x'], ['--limit', '0']]) {
        const b = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'settlement-ad-items', ...argv], b)).code, 2, argv.join(' '));
        assert.equal(b.sent.length + b.made, 0);
    }
    const one = [videoRow(1)];
    assert.deepEqual((await run(['compass', 'settlement-ad-items', '--raw'], fakeTransport(() => adListAnswer(one)))).json().rows, one);
});

test('compass settlement-trend and settlement-breakdown: an --index that is a property name of every object (toString, constructor, __proto__) is a usage error, not a request', async () => {
    for (const name of ['settlement-trend', 'settlement-breakdown']) {
        for (const index of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
            const box = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run(['compass', name, '--index', index], box);
            assert.equal(r.code, 2, `${name} --index ${index}`);
            assert.match(r.err, /\[USAGE\].*is not offered/, `${name} --index ${index}`);
            assert.equal(box.sent.length + box.made, 0, `${name} --index ${index}: no transport made, no request sent`);
        }
    }
});

// A card answer is one item whose entries basic_meta lists: every card seen (13 of them, 2026-09-28) held exactly one item and
// the same names in both places. Anything else is a changed answer, never "no entries".
const cardsIn = (answer) => Object.values(answer.data.module_data).map((m) => m.compass_general_multi_index_card_value).filter(Boolean);
const firstKey = (c) => Object.keys(c.data[0])[0];
const CARD_CONTRACT = {
    'an empty card item (data: [{}])': (c) => { c.data = [{}]; },
    'a card with nothing in it (data: [{}] and basic_meta: [])': (c) => { c.data = [{}]; c.basic_meta = []; },
    'a second card item': (c) => { c.data.push(structuredClone(c.data[0])); },
    'an entry dropped from the item (basic_meta still lists it)': (c) => { delete c.data[0][firstKey(c)]; },
    'an entry the basic_meta does not list': (c) => { c.data[0].unlisted_entry = structuredClone(c.data[0][firstKey(c)]); },
    'basic_meta missing': (c) => { delete c.basic_meta; },
    'basic_meta is an object': (c) => { c.basic_meta = {}; },
    'a basic_meta entry without index_name': (c) => { delete c.basic_meta[0].index_name; },
    'a name listed twice in basic_meta': (c) => { c.basic_meta.push({ ...c.basic_meta[0] }); },
};

test('the settlement card commands: an empty card item, a second item, or a basic_meta that disagrees with the item is SCHEMA_MISMATCH, not an empty or partial result', async () => {
    const cards = {
        settlement: () => cardAnswer('homepage_core_index', settlementEntries()),
        'settlement-overview': () => cardAnswer('homepage_core_index', OVERVIEW_ITEMS),
        'settlement-breakdown': () => cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS),
        'settlement-summary': () => cardAnswer('homepage_core_index', summaryEntries()),
        'settlement-ads': () => cardAnswer('get_ad_analysis_index_card', AD_ITEMS_CARD),
    };
    for (const [name, build] of Object.entries(cards)) {
        for (const [label, mutate] of Object.entries(CARD_CONTRACT)) {
            const answer = build();
            mutate(cardsIn(answer)[0]);
            const box = fakeTransport(() => answer);
            const r = await run(['compass', name], box);
            assert.equal(r.code, 1, `${name}: ${label}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `${name}: ${label}`);
            assert.equal(r.out, '', `${name}: ${label}: nothing is printed as a result`);
            assert.equal(box.sent.length, 1, `${name}: ${label}: one request, no retry`);
        }
        assert.equal((await run(['compass', name], fakeTransport(() => build()))).code, 0, `${name}: the unmutated answer is fine`);
    }
});

test('compass settlement-ad-items: a descriptive field of the wrong type, or a viewable that is neither 0 nor 1, is SCHEMA_MISMATCH; null or absent is null', async () => {
    const cases = {
        'video_title is a number': (r) => { r.cell_info.entity_info.video.video_title = 5; },
        'video_title is an object': (r) => { r.cell_info.entity_info.video.video_title = {}; },
        'duration is text': (r) => { r.cell_info.entity_info.video.duration = '35'; },
        'video_status is text': (r) => { r.cell_info.entity_info.video.video_status = '1'; },
        'account_type is an object': (r) => { r.cell_info.entity_info.video.account_type = {}; },
        'is_ecom is 1': (r) => { r.cell_info.entity_info.video.is_ecom = 1; },
        'is_ecom is text': (r) => { r.cell_info.entity_info.video.is_ecom = 'true'; },
        'viewable is 2': (r) => { r.cell_info.viewable.value = cellOf(5, 2); },
        'viewable is -1': (r) => { r.cell_info.viewable.value = cellOf(5, -1); },
        'viewable is 0.5': (r) => { r.cell_info.viewable.value = cellOf(5, 0.5); },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const row = videoRow(1);
        mutate(row);
        const r = await run(['compass', 'settlement-ad-items'], fakeTransport(() => adListAnswer([row])));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
    const bare = videoRow(1);
    const v = bare.cell_info.entity_info.video;
    Object.assign(v, { video_title: null, duration: null, is_ecom: null });
    delete v.video_status;
    delete v.account_type;
    delete v.publish_time;
    delete bare.cell_info.viewable;
    const b = await run(['compass', 'settlement-ad-items'], fakeTransport(() => adListAnswer([bare])));
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().rows[0], { ...b.json().rows[0], title: null, publishTime: null, duration: null, status: null, accountType: null, ecom: null, viewable: null });
    const zero = videoRow(2, { viewable: { cell_type: 1, value: cellOf(5, 0) } });
    assert.equal((await run(['compass', 'settlement-ad-items'], fakeTransport(() => adListAnswer([zero])))).json().rows[0].viewable, false);
});

test('compass settlement-ad-items: a bare run is one request (the page\'s first view, at the page\'s own size); more only when --max-pages or --limit asks', async () => {
    const page = (req) => adListAnswer(Array.from({ length: 5 }, (_, i) => videoRow(Number(query(req).page_no) * 10 + i)), 500);
    const bare = fakeTransport(page);
    const r = await run(['compass', 'settlement-ad-items'], bare);
    assert.equal(r.code, 0, r.err);
    assert.equal(bare.sent.length, 1);
    assert.equal(query(bare.sent[0]).page_size, '5');
    assert.deepEqual([r.json().returned, r.json().total, r.json().complete, r.json().pages], [5, 500, false, 1]);
    const three = fakeTransport(page);
    await run(['compass', 'settlement-ad-items', '--max-pages', '3'], three);
    assert.deepEqual(three.sent.map((q) => query(q).page_no), ['1', '2', '3']);
    const limited = fakeTransport(page);
    const lim = await run(['compass', 'settlement-ad-items', '--limit', '6'], limited);
    assert.equal(limited.sent.length, 2, '--limit asks for as many requests as it needs');
    assert.deepEqual([lim.json().returned, lim.json().complete], [6, false]);
    const bigger = fakeTransport(() => { throw new Error('must not send'); });
    const big = await run(['compass', 'settlement-ad-items', '--page-size', '6'], bigger);
    assert.equal(big.code, 2);
    assert.match(big.err, /at most 5/);
    assert.equal(bigger.sent.length + bigger.made, 0);
});

// --- over HTTP --------------------------------------------------------------------------------------------------

test('the settlement commands over HTTP: the same requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const names = ['settlement', 'settlement-overview', 'settlement-trend', 'settlement-breakdown', 'settlement-summary', 'settlement-ads', 'settlement-ad-items'];
    // every command but settlement-summary (the home page's 实时 card) reads its page's date configuration first (withPickerFetch answers it)
    const fetch = fakeFetch(withPickerFetch(({ url }) => {
        const p = url.pathname;
        if (p.endsWith('/income_expense_index_v3')) return cardAnswer('homepage_core_index', settlementEntries());
        if (p.endsWith('/overview/index_card')) return cardAnswer('homepage_core_index', OVERVIEW_ITEMS);
        if (p.endsWith('/index_trend')) return trendAnswer();
        if (p.endsWith('/overview/pie_chart')) return cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS);
        if (p.endsWith('/summary_core_index_v3')) return cardAnswer('homepage_core_index', summaryEntries());
        if (p.endsWith('/ad_analysis/index_card')) return cardAnswer('get_ad_analysis_index_card', AD_ITEMS_CARD);
        return adListAnswer([videoRow(1)]);
    }));
    const extra = { commands: COMMANDS, now: NOW };
    for (const name of names) {
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch, extra });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, name === 'settlement-summary' ? 1 : 2, `${name}: the configuration read is one request more than the data request alone`);
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
    }
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname.replace('/compass_api/shop/common/', '').replace('/compass_api/config_center/', '')}`), [
        'GET date_range_v3', 'GET trade/income_expense_index_v3', 'GET date_range_v3', 'GET trade/income_expense/overview/index_card', 'GET date_range_v3', 'GET trade/income_expense/overview/index_trend',
        'GET date_range_v3', 'GET trade/income_expense/overview/pie_chart', 'GET homepage/summary_core_index_v3', 'GET date_range_v3', 'GET trade/income_expense/ad_analysis/index_card',
        'GET date_range_v3', 'GET trade/income_expense/ad_analysis/item_list',
    ], 'each command\'s configuration first, then its request (settlement-summary reads none)');
    const calls = dataCalls(fetch);
    assert.equal(new URL(calls[0].url).searchParams.get('refund_type'), '1');
    assert.equal(new URL(calls[1].url).searchParams.get('index_selected'), OVERVIEW_INDEXES);
    assert.equal(new URL(calls[4].url).searchParams.get('date_type'), '1');
    assert.equal(new URL(calls[6].url).searchParams.get('content_type'), '2');
    assert.match(calls[0].headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(new URL(calls[0].url).origin, 'https://compass.jinritemai.com');
    for (const name of names) {
        const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra });
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/, name);
        assert.equal(dataCalls(empty).length, 1, `${name}: the configuration, then exactly one data request, no retry`);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

// --- the six 结算分析 commands read their page's date picker first -----------------------------------------------------------------------------------------------------
// The 结算分析 page (/shop/settlement-analysis) has TWO date pickers and neither asks data_range_v2: each asks GET /compass_api/config_center/date_range_v3 with scene_key and nothing else of its own, and with
// the headers x-e2e-platform: compass and Agw-Js-Conv: str (capture settlement.json, 2026-09-28, records 62 and 68, before the dated data requests (94 on); no data_range_v2 request in that capture; the
// scene keys are the two this command's page code names - checked in the capture as equal / not equal, no value printed). The answer has the fields data_range_v2's has (st 0, data with max_date,
// current_date, data_range_map with entries of its own for 21 and 23 - the window of 21 equalled the data requests' window -, activity_info, common_use_type, no_common_use_type: presence and types
// checked in the capture). The page code (transaction/static/js/async/shop_settlement_analysis.b85ea8fd.js) has a picker of each scene: the 收支概览 one (storageKey trade_settlement_financial_summary_date,
// @125317), whose value the context keeps as dateValue (@100139, @120004) and the modules income_expense_index_v3 (@137343), overview/index_card (@114743), overview/index_trend (@64068) and
// overview/pie_chart (@64877) read; and the 投放分析 one (storageKey ad_cost_analysis_date, @49627), whose value is the form's date_info that ad_analysis/index_card (@12749) and item_list (@2175) take.
// At 02:38 on 2026-10-10 all six answered st 100008 「日期校验失败」 with the clock's window.

const OVERVIEW_SCENE = { endpoint: 'date_range_v3', sceneKey: 'trade_shop_trade_income_expense_overview' };
const AD_SCENE = { endpoint: 'date_range_v3', sceneKey: 'trade_income_expense_ad_analysis' };
/**
 * The configuration request of each scene exactly as it was sent before the foundation's date_range_v3 picker took the six commands over from the family's own reader (captured from that reader, the whole
 * request object the transport is handed): GET, scene_key alone in the query, the two headers the captured requests carry (settlement.json, 2026-09-28, records 62 and 68), no body.
 */
const CONFIG_BEFORE = {
    trade_shop_trade_income_expense_overview: {
        method: 'GET', url: 'https://compass.jinritemai.com/compass_api/config_center/date_range_v3?scene_key=trade_shop_trade_income_expense_overview',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], body: null, bodyType: null, sentQueryKeys: ['scene_key'],
    },
    trade_income_expense_ad_analysis: {
        method: 'GET', url: 'https://compass.jinritemai.com/compass_api/config_center/date_range_v3?scene_key=trade_income_expense_ad_analysis',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], body: null, bodyType: null, sentQueryKeys: ['scene_key'],
    },
};
/** The first request of each command as it was sent before the configuration was read (captured from the unconverted commands with the tests' clock, 2026-09-29 10:00 Beijing). */
const URL_BEFORE = {
    settlement: 'https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense_index_v3?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&operate_type=0&content_type=0&traffic_channel=1&refund_type=1&select_ad_expense_ratio=ad_costed_expense_ratio_with_refund&select_ad_cost=ad_costed_amt',
    'settlement-overview': 'https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense/overview/index_card?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_selected=settlement_amt_pay_time%2Cad_costed_amt%2Cad_costed_expense_ratio_with_refund%2Coverall_ad_costed_expense_ratio_without_refund%2Cshop_targeted_efficiency_ratio_without_refund%2Cad_costed_efficiency_ratio_without_refund&operate_type=0&content_type=0&traffic_channel=1',
    'settlement-trend': 'https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense/overview/index_trend?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_selected=ad_costed_amt&trend_type=1&operate_type=0&content_type=0&traffic_channel=1',
    'settlement-breakdown': 'https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense/overview/pie_chart?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_name=ad_costed_amt&operate_type=0&content_type=0&traffic_channel=1&first_dim=operate_type&second_dim=content_type',
    'settlement-ads': 'https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense/ad_analysis/index_card?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&author_id=&operate_type=0&ad_view=2&data_key=trade_income_expense_ad_analysis',
    'settlement-ad-items': 'https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense/ad_analysis/item_list?author_id=&index_selected=ad_costed_amt%2Cad_receive_amt_ratio%2Cad_complex_com_amt%2Cad_watch_cnt%2Cad_prod_show_ucnt%2Cad_prod_show_click_ucnt_ratio%2Cad_receive_pay_refund_amt%2Cad_receive_refund_amt_ratio%2Cad_costed_efficiency_ratio_without_refund%2Ccomprehensive_ad_costed_expense_ratio_without_refund&page_no=1&page_size=5&ad_view=2&operate_type=0&content_type=2&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&data_key=trade_income_expense_ad_analysis',
};
const SETTLEMENT_COMMANDS = [
    { name: 'settlement', mod: settlement, label: '罗盘结算收支指标', scene: OVERVIEW_SCENE, answer: () => cardAnswer('homepage_core_index', settlementEntries()) },
    { name: 'settlement-overview', mod: settlementOverview, label: '罗盘结算概览', scene: OVERVIEW_SCENE, answer: () => cardAnswer('homepage_core_index', OVERVIEW_ITEMS) },
    { name: 'settlement-trend', mod: settlementTrend, label: '罗盘结算趋势', scene: OVERVIEW_SCENE, answer: () => trendAnswer() },
    { name: 'settlement-breakdown', mod: settlementBreakdown, label: '罗盘结算构成', scene: OVERVIEW_SCENE, answer: () => cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS) },
    { name: 'settlement-ads', mod: settlementAds, label: '罗盘收支投放分析', scene: AD_SCENE, answer: () => cardAnswer('get_ad_analysis_index_card', AD_ITEMS_CARD) },
    { name: 'settlement-ad-items', mod: settlementAdItems, label: '罗盘投放视频', scene: AD_SCENE, answer: () => adListAnswer([videoRow(1), videoRow(2)]) },
];

for (const c of SETTLEMENT_COMMANDS) {
    windowSuite({
        name: `compass ${c.name}`, label: c.label, picker: c.scene, kind: 'last7', urlBefore: URL_BEFORE[c.name],
        headersBefore: [], go: (argv, fake) => run(['compass', c.name, ...argv], fake), fakeOf: (handler, opts) => fakeTransport(handler, opts), ok: c.answer,
        shape: cardAnswer('homepage_core_index', OVERVIEW_ITEMS),
    });

    test(`compass ${c.name}: names its page's date picker (the scene ${c.scene.sceneKey}, asked through date_range_v3), and the help says what the window is, what was seen live and what was not`, () => {
        assert.deepEqual(c.mod.PICKER, c.scene);
        assert.equal(Object.isFrozen(c.mod.PICKER), true);
        const h = c.mod.help;
        assert.match(h, new RegExp(c.scene.sceneKey));
        assert.match(h, /date_range_v3/);
        assert.match(h, /scene_key/);
        assert.match(h, /st 100008/, 'the live refusal of the old window is named');
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
        assert.match(h, /latestDate/);
        assert.match(h, /endsYesterday/);
        assert.match(h, /dy api --site compass --path \/compass_api\/config_center\/date_range_v3 --query/, 'the help says how to look at what the page reads');
        assert.match(h, /Seen live \(page transport, read only\): .*03:46 on 2026-10-10.*04:06/s);
        // the four whose picker had yesterday's data at 09:14 say "other days"; settlement-ads and settlement-ad-items (their picker still named 2026-10-08) still say "other hours and days"
        assert.match(h, ['settlement-ads', 'settlement-ad-items'].includes(c.name) ? /Not verified: .*other hours and days than those runs/s : /Not verified: .*other days than those runs/s);
        assert.doesNotMatch(h, /was not read live/, 'the endpoint was read live: both scenes at 03:46, and the command itself at 04:06');
        assert.doesNotMatch(h, /the 7 days ending yesterday \(Beijing time\)/, 'no longer says the window is the clock\'s yesterday');
    });

    test(`compass ${c.name}: the configuration request it sends is, byte for byte, the one the family's own reader sent before the shared picker code took over - GET date_range_v3, scene_key alone, x-e2e-platform and Agw-Js-Conv, no body`, async () => {
        const box = fakeTransport(c.answer);
        const r = await run(['compass', c.name], box);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(box.order[0], CONFIG_BEFORE[c.scene.sceneKey]);
        assert.equal(box.configs.length, 1);
        assert.equal(box.configs[0], box.order[0]);
    });

    test(`compass ${c.name}: --raw reads the configuration once and keeps the answer as sent; a usage error reads nothing - not even the configuration`, async () => {
        const answer = c.answer();
        const raw = fakeTransport(() => answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await run(['compass', c.name, '--raw'], raw);
        assert.equal(r.code, 0, r.err);
        assert.equal(raw.configs.length, 1);
        assert.equal(pathsOf(raw.order)[0], RANGE_V3);
        if (c.name === 'settlement-ad-items') assert.ok(Array.isArray(r.json().rows));
        else assert.deepEqual(r.json().response, answer);
        assert.equal(r.json().window.end, LATEST_EARLY);
        assert.equal(r.err, expectedNote(c.label, 'last7'));
        const none = fakeTransport(() => { throw new Error('must not send'); });
        const usage = await run(['compass', c.name, '--date', '2026-09-27'], none);
        assert.equal(usage.code, 2);
        assert.deepEqual([none.order.length, none.made], [0, 0]);
    });

    test(`compass ${c.name} over HTTP: the configuration (date_range_v3, scene_key, x-e2e-platform and Agw-Js-Conv) is read first through fetch, then the request with the picker's window; a wall on the configuration ends the run after that one request`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands: COMMANDS, now: NOW };
        const early = fakeFetch(withPickerFetch(() => c.answer(), () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttp(['compass', c.name, '--transport', 'http', '--session-file', file], { fetch: early, extra });
        assert.equal(r.code, 0, r.err);
        const [first, second] = early.calls;
        assert.equal(first.url, CONFIG_BEFORE[c.scene.sceneKey].url, 'the same URL as the page transport sends');
        assert.equal(new URL(first.url).pathname, RANGE_V3);
        assert.deepEqual([...new URL(first.url).searchParams], [['scene_key', c.scene.sceneKey]]);
        const sent = Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]));
        assert.deepEqual([sent['agw-js-conv'], sent['x-e2e-platform']], ['str', 'compass']);
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.json().transport.platformRequests, 2);
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttp(['compass', c.name, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    });
}

test('compass settlement-ad-items: paging reads the configuration once, then page 1, 2, 3 with the same window, and writes one note', async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => videoRow(n));
    const box = fakeTransport((req) => {
        const page = Number(query(req).page_no);
        const size = Number(query(req).page_size);
        return adListAnswer(rows.slice((page - 1) * size, page * size), 5);
    }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'settlement-ad-items', '--page-size', '2', '--max-pages', '5'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.configs.length, 1, 'one read of the configuration for the whole table');
    assert.deepEqual(pathsOf(box.order).map((p) => p.split('/').pop()), ['date_range_v3', 'item_list', 'item_list', 'item_list']);
    assert.deepEqual([...new Set(box.sent.map((q) => `${query(q).begin_date}..${query(q).end_date}`))], ['2026/09/21 00:00:00..2026/09/27 00:00:00']);
    assert.equal(r.err, expectedNote('罗盘投放视频', 'last7'), 'the note is one, not one per page');
});

test('compass settlement-summary (the home page\'s 实时 card) is not a window of a picker: it reads no configuration, with either picker\'s endpoint', async () => {
    const box = fakeTransport(() => cardAnswer('homepage_core_index', summaryEntries()), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'settlement-summary'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([box.configs.length, box.sent.length, box.order.length], [0, 1, 1]);
    assert.equal(r.err, '');
});

test('the scene configuration is one picker of one scene each: the overview commands ask the overview scene, the ad commands the ad scene - never the other', () => {
    const scenes = Object.fromEntries(SETTLEMENT_COMMANDS.map((c) => [c.name, c.mod.PICKER.sceneKey]));
    assert.deepEqual(scenes, {
        settlement: 'trade_shop_trade_income_expense_overview', 'settlement-overview': 'trade_shop_trade_income_expense_overview',
        'settlement-trend': 'trade_shop_trade_income_expense_overview', 'settlement-breakdown': 'trade_shop_trade_income_expense_overview',
        'settlement-ads': 'trade_income_expense_ad_analysis', 'settlement-ad-items': 'trade_income_expense_ad_analysis',
    });
});
