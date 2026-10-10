import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../src/commands/compass/card-traffic-core.mjs';
import { INDICATORS, coreOf, sceneCodeOf } from '../src/commands/compass/card-traffic-core.mjs';
import { damaged, fakeTransport as baseFakeTransport, headerOf, query, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, LATEST_YESTERDAY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';

// 罗盘 商品卡流量分析 core figures (card-traffic-core): the scene code, then core_data for that scene. Every number is made up; the shapes are the ones the 2026-09-28 captures of
// core_data_scene_code and core_data (9 indicators, 5 graded) showed. The clock is the harness's (2026-09-29 10:00 Beijing): the 近7天 window is 2026-09-22 … 2026-09-28.

const SCENE_PATH = '/compass_api/shop/product_card/shelves_analysis/core_data_scene_code';
const CORE_PATH = '/compass_api/shop/product_card/shelves_analysis/core_data';
const SCENE = 'shop_product_card_core_data_offline_real_free';
const NOW_MS = Date.parse('2026-09-29T10:00:00+08:00');
const UPDATE = Date.parse('2026-09-28T20:30:00Z') / 1000; // 04:30 on the 29th in Beijing: the +8 hours cross midnight
const WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };
// The command reads its page's date picker first (picker-window.mjs): the stand-in answers the configuration (compass-picker-fixtures.mjs; the last day with data is yesterday of the harness's clock unless a
// test says otherwise), `fake.sent` keeps the command's own two requests and `fake.order` lists every request.
const fakeTransport = (handler, picker = true) => baseFakeTransport(handler, { picker });
const cmds = { compass: { 'card-traffic-core': core } };
const go = (argv, fake) => run(['compass', 'card-traffic-core', ...argv], fake, cmds);
const GRADED = new Set([0, 1, 5, 6, 8]);
const TAGS = ['较差', '一般', '良好'];

const fig = (unit, value) => ({ unit, value });
const row = (i) => {
    const [name, word] = INDICATORS[i];
    const base = word === 'ratio' ? 0.1 + i / 100 : 100 + i * 17;
    const r = {
        index: { change_value: fig('ratio', 0.01 * (i + 1)), index_display: `测试指标${i}`, index_name: name, index_tip: i % 2 === 0 ? `测试提示${i}` : '', index_uuid: 900 + i, total_value: {}, value: fig(word, base) },
        ratio: {},
    };
    if (GRADED.has(i)) {
        r.ahead = fig('ratio', 0.3 + i / 100);
        r.benchmark = { change_value: {}, index_display: '', index_name: `测试水位${i}`, index_tip: '', total_value: {}, value: fig(word, base * 1.5) };
        r.category_period_ratio = fig('ratio', 0.02 * (i + 1));
        r.tag = TAGS[i % 3];
    }
    return r;
};
const sceneAnswer = (code = SCENE) => ({ st: 0, msg: '', data: { scene_code: code } });
const coreAnswer = () => ({ st: 0, msg: '', data: { index_head: INDICATORS.map((_, i) => row(i)), update_time: UPDATE } });
const both = (req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : coreAnswer());
const head = (a, i) => a.data.index_head[i];

test('card-traffic-core: the page\'s two requests in the page\'s order — the scene code with NO query, then core_data with the window and that scene — both with the two app headers', async () => {
    const fake = fakeTransport(both);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    const [a, b] = fake.sent;
    assert.equal(new URL(a.url).pathname, SCENE_PATH);
    assert.equal(a.method, 'GET');
    assert.equal(a.body, null);
    assert.deepEqual(query(a), {});
    assert.equal(new URL(b.url).pathname, CORE_PATH);
    assert.equal(b.method, 'GET');
    assert.equal(b.body, null);
    assert.deepEqual(query(b), { ...WINDOW, is_activity: 'false', activity_id: '', scene_identity: SCENE });
    for (const req of fake.sent) {
        assert.equal(headerOf(req, 'x-e2e-platform'), 'compass');
        assert.equal(headerOf(req, 'agw-js-conv'), 'str');
    }
    assert.equal(r.json().scene, SCENE);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    // the scene the platform names is what core_data is asked with, whatever it is
    const other = fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer('another_scene_v2') : coreAnswer()));
    await go([], other);
    assert.equal(query(other.sent[1]).scene_identity, 'another_scene_v2');
});

test('card-traffic-core: the projection — units per indicator, the change against the previous period, the platform\'s grade on the five graded indicators and none on the others', async () => {
    const r = await go([], fakeTransport(both));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.updateTimestamp, UPDATE);
    assert.equal(j.updatedAt, '2026-09-29 04:30:00', 'Beijing time of the platform\'s epoch seconds');
    assert.deepEqual(j.indicators.map((x) => x.indicator), INDICATORS.map(([n]) => n), 'the page\'s order');
    assert.deepEqual(j.indicators[0], {
        indicator: 'product_click_ucnt', label: '测试指标0', definition: '测试提示0', unit: 'count', unitCode: 'number', value: 100, changeRatio: 0.01,
        grade: { tag: '较差', ahead: 0.3, benchmark: { name: '测试水位0', unit: 'count', unitCode: 'number', value: 150 }, categoryChangeRatio: 0.02 },
    });
    assert.deepEqual(j.indicators[2], { indicator: 'gmv_per_user', label: '测试指标2', definition: '测试提示2', unit: 'fen', unitCode: 'price', value: 134, changeRatio: 0.03, grade: null });
    assert.deepEqual(j.indicators[3].unit, 'ratio');
    assert.equal(j.indicators[1].definition, null, 'an empty hover text is null');
    assert.deepEqual(j.indicators.map((x) => x.grade !== null), [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => GRADED.has(i)));
    assert.deepEqual(j.indicators[5].grade.benchmark, { name: '测试水位5', unit: 'fen', unitCode: 'price', value: (100 + 5 * 17) * 1.5 });
    const values = j.indicators.map((x) => x.value);
    assert.equal(new Set(values).size, values.length, 'every indicator of the fixture has its own value');
});

test('card-traffic-core: an empty text of the platform is null, never an empty string; a graded field that is present (even null) counts as present', async () => {
    const a = coreAnswer();
    head(a, 0).tag = '';
    head(a, 0).benchmark.index_name = '';
    head(a, 2).index.index_display = '';
    head(a, 2).index.index_tip = '';
    const r = await go([], fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : a)));
    assert.equal(r.code, 0, r.err);
    const x = r.json().indicators;
    assert.equal(x[0].grade.tag, null);
    assert.equal(x[0].grade.benchmark.name, null);
    assert.equal(x[2].label, null);
    assert.equal(x[2].definition, null);
    assert.equal(x[0].grade.ahead, 0.3, 'the rest of the grade is untouched');
    // present but null: a changed field, named as such — not "some of the four are absent"
    const nul = await go([], fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : damaged(coreAnswer(), (y) => { head(y, 0).ahead = null; }))));
    assert.equal(nul.code, 1);
    assert.match(nul.err, /SCHEMA_MISMATCH.*ahead is missing or not an object/);
});

test('card-traffic-core: a row with only some of the four graded fields, or no object at all, is named as that', async () => {
    const ask = (fn) => go([], fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : damaged(coreAnswer(), fn))));
    const tagOnly = await ask((y) => { head(y, 2).tag = '良好'; });
    assert.equal(tagOnly.code, 1);
    assert.match(tagOnly.err, /SCHEMA_MISMATCH.*only tag of the four graded fields/);
    const three = await ask((y) => { delete head(y, 0).category_period_ratio; });
    assert.match(three.err, /SCHEMA_MISMATCH.*only ahead, benchmark, tag of the four graded fields/);
    const notObject = await ask((y) => { y.data.index_head[2] = null; });
    assert.match(notObject.err, /SCHEMA_MISMATCH.*row 2 of "index_head" is not an object/);
    const other = await ask((y) => { head(y, 4).index.index_name = 'pay_amt'; });
    assert.match(other.err, /SCHEMA_MISMATCH.*row 4 is "pay_amt", not product_old_cus_click_ucnt_ratio in the page's order/);
});

test('card-traffic-core: a changed core_data answer is SCHEMA_MISMATCH (exit 1, nothing printed), never "no data"', async () => {
    const good = coreAnswer();
    const cases = {
        'data missing': (a) => { delete a.data; }, 'data a list': (a) => { a.data = []; }, 'index_head missing': (a) => { delete a.data.index_head; }, 'index_head an object': (a) => { a.data.index_head = {}; },
        'index_head with 8 rows': (a) => { a.data.index_head.pop(); }, 'index_head with 10 rows': (a) => { a.data.index_head.push(a.data.index_head[0]); }, 'a row that is null': (a) => { a.data.index_head[2] = null; },
        'rows in another order': (a) => { a.data.index_head.reverse(); }, 'update_time missing': (a) => { delete a.data.update_time; }, 'update_time text': (a) => { a.data.update_time = '1790000000'; }, 'update_time zero': (a) => { a.data.update_time = 0; },
        'a row without index': (a) => { delete head(a, 2).index; }, 'index_name another': (a) => { head(a, 2).index.index_name = 'other'; }, 'index_display missing': (a) => { delete head(a, 2).index.index_display; },
        'index_tip missing': (a) => { delete head(a, 2).index.index_tip; }, 'index_uuid missing': (a) => { delete head(a, 2).index.index_uuid; }, 'index_uuid text': (a) => { head(a, 2).index.index_uuid = '902'; },
        'value missing': (a) => { delete head(a, 2).index.value; }, 'value in another unit': (a) => { head(a, 2).index.value.unit = 'number'; }, 'value a number unit': (a) => { head(a, 2).index.value.unit = 3; },
        'value as text': (a) => { head(a, 2).index.value.value = '134'; }, 'value missing its number': (a) => { delete head(a, 2).index.value.value; },
        'change_value missing': (a) => { delete head(a, 2).index.change_value; }, 'change_value in another unit': (a) => { head(a, 2).index.change_value.unit = 'price'; }, 'change_value as text': (a) => { head(a, 2).index.change_value.value = '0.1'; },
        'graded: ahead missing': (a) => { delete head(a, 0).ahead; }, 'graded: benchmark missing': (a) => { delete head(a, 0).benchmark; }, 'graded: category_period_ratio missing': (a) => { delete head(a, 0).category_period_ratio; },
        'graded: tag missing': (a) => { delete head(a, 0).tag; }, 'an ungraded row with only a tag': (a) => { head(a, 2).tag = '良好'; }, 'an ungraded row with only ahead': (a) => { head(a, 2).ahead = fig('ratio', 0.5); },
        'ahead in another unit': (a) => { head(a, 0).ahead.unit = 'price'; }, 'ahead as text': (a) => { head(a, 0).ahead.value = '0.3'; }, 'tag a number': (a) => { head(a, 0).tag = 3; },
        'benchmark without its value': (a) => { delete head(a, 0).benchmark.value; }, 'benchmark in another unit': (a) => { head(a, 0).benchmark.value.unit = 'ratio'; }, 'benchmark without a level name': (a) => { delete head(a, 0).benchmark.index_name; },
        'category_period_ratio in another unit': (a) => { head(a, 0).category_period_ratio.unit = 'number'; }, 'category_period_ratio as text': (a) => { head(a, 0).category_period_ratio.value = '0.1'; },
    };
    for (const [what, fn] of Object.entries(cases)) {
        const r = await go([], fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : damaged(good, fn))));
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
    }
});

test('card-traffic-core: a scene answer that is not a scene stops the run after the FIRST request — the figures are never asked for without a scene', async () => {
    const cases = {
        'data missing': { st: 0, msg: '' }, 'data a list': { st: 0, msg: '', data: [] }, 'scene_code missing': { st: 0, msg: '', data: {} }, 'scene_code empty': sceneAnswer(''), 'scene_code a number': { st: 0, msg: '', data: { scene_code: 5 } },
        'scene_code upper-case': sceneAnswer('Shop_Scene'), 'scene_code with a space': sceneAnswer('shop scene'), 'scene_code too short': sceneAnswer('ab'), 'scene_code with a query in it': sceneAnswer('a_b&scene=x'),
    };
    for (const [what, a] of Object.entries(cases)) {
        const fake = fakeTransport(() => a);
        const r = await go([], fake);
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(fake.sent.length, 1, `${what}: core_data is not asked for`);
        assert.equal(r.out, '');
    }
    assert.equal(sceneCodeOf(sceneAnswer()), SCENE);
    assert.throws(() => sceneCodeOf(sceneAnswer('')), /SCHEMA_MISMATCH/);
});

test('card-traffic-core: the platform\'s own refusal in either step passes through with its code and words (and stops there); a login answer is 77; --raw keeps both answers', async () => {
    const first = fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' }));
    const a = await go([], first);
    assert.equal(a.code, 1);
    assert.match(a.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
    assert.equal(first.sent.length, 1);
    const second = fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : { st: 100704, msg: '测试：服务器错误' }));
    const b = await go([], second);
    assert.equal(b.code, 1);
    assert.match(b.err, /PLATFORM_ERROR.*st 100704/);
    assert.equal(second.sent.length, 2);
    const login = await go([], fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : { st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    const raw = await go(['--raw'], fakeTransport(both));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, { scene: sceneAnswer(), core: coreAnswer() });
    assert.equal(raw.json().scene, SCENE);
    const broken = await go(['--raw'], fakeTransport((req) => (new URL(req.url).pathname === SCENE_PATH ? sceneAnswer() : damaged(coreAnswer(), (x) => { delete x.data.index_head; }))));
    assert.equal(broken.code, 1, 'the answer is still checked with --raw');
});

test('card-traffic-core: every run closes what it opens (two requests, one transport); usage errors send nothing and open no transport', async () => {
    const fake = fakeTransport(both);
    await go([], fake);
    assert.deepEqual([fake.box.made, fake.box.closed], [1, 1]);
    const f = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--date', '2026-09-27'], ['--scene', SCENE], ['--window', '7'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) assert.equal((await go(argv, f)).code, 2, argv.join(' '));
    assert.equal(f.sent.length, 0);
    assert.equal(f.box.made, 0);
});

test('card-traffic-core over HTTP: the configuration, then the same two requests go through fetch; an empty 200 in either step is SCHEMA_MISMATCH with no retry', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withPickerFetch((c) => (c.url.pathname === SCENE_PATH ? sceneAnswer() : coreAnswer())));
    const a = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE, SCENE_PATH, CORE_PATH]);
    assert.deepEqual([...new URL(ok.calls[0].url).searchParams], [['data_type', 'shop_traffic_analysis'], ['path', '/shop/traffic-analysis']]);
    assert.equal(Object.fromEntries(Object.entries(ok.calls[0].headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.deepEqual(Object.fromEntries(new URL(ok.calls[2].url).searchParams), { ...WINDOW, is_activity: 'false', activity_id: '', scene_identity: SCENE });
    assert.equal(a.json().transport.platformRequests, 3, 'the configuration read is one request more than the scene and the figures');
    const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const b = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(empty).length, 1, 'no retry, and the second request is not made');
    const half = fakeFetch(withPickerFetch((c) => (c.url.pathname === SCENE_PATH ? sceneAnswer() : new Response('', { status: 200 }))));
    const c = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: half, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(c.code, 1);
    assert.equal(dataCalls(half).length, 2);
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: wall, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'a wall on the configuration: not even the scene is asked, nothing is retried');
});

test('card-traffic-core: help is a read command\'s — it names both requests, the window, the grade fields and what was not verified', () => {
    const h = core.help;
    assert.match(h.split('\n')[0], /^dy compass card-traffic-core — .* \(read only\)$/);
    assert.match(h, /core_data_scene_code/);
    assert.match(h, /近7天/);
    assert.match(h, /grade/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(core.options, 'execute'), false);
    assert.equal(core.INDICATORS.length, 9);
    assert.deepEqual(coreOf(coreAnswer()).indicators.length, 9);
});

// ---- the command reads its page's date picker first ---------------------------------------------------------------------------------------
// The 商品卡流量分析 page (/shop/traffic-analysis) asks GET data_range_v2 for three pickers when it loads - shop_product_list, shop_traffic_analysis and shop_traffic_analysis_portrait, all with that path (capture
// card-traffic.json, records 82, 84, 85; the scene code at 80, core_data at 91 and enter_source_v2 at 92). The page's code says which one the flow tab's requests follow: shop_traffic_analysis (shop_traffic_analysis.283f2b3c.js
// @114765) is the flow tab's picker, whose onChange writes the store's `date` (@3400, @116163) that core_data is asked with (`{...date, scene_identity}`, @12129); shop_traffic_analysis_portrait (@114822) is the 人群画像
// tab's and shop_product_list (@46848) the source-detail drawer's. At 02:38 on 2026-10-10 this command, which sent a window ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」.

const CORE_PICKER = { biz: 'shop_traffic_analysis', path: '/shop/traffic-analysis' };
/** The core_data request this command sent before it read the configuration, with the test clock (captured from the parent commit): the usual case must still send exactly this. */
const CORE_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/product_card/shelves_analysis/core_data?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&is_activity=false&activity_id=&scene_identity=shop_product_card_core_data_offline_real_free';

test('card-traffic-core: the first request is the page\'s date configuration (shop_traffic_analysis, /shop/traffic-analysis); the scene code is asked second and core_data third, with the dates the configuration gives - a last day with data two days before today, and the request does not carry yesterday', async () => {
    const fake = fakeTransport(both, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, SCENE_PATH, CORE_PATH], 'the configuration alone first, then the scene code, then the figures');
    assertConfigRequest(fake.order[0], CORE_PICKER);
    assert.deepEqual(core.PICKER, CORE_PICKER);
    assert.deepEqual(fake.sent.map((x) => new URL(x.url).pathname), [SCENE_PATH, CORE_PATH], 'the configuration is answered by the stand-in and is not in `sent`');
    assert.deepEqual(query(fake.sent[1]), { begin_date: '2026/09/21 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '21', is_activity: 'false', activity_id: '', scene_identity: SCENE });
    assert.doesNotMatch(fake.sent[1].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘商品卡核心指标: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
    // the scene code request carries no window and is the same as before
    assert.equal(fake.sent[0].url, 'https://compass.jinritemai.com' + SCENE_PATH);
});

test('card-traffic-core: with a last day with data of yesterday both requests are byte-for-byte the ones sent before the configuration was read (the app\'s two headers included), and the run is silent', async () => {
    const fake = fakeTransport(both);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, SCENE_PATH, CORE_PATH]);
    assert.equal(fake.sent[0].url, 'https://compass.jinritemai.com' + SCENE_PATH);
    assert.equal(fake.sent[1].url, CORE_URL_BEFORE);
    for (const req of fake.sent) {
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.deepEqual(req.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    }
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(r.err, '');
    const bare = fakeTransport(both, { config: pickerConfig({ without: [21] }) });
    const b = await go([], bare);
    assert.equal(bare.sent[1].url, CORE_URL_BEFORE, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('card-traffic-core: a configuration that cannot be read ends the run with its own error before the scene code and the figures are asked - nothing falls back to yesterday, nothing is sent twice', async () => {
    for (const [what, c] of Object.entries(configFailures('罗盘商品卡核心指标', { otherShape: coreAnswer() }))) {
        const fake = fakeTransport(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
        const r = await go([], fake);
        assert.equal(r.code, c.code, `${what}: ${r.err}`);
        assert.match(r.err, c.error, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it, not even the scene code`);
        assert.equal(fake.sent.length, 0, what);
        assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
    }
});

test('card-traffic-core: --raw changes nothing about the window; the configuration is read once and the note is one', async () => {
    const fake = fakeTransport(both, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go(['--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, SCENE_PATH, CORE_PATH]);
    assert.equal(r.json().window.endsYesterday, false);
    assert.deepEqual(r.json().response, { scene: sceneAnswer(), core: coreAnswer() });
    assert.equal(r.err.split('\n').filter(Boolean).length, 1);
    // a scene answer that is not a scene still stops the run after the scene request: the configuration, the scene, nothing more
    const noScene = fakeTransport(() => ({ st: 0, msg: '', data: {} }), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const n = await go([], noScene);
    assert.equal(n.code, 1);
    assert.deepEqual(pathsOf(noScene.order), [RANGE, SCENE_PATH]);
});

test('card-traffic-core: the note is on stderr BEFORE the scene code is asked (the first data request) and before core_data - not after core_data, not when the transport closes - and it stays the only note when either request is refused', async () => {
    const notes = (text) => text.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length;
    const atScene = [];
    const first = fakeTransport(() => { atScene.push(first.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const a = await go([], first);
    assert.equal(a.code, 1, a.err);
    assert.match(a.err, /\[PLATFORM_ERROR\] 罗盘商品卡核心指标 scene: st 100704 — 测试：服务器错误/);
    assert.equal(atScene.length, 1, 'the scene code, the first data request, ends the run');
    assert.equal(notes(atScene[0]), 1, `the note was already written when the scene code was asked: ${JSON.stringify(atScene[0])}`);
    assert.equal(notes(a.err), 1, 'and it is the only one');
    assert.ok(a.err.indexOf('[WINDOW_NOT_YESTERDAY]') < a.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
    assert.equal(a.out, '');
    const atCore = [];
    const second = fakeTransport((req) => {
        if (new URL(req.url).pathname === SCENE_PATH) return sceneAnswer();
        atCore.push(second.stderrNow());
        return { st: 100704, msg: '测试：服务器错误' };
    }, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const b = await go([], second);
    assert.equal(b.code, 1, b.err);
    assert.match(b.err, /\[PLATFORM_ERROR\] 罗盘商品卡核心指标: st 100704 — 测试：服务器错误/);
    assert.equal(atCore.length, 1, 'core_data ends the run');
    assert.equal(notes(atCore[0]), 1, `the note was already written when core_data was asked: ${JSON.stringify(atCore[0])}`);
    assert.equal(notes(b.err), 1, 'and it is the only one');
    assert.ok(b.err.indexOf('[WINDOW_NOT_YESTERDAY]') < b.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
    assert.equal(b.out, '');
});

test('card-traffic-core: help says where the window comes from - the picker, the live refusal, the note, a configuration that cannot be read - and what was not seen', () => {
    const h = core.help;
    assert.match(h, /data_type\s+shop_traffic_analysis,\s+path\s+\/shop\/traffic-analysis/, 'the picker\'s data_type and path');
    assert.match(h, /data_range_map|min_date/);
    assert.match(h, /found\s+live\s+at\s+02:38\s+on\s+2026-10-10/i);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /latestDate/);
    assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
    assert.match(h, /compass date-windows --biz shop_traffic_analysis --path \/shop\/traffic-analysis/);
    assert.match(h, /Not verified: .*other\s+days\s+than\s+those\s+runs/s);
});
