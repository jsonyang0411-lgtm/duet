import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as counts from '../src/commands/compass/video-after-watch-counts.mjs';
import { damaged, fakeTransport, headerOf, query, run } from './compass-analysis-harness.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';

// 罗盘 短视频 看后搜 counters (video-after-watch-counts). Every number is made up; the shape is the one the 2026-09-28 capture of video_cnt_v2 showed (the counts sit beside st, no `data`).
// The test clock is 2026-09-29 10:00 Beijing: yesterday is 2026-09-28.
//
// The window of these counters is NOT a date picker's: the block asks GET .../after_watch/permission_v2?item_type=1 first and sends the answer's data.date_info as it is (date_type 20 and
// both dates 2026-09-27 in the capture video-self.json, records 182 and 197; the page code: search/static/js/async/3028.7ff4885b.js @7569 - 8500). So the stand-in platform answers TWO requests here:
// the permission answer (only its date_info is read) and the counters.

const COMMANDS = { compass: { 'video-after-watch-counts': counts } };
const PERMISSION_PATH = '/compass_api/shop/mall/dd_search/after_watch/permission_v2';
const COUNTS_PATH = '/compass_api/shop/mall/dd_search/after_watch/video_cnt_v2';
const CNT = { 0: 211, 1: 12, 2: 23, 3: 34, 4: 45, 5: 56, 6: 41 };
const countsAnswer = () => ({ st: 0, msg: '', video_cnt: { ...CNT } });
/** Seconds since the epoch of the start of a Beijing day - what the platform's date_info carries (as text). */
const epochOf = (day) => String(Date.parse(`${day}T00:00:00+08:00`) / 1000);
/** The permission answer of the capture's shape (an account with the block; its other fields are not read), whose date_info is `type` over `begin` … `end`. */
const permissionAnswer = ({ type = 20, begin = '2026-09-28', end = '2026-09-28', over = {} } = {}) => ({
    st: 0, msg: '',
    data: { audit_status: 0, date_info: { activity_id: '', begin_date: epochOf(begin), date_type: type, end_date: epochOf(end), ...over }, extra: {}, is_bind: false, is_passed: true, item_type: 1, trailer_type: 0 },
});
const both = (permission = permissionAnswer(), answer = countsAnswer()) => (req) => (new URL(req.url).pathname === PERMISSION_PATH ? permission : answer);
const go = (argv, fake) => run(['compass', 'video-after-watch-counts', ...argv], fake, COMMANDS);
const pathsOf = (fake) => fake.sent.map((req) => new URL(req.url).pathname);

// what the unconverted command sent with the test clock (cpw-old-request.mjs, nothing sent)
const COUNTS_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/dd_search/after_watch/video_cnt_v2?date_type=20&begin_date=2026%2F09%2F28+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&activity_id=';

test('video-after-watch-counts: the first request is the block\'s permission read (item_type 1), alone; the counters are asked second with the date_info it gives — byte for byte what was sent before when that is yesterday — and the run is silent', async () => {
    const fake = fakeTransport(both());
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake), [PERMISSION_PATH, COUNTS_PATH], 'the permission read first, then the counters, nothing else');
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.deepEqual(Object.fromEntries(new URL(fake.sent[0].url).searchParams), { item_type: '1' });
    assert.deepEqual(fake.sent[0].headers, [['Agw-Js-Conv', 'str']]);
    assert.equal(fake.sent[1].method, 'GET');
    assert.equal(fake.sent[1].url, COUNTS_URL_BEFORE);
    assert.deepEqual(fake.sent[1].headers, [['Agw-Js-Conv', 'str']]);
    assert.equal(fake.sent[1].body, null);
    assert.deepEqual(r.json().window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28', latestDate: null, endsYesterday: true, from: 'permission_v2 date_info (item_type 1)' });
    assert.equal(r.err, '');
    assert.deepEqual(r.json().counts, [
        { code: 0, name: '全部', count: 211 }, { code: 1, name: '待优化', count: 12 }, { code: 2, name: '已优化', count: 23 }, { code: 3, name: '审核中', count: 34 },
        { code: 4, name: '审核不通过', count: 45 }, { code: 5, name: '权益失效', count: 56 }, { code: 6, name: '待配置', count: 41 },
    ], 'the projection - every field is read as itself, and nothing else is added to a count');
    assert.equal(r.json().command, 'video-after-watch-counts');
});

test('video-after-watch-counts: a date_info that ends the day before yesterday is sent as it is — the counters carry it (not yesterday), the result and ONE note say so', async () => {
    const fake = fakeTransport(both(permissionAnswer({ begin: '2026-09-27', end: '2026-09-27' })));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(query(fake.sent[1]), { date_type: '20', begin_date: '2026/09/27 00:00:00', end_date: '2026/09/27 00:00:00', activity_id: '' });
    assert.deepEqual([...new URL(fake.sent[1].url).searchParams.keys()], ['date_type', 'begin_date', 'end_date', 'activity_id'], 'the captured key order');
    assert.deepEqual(r.json().window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-27', end: '2026-09-27', latestDate: null, endsYesterday: false, from: 'permission_v2 date_info (item_type 1)' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘短视频看后搜数量: the platform\'s own window for these counters (after_watch/permission_v2, item_type 1, data.date_info) is the 近1天 window 2026-09-27 … 2026-09-27 — it does not end yesterday (2026-09-28)\n');
});

test('video-after-watch-counts: whatever window the platform names is the one asked — another date type, a longer range — and the clock plays no part', async () => {
    const fake = fakeTransport(both(permissionAnswer({ type: 21, begin: '2026-09-21', end: '2026-09-27' })));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(query(fake.sent[1]), { date_type: '21', begin_date: '2026/09/21 00:00:00', end_date: '2026/09/27 00:00:00', activity_id: '' });
    assert.deepEqual([r.json().window.dateType, r.json().window.dateTypeName, r.json().window.begin, r.json().window.end], ['21', '近7天', '2026-09-21', '2026-09-27']);
    const future = fakeTransport(both(permissionAnswer({ begin: '2026-09-29', end: '2026-09-29' })));
    const f = await go([], future);
    assert.equal(f.code, 0, f.err);
    assert.equal(f.json().window.endsYesterday, false);
    assert.match(f.err, /it does not end yesterday \(2026-09-28\)/, 'a window after yesterday is noted too');
});

test('video-after-watch-counts: a permission answer that gives no usable window ends the run before the counters are asked — nothing falls back to "yesterday", nothing is retried', async () => {
    const WHAT = '罗盘短视频看后搜数量 window \\(after_watch/permission_v2\\)';
    const cases = {
        'a platform refusal': { answer: { st: 7, msg: '测试拒绝' }, code: 1, error: new RegExp(`\\[PLATFORM_ERROR\\] ${WHAT}: st 7 — 测试拒绝`) },
        'a login answer': { answer: { st: 10008, msg: '账号未登录' }, code: 77, error: new RegExp(`\\[SESSION_EXPIRED\\] ${WHAT}`) },
        'an empty body': { answer: '', code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}: the answer is not JSON`) },
        'data missing': { answer: { st: 0, msg: '' }, code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*"data" is missing`) },
        'date_info missing (the page then asks for no counters)': { answer: damaged(permissionAnswer(), (a) => { delete a.data.date_info; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*date_info`) },
        'date_info a list': { answer: damaged(permissionAnswer(), (a) => { a.data.date_info = []; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*date_info`) },
        'date_type text': { answer: permissionAnswer({ over: { date_type: '20' } }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*date_type`) },
        'date_type missing': { answer: damaged(permissionAnswer(), (a) => { delete a.data.date_info.date_type; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*date_type`) },
        'begin_date missing': { answer: damaged(permissionAnswer(), (a) => { delete a.data.date_info.begin_date; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*begin_date`) },
        'end_date missing': { answer: damaged(permissionAnswer(), (a) => { delete a.data.date_info.end_date; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*end_date`) },
        'end_date not digits': { answer: permissionAnswer({ over: { end_date: '2026-09-27' } }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*end_date`) },
        'begin_date zero (no date)': { answer: permissionAnswer({ over: { begin_date: '0' } }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*begin_date`) },
        'a date that is not a day boundary (noon)': { answer: permissionAnswer({ over: { end_date: String(Date.parse('2026-09-27T12:00:00+08:00') / 1000) } }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*end_date.*start of a Beijing day`) },
        'a range that ends before it starts': { answer: permissionAnswer({ begin: '2026-09-28', end: '2026-09-27' }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${WHAT}.*starts \\(2026-09-28\\) after it ends \\(2026-09-27\\)`) },
    };
    for (const [what, c] of Object.entries(cases)) {
        const fake = fakeTransport(() => c.answer);
        const r = await go([], fake);
        assert.equal(r.code, c.code, `${what}: ${r.err}`);
        assert.match(r.err, c.error, what);
        assert.equal(r.out, '', `${what}: no result`);
        assert.equal(fake.sent.length, 1, `${what}: the permission read was asked once, the counters never`);
    }
});

test('video-after-watch-counts: a wall (HTTP 429) on the permission read is 76 and nothing else is sent', async () => {
    const fake = { sent: [], box: { made: 0, closed: 0 } };
    fake.make = () => {
        fake.box.made += 1;
        return {
            async request(req) { fake.sent.push(req); return { sent: true, status: 429, text: JSON.stringify({ st: 1, msg: 'too many requests' }), responseURL: req.url, signing: {} }; },
            async evaluate() { return {}; },
            close() { fake.box.closed += 1; },
        };
    };
    const r = await go([], fake);
    assert.equal(r.code, 76, r.err);
    assert.match(r.err, /\[RISK_CONTROL\]/);
    assert.equal(fake.sent.length, 1);
});

const BREAKERS = {
    'video_cnt missing': (a) => { delete a.video_cnt; },
    'video_cnt null': (a) => { a.video_cnt = null; },
    'video_cnt a list': (a) => { a.video_cnt = [1, 2, 3, 4, 5, 6, 7]; },
    'a status missing': (a) => { delete a.video_cnt[3]; },
    'the total missing': (a) => { delete a.video_cnt[0]; },
    'an unknown status key': (a) => { a.video_cnt[7] = 1; },
    'a prototype-like key': (a) => { a.video_cnt.constructor = 1; },
    'a count that is text': (a) => { a.video_cnt[2] = '23'; },
    'a count with a fraction': (a) => { a.video_cnt[2] = 2.5; },
    'a negative count': (a) => { a.video_cnt[2] = -1; },
    'a count above 2^53': (a) => { a.video_cnt[2] = 9007199254740993; },
    'a count that is null': (a) => { a.video_cnt[2] = null; },
    'a status count above the total': (a) => { a.video_cnt[4] = 500; },
};

test('video-after-watch-counts: a changed counters answer is SCHEMA_MISMATCH (exit 1, nothing printed), never "no data"', async () => {
    for (const [what, fn] of Object.entries(BREAKERS)) {
        const r = await go([], fakeTransport(both(permissionAnswer(), damaged(countsAnswer(), fn))));
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
    }
});

test('video-after-watch-counts: the platform\'s own refusal of the counters passes through with its code and words; a login answer there is 77; --raw keeps the whole (checked) answer', async () => {
    const refused = await go([], fakeTransport(both(permissionAnswer(), { st: 100704, msg: '测试：服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*罗盘短视频看后搜数量: st 100704 — 测试：服务器错误/);
    const dateRefused = await go([], fakeTransport(both(permissionAnswer({ begin: '2026-09-28', end: '2026-09-28' }), { st: 100008, msg: '日期校验失败' })));
    assert.equal(dateRefused.code, 1);
    assert.match(dateRefused.err, /PLATFORM_ERROR.*st 100008 — 日期校验失败/, 'a date refusal of the platform\'s own window is returned as it is, not retried');
    const login = await go([], fakeTransport(both(permissionAnswer(), { st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const raw = await go(['--raw'], fakeTransport(both()));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, countsAnswer());
    assert.equal(raw.json().counts, undefined);
    assert.equal(raw.json().window.endsYesterday, true);
    const broken = await go(['--raw'], fakeTransport(both(permissionAnswer(), damaged(countsAnswer(), (a) => { delete a.video_cnt; }))));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('video-after-watch-counts: no window, date or filter option is offered — those are usage errors that open and send nothing', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--date', '2026-09-27'], ['--days', '7'], ['--limit', '1'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) {
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('video-after-watch-counts: zero counts are counts, and the total is not required to equal the sum (only not to be exceeded)', async () => {
    const zero = damaged(countsAnswer(), (a) => { a.video_cnt = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }; });
    const r = await go([], fakeTransport(both(permissionAnswer(), zero)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().counts.map((c) => c.count), [0, 0, 0, 0, 0, 0, 0]);
    const loose = damaged(countsAnswer(), (a) => { a.video_cnt[0] = 999; });
    const l = await go([], fakeTransport(both(permissionAnswer(), loose)));
    assert.equal(l.code, 0, l.err);
    assert.equal(l.json().counts[0].count, 999);
});

test('video-after-watch-counts: the counters request has the captured key order and only the id-as-text header', async () => {
    const fake = fakeTransport(both());
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...new URL(fake.sent[1].url).searchParams.keys()], ['date_type', 'begin_date', 'end_date', 'activity_id']);
    assert.deepEqual(query(fake.sent[1]).begin_date, query(fake.sent[1]).end_date);
    assert.equal(headerOf(fake.sent[1], 'agw-js-conv'), 'str');
    assert.equal(headerOf(fake.sent[1], 'x-e2e-platform'), undefined);
});

test('video-after-watch-counts over HTTP: the permission read goes first as a GET and is counted; an empty 200 on it is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(({ url }) => (url.pathname === PERMISSION_PATH ? permissionAnswer() : countsAnswer()));
    const a = await runHttp(['compass', 'video-after-watch-counts', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [PERMISSION_PATH, COUNTS_PATH]);
    const [permissionCall, countsCall] = ok.calls;
    const callHeader = (call, name) => Object.entries(call.headers).find(([k]) => k.toLowerCase() === name)?.[1];
    assert.equal(permissionCall.method, 'GET');
    const permissionUrl = new URL(permissionCall.url);
    assert.equal(permissionUrl.origin + permissionUrl.pathname, `https://compass.jinritemai.com${PERMISSION_PATH}`);
    assert.deepEqual(Object.fromEntries(permissionUrl.searchParams), { item_type: '1' });
    assert.equal(callHeader(permissionCall, 'agw-js-conv'), 'str');
    assert.equal(callHeader(permissionCall, 'x-e2e-platform'), undefined);
    assert.equal(countsCall.method, 'GET', 'the counters are a GET over HTTP too');
    const countsUrl = new URL(countsCall.url);
    assert.equal(countsUrl.origin + countsUrl.pathname, `https://compass.jinritemai.com${COUNTS_PATH}`);
    assert.deepEqual(Object.fromEntries(countsUrl.searchParams), { date_type: '20', begin_date: '2026/09/28 00:00:00', end_date: '2026/09/28 00:00:00', activity_id: '' });
    assert.deepEqual([...countsUrl.searchParams.keys()], ['date_type', 'begin_date', 'end_date', 'activity_id'], 'the captured key order');
    assert.equal(callHeader(countsCall, 'agw-js-conv'), 'str');
    assert.equal(callHeader(countsCall, 'x-e2e-platform'), undefined);
    assert.equal(a.json().transport.kind, 'http');
    assert.equal(a.json().transport.platformRequests, 2, 'the permission read is one request more than the counters alone');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttp(['compass', 'video-after-watch-counts', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry, and no second request after the first');
    assert.equal(b.out, '');
});

test('video-after-watch-counts: the fixture tells its counts apart', () => {
    assert.equal(new Set(Object.values(CNT)).size, 7);
});

test('video-after-watch-counts: the lifecycle - what a run opens it closes, also when the permission read fails', async () => {
    for (const fake of [fakeTransport(both()), fakeTransport(() => ({ st: 7, msg: '拒绝' }))]) {
        await go([], fake);
        assert.equal(fake.box.closed, fake.box.made);
        assert.equal(fake.box.made, 1);
    }
});

test('video-after-watch-counts: help names the codes, where the window comes from, and what is not asserted', () => {
    const h = counts.help;
    assert.match(h.split('\n')[0], /^dy compass video-after-watch-counts — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /--raw/);
    assert.match(h, /待配置/);
    assert.match(h, /not asserted/);
    assert.match(h, /permission_v2/);
    assert.match(h, /date_info/);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(counts.options, 'execute'), false);
    assert.equal(counts.PICKER, undefined, 'there is no date picker behind these counters: the window is the platform\'s date_info');
});

test('countsWindow: the exported reader takes the permission answer as it is and refuses what the page would not send', () => {
    assert.deepEqual(counts.countsWindow(permissionAnswer()), { dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28' });
    assert.deepEqual(counts.countsWindow(permissionAnswer({ type: 999, begin: '2026-09-01', end: '2026-09-28' })), { dateType: '999', dateTypeName: '自定义', begin: '2026-09-01', end: '2026-09-28' });
    assert.deepEqual(counts.countsWindow(permissionAnswer({ type: 77 })).dateTypeName, null, 'a date type the page does not name keeps its number and no name');
    assert.throws(() => counts.countsWindow({ st: 0 }), /SCHEMA_MISMATCH/);
});
