import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as video from '../src/commands/compass/video-trend.mjs';
import { INDICATOR, PATH, videoTrend } from '../src/commands/compass/video-trend.mjs';
import { pageWindow } from '../src/commands/compass/common.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';

// `compass video-trend` against a stand-in platform. Every number and text is made up; the shapes are the ones the 2026-09-28 page
// capture showed (two series of seven daily points).
const COMMANDS = { compass: { 'video-trend': video } };
// 2026-09-29 10:00 Beijing time: the page's 近7天 window is then 2026-09-22 … 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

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

const DAYS = ['09/22', '09/23', '09/24', '09/25', '09/26', '09/27', '09/28'];
const point = (name, label, y) => (y === undefined ? { index_name: name, x_str: label } : { index_name: name, x_str: label, y });
const answer = (over = {}) => ({
    st: 0, msg: '',
    data: {
        module_data: {
            core_data_0: {
                data_type: 599,
                unify_chart_info: {
                    axis_config: [{ index_name: 'pay_amt', index_display: '测试视频成交', index_tip: '' }, { index_name: 'pay_amt_benchmark', index_display: '测试同行线', index_tip: '' }],
                    axis_data: {
                        pay_amt: DAYS.map((d, i) => point('pay_amt', d, 3000 + i * 111)),
                        pay_amt_benchmark: DAYS.map((d, i) => point('pay_amt_benchmark', d, 9000 + i * 17)),
                    },
                    unit_type: { pay_amt: 3, pay_amt_benchmark: 3 }, chart_type: 1, item_type: 0,
                    ...over,
                },
            },
        },
    },
});
const damage = (fn) => { const a = answer(); fn(a.data.module_data.core_data_0.unify_chart_info, a); return a; };

test('video-trend: the page\'s request (近7天 ending yesterday, pay_amt, range_type 0), one GET', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'video-trend'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).pathname, PATH);
    assert.deepEqual(Object.fromEntries(new URL(req.url).searchParams), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', index_selected: 'pay_amt', range_type: '0',
    });
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
    assert.equal(r.json().index, INDICATOR);
});

test('video-trend: the two lines as themselves — roles, labels, units, points with the window day of each label', async () => {
    const r = await run(['compass', 'video-trend'], fakeTransport(() => answer()));
    const [a, b] = r.json().series;
    assert.deepEqual([a.name, a.role, a.display, a.unit, a.unitCode], ['pay_amt', 'value', '测试视频成交', 'fen', 3]);
    assert.deepEqual([b.name, b.role, b.display, b.unit, b.unitCode], ['pay_amt_benchmark', 'benchmark', '测试同行线', 'fen', 3]);
    assert.equal(a.points.length, 7);
    assert.deepEqual(a.points[0], { date: '2026-09-22', label: '09/22', value: 3000 });
    assert.deepEqual(a.points[6], { date: '2026-09-28', label: '09/28', value: 3666 });
    assert.deepEqual(b.points[3], { date: '2026-09-25', label: '09/25', value: 9051 });
    assert.notDeepEqual(a.points.map((p) => p.value), b.points.map((p) => p.value), 'the fixture\'s two lines differ');
});

test('video-trend: a point without y is null (not 0), a real 0 stays 0, a label outside the window has no date, a peer line may be empty', async () => {
    const a = answer();
    const chart = a.data.module_data.core_data_0.unify_chart_info;
    delete chart.axis_data.pay_amt[2].y;
    chart.axis_data.pay_amt[3].y = 0;
    chart.axis_data.pay_amt[4].x_str = '08/31';
    chart.axis_data.pay_amt_benchmark = [];
    const r = await run(['compass', 'video-trend'], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const s = r.json().series;
    assert.equal(s[0].points[2].value, null);
    assert.equal(s[0].points[3].value, 0);
    assert.deepEqual(s[0].points[4], { date: null, label: '08/31', value: 3444 });
    assert.deepEqual(s[1].points, []);
});

test('video-trend: a chart of another length is SCHEMA_MISMATCH — six or eight days for a seven-day window, an empty requested line, a half peer line', async () => {
    const cases = {
        'the pay_amt line with six points': (c) => { c.axis_data.pay_amt.pop(); },
        'the pay_amt line with eight points': (c) => { c.axis_data.pay_amt.push(point('pay_amt', '09/29', 1)); },
        'the pay_amt line empty': (c) => { c.axis_data.pay_amt = []; },
        'the peer line with three points': (c) => { c.axis_data.pay_amt_benchmark = c.axis_data.pay_amt_benchmark.slice(0, 3); },
        'the pay_amt series missing': (c) => { delete c.axis_data.pay_amt; },
        'axis_data a list': (c) => { c.axis_data = []; },
        'axis_data missing': (c) => { delete c.axis_data; },
        'axis_config missing': (c) => { delete c.axis_config; },
        'a point without x_str': (c) => { delete c.axis_data.pay_amt[0].x_str; },
        'a point y text': (c) => { c.axis_data.pay_amt[0].y = '3000'; },
        'a series that is not a list': (c) => { c.axis_data.pay_amt_benchmark = 'x'; },
        'a unit code that is text': (c) => { c.unit_type.pay_amt = 'price'; },
        'chart missing': (c, a) => { delete a.data.module_data.core_data_0.unify_chart_info; },
        'module missing': (c, a) => { delete a.data.module_data.core_data_0; },
        'module_data missing': (c, a) => { delete a.data.module_data; },
        'data missing': (c, a) => { delete a.data; },
    };
    for (const [name, fn] of Object.entries(cases)) {
        const r = await run(['compass', 'video-trend'], fakeTransport(() => damage(fn)));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('video-trend: the platform\'s own refusal passes through with its code and words; a login answer is 77; --raw keeps the whole (checked) answer', async () => {
    const refused = await run(['compass', 'video-trend'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    const login = await run(['compass', 'video-trend'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const raw = await run(['compass', 'video-trend', '--raw'], fakeTransport(() => answer()));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer());
    assert.equal(raw.json().series, undefined);
    const broken = await run(['compass', 'video-trend', '--raw'], fakeTransport(() => damage((c) => { c.axis_data.pay_amt.pop(); })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('video-trend: no other indicator, window or range is offered — those options are usage errors that send nothing', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--index', 'pay_amt'], ['--date', '2026-09-27'], ['--range-type', '1'], ['--days', '30'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) {
        const r = await run(['compass', 'video-trend', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('video-trend: videoTrend takes the window from the caller; help states the window, the unit and what was not verified', () => {
    const w = pageWindow('last7', '2026-09-29');
    assert.equal(videoTrend(answer(), w).series[0].points[0].date, '2026-09-22');
    const shifted = pageWindow('last7', '2026-10-06');
    assert.equal(videoTrend(answer(), shifted).series[0].points[0].date, null, 'labels of another week do not match the window\'s days');
    const h = video.help;
    assert.match(h.split('\n')[0], /^dy compass video-trend — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /date_type 21, the 7 days ending yesterday/);
    assert.match(h, /fen = 分/);
    assert.match(h, /Not verified/);
});

test('video-trend over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(() => answer());
    const a = await runHttp(['compass', 'video-trend', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(a.code, 0, a.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${PATH}`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', index_selected: 'pay_amt', range_type: '0' });
    assert.equal(a.json().transport.kind, 'http');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttp(['compass', 'video-trend', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
    assert.equal(b.out, '');
});

test('video-trend: a line\'s role comes from its NAME, not from its place in the chart', async () => {
    const a = answer();
    const chart = a.data.module_data.core_data_0.unify_chart_info;
    chart.axis_data = { pay_amt_benchmark: chart.axis_data.pay_amt_benchmark, pay_amt: chart.axis_data.pay_amt };
    const r = await run(['compass', 'video-trend'], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().series.map((s) => [s.name, s.role]), [['pay_amt_benchmark', 'benchmark'], ['pay_amt', 'value']]);
    assert.equal(r.json().series[1].points[0].value, 3000);
});
