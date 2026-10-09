import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as trend from '../src/commands/compass/product-flow-trend.mjs';
import { daysEndingAt } from '../src/commands/compass/product-flow-trend.mjs';
import { damaged, fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 商品流量分析 › 商品流量趋势 (product-flow-trend). Every number is made up; the shape is the one the 2026-09-28 capture of flow_overview_trend showed (90 daily points,
// the window at positions 83 … 89). The clock is the harness's (2026-09-29 10:00 Beijing): the 近7天 window is 2026-09-22 … 2026-09-28, so the chart's days are 2026-06-31-less:
// the 90 days ending 2026-09-28.

const NAMES = ['product_show_cnt', 'product_show_ucnt'];
// the chart's day labels, computed here by hand (not with the command's helper): 90 days ending 2026-09-28
const DAY = 86400e3;
const LAST = Date.UTC(2026, 8, 28);
const days = Array.from({ length: 90 }, (_, i) => new Date(LAST - (89 - i) * DAY));
const labels = days.map((d) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`);
const isoDays = days.map((d) => d.toISOString().slice(0, 10));

const points = (name, base) => labels.map((x, i) => ({ index_name: name, x_str: x, y: base + i * 3 }));
const chartAnswer = () => ({
    st: 0, msg: '',
    data: [{ cell_info: { trend_col: { trend_col_chart: { cell_type: 3, chart: {
        axis_config: [{ index_display: '测试曝光次数', index_name: NAMES[0] }, { index_display: '测试曝光人数', index_name: NAMES[1] }],
        axis_data: { [NAMES[0]]: points(NAMES[0], 1000), [NAMES[1]]: points(NAMES[1], 400) },
        chart_type: 1, item_type: 0,
        extra: { begin_date: '83', end_date: '89', focused_begin_date: '76', focused_end_date: '89' },
        unit_type: { [NAMES[0]]: 5, [NAMES[1]]: 5 },
    } } } } }],
    meta: [{ index_display: '趋势图', index_name: 'trend_col', index_tip: '' }],
});
const chartOf = (a) => a.data[0].cell_info.trend_col.trend_col_chart.chart;

readMatrix({
    command: 'product-flow-trend', mod: trend, path: '/compass_api/shop/product/product_flow_analysis/flow_overview_trend',
    expectedQuery: () => ({ date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '', is_activity: 'false', index_selected: NAMES.join(',') }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer: chartAnswer, noData: true, rawBreak: (a) => { delete a.data; },
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
        assert.deepEqual([r.days, r.from, r.to], [90, isoDays[0], '2026-09-28']);
        assert.deepEqual(r.focus, { begin: isoDays[76], end: '2026-09-28' }, 'the window and the 7 days before it');
        assert.deepEqual(r.indicators.map((i) => [i.indicator, i.label, i.unit, i.unitCode, i.points.length]), [[NAMES[0], '测试曝光次数', 'count', 5, 90], [NAMES[1], '测试曝光人数', 'count', 5, 90]]);
        const a = r.indicators[0].points;
        assert.deepEqual(a[0], { date: isoDays[0], value: 1000, inWindow: false });
        assert.deepEqual(a[82], { date: '2026-09-21', value: 1000 + 82 * 3, inWindow: false });
        assert.deepEqual(a[83], { date: '2026-09-22', value: 1000 + 83 * 3, inWindow: true });
        assert.deepEqual(a[89], { date: '2026-09-28', value: 1000 + 89 * 3, inWindow: true });
        assert.equal(a.filter((p) => p.inWindow).length, 7);
        assert.equal(r.indicators[1].points[89].value, 400 + 89 * 3);
        assert.equal(Object.hasOwn(r.indicators[0], 'total'), false, 'nothing sums the days: users are not additive');
    },
    breakers: {
        'data empty': (a) => { a.data = []; },
        'data with two rows': (a) => { a.data.push(JSON.parse(JSON.stringify(a.data[0]))); },
        'another cell beside trend_col': (a) => { a.data[0].cell_info.other = {}; },
        'the chart cell of another type': (a) => { a.data[0].cell_info.trend_col.trend_col_chart.cell_type = 2; },
        'the chart missing': (a) => { delete a.data[0].cell_info.trend_col.trend_col_chart.chart; },
        'chart_type text': (a) => { chartOf(a).chart_type = '1'; },
        'item_type missing': (a) => { delete chartOf(a).item_type; },
        'axis_config missing': (a) => { delete chartOf(a).axis_config; },
        'axis_config in another order': (a) => { chartOf(a).axis_config.reverse(); },
        'axis_config naming another indicator': (a) => { chartOf(a).axis_config[1].index_name = 'other'; },
        'axis_config without index_display': (a) => { delete chartOf(a).axis_config[0].index_display; },
        'axis_data missing': (a) => { delete chartOf(a).axis_data; },
        'axis_data with another indicator': (a) => { chartOf(a).axis_data.other = []; },
        'axis_data missing a line': (a) => { delete chartOf(a).axis_data[NAMES[1]]; },
        'a line of 89 points': (a) => { chartOf(a).axis_data[NAMES[0]].pop(); },
        'a line of 91 points': (a) => { chartOf(a).axis_data[NAMES[0]].push({ index_name: NAMES[0], x_str: '09/29', y: 1 }); },
        'the SECOND line one point short (a prefix of the days, so only its length gives it away)': (a) => { chartOf(a).axis_data[NAMES[1]].pop(); },
        'a line that is an object': (a) => { chartOf(a).axis_data[NAMES[0]] = {}; },
        'a point that is null': (a) => { chartOf(a).axis_data[NAMES[0]][5] = null; },
        'a point of another indicator': (a) => { chartOf(a).axis_data[NAMES[0]][5].index_name = NAMES[1]; },
        'a point with a label of another day': (a) => { chartOf(a).axis_data[NAMES[0]][40].x_str = '01/01'; },
        'a point with no label': (a) => { delete chartOf(a).axis_data[NAMES[1]][40].x_str; },
        'two points swapped': (a) => { const l = chartOf(a).axis_data[NAMES[0]]; [l[10], l[11]] = [l[11], l[10]]; },
        'a point without y': (a) => { delete chartOf(a).axis_data[NAMES[0]][60].y; },
        'a point with y text': (a) => { chartOf(a).axis_data[NAMES[0]][60].y = '12'; },
        'a point with y null': (a) => { chartOf(a).axis_data[NAMES[1]][60].y = null; },
        'unit_type missing': (a) => { delete chartOf(a).unit_type; },
        'unit_type missing a line': (a) => { delete chartOf(a).unit_type[NAMES[1]]; },
        'unit_type text': (a) => { chartOf(a).unit_type[NAMES[0]] = '5'; },
        'unit_type none (6) although there are numbers': (a) => { chartOf(a).unit_type[NAMES[0]] = 6; },
        'extra missing': (a) => { delete chartOf(a).extra; },
        'extra.begin_date a number': (a) => { chartOf(a).extra.begin_date = 83; },
        'extra.begin_date missing': (a) => { delete chartOf(a).extra.begin_date; },
        'extra.begin_date not a position': (a) => { chartOf(a).extra.begin_date = '08x'; },
        'extra.begin_date with a leading zero': (a) => { chartOf(a).extra.begin_date = '083'; },
        'extra.begin_date pointing at another day': (a) => { chartOf(a).extra.begin_date = '82'; },
        'extra.end_date pointing at another day': (a) => { chartOf(a).extra.end_date = '88'; },
        'extra.end_date past the chart': (a) => { chartOf(a).extra.end_date = '90'; },
        'focused_end_date not the window end': (a) => { chartOf(a).extra.focused_end_date = '88'; },
        'focused_begin_date after the window start': (a) => { chartOf(a).extra.focused_begin_date = '84'; },
        'focused_begin_date missing': (a) => { delete chartOf(a).extra.focused_begin_date; },
        'meta missing': (a) => { delete a.meta; },
        'meta naming another entry': (a) => { a.meta[0].index_name = 'other'; },
        'meta with two entries': (a) => { a.meta.push({ index_display: 'x', index_name: 'trend_col', index_tip: '' }); },
    },
});

test('product-flow-trend: the chart\'s days are the 90 days ending at the window\'s last day — computed, checked against every label, and the same for a window another day (the clock moves the whole chart)', async () => {
    assert.deepEqual(daysEndingAt('2026-09-28', 90), isoDays);
    assert.deepEqual(daysEndingAt('2026-03-02', 3), ['2026-02-28', '2026-03-01', '2026-03-02']);
    assert.deepEqual(daysEndingAt('2028-03-01', 2), ['2028-02-29', '2028-03-01'], 'a leap day');
    assert.equal(daysEndingAt('2026-09-28', 90).length, 90);
    // another day's chart fed to today's window: the labels are not the days they stand for
    const shifted = damaged(chartAnswer(), (a) => { for (const n of NAMES) chartOf(a).axis_data[n].forEach((p, i, l) => { p.x_str = labels[(i + 1) % 90]; if (i === 89) p.x_str = '09/29'; }); });
    const r = await run(['compass', 'product-flow-trend'], fakeTransport(() => shifted), { compass: { 'product-flow-trend': trend } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*is labelled .*, not the day/);
});

test('product-flow-trend: a real 0 is a point of 0, the window flag marks exactly positions 83 … 89, the two lines are read as themselves; the fixture tells its fields apart', async () => {
    const a = damaged(chartAnswer(), (x) => { chartOf(x).axis_data[NAMES[1]][89].y = 0; });
    const r = await run(['compass', 'product-flow-trend'], fakeTransport(() => a), { compass: { 'product-flow-trend': trend } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().indicators[1].points[89].value, 0);
    assert.equal(r.json().indicators[0].points[89].value, 1000 + 89 * 3);
    const flags = r.json().indicators[0].points.map((p) => p.inWindow);
    assert.deepEqual(flags.map((f, i) => (f ? i : null)).filter((x) => x !== null), [83, 84, 85, 86, 87, 88, 89]);
    const vals = [...chartOf(chartAnswer()).axis_data[NAMES[0]], ...chartOf(chartAnswer()).axis_data[NAMES[1]]].map((p) => p.y);
    assert.equal(new Set(vals.slice(0, 90)).size, 90, 'every day of a line has its own value');
    assert.notEqual(vals[0], vals[90], 'the two lines start apart');
});

test('product-flow-trend: help is a read command\'s — it names the 90 days, the window, the users that are not summed and what was not verified', () => {
    const h = trend.help;
    assert.match(h.split('\n')[0], /^dy compass product-flow-trend — .* \(read only\)$/);
    assert.match(h, /90 on the capture/);
    assert.match(h, /nothing here sums them/);
    assert.match(h, /近7天/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(trend.options, 'execute'), false);
    assert.deepEqual([...trend.INDICATORS], NAMES);
});
