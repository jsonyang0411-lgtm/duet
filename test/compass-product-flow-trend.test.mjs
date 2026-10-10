import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as trend from '../src/commands/compass/product-flow-trend.mjs';
import { daysEndingAt } from '../src/commands/compass/product-flow-trend.mjs';
import { damaged, fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';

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

// The command reads its page's date picker first (picker-window.mjs). Its answer carries the days of its window (90 labels ending at the window's last day), so the matrix's picker cases - the same fixed
// chart for a last day with data two days before today - cannot be made to agree with it: the matrix is run WITHOUT its picker mode, behind this shim, which answers the date configuration (the usual one:
// the last day with data is yesterday of the harness's clock) on both transports, and the picker's own cases are written out below with a chart for each window (the harness's `answer()` takes no window).
const configAnswer = (req) => ({ sent: true, status: 200, text: JSON.stringify(pickerConfig()), responseURL: req.url, signing: {}, headerNames: [] });
const withConfig = (mod) => ({
    ...mod,
    run: (opts, ctx) => mod.run(opts, {
        ...ctx,
        makeTransport: ctx.makeTransport && ((...a) => {
            const t = ctx.makeTransport(...a);
            const request = t.request.bind(t);
            t.request = async (req, ...rest) => (new URL(req.url).pathname === RANGE ? configAnswer(req) : request(req, ...rest));
            return t;
        }),
        fetch: ctx.fetch && (async (url, init) => (new URL(url).pathname === RANGE
            ? new Response(JSON.stringify(pickerConfig()), { status: 200, headers: { 'content-type': 'application/json' } }) : ctx.fetch(url, init))),
    }),
});
const CMDS = { compass: { 'product-flow-trend': trend } };

readMatrix({
    command: 'product-flow-trend', mod: withConfig(trend), path: '/compass_api/shop/product/product_flow_analysis/flow_overview_trend',
    expectedQuery: () => ({ date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '', is_activity: 'false', index_selected: NAMES.join(',') }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer: chartAnswer, noData: true, rawBreak: (a) => { delete a.data; },
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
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
    const r = await run(['compass', 'product-flow-trend'], fakeTransport(() => shifted, { picker: true }), CMDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*is labelled .*, not the day/);
});

test('product-flow-trend: a real 0 is a point of 0, the window flag marks exactly positions 83 … 89, the two lines are read as themselves; the fixture tells its fields apart', async () => {
    const a = damaged(chartAnswer(), (x) => { chartOf(x).axis_data[NAMES[1]][89].y = 0; });
    const r = await run(['compass', 'product-flow-trend'], fakeTransport(() => a, { picker: true }), CMDS);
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

// ---- the command reads its page's date picker first ---------------------------------------------------------------------------------------
// The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis (shop_product_flow_analysis.6ece8382.js @12847), whose value the page puts in a React context (@13355) that the
// trend section reads (useContext(...).dateValue @8692) and spreads into its flow_overview_trend request (@8887). The capture product-traffic.json (2026-09-28) has ONE data_range_v2 request (data_type product_flow_analysis,
// path /shop/commodity/traffic-analysis) at record 58, before every data request (70 … 81). At 02:38 on 2026-10-10 this command, which sent a window ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」.

const TREND_PICKER = { biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' };
const TREND_PATH = '/compass_api/shop/product/product_flow_analysis/flow_overview_trend';
/** The request this command sent before it read the configuration, with the test clock (captured from the parent commit): the usual case must still send exactly this. */
const TREND_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_overview_trend?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_selected=product_show_cnt%2Cproduct_show_ucnt';
/** The chart for a window ending `end`: the 90 days ending there, labelled "MM/DD", the window at positions 83 … 89. */
const chartEnding = (end) => damaged(chartAnswer(), (a) => {
    const last = Date.parse(`${end}T00:00:00Z`);
    const ls = Array.from({ length: 90 }, (_, i) => { const d = new Date(last - (89 - i) * DAY); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`; });
    for (const n of NAMES) chartOf(a).axis_data[n].forEach((p, i) => { p.x_str = ls[i]; });
});
/** The usual stand-in answering the chart of the window that ends on the day the request asked for (the day of its end_date). */
const chartFor = (req) => chartEnding(new URL(req.url).searchParams.get('end_date').slice(0, 10).replace(/\//g, '-'));
const picked = (handler, config = null) => fakeTransport(handler, { picker: config === null ? true : { config } });

test('product-flow-trend: the first request is the page\'s date configuration (product_flow_analysis, /shop/commodity/traffic-analysis); the chart is asked second with the dates it gives - a last day with data two days before today, and the request does not carry yesterday', async () => {
    const fake = picked(chartFor, pickerConfig({ latest: LATEST_EARLY }));
    const r = await run(['compass', 'product-flow-trend'], fake, CMDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, TREND_PATH], 'the configuration alone first, then the chart');
    assertConfigRequest(fake.order[0], TREND_PICKER);
    assert.deepEqual(trend.PICKER, TREND_PICKER);
    assert.deepEqual(Object.fromEntries(new URL(fake.sent[0].url).searchParams), { begin_date: '2026/09/21 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '21', activity_id: '', is_activity: 'false', index_selected: NAMES.join(',') });
    assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    const res = r.json();
    assert.deepEqual(res.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual([res.days, res.to], [90, '2026-09-27'], 'the chart ends at the window\'s last day: the 90 days ending 2026-09-27');
    assert.deepEqual(res.focus, { begin: '2026-09-14', end: '2026-09-27' }, 'the window and the 7 days before it');
    assert.equal(res.indicators[0].points.filter((p) => p.inWindow).length, 7);
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘商品流量趋势: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
    // a chart that still ends yesterday is the old window's: refused, not read as the new one
    const stale = picked(() => chartAnswer(), pickerConfig({ latest: LATEST_EARLY }));
    const s = await run(['compass', 'product-flow-trend'], stale, CMDS);
    assert.equal(s.code, 1);
    assert.match(s.err, /SCHEMA_MISMATCH.*is labelled .*, not the day/);
});

test('product-flow-trend: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read (the app\'s two headers included), and the run is silent', async () => {
    const fake = picked(chartAnswer);
    const r = await run(['compass', 'product-flow-trend'], fake, CMDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, TREND_PATH]);
    assert.equal(fake.sent[0].url, TREND_URL_BEFORE);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(r.err, '');
    const bare = picked(chartAnswer, pickerConfig({ without: [21] }));
    const b = await run(['compass', 'product-flow-trend'], bare, CMDS);
    assert.equal(bare.sent[0].url, TREND_URL_BEFORE, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('product-flow-trend: a configuration that cannot be read ends the run with its own error before the chart is asked - nothing falls back to yesterday, nothing is sent twice', async () => {
    for (const [what, c] of Object.entries(configFailures('罗盘商品流量趋势', { otherShape: chartAnswer() }))) {
        const fake = picked(() => { throw new Error('must not send'); }, c.config);
        if (c.status) fake.configAnswer.code = c.status;
        const r = await run(['compass', 'product-flow-trend'], fake, CMDS);
        assert.equal(r.code, c.code, `${what}: ${r.err}`);
        assert.match(r.err, c.error, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
        assert.equal(fake.sent.length, 0, what);
        assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
    }
});

test('product-flow-trend: --raw changes nothing about the window; the configuration is read once and the note is one', async () => {
    const fake = picked(chartFor, pickerConfig({ latest: LATEST_EARLY }));
    const r = await run(['compass', 'product-flow-trend', '--raw'], fake, CMDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, TREND_PATH]);
    assert.equal(r.json().window.endsYesterday, false);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1);
});

test('product-flow-trend over HTTP: the configuration is read first through fetch in the picker\'s form, then the chart with its window; a wall on the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: CMDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') };
    const early = fakeFetch(withPickerFetch((c) => chartFor({ url: c.url.href }), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'product-flow-trend', '--transport', 'http', '--session-file', file], { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [RANGE, TREND_PATH]);
    const [first, second] = early.calls;
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'product_flow_analysis'], ['path', '/shop/commodity/traffic-analysis']]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().window.endsYesterday, false);
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the chart alone');
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp(['compass', 'product-flow-trend', '--transport', 'http', '--session-file', file], { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    const emptyChart = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const e = await runHttp(['compass', 'product-flow-trend', '--transport', 'http', '--session-file', file], { fetch: emptyChart, extra });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*罗盘商品流量趋势: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(emptyChart).length, 1, 'the configuration, then one chart request: no retry');
});

test('product-flow-trend: help says where the window comes from - the picker, the live refusal, the note, a configuration that cannot be read - and what was not seen', () => {
    const h = trend.help;
    assert.match(h, /data_type\s+product_flow_analysis,\s+path\s+\/shop\/commodity\/traffic-analysis/, 'the picker\'s data_type and path');
    assert.match(h, /data_range_map|min_date/);
    assert.match(h, /found\s+live\s+at\s+02:38\s+on\s+2026-10-10/i);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /latestDate/);
    assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
    assert.match(h, /compass date-windows --biz product_flow_analysis --path \/shop\/commodity\/traffic-analysis/);
    assert.match(h, /Not verified: .*other\s+days\s+than\s+those\s+runs/s);
});
