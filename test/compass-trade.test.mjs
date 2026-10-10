import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as trade from '../src/commands/compass/trade.mjs';
import * as tradeTrend from '../src/commands/compass/trade-trend.mjs';
import * as tradeBreakdown from '../src/commands/compass/trade-breakdown.mjs';
import * as tradeTerminals from '../src/commands/compass/trade-terminals.mjs';
import * as tradeContent from '../src/commands/compass/trade-content.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';
import { expectedNote, windowSuite } from './compass-window-suite.mjs';

// The 罗盘 交易分析 commands `compass trade`, `trade-trend`, `trade-breakdown`, `trade-terminals` and `trade-content`, offline. Every value is
// made up. The modules run through the real dispatch with io.commands (a test hook of main()) because the CLI does not list them yet.

const COMMANDS = {
    compass: { trade, 'trade-trend': tradeTrend, 'trade-breakdown': tradeBreakdown, 'trade-terminals': tradeTerminals, 'trade-content': tradeContent },
};
// 2026-09-29 10:00 in Beijing: the 近7天 window is then 2026-09-22 .. 2026-09-28.
const NOW = () => Date.parse('2026-09-29T02:00:00Z');
const WINDOW = { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' };
// ... and as the result of a command that took it from its page's date picker (the configuration the stand-in answers by default ends yesterday, with an entry of its own for 近7天)
const PICKED_WINDOW = { ...WINDOW, latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' };

// What the page sends in index_selected (copied from the 2026-09-28 capture; metric names only).
const PAGE_INDEXES = 'income_amt,pay_amt,pay_cnt,pay_ucnt,per_usr_pay_amt,ship_amt,payin3d_pay_ship_amt_rate,net_income_amt,'
    + 'settlement_amt_pay_time,settlement_amt,refunded_pay_amt_pay_time,refund_pay_qc_plat_coupon_amt_pay_time,'
    + 'refund_pay_plat_cost_amt_pay_time,refund_amt_pay_time,rfndsuc_amt_pay_time,refund_order_cnt_pay_time,refund_amt_rate,refund_amt,'
    + 'rfndsuc_amt,refund_order_cnt,product_show_ucnt,product_click_ucnt,product_show_click_ucnt_ratio,product_click_pay_ucnt_ratio,'
    + 'product_show_pay_ucnt_ratio,gpm,product_show_cnt,product_click_cnt,product_show_click_cnt_ratio,product_click_pay_cnt_ratio,'
    + 'product_show_pay_cnt_ratio';
const TERMINAL_INDEXES = 'income_amt,pay_amt,settlement_amt_pay_time,pay_cnt,refund_amt_pay_time,refund_amt_rate,product_show_cnt,'
    + 'product_click_cnt,product_show_click_cnt_ratio,product_click_pay_cnt_ratio';

// `compass trade` reads its page's date picker first (src/commands/compass/picker-window.mjs): this stand-in answers that read itself (`config`: what withPickerConfig takes — by default the usual
// configuration, whose last day with data is yesterday of NOW). The configuration's requests do not reach box.sent, which keeps the commands' own requests, so the tests of the other four commands
// and the older tests of `trade` keep their indexes; box.order lists every request, configuration first.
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

function cardAnswer(moduleKey, items) {
    const values = Object.fromEntries(Object.entries(structuredClone(items)).map(([key, iv]) => [key, { index_value: iv }]));
    return { st: 0, msg: '', data: { module_data: { [moduleKey]: { data_type: 504, compass_general_multi_index_card_value: {
        basic_meta: Object.keys(items).map((index_name) => ({ index_name })), meta: [], data: [values],
    } } } } };
}
const mv = (unit, value, extra = {}) => ({
    value: cellOf(unit, value), last_value: cellOf(unit, value - 10), last_period_change: cellOf(unit, 10), out_period_ratio: cellOf(4, 0.1),
    benchmark: cellOf(unit, value + 5), extra_value: { benchmark_type: cellOf(5, 2) }, ...extra,
});
const TRADE_ITEMS = { income_amt: mv(3, 120000), pay_cnt: mv(5, 40), refund_amt_rate: mv(4, 0.05), pay_ucnt: { value: cellOf(6) } };

const day = (i) => `09/${String(14 + i).padStart(2, '0')}`;
const dayPoints = (name, ys) => ys.map((y, i) => ({ index_name: name, x_str: day(i), x_timestamp: 0, ...(y === undefined ? {} : { y }) }));
function trendAnswer({ cur, bench, extra = { begin_date: '7', end_date: '13' } } = {}) {
    const ys = cur ?? [1, 2, 3, 4, 5, 6, 7, 10, 20, 30, 40, 50, 60, 70];
    const bs = bench ?? ys.map((y) => y + 100);
    return { st: 0, msg: '', data: { module_data: { trade_core_index_trend: { data_type: 504, unify_chart_info: {
        axis_config: [{ index_display: '成交金额', index_name: 'income_amt', index_unit: 3 }, { index_display: '同行顶尖', index_name: 'income_amt_benchmark', index_unit: 3 }],
        axis_data: { income_amt: dayPoints('income_amt', ys), income_amt_benchmark: dayPoints('income_amt_benchmark', bs) },
        chart_type: 1, extra, item_type: 0, unit_type: { income_amt: 3, income_amt_benchmark: 3 }, y_type: 0,
    } } } } };
}

const PIE_ITEMS = {
    'bring_goods#live#income_amt': mv(3, 300), 'bring_goods#video#income_amt': { value: cellOf(3, 0), extra_value: { group_name: 'x' } },
    'bring_goods#total': { value: cellOf(3, 300), value_ratio: cellOf(4, 0.25) },
    'self_employed#product_card#income_amt': mv(3, 900), 'self_employed#total': { value: cellOf(3, 900), value_ratio: cellOf(4, 0.75) },
    'odd-key': { value: cellOf(3, 1) },
};

const text = (s) => ({ cell_type: 1, value: { unit: 1, value_str: s } });
const metricCell = (unit, value) => ({ cell_type: 2, index_values: { value: cellOf(unit, value), last_value: cellOf(unit, value - 1), last_period_change: cellOf(unit, 1), out_period_ratio: cellOf(4, 0.5) } });
const TERMINALS = ['all', 'aweme', 'other', 'douyin_lite', 'hongguo'];
function terminalRow(code, name = `终端${code}`, over = {}) {
    const info = { terminal_code: text(code), terminal_name: text(name) };
    for (const c of TERMINAL_INDEXES.split(',')) info[c] = metricCell(/amt$|amt_pay_time$/.test(c) ? 3 : /ratio|rate/.test(c) ? 4 : 5, 100);
    return { cell_info: { ...info, ...over } };
}
const terminalAnswer = (rows, page_result) => ({
    st: 0, msg: '', data: { module_data: { trade_terminal_list_v2: { data_type: 504, compass_general_table_value: {
        basic_meta: [], meta: [], data: rows, ...(page_result ? { page_result } : {}),
    } } } },
});

// --- compass trade --------------------------------------------------------------------------------------------

test('compass trade: the request is the page\'s (近7天, 全店, 31 indicators); rows carry units, comparison and the peer figure', async () => {
    const box = fakeTransport(() => cardAnswer('homepage_core_index', TRADE_ITEMS));
    const r = await run(['compass', 'trade'], box);
    assert.equal(r.code, 0, r.err);
    const req = box.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/common/trade/core_index_v3');
    assert.deepEqual(query(req), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        operate_type: '0', content_type: '0', index_selected: PAGE_INDEXES, traffic_channel: '1',
    });
    assert.equal(req.body, null);
    const res = r.json();
    assert.deepEqual(res.window, { ...WINDOW, latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave: the four fields and the three that say where it came from');
    assert.deepEqual(res.filters, { operateType: 0, operateName: '全店', contentType: 0, contentName: '不限', trafficChannel: 1, trafficChannelName: '不限' });
    assert.equal(res.rows.length, 31);
    assert.deepEqual(res.rows[0], {
        indicator: 'income_amt', present: true, value: 120000, unit: 'fen', unitCode: 3, lastValue: 119990, change: 10, changeRatio: 0.1,
        share: null, benchmark: 120005, benchmarkType: 2, benchmarkName: '同行顶尖',
    });
    assert.equal(res.rows.find((x) => x.indicator === 'refund_amt_rate').unit, 'ratio');
    assert.equal(res.rows.find((x) => x.indicator === 'pay_cnt').unit, 'count');
    const noValue = res.rows.find((x) => x.indicator === 'pay_ucnt');
    assert.deepEqual([noValue.present, noValue.unit, noValue.value, noValue.lastValue], [true, 'none', null, null], 'unit 6 is no value, not 0');
    const absent = res.rows.find((x) => x.indicator === 'gpm');
    assert.deepEqual([absent.present, absent.value, absent.unit], [false, null, null]);
    assert.equal(res.missing.length, 27, 'the 27 indicators the answer did not carry are listed, not zeroed');
    assert.equal(res.missing.includes('gpm'), true);
});

test('compass trade: --indicators picks from the page\'s list, in the order given', async () => {
    const box = fakeTransport(() => cardAnswer('homepage_core_index', TRADE_ITEMS));
    const r = await run(['compass', 'trade', '--indicators', 'pay_cnt, income_amt'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(query(box.sent[0]).index_selected, 'pay_cnt,income_amt');
    assert.deepEqual(r.json().rows.map((x) => x.indicator), ['pay_cnt', 'income_amt']);
    assert.equal(r.json().missing, undefined);
});

test('compass trade: an indicator that is a real 0 stays 0', async () => {
    const r = await run(['compass', 'trade', '--indicators', 'pay_cnt'], fakeTransport(() => cardAnswer('homepage_core_index', { pay_cnt: mv(5, 0) })));
    assert.equal(r.json().rows[0].value, 0);
    assert.equal(r.json().rows[0].lastValue, -10, 'the platform\'s own comparison number, not corrected');
});

test('compass trade: a changed answer is SCHEMA_MISMATCH (exit 1), and a card without a data item is not an empty card', async () => {
    const card = (a) => a.data.module_data.homepage_core_index.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.homepage_core_index; },
        'card missing': (a) => { delete a.data.module_data.homepage_core_index.compass_general_multi_index_card_value; },
        'data missing': (a) => { delete card(a).data; },
        'data is an object': (a) => { card(a).data = {}; },
        'data is empty': (a) => { card(a).data = []; },
        'index_value missing for an asked indicator': (a) => { delete card(a).data[0].income_amt.index_value; },
        'value is a string': (a) => { card(a).data[0].income_amt.index_value.value.value = '120000'; },
        'change is text': (a) => { card(a).data[0].income_amt.index_value.last_period_change = { unit: 3, value: 'x' }; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('homepage_core_index', TRADE_ITEMS);
        mutate(answer);
        const r = await run(['compass', 'trade', '--indicators', 'income_amt'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('compass trade: a platform refusal keeps its words; the login answer is 77; usage errors send nothing; --raw is untouched', async () => {
    const refused = await run(['compass', 'trade'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'trade'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--indicators', 'income_amt,made_up'], ['--indicators', 'income_amt,income_amt'], ['--indicators', ' , '], ['--date', '2026-09-27'], ['--days', '7'], ['--content-type', '1']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['compass', 'trade', ...argv], box);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(box.sent.length + box.made, 0, argv.join(' '));
    }
    const bad = await run(['compass', 'trade', '--indicators', 'made_up'], fakeTransport(() => ({})));
    assert.match(bad.err, /made_up is not one of the 31 indicators the page asks for/);
    const answer = cardAnswer('homepage_core_index', TRADE_ITEMS);
    const raw = await run(['compass', 'trade', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().rows, undefined);
});

// --- compass trade reads its page's date picker first ---------------------------------------------------------------
// The 交易分析 page (全店成交分析, /shop/business-part) asks GET data_range_v2 with data_type shop_transaction_overview_v3 and path /shop/business-part before it asks the card (re-read in the capture
// business-part.json: record 94, the card at 139). At 02:38 on 2026-10-10 this command, which sent a window ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」.

const TRADE_PATH = '/compass_api/shop/common/trade/core_index_v3';
/** The request this command sent before it read the configuration, with the test clock (captured from the parent commit): the usual case must still send exactly this. */
const TRADE_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/common/trade/core_index_v3?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&operate_type=0&content_type=0&index_selected=income_amt%2Cpay_amt%2Cpay_cnt%2Cpay_ucnt%2Cper_usr_pay_amt%2Cship_amt%2Cpayin3d_pay_ship_amt_rate%2Cnet_income_amt%2Csettlement_amt_pay_time%2Csettlement_amt%2Crefunded_pay_amt_pay_time%2Crefund_pay_qc_plat_coupon_amt_pay_time%2Crefund_pay_plat_cost_amt_pay_time%2Crefund_amt_pay_time%2Crfndsuc_amt_pay_time%2Crefund_order_cnt_pay_time%2Crefund_amt_rate%2Crefund_amt%2Crfndsuc_amt%2Crefund_order_cnt%2Cproduct_show_ucnt%2Cproduct_click_ucnt%2Cproduct_show_click_ucnt_ratio%2Cproduct_click_pay_ucnt_ratio%2Cproduct_show_pay_ucnt_ratio%2Cgpm%2Cproduct_show_cnt%2Cproduct_click_cnt%2Cproduct_show_click_cnt_ratio%2Cproduct_click_pay_cnt_ratio%2Cproduct_show_pay_cnt_ratio&traffic_channel=1';
const TRADE_PICKER = { biz: 'shop_transaction_overview_v3', path: '/shop/business-part' };
const tradeCard = () => cardAnswer('homepage_core_index', TRADE_ITEMS);

test('compass trade: the first request is the page\'s date configuration (shop_transaction_overview_v3, /shop/business-part); the card is asked second, with the dates the configuration gives - and a last day with data two days before today means the request does not carry yesterday', async () => {
    const box = fakeTransport(tradeCard, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'trade'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(box.order), [RANGE, TRADE_PATH], 'the configuration alone first, then the card');
    assertConfigRequest(box.order[0], TRADE_PICKER);
    assert.deepEqual(trade.PICKER, TRADE_PICKER);
    assert.equal(box.sent.length, 1);
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/21 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        operate_type: '0', content_type: '0', index_selected: PAGE_INDEXES, traffic_channel: '1',
    });
    assert.doesNotMatch(box.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
});

test('compass trade: the window not ending yesterday is said once on stderr, before the card is asked; a window ending yesterday says nothing', async () => {
    const early = fakeTransport(tradeCard, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const e = await run(['compass', 'trade'], early);
    assert.equal(e.code, 0, e.err);
    assert.equal(e.err, '[WINDOW_NOT_YESTERDAY] 罗盘交易核心指标: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
    const usual = fakeTransport(tradeCard);
    const u = await run(['compass', 'trade'], usual);
    assert.equal(u.code, 0, u.err);
    assert.equal(u.err, '');
    assert.equal(u.json().window.endsYesterday, true);
});

test('compass trade: the note is on stderr BEFORE the card is asked - not after it, not when the transport closes - and it stays the only note when the card is refused', async () => {
    const atRequest = [];
    const box = fakeTransport(() => { atRequest.push(box.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'trade'], box);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /\[PLATFORM_ERROR\] 罗盘交易核心指标: st 100704 — 测试：服务器错误/);
    assert.deepEqual(atRequest, ['[WINDOW_NOT_YESTERDAY] 罗盘交易核心指标: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n'],
        'one card request, and the note was already written when it was made');
    assert.equal(r.err.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length, 1, 'the only note');
    assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
    assert.equal(r.out, '');
});

test('compass trade: with a last day with data of yesterday the card request is byte-for-byte the one sent before the configuration was read (but for the read itself, one request earlier)', async () => {
    const box = fakeTransport(tradeCard);
    const r = await run(['compass', 'trade'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(box.order), [RANGE, TRADE_PATH]);
    assert.equal(box.sent[0].url, TRADE_URL_BEFORE);
    assert.equal(box.sent[0].method, 'GET');
    assert.equal(box.sent[0].body, null);
    assert.deepEqual(box.sent[0].headers, []);
    assert.deepEqual(r.json().window, { ...WINDOW, latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 21' });
    // the picker's own rule when its configuration has no entry for 近7天: the 7 days ending the last day with data - the same window
    const bare = fakeTransport(tradeCard, { config: pickerConfig({ without: [21] }) });
    const b = await run(['compass', 'trade'], bare);
    assert.equal(bare.sent[0].url, TRADE_URL_BEFORE);
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('compass trade: a configuration that cannot be read ends the run with its own error before the card is asked - nothing falls back to yesterday, nothing is sent twice', async () => {
    for (const [what, c] of Object.entries(configFailures('罗盘交易核心指标', { otherShape: tradeCard() }))) {
        const box = fakeTransport(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
        const r = await run(['compass', 'trade'], box);
        assert.equal(r.code, c.code, `${what}: ${r.err}`);
        assert.match(r.err, c.error, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        assert.deepEqual(pathsOf(box.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
        assert.equal(box.sent.length, 0, what);
        assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
    }
});

test('compass trade: --raw and --indicators change nothing about the window; the configuration is read once either way', async () => {
    const answer = tradeCard();
    const raw = fakeTransport(() => answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'trade', '--raw'], raw);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, answer);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual(pathsOf(raw.order), [RANGE, TRADE_PATH]);
    const some = fakeTransport(tradeCard, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const s = await run(['compass', 'trade', '--indicators', 'pay_cnt, income_amt'], some);
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(pathsOf(some.order), [RANGE, TRADE_PATH]);
    assert.deepEqual([query(some.sent[0]).index_selected, query(some.sent[0]).end_date], ['pay_cnt,income_amt', '2026/09/27 00:00:00']);
    // a usage error is raised before the transport exists: not even the configuration is read
    const none = fakeTransport(() => { throw new Error('must not send'); });
    assert.equal((await run(['compass', 'trade', '--indicators', 'made_up'], none)).code, 2);
    assert.deepEqual([none.order.length, none.made], [0, 0]);
});

test('compass trade over HTTP: the configuration is read first through fetch in the picker\'s form, then the card with its window; a refusal of the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: COMMANDS, now: NOW };
    const early = fakeFetch(withPickerFetch(() => tradeCard(), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'trade', '--transport', 'http', '--session-file', file], { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [RANGE, TRADE_PATH]);
    const [first, second] = early.calls;
    assert.equal(first.method, 'GET');
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_transaction_overview_v3'], ['path', '/shop/business-part']]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().window.endsYesterday, false);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the card alone');
    assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp(['compass', 'trade', '--transport', 'http', '--session-file', file], { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    const emptyCard = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const e = await runHttp(['compass', 'trade', '--transport', 'http', '--session-file', file], { fetch: emptyCard, extra });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*罗盘交易核心指标: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(emptyCard).length, 1, 'the configuration, then one card request: no retry');
});

// --- compass trade-trend --------------------------------------------------------------------------------------

test('compass trade-trend: the request is the page\'s; the series keep both periods, the peer series and the window\'s positions', async () => {
    const box = fakeTransport(() => trendAnswer());
    const r = await run(['compass', 'trade-trend'], box);
    assert.equal(r.code, 0, r.err);
    const req = box.sent[0];
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/common/trade/core_trend_v3');
    assert.deepEqual(query(req), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        operate_type: '0', content_type: '0', traffic_channel: '1', index_selected: 'income_amt', trend_type: '1', trend_benchmark_type: '2',
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    assert.equal(res.index, 'income_amt');
    assert.deepEqual(res.filters, { trendType: 1, trendBenchmarkType: 2 },'what was sent, as a filter: the page takes the type from the indicator\'s card, this command does not read it');
    assert.deepEqual([res.benchmarkType, res.benchmarkName], [undefined, undefined], 'no peer label is claimed from a constant; the peer series carries the platform\'s own label as display');
    assert.deepEqual(res.windowPoints, { first: 7, last: 13 });
    assert.deepEqual(res.series.map((s) => [s.name, s.role, s.display, s.unit, s.points.length]),
        [['income_amt', 'value', '成交金额', 'fen', 14], ['income_amt_benchmark', 'benchmark', '同行顶尖', 'fen', 14]]);
    assert.deepEqual(res.series[0].points[0], { label: '09/14', value: 1 });
    assert.deepEqual(res.series[0].points[13], { label: '09/27', value: 70 });
    assert.equal(res.series[1].points[0].value, 101);
});

test('compass trade-trend: windowPoints is null when the platform\'s extra is not a pair of positions; a missing y is null; an empty series is empty', async () => {
    const odd = await run(['compass', 'trade-trend'], fakeTransport(() => trendAnswer({ extra: { begin_date: 'a', end_date: '13' } })));
    assert.equal(odd.json().windowPoints, null);
    const none = trendAnswer();
    delete none.data.module_data.trade_core_index_trend.unify_chart_info.extra;
    const noExtra = await run(['compass', 'trade-trend'], fakeTransport(() => none));
    assert.equal(noExtra.code, 0, noExtra.err);
    assert.equal(noExtra.json().windowPoints, null);
    const gap = await run(['compass', 'trade-trend'], fakeTransport(() => trendAnswer({ cur: [1, undefined, 3], bench: [] })));
    assert.equal(gap.code, 0, gap.err);
    assert.deepEqual(gap.json().series[0].points.map((p) => p.value), [1, null, 3]);
    assert.deepEqual(gap.json().series[1].points, []);
    // Documented, not silent: a peer series the answer does not carry is simply absent from series[] (the asked-for one is required).
    const noPeer = trendAnswer();
    delete noPeer.data.module_data.trade_core_index_trend.unify_chart_info.axis_data.income_amt_benchmark;
    const np = await run(['compass', 'trade-trend'], fakeTransport(() => noPeer));
    assert.equal(np.code, 0, np.err);
    assert.deepEqual(np.json().series.map((x) => x.role), ['value']);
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

test('the trade card commands: an empty card item, a second item, or a basic_meta that disagrees with the item is SCHEMA_MISMATCH, not an empty or partial result', async () => {
    const cards = {
        trade: () => cardAnswer('homepage_core_index', TRADE_ITEMS),
        'trade-breakdown': () => cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS),
        'trade-content': () => entriesAnswer('get_trade_content_account_analysis_index_card_v3', CONTENT_CARD),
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

test('compass trade-trend: a changed answer is SCHEMA_MISMATCH (exit 1); usage errors and refusals; --raw', async () => {
    const info = (a) => a.data.module_data.trade_core_index_trend.unify_chart_info;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.trade_core_index_trend; },
        'chart missing': (a) => { delete a.data.module_data.trade_core_index_trend.unify_chart_info; },
        'axis_config is an object': (a) => { info(a).axis_config = {}; },
        'axis_data is a list': (a) => { info(a).axis_data = []; },
        'asked-for series missing': (a) => { delete info(a).axis_data.income_amt; },
        'series is not a list': (a) => { info(a).axis_data.income_amt_benchmark = 5; },
        'y is a string': (a) => { info(a).axis_data.income_amt[3].y = '9'; },
        'x_str missing': (a) => { delete info(a).axis_data.income_amt[3].x_str; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = trendAnswer();
        mutate(answer);
        const r = await run(['compass', 'trade-trend'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'trade-trend'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'trade-trend'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--index', 'pay_amt'], ['--date', '2026-09-27']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'trade-trend', ...argv], box)).code, 2);
        assert.equal(box.sent.length + box.made, 0);
    }
    const answer = trendAnswer();
    const raw = await run(['compass', 'trade-trend', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().series, undefined);
});

test('compass trade-trend and trade-breakdown: an --index that is a property name of every object (toString, constructor, __proto__) is a usage error, not a request', async () => {
    for (const name of ['trade-trend', 'trade-breakdown']) {
        for (const index of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
            const box = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run(['compass', name, '--index', index], box);
            assert.equal(r.code, 2, `${name} --index ${index}`);
            assert.match(r.err, /\[USAGE\].*is not offered/, `${name} --index ${index}`);
            assert.equal(box.sent.length + box.made, 0, `${name} --index ${index}: no transport made, no request sent`);
        }
    }
});

// --- compass trade-breakdown ----------------------------------------------------------------------------------

test('compass trade-breakdown: the request is the page\'s; keys are split into operate group and content with names', async () => {
    const box = fakeTransport(() => cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS));
    const r = await run(['compass', 'trade-breakdown'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(query(box.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        index_name: 'income_amt', operate_type: '0', content_type: '0', traffic_channel: '1', first_dim: 'operate_type', second_dim: 'content_type',
    });
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/pie_chart_v3');
    const res = r.json();
    assert.deepEqual(res.view, { firstDim: 'operate_type', secondDim: 'content_type' });
    const by = Object.fromEntries(res.rows.map((x) => [x.key, x]));
    assert.deepEqual([by['bring_goods#live#income_amt'].operate, by['bring_goods#live#income_amt'].operateName, by['bring_goods#live#income_amt'].content, by['bring_goods#live#income_amt'].contentName, by['bring_goods#live#income_amt'].indicator],
        ['bring_goods', '合作', 'live', '直播', 'income_amt']);
    assert.deepEqual([by['self_employed#total'].operateName, by['self_employed#total'].content, by['self_employed#total'].contentName, by['self_employed#total'].indicator],
        ['自营', 'total', '合计', null]);
    assert.equal(by['self_employed#total'].share, 0.75);
    assert.equal(by['bring_goods#video#income_amt'].value, 0, 'a real 0 stays 0');
    assert.equal(by['bring_goods#video#income_amt'].lastValue, null, 'no history sent is null');
    assert.deepEqual([by['odd-key'].operate, by['odd-key'].content, by['odd-key'].operateName, by['odd-key'].value], [null, null, null, 1], 'an unparsable key is kept, without names');
    assert.equal(res.rows.length, 6);
});

test('compass trade-breakdown: a key part named like an object property (constructor, toString, __proto__) gets no name — never a function', async () => {
    const items = {
        'constructor#total': { value: cellOf(3, 1) }, 'bring_goods#toString#income_amt': { value: cellOf(3, 2) },
        '__proto__#hasOwnProperty#income_amt': { value: cellOf(3, 3) }, 'valueOf#total': { value: cellOf(3, 4) },
    };
    const r = await run(['compass', 'trade-breakdown'], fakeTransport(() => cardAnswer('trade_core_index_pie_and_bar', items)));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().rows.map((x) => [x.key, x]));
    assert.deepEqual([by['constructor#total'].operateName, by['constructor#total'].contentName], [null, '合计']);
    assert.deepEqual([by['bring_goods#toString#income_amt'].operateName, by['bring_goods#toString#income_amt'].contentName], ['合作', null]);
    assert.deepEqual([by['__proto__#hasOwnProperty#income_amt'].operateName, by['__proto__#hasOwnProperty#income_amt'].contentName], [null, null]);
    assert.deepEqual([by['valueOf#total'].operateName, by['valueOf#total'].contentName], [null, '合计']);
});

test('compass trade-breakdown: a changed answer is SCHEMA_MISMATCH (exit 1); usage errors and refusals; --raw', async () => {
    const card = (a) => a.data.module_data.trade_core_index_pie_and_bar.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.trade_core_index_pie_and_bar; },
        'card missing': (a) => { delete a.data.module_data.trade_core_index_pie_and_bar.compass_general_multi_index_card_value; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0]['bring_goods#total'].index_value; },
        'value is a string': (a) => { card(a).data[0]['bring_goods#total'].index_value.value.value = '9'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS);
        mutate(answer);
        const r = await run(['compass', 'trade-breakdown'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'trade-breakdown'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'trade-breakdown'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const box = fakeTransport(() => { throw new Error('must not send'); });
    assert.equal((await run(['compass', 'trade-breakdown', '--index', 'pay_amt'], box)).code, 2);
    assert.equal(box.sent.length + box.made, 0);
    const answer = cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS);
    const raw = await run(['compass', 'trade-breakdown', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
});

// --- compass trade-terminals ----------------------------------------------------------------------------------

test('compass trade-terminals: the request is the page\'s (POST-less GET, page 1 of 20, sorted by income_amt); rows carry named metrics', async () => {
    const box = fakeTransport(() => terminalAnswer(TERMINALS.map((c) => terminalRow(c))));
    const r = await run(['compass', 'trade-terminals'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.sent.length, 1, 'a page shorter than the page size is the last');
    const req = box.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(new URL(req.url).pathname, '/compass_api/shop/common/trade/terminal_list_v2');
    assert.deepEqual(query(req), {
        activity_id: '', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', index_selected: TERMINAL_INDEXES,
        is_asc: 'false', operate_type: '0', page_no: '1', page_size: '20', sort_field: 'income_amt', data_key: 'trade_shop_transaction_terminal',
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW);
    assert.equal(res.total, null, 'a table without page_result has no total (not 0)');
    assert.equal(res.returned, 5);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.deepEqual(res.rows.map((x) => [x.terminalCode, x.terminalName]), TERMINALS.map((c) => [c, `终端${c}`]));
    assert.deepEqual(Object.keys(res.rows[0].metrics), TERMINAL_INDEXES.split(','));
    assert.deepEqual(res.rows[0].metrics.income_amt, {
        value: 100, unit: 'fen', unitCode: 3, lastValue: 99, change: 1, changeRatio: 0.5, share: null, benchmark: null, benchmarkType: null, benchmarkName: null,
    });
    assert.equal(res.rows[0].metrics.refund_amt_rate.unit, 'ratio');
    assert.equal(res.rows[0].metrics.pay_cnt.unit, 'count');
});

test('compass trade-terminals: a legit empty table is an empty list; a missing metric column is null, not 0', async () => {
    const empty = await run(['compass', 'trade-terminals'], fakeTransport(() => terminalAnswer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().rows, empty.json().returned, empty.json().total, empty.json().complete], [[], 0, null, true]);
    const row = terminalRow('all');
    delete row.cell_info.pay_amt;
    const partial = await run(['compass', 'trade-terminals'], fakeTransport(() => terminalAnswer([row])));
    assert.equal(partial.code, 0, partial.err);
    assert.equal(partial.json().rows[0].metrics.pay_amt, null);
    assert.equal(partial.json().rows[0].metrics.income_amt.value, 100);
});

test('compass trade-terminals: paging — several pages, short last page, --limit, --max-pages, and the total when the table reports one', async () => {
    const handler = (rows) => (req) => {
        const page = Number(query(req).page_no);
        const size = Number(query(req).page_size);
        return terminalAnswer(rows.slice((page - 1) * size, page * size).map((c) => terminalRow(c)));
    };
    const box = fakeTransport(handler(TERMINALS));
    const all = await run(['compass', 'trade-terminals', '--page-size', '2', '--max-pages', '10'], box);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(box.sent.map((q) => [query(q).page_no, query(q).page_size]), [['1', '2'], ['2', '2'], ['3', '2']]);
    assert.deepEqual(all.json().rows.map((x) => x.terminalCode), TERMINALS);
    assert.deepEqual([all.json().pages, all.json().complete, all.json().total], [3, true, null]);

    const exact = fakeTransport(handler(TERMINALS.slice(0, 4)));
    const four = await run(['compass', 'trade-terminals', '--page-size', '2', '--max-pages', '10'], exact);
    assert.equal(exact.sent.length, 3, 'with no total an exactly full page needs one more request to see it is the last');
    assert.equal(four.json().returned, 4);
    assert.equal(four.json().complete, true);

    const limited = fakeTransport(handler(TERMINALS));
    const lim = await run(['compass', 'trade-terminals', '--page-size', '2', '--limit', '3'], limited);
    assert.equal(limited.sent.length, 2);
    assert.deepEqual([lim.json().returned, lim.json().complete], [3, false]);

    const capped = fakeTransport(handler(TERMINALS));
    const cap = await run(['compass', 'trade-terminals', '--page-size', '2', '--max-pages', '1'], capped);
    assert.equal(capped.sent.length, 1);
    assert.deepEqual([cap.json().returned, cap.json().complete, cap.json().pages], [2, false, 1]);

    // A table that reports its total ends on it.
    const withTotal = fakeTransport((req) => {
        const page = Number(query(req).page_no);
        return terminalAnswer(TERMINALS.slice((page - 1) * 2, page * 2).map((c) => terminalRow(c)), { page_no: page, page_size: 2, total: 5 });
    });
    const t = await run(['compass', 'trade-terminals', '--page-size', '2', '--max-pages', '10'], withTotal);
    assert.deepEqual([t.json().total, t.json().returned, t.json().complete, withTotal.sent.length], [5, 5, true, 3]);
});

test('compass trade-terminals: a bare run is one request (the page\'s first view); more pages only when --max-pages or --limit asks; the page size never exceeds the page\'s own', async () => {
    const full = (req) => terminalAnswer(Array.from({ length: Number(query(req).page_size) }, (_, i) => terminalRow(`t${query(req).page_no}x${i}`)));
    const bare = fakeTransport(full);
    const r = await run(['compass', 'trade-terminals'], bare);
    assert.equal(r.code, 0, r.err);
    assert.equal(bare.sent.length, 1, 'a table that would go on is not read on by default');
    assert.deepEqual([r.json().returned, r.json().complete, r.json().pages], [20, false, 1], 'complete: false says there may be more');
    assert.equal(query(bare.sent[0]).page_size, '20');
    const more = fakeTransport(full);
    await run(['compass', 'trade-terminals', '--max-pages', '3'], more);
    assert.deepEqual(more.sent.map((q) => query(q).page_no), ['1', '2', '3']);
    const limited = fakeTransport(full);
    const lim = await run(['compass', 'trade-terminals', '--limit', '30'], limited);
    assert.equal(limited.sent.length, 2, '--limit asks for as many requests as it needs');
    assert.deepEqual([lim.json().returned, lim.json().complete], [30, false]);
    const smaller = fakeTransport(full);
    await run(['compass', 'trade-terminals', '--page-size', '7'], smaller);
    assert.deepEqual(smaller.sent.map((q) => query(q).page_size), ['7'], 'a smaller page is allowed, still one request');
});

test('compass trade-terminals: a page that repeats the first row is a failure; a changed answer is SCHEMA_MISMATCH; malformed totals too', async () => {
    const repeat = await run(['compass', 'trade-terminals', '--page-size', '2', '--max-pages', '2'], fakeTransport(() => terminalAnswer([terminalRow('all'), terminalRow('aweme')])));
    assert.equal(repeat.code, 1);
    assert.match(repeat.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 1/);

    const dup = await run(['compass', 'trade-terminals'], fakeTransport(() => terminalAnswer([terminalRow('all'), terminalRow('all')])));
    assert.equal(dup.code, 0, dup.err);
    assert.deepEqual(dup.json().duplicateIds, ['all']);
    assert.equal(dup.json().complete, false, 'an id twice on one listing is not a complete read');

    const table = (a) => a.data.module_data.trade_terminal_list_v2.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.trade_terminal_list_v2; },
        'table missing': (a) => { delete a.data.module_data.trade_terminal_list_v2.compass_general_table_value; },
        'data missing': (a) => { delete table(a).data; },
        'data is an object': (a) => { table(a).data = {}; },
        'row is not an object': (a) => { table(a).data[1] = 5; },
        'row without cell_info': (a) => { delete table(a).data[1].cell_info; },
        'row without terminal_code': (a) => { delete table(a).data[1].cell_info.terminal_code; },
        'terminal_code is empty': (a) => { table(a).data[1].cell_info.terminal_code = text(''); },
        'total is text': (a) => { table(a).page_result = { total: 'many' }; },
        'total is negative': (a) => { table(a).page_result = { total: -1 }; },
        'page_result is a list': (a) => { table(a).page_result = []; },
        'a metric is a string': (a) => { table(a).data[0].cell_info.income_amt.index_values.value.value = '1'; },
        'a metric block is a list': (a) => { table(a).data[0].cell_info.income_amt = []; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = terminalAnswer(TERMINALS.map((c) => terminalRow(c)));
        mutate(answer);
        const r = await run(['compass', 'trade-terminals'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('compass trade-terminals: refusals keep their words; usage errors send nothing; --raw keeps every row as sent', async () => {
    assert.match((await run(['compass', 'trade-terminals'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).err, /st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'trade-terminals'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--page-size', '21'], ['--page-size', '0'], ['--limit', 'x'], ['--max-pages', '-1'], ['--sort', 'pay_amt'], ['--date', '2026-09-27']]) {
        const box = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'trade-terminals', ...argv], box)).code, 2, argv.join(' '));
        assert.equal(box.sent.length + box.made, 0, argv.join(' '));
    }
    const rows = TERMINALS.map((c) => terminalRow(c));
    const raw = await run(['compass', 'trade-terminals', '--raw'], fakeTransport(() => terminalAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows);
});

// --- compass trade-content ------------------------------------------------------------------------------------

// Entries here already have the { index_value, extension } form, unlike cardAnswer's plain index_value objects.
const entriesAnswer = (moduleKey, entries) => ({ st: 0, msg: '', data: { module_data: { [moduleKey]: { data_type: 504, compass_general_multi_index_card_value: {
    basic_meta: Object.keys(entries).map((index_name) => ({ index_name })), meta: [], data: [structuredClone(entries)],
} } } } });
const contentEntry = (value, extension, more = {}) => ({ index_value: { value: cellOf(3, value), ...more }, ...(extension ? { extension } : {}) });
const extMetric = (unit, value) => ({ cell_type: 2, index_values: { value: cellOf(unit, value), benchmark: cellOf(unit, value + 1) } });
const CONTENT_CARD = {
    'all#all#income_amt': contentEntry(1200, { 'all#all#ad_costed_amt': extMetric(3, 300), 'all#all#settlement_amt': extMetric(3, 800), 'all#all#income_amt_trend': { cell_type: 5, chart: {} } }, { out_period_ratio: cellOf(4, 0.1), extra_value: { benchmark_type: cellOf(5, 1) } }),
    'bring_goods#live#income_amt': contentEntry(0, { 'bring_goods#live#ad_costed_amt': { cell_type: 2, index_values: { value: cellOf(6) } } }),
    'self_employed#video#income_amt': { index_value: { value: cellOf(6) } },
};

test('compass trade-content: the request is the page\'s; each entry carries its ad cost and settlement as extension', async () => {
    const box = fakeTransport(() => entriesAnswer('get_trade_content_account_analysis_index_card_v3', CONTENT_CARD));
    const r = await run(['compass', 'trade-content'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/common/trade/content_account_analysis/index_card_v3');
    assert.deepEqual(query(box.sent[0]), {
        activity_id: '', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', select_ad_cost: 'ad_costed_amt',
        select_transaction_index: 'income_amt', view_dim_order: '1', data_key: 'trade_shop_transaction_analysis',
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW);
    const by = Object.fromEntries(res.rows.map((x) => [x.key, x]));
    const all = by['all#all#income_amt'];
    assert.deepEqual([all.operateName, all.contentName, all.indicator, all.value, all.changeRatio, all.benchmarkName], ['全店', '不限', 'income_amt', 1200, 0.1, '同行标杆']);
    assert.deepEqual(all.extension.map((e) => [e.name, e.value, e.unit, e.benchmark]), [['all#all#ad_costed_amt', 300, 'fen', 301], ['all#all#settlement_amt', 800, 'fen', 801]],
        'the trend chart is not projected');
    assert.deepEqual([by['bring_goods#live#income_amt'].value, by['bring_goods#live#income_amt'].extension[0].unit, by['bring_goods#live#income_amt'].extension[0].value], [0, 'none', null]);
    assert.deepEqual([by['self_employed#video#income_amt'].value, by['self_employed#video#income_amt'].extension], [null, []]);
});

test('compass trade-content: changed answers, refusals, usage errors and --raw', async () => {
    const card = (a) => a.data.module_data.get_trade_content_account_analysis_index_card_v3.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.get_trade_content_account_analysis_index_card_v3; },
        'card missing': (a) => { delete a.data.module_data.get_trade_content_account_analysis_index_card_v3.compass_general_multi_index_card_value; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0]['all#all#income_amt'].index_value; },
        'value is a string': (a) => { card(a).data[0]['all#all#income_amt'].index_value.value.value = '9'; },
        'extension is not an object': (a) => { card(a).data[0]['all#all#income_amt'].extension = 5; },
        'an extension metric is text': (a) => { card(a).data[0]['all#all#income_amt'].extension['all#all#ad_costed_amt'].index_values.value.value = 'x'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = entriesAnswer('get_trade_content_account_analysis_index_card_v3', CONTENT_CARD);
        mutate(answer);
        const r = await run(['compass', 'trade-content'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'trade-content'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'trade-content'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--content-type', '1'], ['--date', '2026-09-27'], ['--index', 'income_amt']]) {
        const b = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(['compass', 'trade-content', ...argv], b)).code, 2, argv.join(' '));
        assert.equal(b.sent.length + b.made, 0);
    }
    const answer = entriesAnswer('get_trade_content_account_analysis_index_card_v3', CONTENT_CARD);
    assert.deepEqual((await run(['compass', 'trade-content', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- over HTTP --------------------------------------------------------------------------------------------------

test('the trade commands over HTTP: the same requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    // every one of the five reads its page's date configuration first (withPickerFetch answers it)
    const fetch = fakeFetch(withPickerFetch(({ url }) => {
        const p = url.pathname;
        if (p.endsWith('/core_index_v3')) return cardAnswer('homepage_core_index', TRADE_ITEMS);
        if (p.endsWith('/core_trend_v3')) return trendAnswer();
        if (p.endsWith('/pie_chart_v3')) return cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS);
        if (p.endsWith('/index_card_v3')) return entriesAnswer('get_trade_content_account_analysis_index_card_v3', CONTENT_CARD);
        return terminalAnswer(TERMINALS.map((c) => terminalRow(c)));
    }));
    const extra = { commands: COMMANDS, now: NOW };
    const names = ['trade', 'trade-trend', 'trade-breakdown', 'trade-terminals', 'trade-content'];
    for (const name of names) {
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch, extra });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, 2, `${name}: the configuration read is one request more than the data request alone`);
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
    }
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [
        `GET ${RANGE}`, 'GET /compass_api/shop/common/trade/core_index_v3', `GET ${RANGE}`, 'GET /compass_api/shop/common/trade/core_trend_v3',
        `GET ${RANGE}`, 'GET /compass_api/shop/common/trade/pie_chart_v3', `GET ${RANGE}`, 'GET /compass_api/shop/common/trade/terminal_list_v2',
        `GET ${RANGE}`, 'GET /compass_api/shop/common/trade/content_account_analysis/index_card_v3',
    ], 'each command\'s configuration first, then its request');
    const calls = dataCalls(fetch);
    assert.equal(new URL(calls[0].url).searchParams.get('index_selected'), PAGE_INDEXES);
    assert.equal(new URL(calls[3].url).searchParams.get('data_key'), 'trade_shop_transaction_terminal');
    assert.match(calls[0].headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(new URL(calls[0].url).origin, 'https://compass.jinritemai.com');

    for (const name of names) {
        // the configuration is answered (withPickerFetch), so the empty 200 is the DATA answer's: it is read once and the run ends with its error, whatever the command does after the configuration
        const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra });
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/, name);
        assert.doesNotMatch(r.err, /date configuration/, `${name}: it is the data request's answer that was empty, not the configuration's`);
        assert.equal(dataCalls(empty).length, 1, `${name}: the configuration, then exactly one data request, no retry`);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

// --- trade-trend, trade-breakdown, trade-terminals and trade-content read their page's date picker first, like `compass trade` -------------------------------------------
// The four are cards and tables of the same page as `compass trade` (/shop/business-part) and the same date: in the capture business-part.json (2026-09-28) the page asked GET data_range_v2 ONCE
// (record 94: data_type shop_transaction_overview_v3, path /shop/business-part) and then asked core_index_v3 (139), content_account_analysis/index_card_v3 (168), core_trend_v3 (171), pie_chart_v3 (172) and
// terminal_list_v2 (175), all with date_type 21 and the same window; the page code keeps ONE date for the whole page (the picker's value goes to the page's store through changeDate, and every module reads it).
// At 02:38 on 2026-10-10 all four answered st 100008 「日期校验失败」 with the window ending yesterday by the clock.

const SHOP_PICKER = { biz: 'shop_transaction_overview_v3', path: '/shop/business-part' };
/** The first request of each command as it was sent before the configuration was read (captured from the unconverted commands with the tests' clock, 2026-09-29 10:00 Beijing). */
const URL_BEFORE = {
    'trade-trend': 'https://compass.jinritemai.com/compass_api/shop/common/trade/core_trend_v3?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&operate_type=0&content_type=0&traffic_channel=1&index_selected=income_amt&trend_type=1&trend_benchmark_type=2',
    'trade-breakdown': 'https://compass.jinritemai.com/compass_api/shop/common/trade/pie_chart_v3?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_name=income_amt&operate_type=0&content_type=0&traffic_channel=1&first_dim=operate_type&second_dim=content_type',
    'trade-terminals': 'https://compass.jinritemai.com/compass_api/shop/common/trade/terminal_list_v2?activity_id=&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&index_selected=income_amt%2Cpay_amt%2Csettlement_amt_pay_time%2Cpay_cnt%2Crefund_amt_pay_time%2Crefund_amt_rate%2Cproduct_show_cnt%2Cproduct_click_cnt%2Cproduct_show_click_cnt_ratio%2Cproduct_click_pay_cnt_ratio&is_asc=false&operate_type=0&page_no=1&page_size=20&sort_field=income_amt&data_key=trade_shop_transaction_terminal',
    'trade-content': 'https://compass.jinritemai.com/compass_api/shop/common/trade/content_account_analysis/index_card_v3?activity_id=&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&select_ad_cost=ad_costed_amt&select_transaction_index=income_amt&view_dim_order=1&data_key=trade_shop_transaction_analysis',
};
const SIBLINGS = [
    { name: 'trade-trend', mod: tradeTrend, label: '罗盘交易趋势', answer: () => trendAnswer() },
    { name: 'trade-breakdown', mod: tradeBreakdown, label: '罗盘交易构成', answer: () => cardAnswer('trade_core_index_pie_and_bar', PIE_ITEMS) },
    { name: 'trade-terminals', mod: tradeTerminals, label: '罗盘终端', answer: () => terminalAnswer(TERMINALS.map((c) => terminalRow(c))) },
    { name: 'trade-content', mod: tradeContent, label: '罗盘交易内容分析', answer: () => entriesAnswer('get_trade_content_account_analysis_index_card_v3', CONTENT_CARD) },
];

for (const c of SIBLINGS) {
    windowSuite({
        name: `compass ${c.name}`, label: c.label, picker: SHOP_PICKER, kind: 'last7', urlBefore: URL_BEFORE[c.name],
        go: (argv, fake) => run(['compass', c.name, ...argv], fake), fakeOf: (handler, opts) => fakeTransport(handler, opts), ok: c.answer, shape: tradeCard(),
    });

    test(`compass ${c.name}: names its page's date picker (the same as compass trade's), and the help says what the window is, what was seen live and what was not`, () => {
        assert.deepEqual(c.mod.PICKER, SHOP_PICKER);
        assert.equal(Object.isFrozen(c.mod.PICKER), true);
        const h = c.mod.help;
        assert.match(h, /shop_transaction_overview_v3/);
        assert.match(h, /\/shop\/business-part/);
        assert.match(h, /data_range_v2/);
        assert.match(h, /st 100008/, 'the live refusal of the old window is named');
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
        assert.match(h, /latestDate/);
        assert.match(h, /endsYesterday/);
        assert.match(h, /compass date-windows --biz shop_transaction_overview_v3 --path \/shop\/business-part/);
        assert.match(h, /Seen live \(no arguments, page transport, read only\): .*03:48 and again at 04:06 on 2026-10-10/s);
        assert.match(h, /Not verified: .*other days than those runs/s);
        assert.doesNotMatch(h, /the 7 days ending yesterday \(Beijing time\)/, 'no longer says the window is the clock\'s yesterday');
    });

    test(`compass ${c.name}: --raw keeps the platform's whole answer; the configuration is read once and first either way; a usage error reads nothing`, async () => {
        const answer = c.answer();
        const raw = fakeTransport(() => answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await run(['compass', c.name, '--raw'], raw);
        assert.equal(r.code, 0, r.err);
        if (c.name === 'trade-terminals') assert.deepEqual(r.json().rows, answer.data.module_data.trade_terminal_list_v2.compass_general_table_value.data, 'the table\'s rows as sent');
        else assert.deepEqual(r.json().response, answer);
        assert.equal(r.json().window.end, LATEST_EARLY);
        assert.deepEqual(pathsOf(raw.order)[0], RANGE);
        assert.equal(raw.configs.length, 1);
        const none = fakeTransport(() => { throw new Error('must not send'); });
        const usage = await run(['compass', c.name, '--date', '2026-09-27'], none);
        assert.equal(usage.code, 2);
        assert.deepEqual([none.order.length, none.made], [0, 0], 'a usage error is raised before the transport exists: not even the configuration is read');
    });

    test(`compass ${c.name} over HTTP: the configuration is read first through fetch in the picker's form, then the request with the picker's window; a wall on the configuration ends the run after that one request; platformRequests counts both`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands: COMMANDS, now: NOW };
        const early = fakeFetch(withPickerFetch(() => c.answer(), () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttp(['compass', c.name, '--transport', 'http', '--session-file', file], { fetch: early, extra });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(early.calls.map((x) => new URL(x.url).pathname).slice(0, 1), [RANGE]);
        const [first, second] = early.calls;
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_transaction_overview_v3'], ['path', '/shop/business-part']]);
        assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.json().transport.platformRequests, 2);
        assert.equal(r.err, expectedNote(c.label, 'last7'));
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttp(['compass', c.name, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    });
}

test('compass trade-terminals: paging reads the configuration once, then page 1, 2, 3 with the same window, and writes one note', async () => {
    const box = fakeTransport((req) => {
        const page = Number(query(req).page_no);
        const size = Number(query(req).page_size);
        return terminalAnswer(TERMINALS.slice((page - 1) * size, page * size).map((c) => terminalRow(c)));
    }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'trade-terminals', '--page-size', '2', '--max-pages', '10'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.configs.length, 1, 'one read of the configuration for the whole table');
    assert.deepEqual(pathsOf(box.order).map((p) => p.split('/').pop()), ['data_range_v2', 'terminal_list_v2', 'terminal_list_v2', 'terminal_list_v2']);
    assert.deepEqual(box.sent.map((q) => [query(q).page_no, query(q).begin_date, query(q).end_date]), [
        ['1', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['2', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['3', '2026/09/21 00:00:00', '2026/09/27 00:00:00'],
    ]);
    assert.deepEqual(r.json().rows.map((x) => x.terminalCode), TERMINALS);
    assert.equal(r.err, expectedNote('罗盘终端', 'last7'), 'the note is one, not one per page');
});
