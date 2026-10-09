import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as aftersales from '../src/commands/compass/aftersales-core.mjs';
import * as customer from '../src/commands/compass/customer-core.mjs';
import { CARD_UNITS, promiseCards, readCell } from '../src/commands/compass/promise-common.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';

// 罗盘 体验 cards (aftersales-core, customer-core) against a stand-in platform. Every number and text here is made up; the shapes are
// the ones the 2026-09-28 page captures showed.
const COMMANDS = { compass: { 'aftersales-core': aftersales, 'customer-core': customer } };
// 2026-09-29 10:00 Beijing time: the page's 近30天 window is then 2026-08-30 … 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
const AFTER_PATH = '/compass_api/shop/promise/after_sale_analysis/core_data';
const CUSTOMER_PATH = '/compass_api/shop/promise/customer_analysis/core_data';

function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return {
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
    };
}

/** Every run also checks the lifecycle: what a run opens it closes, and a usage error opens nothing. */
async function run(argv, fake) {
    const out = [];
    const err = [];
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
    assert.deepEqual(r.json().window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28' });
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
        assert.match(h, /date_type 23, the 30 days ending yesterday/);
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
        const ok = fakeFetch(() => ans);
        const a = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(a.code, 0, a.err);
        assert.equal(ok.calls.length, 1);
        const url = new URL(ok.calls[0].url);
        assert.equal(ok.calls[0].method, 'GET');
        assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${path}`);
        assert.deepEqual(Object.fromEntries(url.searchParams), { begin_date: '2026/08/30 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '23', activity_id: '' });
        assert.equal(a.json().transport.kind, 'http');
        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const b = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(b.code, 1);
        assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(empty.calls.length, 1, 'no retry');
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
