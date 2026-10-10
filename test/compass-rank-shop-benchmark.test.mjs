import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/rank-shop-benchmark.mjs';
import { PATH, RANKS, benchmarkOf } from '../src/commands/compass/rank-shop-benchmark.mjs';
import { NOW, damaged, fakeTransport as harnessTransport, headerOf, query, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE, dataCalls, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';
import { pickerCommandTests } from './compass-market-picker-tests.mjs';

// 罗盘 市场 店铺榜 基准名次 (shop_benchmark_list) and the board's category request. Every id, name and rank is made up; the shapes are the ones the 店铺榜 page capture of
// 2026-09-28 showed (rank_map at the top level of the answer, three rank cells). Harness clock 2026-09-29 10:00 Beijing: 近7天 = 09-22 … 09-28.

const cmds = { compass: { 'rank-shop-benchmark': mod } };
const go = (argv, fake) => run(['compass', 'rank-shop-benchmark', ...argv], fake, cmds);
// `rank-shop-benchmark` reads its page's date picker first (src/commands/compass/picker-window.mjs): every fake here answers that read itself (the usual configuration, whose last day with data is
// yesterday of NOW; `picker` takes another one: { config, status }). The configuration's request does not reach fake.sent, which keeps the command's own requests; fake.order lists every request.
const fakeTransport = (handler, picker = true) => harnessTransport(handler, { picker });
const CATE_PATH = '/compass_api/config_center/category/cate_list';
const SECOND = '20000002';
const cateAnswer = () => ({
    st: 0, msg: '',
    data: {
        cate_id: SECOND, cate_name: '测试二级', industry_id: '7', industry_name: '测试行业',
        cate_list: [{ cate_id: '7', cate_name: '测试行业', children: [{ cate_id: '10000001', cate_name: '测试一级', children: [{ cate_id: SECOND, cate_name: '测试二级' }] }] }],
    },
});
const answer = () => ({
    msg: '', st: 0,
    rank_map: {
        good_rank: { cell_type: 1, value: { unit: 5, value: 15 } },
        medium_rank: { cell_type: 1, value: { unit: 5, value: 120 } },
        self_rank: { cell_type: 1, value: { unit: 5, value: 48 } },
    },
});
const platform = (over = {}) => (req) => {
    const p = new URL(req.url).pathname;
    return p === CATE_PATH ? (over.cate ?? cateAnswer()) : p === PATH ? (over.bench ?? answer()) : { st: 999, msg: `unexpected ${p}` };
};

test('rank-shop-benchmark: the board\'s category, then the benchmark request with the board\'s load values in the captured key order, both with the two app headers', async () => {
    const fake = fakeTransport(platform());
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [CATE_PATH, PATH]);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.entries()], [['level', '4'], ['scene', '6'], ['default_cate_to_level', '2']]);
    assert.deepEqual([...new URL(fake.sent[1].url).searchParams.entries()], [
        ['begin_date', '2026/09/22 00:00:00'], ['end_date', '2026/09/28 00:00:00'], ['date_type', '21'], ['activity_id', ''], ['rank_type', '0'], ['brand_type', '0'],
        ['content_type', '0'], ['industry_id', '7'], ['category_id', SECOND],
    ]);
    for (const q of fake.sent) {
        assert.deepEqual(q.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'exactly the two headers the captured requests carry');
        assert.equal(headerOf(q, 'agw-js-conv'), 'str');
        assert.equal(q.method, 'GET');
        assert.equal(q.body, null);
    }
    const j = r.json();
    assert.deepEqual(j.category, { industryId: '7', categoryId: SECOND, source: 'default (cate_list scene 6)', industryName: '测试行业', categoryName: '测试二级' });
    assert.deepEqual([j.dateType, j.dateTypeName, j.window], ['21', '近7天', { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }], 'the window the picker gave');
    assert.deepEqual(j.ranks, {
        self: { rank: 48, unit: 'count', unitCode: 5, view: '本店前后10名' },
        good: { rank: 15, unit: 'count', unitCode: 5, view: '行业标杆前后10名' },
        medium: { rank: 120, unit: 'count', unitCode: 5, view: '行业基准前后10名' },
    });
    assert.deepEqual([fake.box.made, fake.box.closed], [1, 1]);
});

test('rank-shop-benchmark: a given category skips the category request (one id, as this board sends it); options are checked before any transport', async () => {
    const fake = fakeTransport(platform());
    const r = await go(['--industry-id', '9', '--category-id', '1234567891'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual([query(fake.sent[0]).industry_id, query(fake.sent[0]).category_id], ['9', '1234567891']);
    assert.equal(r.json().category.source, 'given');
    const none = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--industry-id', '9'], ['--category-id', '1'], ['--industry-id', '9', '--category-id', '1,2'], ['--industry-id', 'x', '--category-id', '1'],
        ['--rank-type', '1'], ['--date', '2026-09-27'], ['--transport', 'browser'], ['extra']]) {
        assert.equal((await go(argv, none)).code, 2, argv.join(' '));
    }
    assert.deepEqual([none.sent.length, none.box.made], [0, 0]);
});

test('rank-shop-benchmark: a rank with unit 6 or no value is null (not on the board), never 0', async () => {
    const a = answer();
    a.rank_map.self_rank.value = { unit: 6, value: 0 };
    a.rank_map.medium_rank.value = { unit: 5 };
    const r = await go(['--industry-id', '9', '--category-id', '1'], fakeTransport(platform({ bench: a })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().ranks.self.rank, r.json().ranks.self.unitCode, r.json().ranks.medium.rank], [null, 6, null]);
    assert.equal(benchmarkOf(answer()).good.rank, 15);
    assert.deepEqual(RANKS.map(([k]) => k), ['self_rank', 'good_rank', 'medium_rank']);
});

test('rank-shop-benchmark: a changed answer is SCHEMA_MISMATCH (exit 1, nothing printed), never "no rank"', async () => {
    const cases = {
        'rank_map missing': (a) => { delete a.rank_map; },
        'rank_map a list': (a) => { a.rank_map = []; },
        'self_rank missing': (a) => { delete a.rank_map.self_rank; },
        'good_rank missing': (a) => { delete a.rank_map.good_rank; },
        'medium_rank without its value cell': (a) => { delete a.rank_map.medium_rank.value; },
        'a rank cell without a unit': (a) => { delete a.rank_map.good_rank.value.unit; },
        'a rank as text': (a) => { a.rank_map.good_rank.value.value = '15'; },
        'a rank of 0': (a) => { a.rank_map.good_rank.value.value = 0; },
        'a fractional rank': (a) => { a.rank_map.good_rank.value.value = 1.5; },
    };
    for (const [what, fn] of Object.entries(cases)) {
        const fake = fakeTransport(platform({ bench: damaged(answer(), fn) }));
        const r = await go([], fake);
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', what);
        assert.equal(fake.sent.length, 2, what);
    }
    const badCate = fakeTransport(platform({ cate: damaged(cateAnswer(), (a) => { a.data.cate_id = '10000001'; }) }));
    const c = await go([], badCate);
    assert.equal(c.code, 1);
    assert.match(c.err, /SCHEMA_MISMATCH/);
    assert.equal(badCate.sent.length, 1, 'the benchmark is not asked without a category');
});

test('rank-shop-benchmark: the platform\'s refusal and a login answer pass through; --raw keeps the answer (still checked); over HTTP the same two requests go through fetch', async () => {
    const refused = await go([], fakeTransport(platform({ bench: { st: 100704, msg: '测试：服务器错误' } })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704/);
    const login = await go([], fakeTransport(platform({ cate: { st: 10008, msg: '账号未登录' } })));
    assert.equal(login.code, 77);
    const raw = await go(['--raw'], fakeTransport(platform()));
    assert.deepEqual(raw.json().response, answer());
    assert.equal(raw.json().ranks, undefined);
    const broken = await go(['--raw'], fakeTransport(platform({ bench: damaged(answer(), (a) => { delete a.rank_map; }) })));
    assert.equal(broken.code, 1);
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withPickerFetch((c) => platform()({ url: c.url.href })));
    const h = await runHttpMain(['compass', 'rank-shop-benchmark', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds, now: NOW } });
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE, CATE_PATH, PATH], 'the date configuration first, then the board\'s category, then the benchmark');
    assert.deepEqual([...new URL(ok.calls[0].url).searchParams], [['data_type', 'market_shop_rank_abnormal_gmv'], ['path', '/shop/chance/rank-shop']]);
    assert.equal(h.json().transport.platformRequests, 3, 'the configuration read is one request more');
    const empty = fakeFetch(withPickerFetch((c) => (c.url.pathname === PATH ? new Response('', { status: 200 }) : cateAnswer())));
    const e = await runHttpMain(['compass', 'rank-shop-benchmark', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: cmds, now: NOW } });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*not JSON/);
    assert.equal(dataCalls(empty).length, 2, 'no retry');
});

test('rank-shop-benchmark: help is a read command\'s — the requests, the page\'s names for the three views, and what was not verified', () => {
    const h = mod.help;
    assert.match(h.split('\n')[0], /^dy compass rank-shop-benchmark — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /shop_benchmark_list/);
    assert.match(h, /行业标杆前后10名/);
    assert.match(h, /Not verified: .*HTTP form/);
    assert.equal(Object.hasOwn(mod.options, 'execute'), false);
});

// --- compass rank-shop-benchmark reads its page's date picker first --------------------------------------------------------
// The 店铺榜 page (/shop/chance/rank-shop) asks GET data_range_v2 with data_type market_shop_rank_abnormal_gmv and path /shop/chance/rank-shop once on load (capture rank-shop.json, 2026-09-28: record 79),
// then cate_list (98), shop_benchmark_list (99) and shop_rank (101). It has this one picker only. The page code agrees: the 总榜 tab's picker is built with bizType "market_shop_rank_abnormal_gmv" (the default of
// the picker component; the 搜索榜 tab has market_shop_rank_search_abnormal_gmv), its dateValue goes into the page's store, and the benchmark request is built from that dateValue (shop_market/static/js/
// shop_rank_shop.17d5d2f6.js @155742, @192405). At 02:38 on 2026-10-10 `dy compass rank-shop-benchmark` answered [PLATFORM_ERROR] st 100008 「日期校验失败」.

const BENCH_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/mall/market/shop_benchmark_list?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&rank_type=0&brand_type=0&content_type=0&industry_id=9&category_id=2000000022';

pickerCommandTests({
    name: 'compass rank-shop-benchmark', run: (argv, fake) => run(argv, fake, cmds), fakeOf: (handler, config) => harnessTransport(handler, { picker: config }),
    argv: ['compass', 'rank-shop-benchmark', '--industry-id', '9', '--category-id', '2000000022'], ok: platform(),
    picker: { biz: 'market_shop_rank_abnormal_gmv', path: '/shop/chance/rank-shop' }, mod, label: '罗盘店铺榜基准名次', windowName: '近7天',
    dataPaths: [PATH], before: { url: BENCH_URL_BEFORE, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] }, result: 'market', otherShape: answer(),
});

test('rank-shop-benchmark: the date configuration comes before the default-category lookup, and both before the benchmark request; the configuration carries Agw-Js-Conv alone while the data requests carry both app headers', async () => {
    const fake = fakeTransport(platform(), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, CATE_PATH, PATH]);
    assert.deepEqual(fake.order[0].headers, [['Agw-Js-Conv', 'str']]);
    for (const q of fake.sent) assert.deepEqual(q.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.deepEqual([query(fake.sent[0]).level, query(fake.sent[0]).scene], ['4', '6']);
    assert.deepEqual([query(fake.sent[1]).begin_date, query(fake.sent[1]).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1);
    // a configuration that cannot be read ends the run before the category is looked up
    const refused = fakeTransport(() => { throw new Error('must not send'); }, { config: { st: 7, msg: '测试拒绝' } });
    const f = await go([], refused);
    assert.equal(f.code, 1);
    assert.match(f.err, /\[PLATFORM_ERROR\] 罗盘店铺榜基准名次 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
    assert.deepEqual(pathsOf(refused.order), [RANGE]);
});
