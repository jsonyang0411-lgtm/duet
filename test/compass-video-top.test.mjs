import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as videoTop from '../src/commands/compass/video-top.mjs';
import { damaged, fakeTransport, headerOf, listMatrix, query, run, tableAnswer, tableHolders } from './compass-analysis-harness.mjs';
import { LATEST_EARLY, RANGE, assertConfigRequest, pathsOf, pickerConfig } from './compass-picker-fixtures.mjs';

// 罗盘 短视频概览榜 (video-top): the top of the industry's 带货视频榜 as the 短视频 overview page asks for it. Every id, name and number is made up; the shapes are the ones the
// 2026-09-28 capture of top_videos (3 of 200 rows) and of the level 4 category tree showed. The clock is the harness's (2026-09-29 10:00 Beijing).

// The command reads the 概览 page's date picker first (video_rebuild, /shop/video/overview: video-overview.json record 84, the category lookup at 128, the board at 138): the matrix and every run
// below answer that configuration (fakeTransport's { picker: true }); it does not reach `fake.sent`, which keeps the command's own requests (the category lookup, the board).
const OVERVIEW_PICKER = { biz: 'video_rebuild', path: '/shop/video/overview' };
const COMMANDS = { compass: { 'video-top': videoTop } };
const PATH = '/compass_api/shop/video/overview/top_videos';
const CATE_PATH = '/compass_api/config_center/category/cate_list';
const INDUSTRY = '9';
const FIRST = '2000000011';
const SECOND = '2000000021';
const GIVEN = ['--industry-id', INDUSTRY, '--category-id', `${FIRST},${SECOND}`];
const id19 = (base, i) => String(BigInt(base) + BigInt(i));
const metricRange = (unit, lo, hi) => ({ cell_type: 2, index_values: { extra_value: { lower: { unit, value: lo }, upper: { unit, value: hi } } } });

function row(i, { mine = false, isNew = false } = {}) {
    const k = i + 1;
    return {
        cell_info: {
            rank: { cell_type: 2, index_values: isNew
                ? { extra_value: { new_in_rank: { unit: 1, value_str: '新上榜' } }, last_period_change: { unit: 6 }, last_value: { unit: 6 }, value: { unit: 5, value: k } }
                : { last_period_change: { unit: 5, value: 2 }, last_value: { unit: 5, value: k + 2 }, value: { unit: 5, value: k } } },
            index: { cell_type: 2, index_values: { value: { unit: 5, value: 100 + k } } },
            is_my_rank: { cell_type: 2, index_values: { value: { unit: 5, value: mine ? 1 : 0 } } },
            is_viewable: { cell_type: 1, value: { unit: 5, value: mine ? 0 : 1 } },
            not_viewable_reason: mine ? { cell_type: 1, value: { unit: 1, value_str: '测试不可见原因' } } : { cell_type: 1, value: { unit: 1 } },
            shop_id: { cell_type: 1, value: { unit: 5, value: 71000000 + k } },
            video: { cell_type: 52, video: {
                author: { author_id: `8100000000000${k}`, cover_url: 'https://example.invalid/a.png', fans_cnt: 5000 + k * 7, nick_name: `测试作者${k}`, qr_code: 'https://example.invalid/q.png', short_id: `sid${k}` },
                duration: 20.25 + k, is_ecom: k % 2 === 1, play_url: 'https://example.invalid/v.mp4', publish_time: 1790000000 + k * 1000, video_cover: 'https://example.invalid/c.png',
                video_id: id19('5000000000000000001', i), video_status: 1, video_title: `测试视频${k}`,
            } },
            watch_cnt: metricRange(5, 1000 * k, 2000 * k),
            pay_amt: metricRange(3, 50000 * k, 90000 * k),
        },
    };
}
const answer = (rows, total = rows.length, page = 1) => tableAnswer('video_bring_goods_rank', rows, { total, page, pageSize: 3, dataType: 600 });
const edit = (fn) => (a) => fn(a.data.module_data.video_bring_goods_rank.compass_general_table_value.data[0]);

listMatrix({
    command: 'video-top', argv: GIVEN, mod: videoTop, path: PATH, pageSize: 3, window: 'last7', picker: OVERVIEW_PICKER, pickerLabel: '罗盘短视频概览榜', row: (i) => row(i, { mine: i === 1, isNew: i === 0 }), answer, ...tableHolders('video_bring_goods_rank'),
    expectedQuery: (page, size) => ({
        page_no: String(page), page_size: String(size), is_asc: 'false', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '',
        industry_id: INDUSTRY, category_id: `${FIRST},${SECOND}`, ranking_type: '1',
    }),
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        assert.deepEqual(rows[0], {
            rank: 1, lastRank: null, rankChange: null, firstOnRank: null, newInRank: '新上榜', position: 101, isMyRank: false, shopId: '71000001', viewable: true, notViewableReason: null,
            video: {
                videoId: '5000000000000000001', title: '测试视频1', publishTime: '2026-09-21 22:30:00', publishTimestamp: 1790001000, duration: 21.25, status: 1, statusName: 'PUBLIC', isEcom: true,
                author: { authorId: '81000000000001', name: '测试作者1', shortId: 'sid1', fansCnt: 5007 },
            },
            metrics: {
                watch_cnt: { unit: 'count', unitCode: 5, value: null, lower: 1000, upper: 2000 },
                pay_amt: { unit: 'fen', unitCode: 3, value: null, lower: 50000, upper: 90000 },
            },
        });
        assert.deepEqual([rows[1].rank, rows[1].lastRank, rows[1].rankChange, rows[1].newInRank, rows[1].isMyRank, rows[1].viewable, rows[1].notViewableReason], [2, 4, 2, null, true, false, '测试不可见原因'], 'the own row is marked, not split off');
        assert.equal(rows[1].video.isEcom, false);
    },
    breakers: {
        'a row without rank': edit((r) => { delete r.cell_info.rank; }),
        'a row with a rank of no number': edit((r) => { r.cell_info.rank.index_values.value = { unit: 6 }; }),
        'a row without the video cell': edit((r) => { delete r.cell_info.video; }),
        'a video cell without its video': edit((r) => { r.cell_info.video = { cell_type: 52 }; }),
        'a video without id': edit((r) => { delete r.cell_info.video.video.video_id; }),
        'a video id as a number': edit((r) => { r.cell_info.video.video.video_id = 5000000000000000001; }),
        'a video without title': edit((r) => { delete r.cell_info.video.video.video_title; }),
        'a video title a number': edit((r) => { r.cell_info.video.video.video_title = 7; }),
        'a video without publish_time': edit((r) => { delete r.cell_info.video.video.publish_time; }),
        'a video publish_time with a fraction': edit((r) => { r.cell_info.video.video.publish_time = 1790000000.5; }),
        'a video duration text': edit((r) => { r.cell_info.video.video.duration = '20'; }),
        'a video without duration': edit((r) => { delete r.cell_info.video.video.duration; }),
        'a video status text': edit((r) => { r.cell_info.video.video.video_status = 'public'; }),
        'is_ecom text': edit((r) => { r.cell_info.video.video.is_ecom = 'true'; }),
        'is_ecom missing': edit((r) => { delete r.cell_info.video.video.is_ecom; }),
        'a video without author': edit((r) => { delete r.cell_info.video.video.author; }),
        'an author without id': edit((r) => { delete r.cell_info.video.video.author.author_id; }),
        'an author without name': edit((r) => { delete r.cell_info.video.video.author.nick_name; }),
        'an author without fans_cnt': edit((r) => { delete r.cell_info.video.video.author.fans_cnt; }),
        'an author short_id a number': edit((r) => { r.cell_info.video.video.author.short_id = 5; }),
        'is_my_rank missing': edit((r) => { delete r.cell_info.is_my_rank; }),
        'is_my_rank with no number': edit((r) => { r.cell_info.is_my_rank = { cell_type: 2, index_values: { value: { unit: 6, value: 0 } } }; }),
        'is_my_rank 2': edit((r) => { r.cell_info.is_my_rank.index_values.value.value = 2; }),
        'is_viewable missing': edit((r) => { delete r.cell_info.is_viewable; }),
        'is_viewable 2': edit((r) => { r.cell_info.is_viewable.value.value = 2; }),
        'shop_id missing': edit((r) => { delete r.cell_info.shop_id; }),
        'shop_id with no number': edit((r) => { r.cell_info.shop_id = { cell_type: 1, value: { unit: 6 } }; }),
        'shop_id above 2^53': edit((r) => { r.cell_info.shop_id.value.value = 9007199254740993; }),
        'shop_id zero': edit((r) => { r.cell_info.shop_id.value.value = 0; }),
        'index missing': edit((r) => { delete r.cell_info.index; }),
        'index with no number': edit((r) => { r.cell_info.index = { cell_type: 2, index_values: { value: { unit: 6 } } }; }),
        'watch_cnt missing': edit((r) => { delete r.cell_info.watch_cnt; }),
        'pay_amt missing': edit((r) => { delete r.cell_info.pay_amt; }),
        'pay_amt an empty cell': edit((r) => { r.cell_info.pay_amt = { cell_type: 2 }; }),
        'the total below the rows shown': (a) => { a.data.module_data.video_bring_goods_rank.compass_general_table_value.page_result.total = 1; },
    },
    extraUsage: [['--ranking-type', '2'], ['--sort', 'pay_amt'], ['--industry-id', 'x'], ['--category-id', '1'], ['--category-id', '1,2,3'], ['--category-id', 'a,b'], ['--category-id', '']],
});

test('topRow: the projection itself refuses a row whose rank cell carries no number, is missing or is not a number (in a run the page check refuses it first; the exported projection must not be the weaker of the two) — finding F4', () => {
    assert.equal(videoTop.topRow(row(0)).rank, 1);
    for (const [name, fn] of Object.entries({
        'rank of no number': (r) => { r.cell_info.rank.index_values.value = { unit: 6 }; },
        'rank without its value': (r) => { r.cell_info.rank.index_values = {}; },
        'rank missing': (r) => { delete r.cell_info.rank; },
        'rank in text': (r) => { r.cell_info.rank.index_values.value = { unit: 5, value: '1' }; },
    })) {
        const r = row(0);
        fn(r);
        assert.throws(() => videoTop.topRow(r), (e) => e.code === 'SCHEMA_MISMATCH' && /the "rank" cell carries no number/.test(e.message), name);
    }
});

// ---- the default category: the level 4 tree the page reads first ------------------------------------------------------------------------------------------

const tree = (over = {}) => ({
    st: 0, msg: '',
    data: {
        cate_id: SECOND, cate_name: '二级甲', industry_id: INDUSTRY, industry_name: '测试行业',
        cate_list: [{ cate_id: INDUSTRY, cate_name: '测试行业', children: [{ cate_id: FIRST, cate_name: '一级甲', children: [{ cate_id: SECOND, cate_name: '二级甲' }, { cate_id: '2000000022', cate_name: '二级乙' }] }] }],
        ...over,
    },
});
const go = (argv, fake) => run(['compass', 'video-top', ...argv], fake, COMMANDS);

test('video-top: without a category the default is read first — cate_list level 4, scene 4, default_cate_to_level 2 — and its industry and "first,second" pair are what the board is asked with', async () => {
    const fake = fakeTransport((req) => (new URL(req.url).pathname === CATE_PATH ? tree() : answer([row(0)], 200)), { picker: true });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, CATE_PATH, PATH], 'the date configuration first (the page asks its picker before the category: video-overview.json 84 against 128), then the category, then the board');
    assert.equal(fake.sent.length, 2);
    assert.equal(new URL(fake.sent[0].url).pathname, CATE_PATH);
    assert.deepEqual(query(fake.sent[0]), { level: '4', scene: '4', default_cate_to_level: '2' });
    assert.equal(new URL(fake.sent[1].url).pathname, PATH);
    assert.equal(query(fake.sent[1]).industry_id, INDUSTRY);
    assert.equal(query(fake.sent[1]).category_id, `${FIRST},${SECOND}`);
    assert.deepEqual(r.json().category, { industryId: INDUSTRY, categoryId: `${FIRST},${SECOND}`, source: 'default (cate_list scene 4)', industryName: '测试行业', categoryName: '二级甲' });
    assert.equal(r.json().total, 200);
    assert.equal(r.json().complete, false, 'one page of 3 of 200');
    assert.equal(headerOf(fake.sent[1], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[1], 'agw-js-conv'), 'str');
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'the lookup carries the same two headers: all 18 captured cate_list requests do');
});

test('video-top: a category tree that is not the one this was built on is SCHEMA_MISMATCH before any board request', async () => {
    const cases = {
        'the default is a first-level category (depth 2)': tree({ cate_id: FIRST }),
        'the default is under another industry': tree({ industry_id: '8' }),
        'the default is not in the tree': tree({ cate_id: '2999999999' }),
        'cate_id not numeric': tree({ cate_id: 'abc' }),
        'cate_list missing': tree({ cate_list: undefined }),
        'cate_list an object': tree({ cate_list: {} }),
    };
    for (const [what, a] of Object.entries(cases)) {
        const fake = fakeTransport(() => a, { picker: true });
        const r = await go([], fake);
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(fake.sent.length, 1, `${what}: the board is not asked for without a category`);
        assert.equal(r.out, '', what);
    }
});

test('video-top: the industry and the category are given together or not at all; a category given by hand skips the category read; a refused or login answer in the category read stops the run', async () => {
    for (const argv of [['--industry-id', INDUSTRY], ['--category-id', `${FIRST},${SECOND}`]]) {
        const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(fake.box.made, 0);
    }
    const fake = fakeTransport(() => answer([row(0)], 1), { picker: true });
    const r = await go(GIVEN, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH], 'a category given by hand skips the category lookup, not the date configuration');
    assert.deepEqual(r.json().category, { industryId: INDUSTRY, categoryId: `${FIRST},${SECOND}`, source: 'given' });
    const refused = await go([], fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' }), { picker: true }));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704/);
    assert.doesNotMatch(refused.err, /date configuration/, 'it is the category read that was refused, not the date configuration');
    const login = await go([], fakeTransport(() => ({ st: 10008, msg: '账号未登录' }), { picker: true }));
    assert.equal(login.code, 77);
});

test('video-top: each violation says what is wrong — a video cell without its video is named as a missing id, not reported as a missing author', async () => {
    const say = async (mut, re) => {
        const r = await go(GIVEN, fakeTransport(() => damaged(answer([row(0)], 1), mut), { picker: true }));
        assert.equal(r.code, 1, String(re));
        assert.match(r.err, re);
    };
    await say(edit((r) => { r.cell_info.video = { cell_type: 52 }; }), /row 0 of "data" has no video id/);
    await say(edit((r) => { delete r.cell_info.video.video.author; }), /"author" is missing/);
    await say(edit((r) => { r.cell_info.is_my_rank = { cell_type: 2, index_values: { value: { unit: 6, value: 0 } } }; }), /the "is_my_rank" cell carries no 0 \/ 1 flag/);
    await say(edit((r) => { r.cell_info.is_viewable.value.value = 2; }), /the "is_viewable" cell is not 0 or 1/);
    await say(edit((r) => { r.cell_info.shop_id.value.value = 0; }), /the "shop_id" cell carries no id that can be read exactly/);
});

test('video-top: the flags and the ranges are read as themselves — an own row, a new-on-board label, a real 0 lower bound; the fixture tells its fields apart', async () => {
    const a = damaged(answer([row(0, { isNew: true }), row(1, { mine: true }), row(2)], 200), (x) => {
        x.data.module_data.video_bring_goods_rank.compass_general_table_value.data[2].cell_info.watch_cnt = metricRange(5, 0, 9);
    });
    const r = await go(GIVEN, fakeTransport(() => a, { picker: true }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.isMyRank), [false, true, false]);
    assert.deepEqual(r.json().rows.map((x) => x.newInRank), ['新上榜', null, null]);
    assert.equal(r.json().rows[2].metrics.watch_cnt.lower, 0, 'a real 0 stays 0');
    const rows = [row(0), row(1), row(2)];
    const nums = rows.flatMap((x) => [x.cell_info.rank.index_values.value.value, x.cell_info.index.index_values.value.value, x.cell_info.shop_id.value.value, x.cell_info.video.video.author.fans_cnt]);
    assert.equal(new Set(nums).size, nums.length, 'rank, position, shop id and fans are four different numbers per row');
    assert.notEqual(row(0).cell_info.video.video.video_id, row(1).cell_info.video.video.video_id);
});

test('video-top: help is a read command\'s — it names the page\'s endpoint, the window, the ranges and what was not verified', () => {
    const h = videoTop.help;
    assert.match(h.split('\n')[0], /^dy compass video-top — .* \(read only\)$/);
    assert.match(h, /近7天/);
    assert.match(h, /RANGES/);
    assert.match(h, /dy compass rank-video/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(videoTop.options, 'execute'), false);
    assert.equal(videoTop.PATH, PATH);
});

// ---- the window is the page's date picker's, not the clock's (CHANGED 2026-10-10) --------------------------------------------------------------------
// At 02:38 on 2026-10-10 this command, which sent the 7 days ending "yesterday" by the clock, answered [PLATFORM_ERROR] 罗盘短视频概览榜 page 1: st 20002 — 服务器错误 (the words do not name the dates);
// at 03:49 the same night, with the picker's window (2026-10-02 … 2026-10-08), the command exited 0. The board's block reads the page's date from the page store the picker writes to (content/static/js/async/1827.045a72d5.js: date_type, begin_date, end_date of dateValue).

test('video-top: the first request is the page\'s date configuration (video_rebuild, /shop/video/overview); the board is asked with the 7 days it gives - a last day with data two days before today - after the category lookup, and the result and ONE note say so', async () => {
    const fake = fakeTransport((req) => (new URL(req.url).pathname === CATE_PATH ? tree() : answer([row(0)], 200)), { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, CATE_PATH, PATH]);
    assertConfigRequest(fake.order[0], { biz: 'video_rebuild', path: '/shop/video/overview' });
    assert.deepEqual(videoTop.PICKER, { biz: 'video_rebuild', path: '/shop/video/overview' });
    assert.deepEqual([query(fake.sent[1]).begin_date, query(fake.sent[1]).end_date, query(fake.sent[1]).date_type], ['2026/09/21 00:00:00', '2026/09/27 00:00:00', '21']);
    assert.deepEqual(r.json().window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.json().dateType, '21');
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘短视频概览榜: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('video-top: with a last day with data of yesterday the board request is byte for byte the one sent before the configuration was read, the result says the window ends yesterday, and the run is silent', async () => {
    const fake = fakeTransport(() => answer([row(0)], 1), { picker: true });
    const r = await go(GIVEN, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent[0].url, 'https://compass.jinritemai.com/compass_api/shop/video/overview/top_videos?page_no=1&page_size=3&is_asc=false&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&industry_id=9&category_id=2000000011%2C2000000021&ranking_type=1');
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.deepEqual(r.json().window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(r.err, '');
});
