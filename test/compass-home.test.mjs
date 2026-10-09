import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as trend from '../src/commands/compass/trend.mjs';
import * as content from '../src/commands/compass/content.mjs';
import { cell, cellStrict, chartOf, metric, pageWindow, windowQuery } from '../src/commands/compass/common.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// The 罗盘 home commands `compass trend` and `compass content`, offline. Every value below is made up. The modules are not
// registered in the CLI yet, so they run through the real dispatch with io.commands (a test hook of main()).

const COMMANDS = { compass: { trend, content } };
// 2026-09-29 10:00 in Beijing: "today" for every run below.
const NOW = () => Date.parse('2026-09-29T02:00:00Z');

function fakeTransport(handler) {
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
    return box;
}

async function run(argv, box) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, now: NOW,
        makeTransport: box?.make, commands: COMMANDS,
    });
    // Every transport a command opened is closed again, whatever the outcome (ok, SCHEMA_MISMATCH, refusal, login, usage error).
    if (box) assert.equal(box.closed, box.made, `${argv.join(' ')}: ${box.made} transport(s) made, ${box.closed} closed`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const query = (req) => Object.fromEntries(new URL(req.url).searchParams);

// --- canned answers -------------------------------------------------------------------------------------------

const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
const points = (name, ys) => HOURS.map((x, i) => ({ index_name: name, x_str: x, x_timestamp: 0, ...(ys[i] === undefined ? {} : { y: ys[i] }) }));

function trendAnswer({ today = [0, 0, 100, 250, 250, 400], last = [0, 50, 90, 300, 300, 300, 500, 500, 800, 900, 900, 900, 950, 950, 950, 950, 990, 990, 990, 990, 990, 990, 990, 1000] } = {}) {
    return {
        st: 0, msg: '',
        data: { module_data: { homepage_core_index_trend: { data_type: 504, unify_chart_info: {
            axis_config: [
                { index_display: '成交金额', index_name: 'income_amt', index_unit: 3 },
                { index_display: '昨日成交金额', index_name: 'income_amt_last_value', index_unit: 3 },
            ],
            axis_data: { income_amt: points('income_amt', today), income_amt_last_value: points('income_amt_last_value', last) },
            chart_type: 1, extra: {}, item_type: 0, unit_type: { income_amt: 3, income_amt_last_value: 3 }, y_type: 0,
        } } } },
    };
}

const cellOf = (unit, value) => (value === undefined ? { unit } : { unit, value });
function contentAnswer(items) {
    const data = Object.fromEntries(Object.entries(structuredClone(items)).map(([key, iv]) => [key, { index_value: iv }]));
    return { st: 0, msg: '', data: { module_data: { homepage_core_index: { data_type: 504, compass_general_multi_index_card_value: {
        basic_meta: Object.keys(items).map((index_name) => ({ index_name })), meta: [], data: [data],
    } } } } };
}
const CONTENT_ITEMS = {
    live: { value: cellOf(3, 6000), last_value: cellOf(3, 5000), last_period_change: cellOf(3, 1000), value_ratio: cellOf(4, 0.6), benchmark: cellOf(3, 4000), extra_value: { benchmark_type: cellOf(5, 0) } },
    video: { value: cellOf(3, 0), last_value: cellOf(3, 100), last_period_change: cellOf(3, -100), value_ratio: cellOf(4, 0), out_period_ratio: cellOf(4, -1), extra_value: { benchmark_type: cellOf(5, 3) } },
    product_card: { value: cellOf(3, 4000), last_value: cellOf(3, 4900), last_period_change: cellOf(3, -900), value_ratio: cellOf(4, 0.4), extra_value: { benchmark_type: cellOf(5, 9) } },
    artc_video: { value: cellOf(6), extra_value: { benchmark_type: cellOf(6) } },
};

// --- common helpers -------------------------------------------------------------------------------------------

test('windows: today reads both dates as today; the last-N windows end yesterday; dates are written as the page writes them', () => {
    assert.deepEqual(pageWindow('today', '2026-09-29'), { kind: 'today', dateType: '1', dateTypeName: '实时', begin: '2026-09-29', end: '2026-09-29' });
    assert.deepEqual(pageWindow('yesterday', '2026-09-29'), { kind: 'yesterday', dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28' });
    assert.deepEqual(pageWindow('last7', '2026-09-29'), { kind: 'last7', dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(pageWindow('last30', '2026-09-29'), { kind: 'last30', dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28' });
    assert.deepEqual(pageWindow('last7', '2026-03-02'), { kind: 'last7', dateType: '21', dateTypeName: '近7天', begin: '2026-02-23', end: '2026-03-01' }, 'across a month end');
    assert.deepEqual(windowQuery(pageWindow('last7', '2026-09-29')), { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' });
    assert.throws(() => pageWindow('week'), /unknown window kind/);
});

test('cells: a real 0 stays 0, unit 6 is no value, an unknown unit keeps its code, a non-number value is a changed answer', () => {
    assert.deepEqual(cellStrict({ unit: 3, value: 0 }, 'x'), { value: 0, unit: 'fen', unitCode: 3 });
    assert.deepEqual(cellStrict({ unit: 6 }, 'x'), { value: null, unit: 'none', unitCode: 6 });
    assert.deepEqual(cellStrict({ unit: 99, value: 7 }, 'x'), { value: 7, unit: null, unitCode: 99 });
    assert.deepEqual(cellStrict({ unit: 1, value_str: '直播' }, 'x'), { value: '直播', unit: 'text', unitCode: 1 });
    assert.deepEqual(cellStrict(undefined, 'x'), { value: null, unit: null, unitCode: null });
    assert.throws(() => cellStrict({ unit: 3, value: '12' }, 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => cellStrict({ unit: 5, value: { n: 1 } }, 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => cellStrict([], 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => cellStrict({ value: 5 }, 'x'), /SCHEMA_MISMATCH.*no numeric unit/, 'a cell without a unit is another shape');
    assert.throws(() => cellStrict({ unit: '3', value: 5 }, 'x'), /SCHEMA_MISMATCH/);
    // the older, lenient reader keeps its behaviour
    assert.deepEqual(cell({ unit: 3, value: '12' }), { value: null, unit: 'fen', unitCode: 3 });
});

test('metric: fields the platform did not send are null; the benchmark name comes from the front end\'s own list', () => {
    const m = metric({ value: cellOf(3, 500), last_value: cellOf(3, 400), last_period_change: cellOf(3, 100), out_period_ratio: cellOf(4, 0.25), benchmark: cellOf(3, 300), extra_value: { benchmark_type: cellOf(5, 2) } }, 'x');
    assert.deepEqual(m, { value: 500, unit: 'fen', unitCode: 3, lastValue: 400, change: 100, changeRatio: 0.25, share: null, benchmark: 300, benchmarkType: 2, benchmarkName: '同行顶尖' });
    assert.equal(metric({ value: cellOf(5, 3), extra_value: { benchmark_type: cellOf(5, 7) } }, 'x').benchmarkName, null, 'an unknown code keeps its number and gets no name');
    assert.equal(metric({ value: cellOf(5, 3), extra_value: { benchmark_type: cellOf(5, 7) } }, 'x').benchmarkType, 7);
    assert.throws(() => metric(null, 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => metric({}, 'x'), /SCHEMA_MISMATCH.*no value cell/, 'a block with no value cell is not all-null data');
    assert.throws(() => metric({ index_value: { value: cellOf(3, 1) } }, 'x'), /SCHEMA_MISMATCH.*no value cell/, 'a wrongly nested block too');
    assert.deepEqual(metric({ value: cellOf(6) }, 'x').value, null);
});

test('chart: a point without y is null, not 0; a y that is not a number or a point without a label is a changed answer', () => {
    const mod = (list) => ({ unify_chart_info: { axis_config: [{ index_name: 's', index_display: '', index_unit: 3 }], axis_data: { s: list } } });
    const ok = chartOf(mod([{ x_str: '00:00', y: 0 }, { x_str: '01:00' }]), 'x');
    assert.deepEqual(ok.series[0].points, [{ label: '00:00', value: 0 }, { label: '01:00', value: null }]);
    assert.equal(ok.series[0].display, null, 'an empty display label is no label');
    assert.equal(ok.series[0].unit, 'fen');
    assert.throws(() => chartOf(mod([{ x_str: '00:00', y: '5' }]), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => chartOf(mod([{ y: 5 }]), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => chartOf(mod({}), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => chartOf({ unify_chart_info: { axis_config: [], axis_data: [] } }, 'x'), /SCHEMA_MISMATCH/);
});

test('chart: a unit code must be a number; an unknown number keeps its code without a name; unit_type is read from its own keys only', () => {
    const mod = (cfg, axisName = 's', unitType = {}) => ({ unify_chart_info: {
        axis_config: [{ index_name: axisName, index_display: '', ...cfg }], axis_data: { [axisName]: [{ x_str: '00:00', y: 1 }] }, unit_type: unitType,
    } });
    assert.throws(() => chartOf(mod({ index_unit: 'x' }), 'x'), /SCHEMA_MISMATCH.*unit code is not a number/, 'text as a unit code');
    assert.throws(() => chartOf(mod({ index_unit: 'toString' }), 'x'), /SCHEMA_MISMATCH/, 'a property name of every object as a unit code');
    assert.throws(() => chartOf(mod({ index_unit: {} }), 'x'), /SCHEMA_MISMATCH/, 'an object as a unit code');
    assert.throws(() => chartOf(mod({}, 's', { s: 'x' }), 'x'), /SCHEMA_MISMATCH/, 'text in unit_type');
    const unknown = chartOf(mod({ index_unit: 99 }), 'x').series[0];
    assert.deepEqual([unknown.unit, unknown.unitCode], [null, 99], 'an unknown number keeps its code and gets no name');
    const fallback = chartOf(mod({}, 's', { s: 3 }), 'x').series[0];
    assert.deepEqual([fallback.unit, fallback.unitCode], ['fen', 3], 'without index_unit the chart\'s unit_type says it');
    const nulled = chartOf(mod({ index_unit: null }, 's', { s: 4 }), 'x').series[0];
    assert.deepEqual([nulled.unit, nulled.unitCode], ['ratio', 4], 'a null index_unit is no unit code: unit_type is asked');
    const inherited = chartOf(mod({}, 'toString'), 'x').series[0];
    assert.deepEqual([inherited.name, inherited.unit, inherited.unitCode], ['toString', null, null], 'a series named like an object property finds no inherited function as its unit');
});

// --- compass trend --------------------------------------------------------------------------------------------

test('compass trend: the request is the home page\'s (today, 实时); the answer becomes two series of hourly points', async () => {
    const box = fakeTransport(() => trendAnswer());
    const r = await run(['compass', 'trend'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.sent.length, 1);
    const req = box.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/common/homepage/core_trend_v3');
    assert.deepEqual(query(req), {
        begin_date: '2026/09/29 00:00:00', end_date: '2026/09/29 00:00:00', date_type: '1', activity_id: '',
        index_name: 'income_amt', operate_type: '0', trend_benchmark_type: '1',
    });
    assert.equal(req.body, null);
    const res = r.json();
    assert.deepEqual(res.window, { dateType: '1', dateTypeName: '实时', begin: '2026-09-29', end: '2026-09-29' });
    assert.equal(res.index, 'income_amt');
    assert.deepEqual(res.series.map((s) => [s.name, s.role, s.unit, s.unitCode, s.display, s.points.length]),
        [['income_amt', 'value', 'fen', 3, '成交金额', 24], ['income_amt_last_value', 'lastValue', 'fen', 3, '昨日成交金额', 24]]);
    const today = res.series[0].points;
    assert.deepEqual(today.slice(0, 7), [
        { label: '00:00', value: 0 }, { label: '01:00', value: 0 }, { label: '02:00', value: 100 }, { label: '03:00', value: 250 },
        { label: '04:00', value: 250 }, { label: '05:00', value: 400 }, { label: '06:00', value: null },
    ], 'a real 0 stays 0; the hours the platform sent no y for are null');
    assert.equal(today.filter((p) => p.value === null).length, 18);
    assert.equal(res.series[1].points[23].value, 1000);
    assert.equal(box.made, 1);
});

test('compass trend: today is the injected clock\'s Beijing date, also near midnight UTC', async () => {
    const box = fakeTransport(() => trendAnswer());
    const out = [];
    const code = await main(['compass', 'trend'], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: () => {} }, env: {}, makeTransport: box.make, commands: COMMANDS,
        now: () => Date.parse('2026-09-29T17:30:00Z'), // 01:30 on 09-30 in Beijing
    });
    assert.equal(code, 0);
    assert.equal(box.closed, box.made, 'the transport is closed');
    assert.equal(query(box.sent[0]).begin_date, '2026/09/30 00:00:00');
    assert.equal(JSON.parse(out.join('')).window.begin, '2026-09-30');
});

test('compass trend: a series with no points is passed as empty; a series of the wrong kind is not an empty list', async () => {
    const empty = await run(['compass', 'trend'], fakeTransport(() => trendAnswer({ today: [], last: [] })));
    assert.equal(empty.code, 0, empty.err);
    assert.equal(empty.json().series[0].points.filter((p) => p.value !== null).length, 0);
    const answer = trendAnswer();
    answer.data.module_data.homepage_core_index_trend.unify_chart_info.axis_data.income_amt = [];
    const legit = await run(['compass', 'trend'], fakeTransport(() => answer));
    assert.equal(legit.code, 0, legit.err);
    assert.deepEqual(legit.json().series[0].points, [], 'the endpoint really sent an empty series');
    // Documented, not silent: a comparison series the answer does not carry is simply absent from series[] (the asked-for one is required).
    const noLast = trendAnswer();
    delete noLast.data.module_data.homepage_core_index_trend.unify_chart_info.axis_data.income_amt_last_value;
    const nl = await run(['compass', 'trend'], fakeTransport(() => noLast));
    assert.equal(nl.code, 0, nl.err);
    assert.deepEqual(nl.json().series.map((x) => x.role), ['value']);
});

test('compass trend: a changed answer is SCHEMA_MISMATCH (exit 1), never "no data"', async () => {
    const info = (a) => a.data.module_data.homepage_core_index_trend.unify_chart_info;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.homepage_core_index_trend; },
        'module_data missing': (a) => { delete a.data.module_data; },
        'data missing': (a) => { delete a.data; },
        'chart missing': (a) => { delete a.data.module_data.homepage_core_index_trend.unify_chart_info; },
        'axis_config missing': (a) => { delete info(a).axis_config; },
        'axis_data is a list': (a) => { info(a).axis_data = []; },
        'the asked-for series missing': (a) => { delete info(a).axis_data.income_amt; },
        'series is an object': (a) => { info(a).axis_data.income_amt = {}; },
        'y is a string': (a) => { info(a).axis_data.income_amt[0].y = '0'; },
        'x_str missing': (a) => { delete info(a).axis_data.income_amt_last_value[3].x_str; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = trendAnswer();
        mutate(answer);
        const r = await run(['compass', 'trend'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', `${label}: nothing is printed as a result`);
    }
});

test('compass trend: a platform refusal keeps its code and words (exit 1); the platform saying the login is gone is exit 77', async () => {
    const refused = await run(['compass', 'trend'], fakeTransport(() => ({ st: 100704, msg: '服务器错误', data: {} })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*st 100704 — 服务器错误/);
    const login = await run(['compass', 'trend'], fakeTransport(() => ({ st: 10008, msg: '账号未登录', data: {} })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('compass trend: usage errors happen before any transport is made or request sent', async () => {
    for (const argv of [['--index', 'pay_amt'], ['--date', '2026-09-28'], ['--days', '7'], ['--transport', 'carrier-pigeon'], ['--session-file', '/x/s.json']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['compass', 'trend', ...argv], box);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(box.sent.length, 0, argv.join(' '));
        assert.equal(box.made, 0, `${argv.join(' ')}: no transport was made`);
    }
    const box = fakeTransport(() => { throw new Error('must not send'); });
    const r = await run(['compass', 'trend', '--index', 'pay_amt'], box);
    assert.match(r.err, /only income_amt has been seen/);
});

test('compass trend and content: an --index that is a property name of every object (toString, constructor, __proto__) is a usage error, not a request', async () => {
    for (const name of ['trend', 'content']) {
        for (const index of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
            const box = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run(['compass', name, '--index', index], box);
            assert.equal(r.code, 2, `${name} --index ${index}`);
            assert.match(r.err, /\[USAGE\].*is not offered/, `${name} --index ${index}`);
            assert.equal(box.sent.length + box.made, 0, `${name} --index ${index}: no transport made, no request sent`);
        }
    }
});

test('compass trend: --raw returns the platform\'s whole answer untouched', async () => {
    const answer = trendAnswer();
    const r = await run(['compass', 'trend', '--raw'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, answer);
    assert.equal(r.json().series, undefined);
});

// --- compass content ------------------------------------------------------------------------------------------

test('compass content: the request is the home page\'s; every content key becomes a row with its own metric, names from the front end', async () => {
    const box = fakeTransport(() => contentAnswer(CONTENT_ITEMS));
    const r = await run(['compass', 'content'], box);
    assert.equal(r.code, 0, r.err);
    const req = box.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/common/homepage/content_detail_v3');
    assert.deepEqual(query(req), {
        begin_date: '2026/09/29 00:00:00', end_date: '2026/09/29 00:00:00', date_type: '1', activity_id: '', index_name: 'income_amt', operate_type: '0',
    });
    const res = r.json();
    assert.deepEqual(res.window, { dateType: '1', dateTypeName: '实时', begin: '2026-09-29', end: '2026-09-29' });
    assert.deepEqual(res.rows.map((x) => [x.content, x.contentName]), [['live', '直播'], ['video', '短视频'], ['product_card', '商品卡'], ['artc_video', '图文']]);
    assert.deepEqual(res.rows[0], {
        content: 'live', contentName: '直播', value: 6000, unit: 'fen', unitCode: 3, lastValue: 5000, change: 1000, changeRatio: null,
        share: 0.6, benchmark: 4000, benchmarkType: 0, benchmarkName: '同行基准',
    });
    assert.equal(res.rows[1].value, 0, 'a real zero is 0');
    assert.equal(res.rows[1].changeRatio, -1);
    assert.equal(res.rows[1].benchmarkName, '同行中间值');
    assert.equal(res.rows[2].benchmarkType, 9);
    assert.equal(res.rows[2].benchmarkName, null, 'an unknown benchmark code keeps its number and has no name');
    assert.deepEqual([res.rows[3].unit, res.rows[3].value, res.rows[3].share], ['none', null, null], 'unit 6 is no value, not 0');
    assert.deepEqual(res.missing, ['other_content'], 'a known content key the answer lacks is listed, not zeroed');
});

test('compass content: an answer that carries an unknown key keeps it, without a name', async () => {
    const r = await run(['compass', 'content'], fakeTransport(() => contentAnswer({ ...CONTENT_ITEMS, mystery: CONTENT_ITEMS.live })));
    assert.equal(r.code, 0, r.err);
    const row = r.json().rows.find((x) => x.content === 'mystery');
    assert.equal(row.contentName, null);
    assert.equal(row.value, 6000);
});

test('compass content: a changed answer is SCHEMA_MISMATCH (exit 1), and an empty card is not an empty list', async () => {
    const card = (a) => a.data.module_data.homepage_core_index.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.homepage_core_index; },
        'card missing': (a) => { delete a.data.module_data.homepage_core_index.compass_general_multi_index_card_value; },
        'data missing': (a) => { delete card(a).data; },
        'data is an object': (a) => { card(a).data = {}; },
        'data is empty': (a) => { card(a).data = []; },
        'first item is a list': (a) => { card(a).data = [[]]; },
        'index_value missing': (a) => { delete card(a).data[0].live.index_value; },
        'a value is a string': (a) => { card(a).data[0].live.index_value.value.value = '6000'; },
        'a ratio is text': (a) => { card(a).data[0].live.index_value.value_ratio = { unit: 4, value: 'x' }; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = contentAnswer(CONTENT_ITEMS);
        mutate(answer);
        const r = await run(['compass', 'content'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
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

test('compass content: an empty card item, a second item, or a basic_meta that disagrees with the item is SCHEMA_MISMATCH, not an empty or partial result', async () => {
    for (const [label, mutate] of Object.entries(CARD_CONTRACT)) {
        const answer = contentAnswer(CONTENT_ITEMS);
        mutate(cardsIn(answer)[0]);
        const box = fakeTransport(() => answer);
        const r = await run(['compass', 'content'], box);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', `${label}: nothing is printed as a result`);
        assert.equal(box.sent.length, 1, `${label}: one request, no retry`);
    }
    const ok = await run(['compass', 'content'], fakeTransport(() => contentAnswer(CONTENT_ITEMS)));
    assert.equal(ok.code, 0, 'the unmutated answer is fine');
});

test('compass content: a platform refusal and a login answer keep their exits; usage errors send nothing; --raw is untouched', async () => {
    const refused = await run(['compass', 'content'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'content'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--index', 'refund_amt'], ['--date', '2026-09-28']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'content', ...argv], box)).code, 2);
        assert.equal(box.sent.length + box.made, 0);
    }
    const answer = contentAnswer(CONTENT_ITEMS);
    const raw = await run(['compass', 'content', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().rows, undefined);
});

// --- module shape of every command in this package ----------------------------------------------------------------

test('every command module of the package has the shape the CLI expects: a help opening "dy compass <name> — …", options, run', async () => {
    const names = [
        'trend', 'content', 'settlement-summary', 'trade', 'trade-trend', 'trade-breakdown', 'trade-terminals', 'trade-content', 'refund-products',
        'refund-carriers', 'refund-breakdown', 'refund-rank', 'refund-trend', 'refund-realtime', 'refund-direction', 'refund-compose', 'settlement',
        'settlement-overview', 'settlement-trend', 'settlement-breakdown', 'settlement-ads', 'settlement-ad-items',
    ];
    const lists = new Set(['trade-terminals', 'refund-products', 'refund-carriers', 'refund-rank', 'refund-direction', 'refund-compose', 'settlement-ad-items']);
    const charts = new Set(['trend', 'trade-trend', 'refund-trend', 'settlement-trend']);
    const efficiency = new Set(['settlement', 'settlement-summary', 'settlement-overview', 'settlement-ads', 'settlement-ad-items']);
    const identifying = new Set(['refund-compose', 'refund-rank', 'refund-products', 'settlement-ad-items']);
    const pageSize = { 'trade-terminals': 20, 'refund-products': 5, 'refund-carriers': 10, 'refund-rank': 5, 'refund-direction': 10, 'refund-compose': 5, 'settlement-ad-items': 5 };
    for (const name of names) {
        const mod = await import(`../src/commands/compass/${name}.mjs`);
        const first = String(mod.help).split('\n')[0];
        assert.ok(first.startsWith(`dy compass ${name} — `) && first.endsWith(' (read only)'), `${name}: help opens with "${first}"`);
        assert.equal(typeof mod.run, 'function', name);
        for (const key of ['transport', 'session-file', 'session-from', 'no-open', 'out', 'raw']) assert.ok(mod.options[key], `${name} takes --${key}`);
        for (const key of ['page-size', 'limit', 'max-pages']) assert.equal(Boolean(mod.options[key]), lists.has(name), `${name}: --${key} only on list commands`);
        assert.deepEqual(['date', 'date-type', 'days', 'begin', 'end'].filter((k) => k in mod.options), [], `${name}: no date option is offered`);
        assert.match(String(mod.help), /Not verified/, `${name}: the help says what was not verified`);
        assert.match(String(mod.help), /--transport <t>/, `${name}: the help has the transport options`);
        const help = String(mod.help);
        // What the default projection leaves out is said, so a reader knows where to look (--raw).
        if (!charts.has(name)) assert.match(help, /data_not_ready_flag[^]*--raw/, `${name}: the help names the readiness flags the projection leaves out`);
        // Code 5 is called "count", but the efficiency ratios use it for a plain ratio between money amounts.
        if (efficiency.has(name)) assert.match(help, /efficiency ratios[^]*not a count/, `${name}: the help says the efficiency ratios are not counts`);
        // The default result of these lists the platform's own names and ids; say where its file belongs.
        if (identifying.has(name)) assert.match(help, /outside the repository/, `${name}: the help says the names and ids in the result stay out of the repository`);
        // A bare list run is the page's first view: one request, at the page's own size; more only when asked.
        if (lists.has(name)) {
            assert.match(help, new RegExp(`--page-size <n>\\s+rows per request, at most ${pageSize[name]} `), `${name}: the help gives the page size cap`);
            assert.match(help, /--max-pages <n>\s+stop after this many requests \(default 1:/, `${name}: the help gives the default page count`);
            assert.doesNotMatch(help, /default 50/, `${name}: no stale default of 50 pages`);
        }
        if (name === 'trend' || name === 'trade-trend') assert.match(help, /trend_benchmark_type[^]*not read/, `${name}: the help says the benchmark type is a constant, not read from the card`);
    }
});

// --- over HTTP --------------------------------------------------------------------------------------------------

test('compass trend and content over HTTP: the same requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const fetch = fakeFetch(({ url }) => (url.pathname.endsWith('/core_trend_v3') ? trendAnswer() : contentAnswer(CONTENT_ITEMS)));
    const t = await runHttp(['compass', 'trend', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(t.code, 0, t.err);
    const c = await runHttp(['compass', 'content', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(c.code, 0, c.err);
    assert.equal(fetch.calls.length, 2);
    assert.deepEqual(fetch.calls.map((x) => `${x.method} ${new URL(x.url).pathname}`), [
        'GET /compass_api/shop/common/homepage/core_trend_v3', 'GET /compass_api/shop/common/homepage/content_detail_v3']);
    assert.equal(new URL(fetch.calls[0].url).searchParams.get('trend_benchmark_type'), '1');
    assert.equal(new URL(fetch.calls[0].url).origin, 'https://compass.jinritemai.com');
    assert.match(fetch.calls[0].headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(t.json().transport.kind, 'http');
    assert.equal(t.json().transport.pageSignature, false);
    assert.doesNotMatch(t.out + t.err + c.out + c.err, /FAKE-SESSION-VALUE/);

    for (const name of ['trend', 'content']) {
        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/, name);
        assert.equal(empty.calls.length, 1, `${name}: exactly one request, no retry`);
        assert.equal(r.out, '', `${name}: no result is printed`);
    }
});
