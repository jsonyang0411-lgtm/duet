// `compass product-list`: the window is what the page's date picker takes from the date configuration it reads first (GET data_range_v2, data_type shop_product_list, path
// /shop/commodity/product-list), not "the days ending yesterday". Found live at 02:04 on 2026-10-10: the platform's last day with data was 2026-10-08 while the command sent windows
// ending 2026-10-09, and the platform answered st 100008 「日期校验失败」. The platform here is a stand-in; every id, name, figure and date is made up.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_PATH, PICKER, WINDOWS, help, windowOf } from '../src/commands/compass/product-list.mjs';
import { last7Days } from '../src/commands/compass/market-common.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import {
    BASE, COMMANDS, LIST, NOW, RANGE, answer, configAnswer, pageOfListOrConfig, platform, q, slice, start, withRange,
} from './compass-product-list-fixtures.mjs';
import { drive, flush, gateRequests } from './paging-helpers.mjs';

// A test that waits for an answer nobody will give fails after 60 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 60000 }, fn);

/** 02:04 on 2026-10-10 in Beijing: yesterday is 2026-10-09. */
const EARLY = () => Date.parse('2026-10-10T02:04:00+08:00');
const pathOf = (req) => new URL(req.url).pathname;
const dayOf = (stamp) => stamp.slice(0, 10).replace(/\//g, '-');
const stamp = (day) => `${day.replace(/-/g, '/')} 00:00:00`;

/** A platform that does what the real one did at 02:04 on 2026-10-10: it refuses a window that ends after the last day it has data for (st 100008 「日期校验失败」). */
const refusingAfter = (lastDay, total = 25) => (page, size, query) => (dayOf(query.end_date) > lastDay
    ? { st: 100008, msg: '日期校验失败' }
    : answer(slice((page - 1) * size + 1, page * size, total), total, page, size));

// ---- the request -----------------------------------------------------------------------------------------------------------------------

test('the date configuration is the first request of a run, asked once, in the form the page\'s date picker sends it: data_type then path, the header Agw-Js-Conv only', async () => {
    const p = platform({ total: 25 });
    const r = await start([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.sent.map(pathOf), [RANGE, LIST, LIST, LIST], 'one configuration read, then the three pages');
    const [req] = p.sent;
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    const url = new URL(req.url);
    assert.equal(url.origin, 'https://compass.jinritemai.com');
    assert.deepEqual([...url.searchParams], [['data_type', 'shop_product_list'], ['path', '/shop/commodity/product-list']], 'the captured key order');
    assert.deepEqual(req.headers, [['Agw-Js-Conv', 'str']], 'the one header the captured request carries');
    assert.deepEqual([PICKER, PAGE_PATH], ['shop_product_list', '/shop/commodity/product-list']);
});

test('one read of the configuration per run, whatever is read after it: page 1 only, several pages, a window of each kind', async () => {
    for (const argv of [[], ['--all'], ['--max-pages', '2'], ['--limit', '15'], ['--window', '1d'], ['--window', '30d', '--all']]) {
        const p = platform({ total: 35 });
        const r = await start([...BASE, ...argv], p);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.ranges().length, 1, argv.join(' '));
        assert.equal(pathOf(p.sent[0]), RANGE, `${argv.join(' ')}: first`);
        assert.ok(p.sent.slice(1).every((x) => pathOf(x) === LIST), argv.join(' '));
    }
});

test('modes and errors that send no dated list request do not read the configuration either: a usage error sends nothing and opens nothing', async () => {
    const p = platform({ list: () => { throw new Error('must not send'); } });
    for (const argv of [['--window', '9d'], ['--tab', 'card-low-cvt', '--window', '30d'], ['--page-size', '11'], ['--only-drop-gmv', '--window', '30d'], ['--sort', 'nope']]) {
        const r = await start([...BASE, ...argv], p);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.deepEqual([p.sent.length, p.box.made], [0, 0]);
});

// ---- the window ------------------------------------------------------------------------------------------------------------------------

test('the early hours (02:04, 2026-10-10): the platform has data up to 2026-10-08, not up to yesterday — the window ends there, the platform accepts it, the result and ONE note say so', async () => {
    const p = platform({ total: 25, config: configAnswer({ latest: '2026-10-08', today: '2026-10-10' }), list: refusingAfter('2026-10-08') });
    const r = await start([...BASE, '--all'], p, { now: EARLY });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.sent.map(pathOf), [RANGE, LIST, LIST, LIST]);
    for (const x of p.lists()) assert.deepEqual([q(x).date_type, q(x).begin_date, q(x).end_date], ['21', '2026/10/02 00:00:00', '2026/10/08 00:00:00'], 'every page: the 7 days ending the last day with data');
    const res = r.json();
    assert.deepEqual([res.dateType, res.dateTypeName], ['21', '近7天']);
    assert.deepEqual(res.window, { begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', endsYesterday: false, from: 'max_date − 6 days' });
    assert.deepEqual([res.total, res.returned, res.complete], [25, 25, true]);
    const notes = r.err.split('\n').filter(Boolean);
    assert.equal(notes.length, 1, `one note, not one per page: ${r.err}`);
    assert.match(notes[0], /^\[WINDOW_NOT_YESTERDAY\] 商品列表: the platform has data up to 2026-10-08; the 近7天 window is 2026-10-02 … 2026-10-08 — yesterday's data \(2026-10-09\) is not ready yet$/);
});

test('the same clock, once yesterday\'s data is there: the window ends yesterday, no note — the window follows the configuration, not the clock', async () => {
    const p = platform({ total: 25, config: configAnswer({ latest: '2026-10-09', today: '2026-10-10' }), list: refusingAfter('2026-10-09') });
    const r = await start([...BASE, '--all'], p, { now: EARLY });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().window, { begin: '2026-10-03', end: '2026-10-09', latestDate: '2026-10-09', endsYesterday: true, from: 'max_date − 6 days' });
    assert.equal(r.err, '');
    // and a configuration that is behind by more than a day is followed as far back as it says
    const old = platform({ total: 3, config: configAnswer({ latest: '2026-10-05', today: '2026-10-10' }), list: refusingAfter('2026-10-05', 3) });
    const o = await start(BASE, old, { now: EARLY });
    assert.equal(o.code, 0, o.err);
    assert.deepEqual(o.json().window, { begin: '2026-09-29', end: '2026-10-05', latestDate: '2026-10-05', endsYesterday: false, from: 'max_date − 6 days' });
    assert.match(o.err, /the platform has data up to 2026-10-05; the 近7天 window is 2026-09-29 … 2026-10-05 — yesterday's data \(2026-10-09\) is not ready yet/);
});

test('1d and 30d end the last day with data too (the picker\'s offsets 0 and 29), with the date_type of each', async () => {
    const config = configAnswer({ latest: '2026-10-08', today: '2026-10-10' });
    const one = platform({ total: 3, config, list: refusingAfter('2026-10-08', 3) });
    const o = await start([...BASE, '--window', '1d'], one, { now: EARLY });
    assert.equal(o.code, 0, o.err);
    const oq = q(one.lists()[0]);
    assert.deepEqual([oq.date_type, oq.begin_date, oq.end_date], ['20', '2026/10/08 00:00:00', '2026/10/08 00:00:00']);
    assert.deepEqual([o.json().dateTypeName, o.json().window], ['近1天', { begin: '2026-10-08', end: '2026-10-08', latestDate: '2026-10-08', endsYesterday: false, from: 'max_date' }]);
    assert.match(o.err, /the platform has data up to 2026-10-08; the 近1天 window is 2026-10-08 … 2026-10-08 — yesterday's data \(2026-10-09\) is not ready yet/);
    const thirty = platform({ total: 3, config, list: refusingAfter('2026-10-08', 3) });
    const t = await start([...BASE, '--window', '30d'], thirty, { now: EARLY });
    assert.equal(t.code, 0, t.err);
    const tq = q(thirty.lists()[0]);
    assert.deepEqual([tq.date_type, tq.begin_date, tq.end_date], ['23', '2026/09/09 00:00:00', '2026/10/08 00:00:00']);
    assert.deepEqual([t.json().dateTypeName, t.json().window], ['近30天', { begin: '2026-09-09', end: '2026-10-08', latestDate: '2026-10-08', endsYesterday: false, from: 'max_date − 29 days' }]);
});

test('the date type\'s own range in the configuration is the window when it sets both bounds (not 0) — and only that type\'s', async () => {
    const own = { 21: { from: '2026-10-01', to: '2026-10-05' } };
    const config = configAnswer({ latest: '2026-10-08', today: '2026-10-10', ranges: own });
    const seven = platform({ total: 3, config });
    const s = await start(BASE, seven, { now: EARLY });
    assert.equal(s.code, 0, s.err);
    assert.deepEqual([q(seven.lists()[0]).begin_date, q(seven.lists()[0]).end_date], ['2026/10/01 00:00:00', '2026/10/05 00:00:00']);
    assert.deepEqual(s.json().window, { begin: '2026-10-01', end: '2026-10-05', latestDate: '2026-10-08', endsYesterday: false, from: 'data_range_map 21' });
    assert.match(s.err, /the platform has data up to 2026-10-08; the 近7天 window is 2026-10-01 … 2026-10-05/);
    // another window of the same configuration has no entry of its own: the days ending max_date
    const thirty = platform({ total: 3, config });
    const t = await start([...BASE, '--window', '30d'], thirty, { now: EARLY });
    assert.deepEqual([q(thirty.lists()[0]).begin_date, q(thirty.lists()[0]).end_date, t.json().window.from], ['2026/09/09 00:00:00', '2026/10/08 00:00:00', 'max_date − 29 days']);
    // an entry per type: 1d and 30d have theirs
    const each = configAnswer({ latest: '2026-10-08', ranges: { 20: { from: '2026-10-07', to: '2026-10-07' }, 23: { from: '2026-09-01', to: '2026-10-06' } } });
    const o = platform({ total: 3, config: each });
    assert.deepEqual((await start([...BASE, '--window', '1d'], o, { now: EARLY })).json().window, { begin: '2026-10-07', end: '2026-10-07', latestDate: '2026-10-08', endsYesterday: false, from: 'data_range_map 20' });
    const th = platform({ total: 3, config: each });
    assert.deepEqual((await start([...BASE, '--window', '30d'], th, { now: EARLY })).json().window, { begin: '2026-09-01', end: '2026-10-06', latestDate: '2026-10-08', endsYesterday: false, from: 'data_range_map 23' });
    // a bound that is 0 is not set: the picker falls back to the days ending max_date
    for (const half of [{ from: 0, to: '2026-10-05' }, { from: '2026-10-01', to: 0 }, { from: 0, to: 0 }]) {
        const z = platform({ total: 3, config: configAnswer({ latest: '2026-10-08', ranges: { 21: half } }) });
        const w = (await start(BASE, z, { now: EARLY })).json().window;
        assert.deepEqual([w.begin, w.end, w.from], ['2026-10-02', '2026-10-08', 'max_date − 6 days'], JSON.stringify(half));
    }
    // an entry whose range ends yesterday: the window ends yesterday and there is nothing to note
    const yest = platform({ total: 3, config: configAnswer({ latest: '2026-10-08', ranges: { 21: { from: '2026-10-03', to: '2026-10-09' } } }) });
    const y = await start(BASE, yest, { now: EARLY });
    assert.deepEqual(y.json().window, { begin: '2026-10-03', end: '2026-10-09', latestDate: '2026-10-08', endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(y.err, '');
});

test('the usual case — the last day with data is yesterday: the request is the one sent before the configuration was read (but for the read itself), the result says it ends yesterday, stderr is empty', async () => {
    const p = platform({ total: 3 });
    const r = await start(BASE, p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.sent.map(pathOf), [RANGE, LIST], 'the added read, then the page');
    assert.deepEqual(q(p.lists()[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', is_activity: 'false', activity_id: '', key_word: '',
        index_selected: 'receive_amt,pay_amt_exclude_refund,trans_amt,pay_amt,pay_cnt,ad_costed_amt,ad_cost_ratio,qc_ad_cost,pay_refund_success_amt,product_show_ucnt,product_click_ucnt,pay_ucnt,net_trans_amt,product_show_pay_converse_uv_rate',
        sale_type: '1', content_type: '1', cate_ids: '', cate_ids_original: '0', product_tab: '0', only_abnormal: 'false', only_drop_gmv: 'false', only_drop_product_show: 'false',
        use_customize_gmv: 'false', use_customize_product_show: 'false', abnormal_threshold_gmv: '0', abnormal_threshold_product_show: '0', new_version: 'true', page_no: '1', page_size: '10',
    });
    assert.deepEqual(r.json().window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date − 6 days' });
    assert.equal(r.err, '', 'a window that ends yesterday says nothing on stderr');
    // half past midnight: yesterday is by the clock, the window by the configuration
    const midnight = platform({ total: 3, config: configAnswer({ latest: '2026-09-27' }) });
    const m = await start(BASE, midnight, { now: () => Date.parse('2026-09-29T00:30:00+08:00') });
    assert.equal(q(midnight.lists()[0]).end_date, '2026/09/27 00:00:00');
    assert.equal(m.json().window.endsYesterday, false);
    // and the clock's yesterday is Beijing's, not UTC's
    const utc = platform({ total: 3, config: configAnswer({ latest: '2026-09-28' }) });
    const u = await start(BASE, utc, { now: () => Date.parse('2026-09-28T16:30:00Z') }); // 00:30 on the 29th in Beijing
    assert.equal(u.json().window.endsYesterday, true);
});

test('a window that ends AFTER yesterday (a clock that is behind, a configuration that is ahead) is followed and noted in its own words — not as data that is not ready', async () => {
    const p = platform({ total: 3, config: configAnswer({ latest: '2026-09-29' }) });
    const r = await start(BASE, p);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(p.lists()[0]).end_date, '2026/09/29 00:00:00');
    assert.deepEqual(r.json().window, { begin: '2026-09-23', end: '2026-09-29', latestDate: '2026-09-29', endsYesterday: false, from: 'max_date − 6 days' });
    const notes = r.err.split('\n').filter(Boolean);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^\[WINDOW_NOT_YESTERDAY\] 商品列表: the platform has data up to 2026-09-29; the 近7天 window is 2026-09-23 … 2026-09-29 — it ends after yesterday \(2026-09-28\)$/);
    assert.doesNotMatch(r.err, /not ready/);
});

test('--raw, --fields and the other options change nothing about the window: the same request, the same block', async () => {
    const plain = platform({ total: 4, config: configAnswer({ latest: '2026-10-08' }) });
    const a = await start(BASE, plain, { now: EARLY });
    const raw = platform({ total: 4, config: configAnswer({ latest: '2026-10-08' }) });
    const b = await start([...BASE, '--raw', '--sort', 'pay_cnt', '--keyword', 'x'], raw, { now: EARLY });
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().window, a.json().window);
    assert.deepEqual([q(raw.lists()[0]).begin_date, q(raw.lists()[0]).end_date], [q(plain.lists()[0]).begin_date, q(plain.lists()[0]).end_date]);
});

// ---- a configuration that cannot be read stops the run before any list request ------------------------------------------------------------------

test('a configuration that cannot be read ends the run with its own error before any list request: no yesterday as a fallback, no retry, no rows', async () => {
    const cases = {
        'a platform refusal': { config: { st: 7, msg: '测试拒绝' }, code: 1, error: /\[PLATFORM_ERROR\] 商品列表 date configuration \(data_range_v2\): st 7 — 测试拒绝/ },
        'a login answer (the platform\'s words)': { config: { st: 1, msg: '请重新登录' }, code: 77, error: /\[SESSION_EXPIRED\] 商品列表 date configuration \(data_range_v2\)/ },
        'a login answer (code 10008)': { config: { code: 10008, msg: '登录信息已失效，请重新登录~' }, code: 77, error: /\[SESSION_EXPIRED\] 商品列表 date configuration/ },
        'a wall (HTTP 429)': { config: { st: 1, msg: 'too many requests' }, configStatus: 429, code: 76, error: /\[RISK_CONTROL\] 商品列表 date configuration \(data_range_v2\)/ },
        'an empty body': { config: '', code: 1, error: /\[SCHEMA_MISMATCH\] 商品列表 date configuration \(data_range_v2\): the answer is not JSON/ },
        'a body that is not JSON': { config: 'not json', code: 1, error: /\[SCHEMA_MISMATCH\].*not JSON/ },
        'an answer in the list\'s shape': { config: answer([], 0, 1, 10), code: 1, error: /\[SCHEMA_MISMATCH\] 商品列表 date configuration/ },
        'no data': { config: { st: 0, msg: '' }, code: 1, error: /\[SCHEMA_MISMATCH\].*"data" is missing/ },
        'no data_range_map': { config: (() => { const c = configAnswer(); delete c.data.data_range_map; return c; })(), code: 1, error: /\[SCHEMA_MISMATCH\].*data_range_map/ },
        'no max_date': { config: (() => { const c = configAnswer(); delete c.data.max_date; return c; })(), code: 1, error: /\[SCHEMA_MISMATCH\].*max_date/ },
        'a max_date as text': { config: (() => { const c = configAnswer(); c.data.max_date = '2026-09-28'; return c; })(), code: 1, error: /\[SCHEMA_MISMATCH\].*max_date/ },
        'an entry whose range ends before it starts': { config: configAnswer({ ranges: { 21: { from: '2026-09-28', to: '2026-09-20' } } }), code: 1, error: /\[SCHEMA_MISMATCH\].*data_range_map\.21: the range starts \(2026-09-28\) after it ends \(2026-09-20\)/ },
        'no last day with data and no range of its own': { config: configAnswer({ latest: 0 }), code: 1, error: /\[SCHEMA_MISMATCH\] 商品列表 date configuration \(data_range_v2\): .*no last day with data \(max_date is 0\) and no range of its own for 近7天/ },
    };
    for (const [name, c] of Object.entries(cases)) {
        for (const argv of [[], ['--all']]) {
            const p = platform({ total: 25, config: c.config, configStatus: c.configStatus ?? 200 });
            const r = await start([...BASE, ...argv], p);
            const label = `${name} ${argv.join(' ')}`.trim();
            assert.equal(r.code, c.code, `${label}: ${r.err}`);
            assert.match(r.err, c.error, label);
            assert.equal(r.out, '', `${label}: no result`);
            assert.deepEqual(p.sent.map(pathOf), [RANGE], `${label}: the configuration was asked once, nothing after it, nothing again`);
        }
    }
});

test('a configuration that fails stops a run that has more to read first: the category tree and the thresholds are not asked either', async () => {
    const p = platform({ total: 25, config: { st: 7, msg: '测试拒绝' }, list: () => { throw new Error('must not send'); } });
    for (const argv of [['--category', '100'], ['--only-drop-gmv'], ['--category', '100', '--only-drop-flow', '--all']]) {
        const r = await start([...BASE, ...argv], p);
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /PLATFORM_ERROR.*商品列表 date configuration/, argv.join(' '));
    }
    assert.deepEqual(p.sent.map(pathOf), [RANGE, RANGE, RANGE], 'one read per run and nothing else');
});

// ---- concurrency -------------------------------------------------------------------------------------------------------------------------

test('the configuration is read first and alone, then page 1 alone, then the pool as before (4 in flight): no page is asked before the window is known', async () => {
    const p = platform({ total: 250 });
    const gated = gateRequests(p.make, pageOfListOrConfig);
    const running = start([...BASE, '--all'], { make: gated.make, box: p.box });
    await flush();
    assert.deepEqual(gated.gate.started, [0], 'the configuration alone');
    assert.equal(p.sent.length, 0, 'and it has not reached the platform yet: nothing else is in flight');
    gated.gate.answer(0, 'go');
    await flush();
    assert.deepEqual(gated.gate.started, [0, 1], 'page 1 alone after it: its total says how many pages there are');
    gated.gate.answer(1, 'go');
    await flush();
    assert.deepEqual(gated.gate.started, [0, 1, 2, 3, 4, 5], 'then the pool: four pages in flight');
    const res = await drive(gated.gate, running, { outcome: () => 'go', choose: (pages) => pages.at(-1) });
    assert.equal(res.value.code, 0, res.value.err);
    assert.equal(gated.gate.most, 4, 'the configuration is not counted among the pages in flight: it was never in flight with them');
    assert.deepEqual([res.value.json().total, res.value.json().returned, res.value.json().pages, res.value.json().complete], [250, 250, 25, true]);
    assert.equal(p.ranges().length, 1);
    assert.equal(res.value.err, '');
});

test('a wall on the configuration: nothing is asked after it, with the pool as with one request at a time', async () => {
    for (const argv of [['--all'], ['--all', '--concurrency', '1'], ['--all', '--concurrency', '8']]) {
        const p = platform({ total: 400, configStatus: 429, config: { st: 1, msg: 'x' } });
        const r = await start([...BASE, ...argv], p);
        assert.equal(r.code, 76, argv.join(' '));
        assert.deepEqual(p.sent.map(pathOf), [RANGE], argv.join(' '));
    }
});

// ---- over HTTP ---------------------------------------------------------------------------------------------------------------------------

test('over HTTP the configuration is read first through fetch as well, in the same form; the window is the one the page transport gives', async () => {
    const file = sessionAt(['compass']);
    const page = (url) => { const n = Number(url.searchParams.get('page_no')); return answer(slice((n - 1) * 10 + 1, n * 10, 12), 12, n, 10); };
    const f = fakeFetch(withRange(({ url }) => page(url), () => configAnswer({ latest: '2026-10-08', today: '2026-10-10' })));
    const r = await runHttp([...BASE, '--all', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS, now: EARLY } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, LIST, LIST]);
    const [first] = f.calls;
    assert.equal(first.method, 'GET');
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_product_list'], ['path', '/shop/commodity/product-list']]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.deepEqual(r.json().window, { begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', endsYesterday: false, from: 'max_date − 6 days' });
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(new URL(f.calls[1].url).searchParams.get('end_date'), '2026/10/08 00:00:00');
    assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
});

test('over HTTP a wall or a refusal of the configuration ends the run after that one request: 76 and 1, no list request, no retry', async () => {
    const file = sessionAt(['compass']);
    const wall = fakeFetch(withRange(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp([...BASE, '--all', '--transport', 'http', '--session-file', file], { fetch: wall, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1);
    const empty = fakeFetch(withRange(() => { throw new Error('must not send'); }, () => new Response('', { status: 200 })));
    const e = await runHttp([...BASE, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*商品列表 date configuration.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
    assert.equal(e.out, '');
});

// ---- windowOf ----------------------------------------------------------------------------------------------------------------------------------

test('windowOf: the picker\'s window for each kind, from the configuration — the days ending max_date, across a month, a year and a leap day', () => {
    const at = (kind, latest, ranges = {}) => { const w = windowOf(kind, configAnswer({ latest, ranges })); return [w.begin, w.end]; };
    assert.deepEqual(windowOf('7d', configAnswer({ latest: '2026-09-28' })), { kind: '7d', dateType: '21', name: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', from: 'max_date − 6 days' });
    assert.deepEqual(windowOf('1d', configAnswer({ latest: '2026-09-28' })), { kind: '1d', dateType: '20', name: '近1天', begin: '2026-09-28', end: '2026-09-28', latestDate: '2026-09-28', from: 'max_date' });
    assert.deepEqual(windowOf('30d', configAnswer({ latest: '2026-09-28' })), { kind: '30d', dateType: '23', name: '近30天', begin: '2026-08-30', end: '2026-09-28', latestDate: '2026-09-28', from: 'max_date − 29 days' });
    assert.deepEqual(at('7d', '2026-01-03'), ['2025-12-28', '2026-01-03']);
    assert.deepEqual(at('30d', '2026-03-01'), ['2026-01-31', '2026-03-01']);
    assert.deepEqual(at('30d', '2026-01-01'), ['2025-12-03', '2026-01-01']);
    assert.deepEqual(at('7d', '2028-03-01'), ['2028-02-24', '2028-03-01']);
    assert.deepEqual(at('1d', '2028-03-01'), ['2028-03-01', '2028-03-01']);
    assert.deepEqual(at('7d', '2026-10-08', { 21: { from: '2026-10-01', to: '2026-10-05' } }), ['2026-10-01', '2026-10-05'], 'the entry of the type');
    assert.deepEqual(at('30d', '2026-10-08', { 21: { from: '2026-10-01', to: '2026-10-05' } }), ['2026-09-09', '2026-10-08'], 'the entry of another type changes nothing');
    assert.throws(() => windowOf('toString', configAnswer()), /unknown window/);
    assert.throws(() => windowOf('90d', configAnswer()), /unknown window/);
    assert.deepEqual(Object.keys(WINDOWS), ['7d', '1d', '30d']);
});

test('windowOf: the 7 days ending yesterday are the window the other 罗盘 lists send, when yesterday is the last day with data', () => {
    const w = windowOf('7d', configAnswer({ latest: '2026-09-28' }));
    assert.deepEqual({ dateType: w.dateType, begin: w.begin, end: w.end }, last7Days('2026-09-29'));
});

// ---- the help ----------------------------------------------------------------------------------------------------------------------------------

test('help: the window is the 7 / 1 / 30 days ending the last day the platform has data for (usually yesterday, in the early hours the day before), taken from the date configuration the command reads first', () => {
    const h = help.replace(/\s+/g, ' ');
    assert.match(h, /the 7 days ending the last day the platform has data for — usually yesterday, in the early hours the day before/);
    assert.match(h, /--window <w> 7d \(default\) — 近7天, date_type 21/);
    assert.match(h, /1d — 近1天, date_type 20: that last day; 30d — 近30天, date_type 23: the 30 days ending it/);
    assert.match(h, /reads the picker's date configuration first \(GET \/compass_api\/config_center\/data_range_v2, data_type shop_product_list, path \/shop\/commodity\/product-list; one request, before any other, alone\)/);
    assert.match(h, /the configuration's own range \(min_date … max_date\) when it sets both \(not 0\), otherwise the days ending its max_date \(the last day with data\)/);
    assert.match(h, /A configuration that cannot be read \(an error, a verification wall, a login that is gone, another shape\) ends the run before any list request, with its own error: nothing falls back to "yesterday"/);
    assert.match(h, /window \{ begin, end, latestDate, endsYesterday, from \}/);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /found live at 02:04 on 2026-10-10/);
    assert.match(h, /compass date-windows --biz shop_product_list --path \/shop\/commodity\/product-list/);
    assert.match(h, /Over --transport http the same read goes first \(answered once without the page signature, 2026-10-10: the configuration, then page 1\)/);
    assert.match(h, /Not verified: .*the HTTP form of every page after the first and of the other extra reads \(the date configuration read and page 1 answered over HTTP once, 2026-10-10\)/);
    assert.doesNotMatch(h, /its HTTP form was not checked/, 'the HTTP form of the configuration read was seen once (2026-10-10 02:56)');
    assert.doesNotMatch(h, /This command reads no config/);
    assert.doesNotMatch(h, /ending yesterday, Beijing time\)/, 'the old definition of the window is gone');
    assert.match(h, /at most 503 requests a run/, 'the configuration read is one request more than the 502 the category tree and the thresholds left');
});
