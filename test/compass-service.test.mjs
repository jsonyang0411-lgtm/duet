import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as aftersales from '../src/commands/compass/aftersales-core.mjs';
import * as customer from '../src/commands/compass/customer-core.mjs';
import { CARD_UNITS, promiseCards, readCell, runPromiseCard } from '../src/commands/compass/promise-common.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';

// 罗盘 体验 cards (aftersales-core, customer-core) against a stand-in platform. Every number and text here is made up; the shapes are
// the ones the 2026-09-28 page captures showed.
const COMMANDS = { compass: { 'aftersales-core': aftersales, 'customer-core': customer } };
// 2026-09-29 10:00 Beijing time: the page's 近30天 window is then 2026-08-30 … 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
const AFTER_PATH = '/compass_api/shop/promise/after_sale_analysis/core_data';
const CUSTOMER_PATH = '/compass_api/shop/promise/customer_analysis/core_data';

// Both cards read their page's date picker first (src/commands/compass/picker-window.mjs): this stand-in answers that read itself (`config`: what withPickerConfig takes - by default the usual
// configuration, whose last day with data is yesterday of NOW). The configuration's requests do not reach `sent`, which keeps the cards' own requests, so the older tests of this file keep their
// indexes; `order` lists every request, configuration first.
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
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    }, config);
}

/** Every run also checks the lifecycle: what a run opens it closes, and a usage error opens nothing. */
async function run(argv, fake) {
    const out = [];
    const err = [];
    if (fake) fake.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, now: NOW });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);

// ---- fixtures -----------------------------------------------------------------------------------------------------------------

const cell = (unit, value) => (value === undefined ? { unit } : { unit, value });
// The 30 window days (2026-08-30 … 2026-09-28 with the test clock) as the chart labels them, "MM/DD"; a longer list continues past the window.
const DAY_LABELS = Array.from({ length: 40 }, (_, i) => { const d = new Date(Date.parse('2026-08-30T00:00:00Z') + i * 86400e3).toISOString(); return `${d.slice(5, 7)}/${d.slice(8, 10)}`; });
const points = (name, base, n = 30) => Array.from({ length: n }, (_, i) => ({ index_name: name, x_str: DAY_LABELS[i], x_timestamp: 1000 + i, y: base + i }));

/**
 * One indicator entry of a row's cell_info. Every field holds its OWN value (the value, the change, the two peer lines, the share and
 * the extra cells are all different numbers), so a reader that took one for another would show a different figure.
 */
function entry(name, { unit = 5, value = 100, ratio = 0.101, ahead, benchmark, share, extra = {}, chart = true, base = 1000 } = {}) {
    const iv = { value: cell(unit, value), out_period_ratio: ratio === null ? cell(6, 0) : cell(4, ratio), extra_value: extra };
    if (ahead !== undefined) iv.ahead = ahead;
    if (benchmark !== undefined) iv.benchmark = benchmark;
    if (share !== undefined) iv.value_ratio = share;
    const node = { [`${name}_index_values`]: { cell_type: 2, index_values: iv } };
    if (chart) {
        node[`${name}_chart`] = { cell_type: 3, chart: { axis_config: [{ index_display: `图${name}`, index_name: name }], axis_data: { [name]: points(name, base) }, chart_type: 1, item_type: 1, unit_type: { [name]: unit } } };
    }
    return node;
}
const meta = (names) => names.map((n, i) => ({ index_name: n, index_display: `指标${n}`, index_tip: `说明${n}`, attribute: { index_uuid: 900 + i } }));
const answer = (rows, names) => ({ st: 0, msg: '', data: rows, extra: { hit_grey: 'false', hover_index: 'x' }, meta: meta(names) });

const AFTER = ['aftsale_cnt', 'aftsale_order_cnt_rate', 'rfnd_only_selfdur', 'aftsale_rfsd_rate'];
const afterAnswer = () => answer([
    { cell_info: { aftsale_cnt: entry('aftsale_cnt', { unit: 5, value: 120, ratio: 0.103, ahead: cell(6), benchmark: cell(5, 77), extra: { influence_interval: { unit: 1, value_str: '测试区间' }, peer_ratio_avg: cell(4, 0.105), refund_amt: cell(3, 4321) } }) } },
    { cell_info: { aftsale_order_cnt_rate: entry('aftsale_order_cnt_rate', { unit: 4, value: 0.0625, ratio: -0.140625, ahead: cell(4, 0.3125), benchmark: cell(4, 0.0375), base: 1 }) } },
    { cell_info: { rfnd_only_selfdur: entry('rfnd_only_selfdur', { unit: 2, value: 5400, ratio: 0.0625, ahead: cell(4, 0.4375), benchmark: cell(2, 7200), base: 5000 }) } },
    { cell_info: { aftsale_rfsd_rate: entry('aftsale_rfsd_rate', { unit: 4, value: 0, ratio: null, ahead: cell(6, 0), benchmark: cell(4, 0.103), base: 7 }) } },
], AFTER);

test('aftersales-core: the page\'s request (近30天 ending yesterday, activity_id empty), one GET', async () => {
    const fake = fakeTransport(() => afterAnswer());
    const r = await run(['compass', 'aftersales-core'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).pathname, AFTER_PATH);
    assert.deepEqual(q(req), { begin_date: '2026/08/30 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '23', activity_id: '' });
    assert.deepEqual(r.json().window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 23' });
    assert.equal(r.json().command, 'aftersales-core');
});

test('aftersales-core: every field of an indicator is read as itself — value, unit, change, peer lines, extra cells, trend (unit 6 carries no number, a real 0 stays 0)', async () => {
    const r = await run(['compass', 'aftersales-core'], fakeTransport(() => afterAnswer()));
    const by = Object.fromEntries(r.json().indicators.map((i) => [i.indicator, i]));
    assert.deepEqual(r.json().indicators.map((i) => i.indicator), AFTER, 'in meta\'s order');
    const a = by.aftsale_cnt;
    assert.deepEqual([a.label, a.value, a.unit, a.unitCode, a.changeRatio, a.valueRatio], ['指标aftsale_cnt', 120, 'count', 5, 0.103, null]);
    assert.deepEqual(a.ahead, { value: null, unit: 'none', unitCode: 6 }, 'ahead of unit 6 is no figure');
    assert.deepEqual(a.benchmark, { value: 77, unit: 'count', unitCode: 5 });
    assert.deepEqual(a.extra, { influence_interval: { value: '测试区间', unit: 'text', unitCode: 1 }, peer_ratio_avg: { value: 0.105, unit: 'ratio', unitCode: 4 }, refund_amt: { value: 4321, unit: 'fen', unitCode: 3 } });
    assert.equal(a.trend.points.length, 30);
    assert.deepEqual(a.trend.points[0], { date: '2026-08-30', label: '08/30', value: 1000 });
    assert.deepEqual(a.trend.points[29], { date: '2026-09-28', label: '09/28', value: 1029 });
    assert.deepEqual([a.trend.unit, a.trend.unitCode], ['count', 5]);
    const rate = by.aftsale_order_cnt_rate;
    assert.deepEqual([rate.value, rate.unit, rate.changeRatio], [0.0625, 'ratio', -0.140625]);
    assert.deepEqual(rate.ahead, { value: 0.3125, unit: 'ratio', unitCode: 4 });
    assert.deepEqual(rate.benchmark, { value: 0.0375, unit: 'ratio', unitCode: 4 });
    const dur = by.rfnd_only_selfdur;
    assert.deepEqual([dur.value, dur.unit, dur.unitCode], [5400, 'time', 2], 'the platform\'s code 2 is named TIME and the number is not converted');
    assert.deepEqual(dur.benchmark, { value: 7200, unit: 'time', unitCode: 2 });
    assert.deepEqual([dur.trend.unit, dur.trend.unitCode], ['time', 2]);
    const zero = by.aftsale_rfsd_rate;
    assert.equal(zero.value, 0, 'a real zero stays zero');
    assert.equal(zero.changeRatio, null, 'a change cell of unit 6 (even one that carries 0) is no change');
    assert.deepEqual(zero.ahead, { value: null, unit: 'none', unitCode: 6 }, 'unit 6 next to a 0 is still no figure');
    assert.equal(zero.trend.points.length, 30, 'every indicator carries its 30-point chart');
    assert.deepEqual(zero.trend.points[0], { date: '2026-08-30', label: '08/30', value: 7 });
    const allValues = r.json().indicators.map((i) => i.value);
    assert.equal(new Set(allValues.filter((v) => v !== 0)).size, 3, 'the fixture values differ from each other');
    assert.doesNotMatch(r.out, /说明|hit_grey/, 'the page\'s help text and the answer\'s extra are not projected');
});

test('aftersales-core: a point without y is null (not 0); an unknown unit code keeps its number with no name', () => {
    const chartless = entry('aftsale_cnt', { unit: 5 });
    delete chartless.aftsale_cnt_chart.chart.axis_data.aftsale_cnt[3].y;
    const shaped = promiseCards(answer([{ cell_info: { aftsale_cnt: chartless } }], ['aftsale_cnt']), 'x');
    assert.equal(shaped.indicators[0].trend.points[3].value, null);
    assert.equal(shaped.indicators[0].trend.points[2].value, 1002);
    const odd = promiseCards(answer([{ cell_info: { aftsale_cnt: entry('aftsale_cnt', { unit: 42, value: 5 }) } }], ['aftsale_cnt']), 'x');
    assert.deepEqual([odd.indicators[0].unit, odd.indicators[0].unitCode, odd.indicators[0].value], [null, 42, 5]);
    assert.deepEqual(CARD_UNITS, { 1: 'text', 2: 'time', 3: 'fen', 4: 'ratio', 5: 'count', 6: 'none' });
    assert.equal(readCell({ unit: 6, value: 9 }, 'x').value, null);
    assert.equal(readCell({ unit: 5, value: 0 }, 'x').value, 0);
    assert.equal(readCell(undefined, 'x').unitCode, null);
});

const damage = (fn) => { const a = afterAnswer(); fn(a); return a; };
const firstIv = (a) => a.data[0].cell_info.aftsale_cnt.aftsale_cnt_index_values.index_values;

test('aftersales-core: a changed answer is SCHEMA_MISMATCH, never "no after-sales data" — lists, meta, rows, cells, charts', async () => {
    const cases = {
        'data missing': (a) => { delete a.data; },
        'data an object': (a) => { a.data = {}; },
        'data empty': (a) => { a.data = []; },
        'data null': (a) => { a.data = null; },
        'a row that is a string': (a) => { a.data[0] = 'x'; },
        'a row without cell_info': (a) => { delete a.data[0].cell_info; },
        'a row with an empty cell_info': (a) => { a.data[0].cell_info = {}; },
        'the same indicator in two rows': (a) => { a.data[1].cell_info.aftsale_cnt = a.data[0].cell_info.aftsale_cnt; },
        'meta missing': (a) => { delete a.meta; },
        'meta an object': (a) => { a.meta = {}; },
        'meta empty': (a) => { a.meta = []; },
        'data and meta both empty': (a) => { a.data = []; a.meta = []; },
        'meta row without a name': (a) => { delete a.meta[0].index_name; },
        'meta names an indicator twice': (a) => { a.meta[1].index_name = a.meta[0].index_name; },
        'meta names an indicator the rows lack': (a) => { a.meta.push({ index_name: 'extra_one', index_display: 'x' }); },
        'the rows carry an indicator meta does not name': (a) => { a.meta.pop(); },
        'the entry is not an object': (a) => { a.data[0].cell_info.aftsale_cnt = 'x'; },
        'no index_values wrapper': (a) => { delete a.data[0].cell_info.aftsale_cnt.aftsale_cnt_index_values; },
        'index_values missing': (a) => { delete a.data[0].cell_info.aftsale_cnt.aftsale_cnt_index_values.index_values; },
        'index_values a list': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_index_values.index_values = []; },
        'no value cell': (a) => { delete firstIv(a).value; },
        'value cell without unit': (a) => { delete firstIv(a).value.unit; },
        'value cell with a text unit': (a) => { firstIv(a).value.unit = 'count'; },
        'value text': (a) => { firstIv(a).value.value = '120'; },
        'value not finite': (a) => { firstIv(a).value.value = null; firstIv(a).value.value = Number.NaN; },
        'ahead not an object': (a) => { firstIv(a).ahead = 5; },
        'benchmark without unit': (a) => { firstIv(a).benchmark = { value: 3 }; },
        'change cell text': (a) => { firstIv(a).out_period_ratio = { unit: 4, value: 'x' }; },
        'extra_value text': (a) => { firstIv(a).extra_value = 'x'; },
        'an extra entry that is not a cell': (a) => { firstIv(a).extra_value.peer_ratio_avg = 3; },
        'chart holder without chart': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart = {}; },
        'chart without its series': (a) => { delete a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt; },
        'chart series a list of text': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt = 'x'; },
        'chart point without x_str': (a) => { delete a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt[0].x_str; },
        'chart point y text': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt[0].y = '5'; },
        // finding F2: every indicator captured carried its chart with exactly 30 "MM/DD" points; anything else is a changed answer, not "no trend"
        'an indicator without its chart': (a) => { delete a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart; },
        'the chart holder null': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart = null; },
        'the series empty': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt = []; },
        'the series cut to five points': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt.length = 5; },
        'the series of 29 points': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt.pop(); },
        'the series of 31 points': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt.push({ index_name: 'aftsale_cnt', x_str: '09/29', y: 1 }); },
        'a label that is not MM/DD': (a) => { a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt[4].x_str = '09-03'; },
        'a day repeated': (a) => { const s = a.data[0].cell_info.aftsale_cnt.aftsale_cnt_chart.chart.axis_data.aftsale_cnt; s[5].x_str = s[4].x_str; },
    };
    for (const [name, fn] of Object.entries(cases)) {
        const r = await run(['compass', 'aftersales-core'], fakeTransport(() => damage(fn)));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('aftersales-core: the platform\'s own refusal passes through with its code and words; a login answer is 77; --raw keeps the whole (checked) answer', async () => {
    const refused = await run(['compass', 'aftersales-core'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    const login = await run(['compass', 'aftersales-core'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const raw = await run(['compass', 'aftersales-core', '--raw'], fakeTransport(() => afterAnswer()));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, afterAnswer());
    assert.equal(raw.json().indicators, undefined);
    const broken = await run(['compass', 'aftersales-core', '--raw'], fakeTransport(() => damage((a) => { a.data = []; })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('aftersales-core / customer-core: no window, no filter, no paging — those options are usage errors that send nothing', async () => {
    for (const name of ['aftersales-core', 'customer-core']) {
        const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
        for (const argv of [['--date', '2026-09-27'], ['--date-type', '20'], ['--days', '7'], ['--limit', '1'], ['--page-size', '5'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) {
            const r = await run(['compass', name, ...argv], fake);
            assert.equal(r.code, 2, `${name} ${argv.join(' ')}`);
        }
        assert.equal(fake.sent.length, 0);
        assert.equal(fake.box.made, 0);
    }
});

test('aftersales-core / customer-core: help says the window, the units (and what code 2 is), and what was not verified', () => {
    for (const mod of [aftersales, customer]) {
        const h = mod.help;
        assert.match(h.split('\n')[0], /^dy compass (aftersales|customer)-core — .* \(read only\)$/);
        assert.match(h, /--transport <t>/);
        assert.match(h, /date_type 23/);
        // CHANGED 2026-10-10: the window is the page's date picker's, not "the 30 days ending yesterday" by the clock (the help still says what the old window was, to tell what was refused)
        assert.doesNotMatch(h, /\(date_type 23, the 30 days ending yesterday, Beijing time\)/);
        assert.match(h, /the 30 days the page's date picker gives, ending the last day the platform has data for/);
        assert.match(h, /GET \/compass_api\/config_center\/data_range_v2, data_type shop_promise_(after_sale|customer)_analysis, path \/shop\/service\/(aftersales|customer)-analysis/);
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
        assert.match(h, /latestDate/);
        assert.match(h, /time = the platform's code 2 \(TIME: the page's shared formatter reads such a number as seconds/);
        assert.match(h, /Not verified/);
        assert.match(h, /--raw/);
    }
});

// ---- customer-core: three indicators in ONE row --------------------------------------------------------------------------------

const CUSTOMER = ['manual_conv_cnt', 'avg_reply_round_dur', 'unsatisfied_rate'];
const customerAnswer = () => answer([{
    cell_info: {
        avg_reply_round_dur: entry('avg_reply_round_dur', { unit: 2, value: 90, ratio: -0.0625, ahead: cell(4, 0.5625), benchmark: cell(2, 120), extra: { excellent_service_status: cell(5), level: cell(5), warning_str: cell(1) }, base: 60 }),
        manual_conv_cnt: entry('manual_conv_cnt', { unit: 5, value: 37, ratio: 0.875 }),
        unsatisfied_rate: entry('unsatisfied_rate', { unit: 4, value: 0.015625, ratio: null, ahead: cell(4, 0.8125), benchmark: cell(4, 0.0125), extra: { level_str: cell(1) }, base: 2 }),
    },
}], CUSTOMER);

test('customer-core: the page\'s request; three indicators from one row come out in meta\'s order, each read as itself', async () => {
    const fake = fakeTransport(() => customerAnswer());
    const r = await run(['compass', 'customer-core'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(fake.sent[0].url).pathname, CUSTOMER_PATH);
    assert.equal(r.json().command, 'customer-core');
    assert.deepEqual(q(fake.sent[0]), { begin_date: '2026/08/30 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '23', activity_id: '' });
    assert.deepEqual(r.json().indicators.map((i) => i.indicator), CUSTOMER, 'the row lists them in another order than meta');
    const by = Object.fromEntries(r.json().indicators.map((i) => [i.indicator, i]));
    assert.deepEqual([by.manual_conv_cnt.value, by.manual_conv_cnt.unit, by.manual_conv_cnt.changeRatio, by.manual_conv_cnt.ahead, by.manual_conv_cnt.benchmark], [37, 'count', 0.875, null, null]);
    assert.deepEqual([by.avg_reply_round_dur.value, by.avg_reply_round_dur.unit, by.avg_reply_round_dur.changeRatio], [90, 'time', -0.0625]);
    assert.deepEqual(by.avg_reply_round_dur.benchmark, { value: 120, unit: 'time', unitCode: 2 });
    assert.deepEqual(by.avg_reply_round_dur.extra, {
        excellent_service_status: { value: null, unit: 'count', unitCode: 5 }, level: { value: null, unit: 'count', unitCode: 5 }, warning_str: { value: null, unit: 'text', unitCode: 1 },
    });
    assert.deepEqual([by.unsatisfied_rate.value, by.unsatisfied_rate.unit, by.unsatisfied_rate.changeRatio], [0.015625, 'ratio', null]);
    assert.deepEqual(by.unsatisfied_rate.extra, { level_str: { value: null, unit: 'text', unitCode: 1 } });
    assert.equal(by.manual_conv_cnt.trend.points.length, 30);
});

test('customer-core: keys named like Object.prototype members are just names (own keys only)', async () => {
    const a = customerAnswer();
    const iv = a.data[0].cell_info.avg_reply_round_dur.avg_reply_round_dur_index_values.index_values;
    iv.extra_value = JSON.parse('{"__proto__": {"unit": 5, "value": 1}, "constructor": {"unit": 4, "value": 0.103}, "toString": {"unit": 1, "value_str": "x"}}');
    const r = await run(['compass', 'customer-core'], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const extra = r.json().indicators.find((i) => i.indicator === 'avg_reply_round_dur').extra;
    assert.deepEqual(Object.keys(extra).sort(), ['__proto__', 'constructor', 'toString']);
    assert.deepEqual(extra.constructor, { value: 0.103, unit: 'ratio', unitCode: 4 });
    assert.equal(Object.getPrototypeOf(extra), Object.prototype, 'the projected object was not given another prototype');
});

test('customer-core: a changed answer is SCHEMA_MISMATCH (a row lost an indicator, meta and rows disagree, no rows)', async () => {
    const cases = {
        'no rows': (a) => { a.data = []; },
        'an indicator dropped from the row': (a) => { delete a.data[0].cell_info.unsatisfied_rate; },
        'meta lost one': (a) => { a.meta.pop(); },
        'data an object': (a) => { a.data = {}; },
        'value cell missing': (a) => { delete a.data[0].cell_info.manual_conv_cnt.manual_conv_cnt_index_values.index_values.value; },
    };
    for (const [name, fn] of Object.entries(cases)) {
        const a = customerAnswer();
        fn(a);
        const r = await run(['compass', 'customer-core'], fakeTransport(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
    }
});

test('aftersales-core and customer-core over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    for (const [name, path, ans] of [['aftersales-core', AFTER_PATH, afterAnswer()], ['customer-core', CUSTOMER_PATH, customerAnswer()]]) {
        // the card reads its page's date configuration first (withPickerFetch answers it); the card is the one call that is not the configuration's
        const ok = fakeFetch(withPickerFetch(() => ans));
        const a = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(a.code, 0, a.err);
        assert.equal(dataCalls(ok).length, 1);
        const url = new URL(dataCalls(ok)[0].url);
        assert.equal(dataCalls(ok)[0].method, 'GET');
        assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${path}`);
        assert.deepEqual(Object.fromEntries(url.searchParams), { begin_date: '2026/08/30 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '23', activity_id: '' });
        assert.equal(a.json().transport.kind, 'http');
        const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const b = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(b.code, 1);
        assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(dataCalls(empty).length, 1, 'the configuration, then one card request: no retry');
        assert.equal(b.out, '');
    }
});

test('aftersales-core / customer-core: an indicator\'s trend is the chart series NAMED like the indicator, wherever it stands among the chart\'s series', () => {
    const node = entry('aftsale_cnt', { unit: 5, base: 1000 });
    const chart = node.aftsale_cnt_chart.chart;
    chart.axis_data = { aftsale_cnt_benchmark: points('aftsale_cnt_benchmark', 5000), aftsale_cnt: points('aftsale_cnt', 1000) };
    chart.unit_type = { aftsale_cnt_benchmark: 4, aftsale_cnt: 5 };
    const shaped = promiseCards(answer([{ cell_info: { aftsale_cnt: node } }], ['aftsale_cnt']), 'x');
    assert.equal(shaped.indicators[0].trend.points[0].value, 1000, 'not the first series of the chart');
    assert.deepEqual([shaped.indicators[0].trend.unit, shaped.indicators[0].trend.unitCode], ['count', 5]);
});

test('aftersales-core / customer-core: every command names itself in its result', async () => {
    const a = await run(['compass', 'aftersales-core'], fakeTransport(() => afterAnswer()));
    const c = await run(['compass', 'customer-core'], fakeTransport(() => customerAnswer()));
    assert.deepEqual([a.json().command, c.json().command], ['aftersales-core', 'customer-core']);
});

// ---- the two cards read their page's date picker first -------------------------------------------------------------------------------
// The 售后分析 page (/shop/service/aftersales-analysis) and the 客服分析 page (/shop/service/customer-analysis) each ask GET data_range_v2 once, with their own picker's data_type and the page's path, before
// they ask their first card (re-read in the raw captures aftersales.json: the configuration at record 70, core_data at 83; customer.json: the configuration at 77, core_data at 88 - picker names, paths and
// the order only). At 02:38 on 2026-10-10 both cards, which sent the 30 days ending "yesterday" by the clock, were refused: st 100008 「日期校验失败」 (the main window's sweep, facts file section 2).

const AFTER_PICKER = { biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' };
const CUSTOMER_PICKER = { biz: 'shop_promise_customer_analysis', path: '/shop/service/customer-analysis' };
const APP_HEADERS = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];
/** The exact requests these cards sent before they read the configuration, with the test clock (printed by the unconverted commands, nothing sent): the usual case must still send exactly these. */
const AFTER_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/promise/after_sale_analysis/core_data?begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=';
const CUSTOMER_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/promise/customer_analysis/core_data?begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=';
const CARDS = [
    { command: 'aftersales-core', mod: aftersales, path: AFTER_PATH, answer: afterAnswer, picker: AFTER_PICKER, label: '售后分析核心指标', before: AFTER_URL_BEFORE },
    { command: 'customer-core', mod: customer, path: CUSTOMER_PATH, answer: customerAnswer, picker: CUSTOMER_PICKER, label: '客服分析核心指标', before: CUSTOMER_URL_BEFORE },
];
const WINDOW_EARLY = { dateType: '23', dateTypeName: '近30天', begin: '2026-08-29', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 23' };
const WINDOW_USUAL = { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 23' };
const dayLabel = (k) => { const d = new Date(Date.parse('2026-08-30T00:00:00Z') + k * 86400e3).toISOString(); return `${d.slice(5, 7)}/${d.slice(8, 10)}`; };
/** The answer of a card whose charts are labelled with the days of the window that began a day earlier (the window ending 2026-09-27). */
function dayEarlier(answerFn) {
    const a = answerFn();
    for (const row of a.data) {
        for (const node of Object.values(row.cell_info)) {
            for (const series of Object.values(Object.values(node).find((v) => v.chart)?.chart.axis_data ?? {})) series.forEach((p, i) => { p.x_str = dayLabel(i - 1); });
        }
    }
    return a;
}

for (const card of CARDS) {
    const go = (argv, fake) => run(['compass', card.command, ...argv], fake);

    test(`${card.command}: the first request is the page's date configuration (${card.picker.biz}, ${card.picker.path}); the card is asked second with the 30 days the configuration gives - a last day with data two days before today, and nothing carries yesterday`, async () => {
        const fake = fakeTransport(() => dayEarlier(card.answer), { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, card.path], 'the configuration alone first, then the card');
        assertConfigRequest(fake.order[0], card.picker);
        assert.deepEqual(card.mod.PICKER, card.picker);
        assert.equal(fake.sent.length, 1);
        assert.deepEqual(q(fake.sent[0]), { begin_date: '2026/08/29 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '23', activity_id: '' });
        assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        assert.deepEqual(r.json().window, WINDOW_EARLY);
        // the charts are labelled by the days of the window the card was asked for: the first label is its first day, the last its last
        const trend = r.json().indicators[0].trend.points;
        assert.deepEqual([trend[0].date, trend[29].date], ['2026-08-29', '2026-09-27']);
    });

    test(`${card.command}: the window not ending yesterday is said once on stderr before the card is asked; a window ending yesterday says nothing`, async () => {
        const early = fakeTransport(() => dayEarlier(card.answer), { config: pickerConfig({ latest: LATEST_EARLY }) });
        const e = await go([], early);
        assert.equal(e.code, 0, e.err);
        assert.equal(e.err, `[WINDOW_NOT_YESTERDAY] ${card.label}: the platform has data up to 2026-09-27; the 近30天 window is 2026-08-29 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
        const usual = fakeTransport(card.answer);
        const u = await go([], usual);
        assert.equal(u.code, 0, u.err);
        assert.equal(u.err, '');
        assert.deepEqual(u.json().window, WINDOW_USUAL);
    });

    test(`${card.command}: the note is on stderr BEFORE the card is asked - not after it, not when the transport closes - and it stays the only note when the card is refused (st 100008, the very case it explains)`, async () => {
        // stderr as it is at the moment the card request is made: a card that wrote the note only after its request (or only for a successful run) shows an empty string here
        const atRequest = [];
        const fake = fakeTransport(() => { atRequest.push(fake.stderrNow()); return { st: 100008, msg: '日期校验失败' }; }, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 1, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, card.path], 'the configuration, then the one card request - the refusal ends the run');
        const note = `[WINDOW_NOT_YESTERDAY] ${card.label}: the platform has data up to 2026-09-27; the 近30天 window is 2026-08-29 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`;
        assert.deepEqual(atRequest, [note], 'one card request, and the note was already on stderr when it was made');
        // (main's reader adds one hint line to a 罗盘 refusal of the dates, st 100008 - src/read.mjs refusedDatesHint: the note, the refusal and that hint are the three lines, in that order)
        const lines = r.err.split('\n');
        assert.equal(`${lines[0]}\n`, note, 'the note is the first line');
        assert.equal(lines[1], `[PLATFORM_ERROR] ${card.label}: st 100008 — 日期校验失败`, 'then the platform\'s refusal');
        assert.match(lines[2], /^hint: The platform refused the dates of this request\./, 'then the reader\'s hint for this refusal');
        assert.deepEqual(lines.slice(3), [''], 'and nothing else: one note, one refusal, one hint');
        assert.equal(r.out, '', 'nothing is printed as a result');
    });

    test(`${card.command}: with a last day with data of yesterday the card request is byte-for-byte the one sent before the configuration was read (the same URL, the same two app headers), whether the configuration has an entry for 近30天 or not`, async () => {
        const fake = fakeTransport(card.answer);
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, card.path]);
        assert.equal(fake.sent[0].url, card.before);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, APP_HEADERS, 'the card keeps the app headers; the configuration read carries Agw-Js-Conv alone, as the captured one did');
        // the picker's own rule when its configuration has no entry for 近30天: the 30 days ending the last day with data - the same window
        const bare = fakeTransport(card.answer, { config: pickerConfig({ without: [23] }) });
        const b = await go([], bare);
        assert.equal(bare.sent[0].url, card.before);
        assert.equal(b.json().window.from, 'max_date − 29 days');
    });

    test(`${card.command}: a configuration that cannot be read ends the run with its own error before the card is asked - nothing falls back to yesterday, nothing is sent twice`, async () => {
        for (const [what, c] of Object.entries(configFailures(card.label, { windowName: '近30天', otherShape: card.answer() }))) {
            const fake = fakeTransport(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
            const r = await go([], fake);
            assert.equal(r.code, c.code, `${what}: ${r.err}`);
            assert.match(r.err, c.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
            assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
            assert.equal(fake.sent.length, 0, what);
            assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
        }
    });

    test(`${card.command}: --raw changes nothing about the window; the configuration is read once either way, and a usage error is raised before the transport exists - not even the configuration is read`, async () => {
        const answer = dayEarlier(card.answer);
        const raw = fakeTransport(() => answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go(['--raw'], raw);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().response, answer);
        assert.deepEqual(r.json().window, WINDOW_EARLY);
        assert.deepEqual(pathsOf(raw.order), [RANGE, card.path]);
        const none = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await go(['--date', '2026-09-27'], none)).code, 2);
        assert.deepEqual([none.order.length, none.box.made], [0, 0]);
    });

    test(`${card.command} over HTTP: the configuration is read first through fetch in the picker's form, then the card with its window; a wall on the configuration ends the run after that one request`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands: COMMANDS, now: NOW };
        const early = fakeFetch(withPickerFetch(() => dayEarlier(card.answer), () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttp(['compass', card.command, '--transport', 'http', '--session-file', file], { fetch: early, extra });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [RANGE, card.path]);
        const [first, second] = early.calls;
        assert.equal(first.method, 'GET');
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', card.picker.biz], ['path', card.picker.path]]);
        assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the card alone');
        assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttp(['compass', card.command, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    });
}

test('aftersales-core and customer-core name the pickers of their own pages - the two the page code has (async/shop_aftersalesAnalysis.*.js and async/shop_customerServiceAnalysis.*.js of the compass_promise app, one bizType each) - and nothing else', () => {
    assert.deepEqual(aftersales.PICKER, AFTER_PICKER);
    assert.deepEqual(customer.PICKER, CUSTOMER_PICKER);
    assert.notDeepEqual(aftersales.PICKER, customer.PICKER, 'the two pages have two pickers: one is not borrowed for the other');
    assert.ok(Object.isFrozen(aftersales.PICKER) && Object.isFrozen(customer.PICKER));
});

test('runPromiseCard: a card whose spec names no picker keeps the clock\'s window and the four window fields it always had (and reads no configuration)', async () => {
    const probe = { options: aftersales.options, help: 'dy compass probe-card — a stand-in (read only)', run: (opts, ctx) => runPromiseCard(opts, ctx, { command: 'probe-card', label: '测试卡', path: AFTER_PATH }) };
    const fake = fakeTransport(() => afterAnswer());
    const out = [];
    const err = [];
    const code = await main(['compass', 'probe-card'], { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake.make, commands: { compass: { 'probe-card': probe } }, now: NOW });
    assert.equal(code, 0, err.join(''));
    assert.deepEqual(pathsOf(fake.order), [AFTER_PATH], 'the card only');
    assert.deepEqual(JSON.parse(out.join('')).window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28' });
    assert.equal(err.join(''), '');
});
