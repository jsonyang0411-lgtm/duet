import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../src/commands/compass/card-traffic-core.mjs';
import { INDICATORS, coreOf, sceneCodeOf } from '../src/commands/compass/card-traffic-core.mjs';
import { damaged, fakeTransport, headerOf, query, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 商品卡流量分析 core figures (card-traffic-core): the scene code, then core_data for that scene. Every number is made up; the shapes are the ones the 2026-09-28 captures of
// core_data_scene_code and core_data (9 indicators, 5 graded) showed. The clock is the harness's (2026-09-29 10:00 Beijing): the 近7天 window is 2026-09-22 … 2026-09-28.

const SCENE_PATH = '/compass_api/shop/product_card/shelves_analysis/core_data_scene_code';
const CORE_PATH = '/compass_api/shop/product_card/shelves_analysis/core_data';
const SCENE = 'shop_product_card_core_data_offline_real_free';
const NOW_MS = Date.parse('2026-09-29T10:00:00+08:00');
const UPDATE = Date.parse('2026-09-28T20:30:00Z') / 1000; // 04:30 on the 29th in Beijing: the +8 hours cross midnight
const WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };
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
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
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

test('card-traffic-core over HTTP: the same two requests go through fetch; an empty 200 in either step is SCHEMA_MISMATCH with no retry', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch((c) => (c.url.pathname === SCENE_PATH ? sceneAnswer() : coreAnswer()));
    const a = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [SCENE_PATH, CORE_PATH]);
    assert.deepEqual(Object.fromEntries(new URL(ok.calls[1].url).searchParams), { ...WINDOW, is_activity: 'false', activity_id: '', scene_identity: SCENE });
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry, and the second request is not made');
    const half = fakeFetch((c) => (c.url.pathname === SCENE_PATH ? sceneAnswer() : new Response('', { status: 200 })));
    const c = await runHttpMain(['compass', 'card-traffic-core', '--transport', 'http', '--session-file', file], { fetch: half, extra: { commands: cmds, now: () => NOW_MS } });
    assert.equal(c.code, 1);
    assert.equal(half.calls.length, 2);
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
