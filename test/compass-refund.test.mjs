import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as refund from '../src/commands/compass/refund.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';
import { expectedNote, windowSuite } from './compass-window-suite.mjs';

// `compass refund` (the 退款分析 page's stage cards and reason table) and its window. The command has its own window option: --days 1 | 7 | 30 are the page's quick options 近1天 / 近7天 / 近30天
// (the default is 7) and take the window from the page's date picker, like the other refund commands; --date <day> is one past day, 日 (date_type 2), the CALLER'S choice - never the picker's. Every
// value is made up; the clock is 2026-09-29 10:00 Beijing (yesterday 2026-09-28).
//
// The 退款分析 page asks its date picker's configuration first - data_range_v2, data_type shop_trade_refund_analysis_v2, no path, with x-e2e-platform and Agw-Js-Conv (capture refund.json,
// 2026-09-28, record 76) - and then analyse (record 95, the module J.WQ1 @278617 of shop_refund-analysis.4cee9838.js, which asks nothing without the picker's date_value) and the reason table (111,
// J.Pnc @341546) with the picker's window. At 02:38 on 2026-10-10 `compass refund` answered st 101002 「框架数据查询异常」; probed at 03:14 the same night, --date 2026-10-08 (a day the platform has data for)
// was answered, --date 2026-10-09 (yesterday: no data yet) and --days 1 (the clock's yesterday) got the same st 101002.

const COMMANDS = { compass: { refund } };
const NOW = () => Date.parse('2026-09-29T02:00:00Z');
const PICKER = { biz: 'shop_trade_refund_analysis_v2', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] };
const REFUND_ANALYSE = 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/analyse';
/** The first request of each form as the unconverted command sent it with this clock (captured from a clean export of the parent commit with the clock frozen at 2026-09-29 10:00 Beijing). */
const URL_BEFORE = {
    7: `${REFUND_ANALYSE}?refund_time_type=0&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false&refund_stage_type=-1&content_type=0&sale_type=0&sort_field=&is_asc=false&page_no=1&page_size=1`,
    1: `${REFUND_ANALYSE}?refund_time_type=0&date_type=20&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F28+00%3A00%3A00&activity_id=&is_activity=false&refund_stage_type=-1&content_type=0&sale_type=0&sort_field=&is_asc=false&page_no=1&page_size=1`,
    30: `${REFUND_ANALYSE}?refund_time_type=0&date_type=23&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F08%2F30+00%3A00%3A00&activity_id=&is_activity=false&refund_stage_type=-1&content_type=0&sale_type=0&sort_field=&is_asc=false&page_no=1&page_size=1`,
    date: `${REFUND_ANALYSE}?refund_time_type=0&date_type=2&end_date=2026%2F09%2F20+00%3A00%3A00&begin_date=2026%2F09%2F20+00%3A00%3A00&activity_id=&is_activity=false&refund_stage_type=-1&content_type=0&sale_type=0&sort_field=&is_asc=false&page_no=1&page_size=1`,
};
const REASONS_BEFORE_7 = 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/reason_compose_list?refund_time_type=0&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false&sale_type=0&page_no=1&page_size=10&content_type=0&search_reason_type=1&refund_stage_type=-1&index_selected=refund_amt_rate%2Crefund_amt%2Crefund_cnt&sort_field=&is_asc=false&needShowV1ExtraCol=true';
const CODE_MAP_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/code_map_name';

// the fake transport: answers the date configuration itself (withPickerConfig), keeps the command's own requests in .sent
function fakeTransport(handler, config = {}) {
    const box = { sent: [], made: 0, closed: 0 };
    box.make = () => {
        box.made += 1;
        return {
            async request(req) {
                box.sent.push(req);
                const out = handler(req, box.sent.length);
                return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
            },
            async evaluate() { return {}; },
            close() { box.closed += 1; },
        };
    };
    return withPickerConfig(box, config);
}

async function run(argv, box) {
    const out = [];
    const err = [];
    if (box) box.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, now: NOW, makeTransport: box?.make, commands: COMMANDS });
    if (box) assert.equal(box.closed, box.made, `${argv.join(' ')}: ${box.made} transport(s) made, ${box.closed} closed`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const query = (req) => Object.fromEntries(new URL(req.url).searchParams);
const card = (name, amt) => ({ compass_general_multi_index_card_value: { data: [{
    refund_stage_name: { index_value: { value: { unit: 1, value_str: name } } },
    refund_amt: { index_value: { value: { unit: 3, value: amt }, value_ratio: { unit: 4, value: 0.5 }, out_period_ratio: { unit: 4, value: -0.1 } } },
    refund_cnt: { index_value: { value: { unit: 5, value: 2 } } },
}] } });
const ANALYSE = { st: 0, msg: '', data: { module_data: { total_refund: card('全部', 200) } } };
const reasonRow = (code) => ({ cell_info: { refund_reason: { value: { unit: 1, value_str: code } }, refund_amt: { index_values: { value: { unit: 3, value: 100 } } } }, children: [{}, {}] });
const reasons = (rows, total) => ({ st: 0, msg: '', data: { module_data: { refund_reason_detail_table: { compass_general_table_value: { data: rows, page_result: { page_no: 1, page_size: 10, total } } } } } });
const ok = (req) => {
    const path = new URL(req.url).pathname;
    if (path.endsWith('/analyse')) return ANALYSE;
    if (path.endsWith('/code_map_name')) return { st: 0, msg: '', refund_code_map_name: { user_problem: '用户原因' } };
    return reasons([reasonRow('user_problem')], 1);
};
const analyseOnly = (req) => (new URL(req.url).pathname.endsWith('/analyse') ? ANALYSE : {});

// --- --days 1 | 7 | 30 read the picker's window -----------------------------------------------------------------------------------------------------------------------

for (const [days, kind] of [['7', 'last7'], ['1', 'yesterday'], ['30', 'last30']]) {
    windowSuite({
        name: `compass refund --days ${days}`, label: '退款分析', picker: PICKER, kind, urlBefore: URL_BEFORE[days],
        go: (argv, fake) => run(['compass', 'refund', '--days', days, ...argv], fake), fakeOf: (handler, opts) => fakeTransport(handler, opts), ok,
        shape: ANALYSE, dated: (req) => !new URL(req.url).pathname.endsWith('/code_map_name'),
        windowOf: (json) => ({ dateType: json.dateType, dateTypeName: { 1: '近1天', 7: '近7天', 30: '近30天' }[days], ...json.window }),
    });
}
// the default is --days 7
windowSuite({
    name: 'compass refund (no --days)', label: '退款分析', picker: PICKER, kind: 'last7', urlBefore: URL_BEFORE[7],
    go: (argv, fake) => run(['compass', 'refund', ...argv], fake), fakeOf: (handler, opts) => fakeTransport(handler, opts), ok,
    shape: ANALYSE, dated: (req) => !new URL(req.url).pathname.endsWith('/code_map_name'),
    windowOf: (json) => ({ dateType: json.dateType, dateTypeName: '近7天', ...json.window }),
});

test('compass refund: the three requests follow the configuration, all with the picker\'s window; the reason table\'s second page carries the same window; the note is one', async () => {
    const rows = ['a', 'b', 'c'].map(reasonRow);
    const box = fakeTransport((req) => {
        const path = new URL(req.url).pathname;
        if (path.endsWith('/analyse')) return ANALYSE;
        if (path.endsWith('/code_map_name')) return { st: 0, msg: '', refund_code_map_name: {} };
        const page = Number(query(req).page_no);
        const size = Number(query(req).page_size);
        return reasons(rows.slice((page - 1) * size, page * size), 3);
    }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'refund', '--page-size', '2', '--max-pages', '5'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(box.order).map((p) => p.split('/').pop()), ['data_range_v2', 'analyse', 'code_map_name', 'reason_compose_list', 'reason_compose_list']);
    assert.equal(box.configs.length, 1, 'one read of the configuration for the whole run');
    const dated = box.sent.filter((q) => query(q).begin_date !== undefined);
    assert.equal(dated.length, 3);
    assert.deepEqual([...new Set(dated.map((q) => `${query(q).date_type} ${query(q).begin_date}..${query(q).end_date}`))], ['21 2026/09/21 00:00:00..2026/09/27 00:00:00']);
    assert.deepEqual(r.json().window, { begin: '2026-09-21', end: '2026-09-27', latestDate: LATEST_EARLY, endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.json().dateType, '21');
    assert.equal(r.json().reasons.rows.length, 3);
    assert.equal(r.err, expectedNote('退款分析', 'last7'));
});

test('compass refund --date <day>: one past day is the caller\'s - the configuration is not read, the request is what it always was, the window carries no picker fields, nothing on stderr', async () => {
    const box = fakeTransport(ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'refund', '--date', '2026-09-20'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.configs.length, 0, 'no configuration is read for a day the caller named');
    assert.deepEqual(pathsOf(box.order).map((p) => p.split('/').pop()), ['analyse', 'code_map_name', 'reason_compose_list']);
    assert.equal(box.sent[0].url, URL_BEFORE.date);
    assert.deepEqual(box.sent[1].url, CODE_MAP_BEFORE);
    assert.equal(r.json().dateType, '2');
    assert.deepEqual(r.json().window, { begin: '2026-09-20', end: '2026-09-20' });
    assert.equal(r.err, '');
    // a day the platform has no data for yet is still the caller's choice: the request is sent as asked and the platform's answer is returned as it is
    const refused = fakeTransport(() => ({ st: 101002, msg: '框架数据查询异常' }));
    const f = await run(['compass', 'refund', '--date', '2026-09-28'], refused);
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 退款分析 analyse: st 101002 — 框架数据查询异常/);
    assert.equal(refused.configs.length, 0);
    assert.equal(query(refused.sent[0]).end_date, '2026/09/28 00:00:00', 'the caller\'s day, not bent to the configuration');
});

test('compass refund: usage errors are raised before the transport exists - not even the configuration is read', async () => {
    for (const argv of [['--days', '14'], ['--days', 'x'], ['--date', '2026-09-29'], ['--date', '2026-09-30'], ['--date', '2026-09-20', '--days', '7'], ['--date', 'nope'], ['--page-size', '51'], ['--limit', 'x']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['compass', 'refund', ...argv], box);
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual([box.order.length, box.made], [0, 0], argv.join(' '));
    }
});

test('compass refund: a refusal of the platform keeps its words; the login answer is 77; --raw keeps the stage answer as sent and still reads the configuration once', async () => {
    const refused = await run(['compass', 'refund'], fakeTransport(() => ({ st: 101002, msg: '框架数据查询异常' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\] 退款分析 analyse: st 101002 — 框架数据查询异常/);
    assert.equal((await run(['compass', 'refund'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const raw = fakeTransport(ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'refund', '--raw'], raw);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().stages, ANALYSE, '--raw: the platform\'s whole stage answer as sent');
    assert.equal(raw.configs.length, 1);
});

test('compass refund: names its page\'s date picker, and the help says what --days and --date do, what was seen live and what was not', () => {
    assert.deepEqual(refund.PICKER, PICKER);
    assert.equal(Object.isFrozen(refund.PICKER), true);
    const h = refund.help;
    assert.match(h, /shop_trade_refund_analysis_v2/);
    assert.match(h, /data_range_v2/);
    assert.match(h, /st 101002/, 'the live answer of the old window is named');
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /latestDate/);
    assert.match(h, /--date[^]*caller/, '--date is the caller\'s own day: no configuration is read for it');
    assert.match(h, /compass date-windows --biz shop_trade_refund_analysis_v2/);
    assert.match(h, /Seen live \(page transport, read only\): compass refund with no arguments \(the default --days 7\) and the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10/s);
    assert.match(h, /Not verified: --days 1 and --days 30 with the configuration read first/s);
    assert.doesNotMatch(h, /ending yesterday \(default 7, as the page\)/, 'no longer says the windows end yesterday by the clock');
});

// --- over HTTP ----------------------------------------------------------------------------------------------------------------------------------------------------

test('compass refund over HTTP: the configuration is read first through fetch (data_type alone, x-e2e-platform and Agw-Js-Conv), then the three requests with the picker\'s window; a wall on the configuration ends the run after that one request; --date reads no configuration', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: COMMANDS, now: NOW };
    const early = fakeFetch(withPickerFetch(({ url }) => ok({ url: url.href }), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'refund', '--transport', 'http', '--session-file', file], { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname.split('/').pop()), ['data_range_v2', 'analyse', 'code_map_name', 'reason_compose_list']);
    const first = early.calls[0];
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_trade_refund_analysis_v2']]);
    const sent = Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]));
    assert.deepEqual([sent['agw-js-conv'], sent['x-e2e-platform']], ['str', 'compass']);
    assert.equal(new URL(early.calls[1].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.platformRequests, 4, 'the configuration read is one request more than the three of the command');
    assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp(['compass', 'refund', '--transport', 'http', '--session-file', file], { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    const day = fakeFetch(withPickerFetch(({ url }) => ok({ url: url.href })));
    const d = await runHttp(['compass', 'refund', '--date', '2026-09-20', '--transport', 'http', '--session-file', file], { fetch: day, extra });
    assert.equal(d.code, 0, d.err);
    assert.equal(day.calls.filter((c) => new URL(c.url).pathname === RANGE).length, 0, '--date: no configuration read');
    assert.equal(dataCalls(day).length, 3);
    assert.equal(d.json().transport.platformRequests, 3);
    const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const e = await runHttp(['compass', 'refund', '--transport', 'http', '--session-file', file], { fetch: empty, extra });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*退款分析 analyse: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(empty).length, 1, 'the configuration, then one analyse request: no retry');
});
