import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/refund-compose-chart.mjs';
import { PATH, composeChartOf } from '../src/commands/compass/refund-compose-chart.mjs';
import { damaged, fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';
import { LATEST_EARLY, RANGE, assertConfigRequest, pathsOf, pickerConfig } from './compass-picker-fixtures.mjs';
import { expectedNote } from './compass-window-suite.mjs';

// 罗盘 退款分析 退款构成 chart (compose_graphic). Every number and label is made up; the shape is the one the refund page capture of 2026-09-28 showed: eight series of five points
// on a carrier axis, some points without y, units per series in axis_config and unit_type. Harness clock 2026-09-29 10:00 Beijing: 近7天 = 09-22 … 09-28.

const cmds = { compass: { 'refund-compose-chart': mod } };
const go = (argv, fake) => run(['compass', 'refund-compose-chart', ...argv], fake, cmds);
const CARRIERS = ['测试载体甲', '测试载体乙', '测试载体丙', '测试载体丁', '测试载体戊'];
const SERIES = [
    ['bring_goods_refund_amt_rate', 4], ['bring_goods_refund_amt_rate_benchmark', 4], ['bring_goods_refund_amt_ratio', 4], ['need_focus', 5], ['refund_amt', 3],
    ['self_employed_refund_amt_rate', 4], ['self_employed_refund_amt_rate_benchmark', 4], ['self_employed_refund_amt_ratio', 4],
];
const yOf = (s, c) => {
    if (s === 'need_focus') return [0, 1, 0, undefined, 0][c];
    if (s === 'refund_amt') return 10000 * (c + 1);
    if (s === 'bring_goods_refund_amt_rate' && c === 4) return undefined; // a point without y
    return Number(((SERIES.findIndex(([n]) => n === s) + 1) / 100 + c / 1000).toFixed(4));
};
const answer = () => ({
    st: 0, msg: '',
    data: {
        module_data: {
            core_data: {
                data_type: 100,
                unify_chart_info: {
                    axis_config: SERIES.map(([name, unit], i) => ({ index_display: `测试序列${i}`, index_name: name, index_unit: unit })),
                    axis_data: Object.fromEntries(SERIES.map(([name]) => [name, CARRIERS.map((x, c) => {
                        const y = yOf(name, c);
                        return { index_name: name, x_str: x, x_timestamp: 0, ...(y === undefined ? {} : { y }) };
                    })])),
                    chart_type: 1, item_type: 1, unit_type: Object.fromEntries(SERIES.map(([n, u]) => [n, u])), y_type: 1,
                },
            },
        },
    },
});
const chart = (a) => a.data.module_data.core_data.unify_chart_info;

// The 退款分析 page asks its date picker's configuration first (data_type shop_trade_refund_analysis_v2, no path, with x-e2e-platform and Agw-Js-Conv: capture refund.json, record 76) and then
// compose_graphic (98) with the picker's window (shop_refund-analysis.4cee9838.js @102328): the matrix gives the command the configuration answered by its stand-in platform and its generic tests.
const PICKER = { biz: 'shop_trade_refund_analysis_v2', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] };
/** The request this command sent before it read the configuration, with the harness clock (captured from the parent commit): the usual case must still send exactly this. */
const URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/compose_graphic?refund_time_type=0&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false';

readMatrix({
    command: 'refund-compose-chart', mod, path: PATH, window: 'last7', picker: PICKER, pickerLabel: '罗盘退款构成图',
    expectedQuery: () => ({ refund_time_type: '0', date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '', is_activity: 'false' }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
        assert.deepEqual(r.series.map((s) => [s.name, s.display, s.unit, s.unitCode]), SERIES.map(([n, u], i) => [n, `测试序列${i}`, { 3: 'fen', 4: 'ratio', 5: 'count' }[u], u]));
        assert.deepEqual(r.carriers.map((c) => c.carrier), CARRIERS, 'the platform\'s order');
        assert.deepEqual(r.carriers.map((c) => c.needFocus), [false, true, false, null, false]);
        assert.deepEqual(r.carriers[1].values, {
            bring_goods_refund_amt_rate: 0.011, bring_goods_refund_amt_rate_benchmark: 0.021, bring_goods_refund_amt_ratio: 0.031, refund_amt: 20000,
            self_employed_refund_amt_rate: 0.061, self_employed_refund_amt_rate_benchmark: 0.071, self_employed_refund_amt_ratio: 0.081,
        });
        assert.equal(r.carriers[4].values.bring_goods_refund_amt_rate, null, 'a point without y is no value, not 0');
        assert.equal(Object.hasOwn(r.carriers[0].values, 'need_focus'), false, 'need_focus is the flag, not a value');
    },
    breakers: {
        'module_data missing': (a) => { delete a.data.module_data; },
        'the core_data module missing': (a) => { delete a.data.module_data.core_data; },
        'the chart missing': (a) => { delete a.data.module_data.core_data.unify_chart_info; },
        'axis_config missing': (a) => { delete chart(a).axis_config; },
        'axis_data missing': (a) => { delete chart(a).axis_data; },
        'axis_data a list': (a) => { chart(a).axis_data = []; },
        'no series at all': (a) => { chart(a).axis_data = {}; },
        'series without points': (a) => { for (const k of Object.keys(chart(a).axis_data)) chart(a).axis_data[k] = []; },
        'a series that is an object': (a) => { chart(a).axis_data.refund_amt = {}; },
        'a point without its carrier label': (a) => { delete chart(a).axis_data.refund_amt[2].x_str; },
        'a point value as text': (a) => { chart(a).axis_data.refund_amt[2].y = '30000'; },
        'a carrier twice in one series': (a) => { chart(a).axis_data.refund_amt[3].x_str = CARRIERS[2]; },
        'a unit code as text': (a) => { chart(a).axis_config[4].index_unit = '3'; },
    },
});

test('refund-compose-chart: the query keys go out in the captured order (refund_time_type, then the page\'s date value)', async () => {
    const fake = fakeTransport(answer, { picker: true });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], ['refund_time_type', 'date_type', 'end_date', 'begin_date', 'activity_id', 'is_activity']);
    assert.equal(new URL(fake.sent[0].url).searchParams.get('refund_stage_type'), null, 'no stage: the capture sent none');
});

test('refund-compose-chart: carriers missing from one series are null there, a series with unit 6 is no value, an extra series (the page code also reads amounts per operate type) is read like the rest', () => {
    const a = answer();
    chart(a).axis_data.refund_amt.pop(); // the last carrier has no refund_amt point
    chart(a).axis_data.self_employed_refund_amt = CARRIERS.map((x, c) => ({ index_name: 'self_employed_refund_amt', x_str: x, x_timestamp: 0, y: 500 + c }));
    chart(a).unit_type.self_employed_refund_amt = 3;
    chart(a).axis_data.bring_goods_refund_amt_ratio.forEach((p) => { p.y = 0; });
    chart(a).axis_config[2].index_unit = 6;
    const j = composeChartOf(a);
    assert.equal(j.carriers[4].values.refund_amt, null);
    assert.equal(j.carriers[4].values.self_employed_refund_amt, 504);
    assert.equal(j.carriers[0].values.bring_goods_refund_amt_ratio, null, 'unit 6: no value even with a 0 beside it');
    assert.deepEqual(j.series.at(-1), { name: 'self_employed_refund_amt', display: null, unit: 'fen', unitCode: 3 });
    const extra = damaged(answer(), (x) => { chart(x).axis_data.need_focus.push({ index_name: 'need_focus', x_str: '测试载体己', x_timestamp: 0, y: 1 }); });
    const k = composeChartOf(extra);
    assert.deepEqual(k.carriers.at(-1), {
        carrier: '测试载体己', needFocus: true,
        values: Object.fromEntries(SERIES.filter(([n]) => n !== 'need_focus').map(([n]) => [n, null])),
    }, 'a carrier only need_focus names still gets every series, as null');
});

test('refund-compose-chart: help names the request, the window, the page\'s words for the flagged carrier and what was not verified', () => {
    assert.match(mod.help, /compose_graphic/);
    assert.match(mod.help, /refund_time_type 0/);
    assert.match(mod.help, /需重点关注/);
    assert.match(mod.help, /Not verified: .*HTTP form/);
});

test('refund-compose-chart: names its page\'s date picker, and the configuration goes out as the page\'s own request (data_type alone, x-e2e-platform and Agw-Js-Conv)', async () => {
    assert.deepEqual(mod.PICKER, PICKER);
    const fake = fakeTransport(answer, { picker: true });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assertConfigRequest(fake.order[0], PICKER);
});

test('refund-compose-chart: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read; with a last day two days before today it carries that day and one note says so', async () => {
    const usual = fakeTransport(answer, { picker: true });
    const u = await go([], usual);
    assert.equal(u.code, 0, u.err);
    assert.deepEqual(pathsOf(usual.order), [RANGE, PATH]);
    assert.equal(usual.sent[0].url, URL_BEFORE);
    assert.deepEqual(usual.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(usual.sent[0].body, null);
    assert.equal(u.err, '');
    const early = fakeTransport(answer, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const e = await go([], early);
    assert.equal(e.code, 0, e.err);
    const q = new URL(early.sent[0].url).searchParams;
    assert.deepEqual([q.get('begin_date'), q.get('end_date'), q.get('date_type')], ['2026/09/21 00:00:00', '2026/09/27 00:00:00', '21']);
    assert.deepEqual(e.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(e.err, expectedNote('罗盘退款构成图', 'last7'));
});
