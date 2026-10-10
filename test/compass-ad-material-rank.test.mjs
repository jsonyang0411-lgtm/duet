import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/ad-material-rank.mjs';
import { CARDS, CATE_PATH, PATH, boardOf, cardsOf } from '../src/commands/compass/ad-material-rank.mjs';
import { NOW, damaged, fakeTransport as harnessTransport, headerOf, query, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE_V3, pathsOf, pickerConfig, withPickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';
import { pickerCommandTests } from './compass-market-picker-tests.mjs';

// 罗盘 结算分析 行业素材洞察 (item_rank) and its category request. Every id, name and number is made up; the shapes are the ones the settlement page capture of 2026-09-28 showed:
// one cate_list (industry → first → second level), three boards of 20 rows — two of short videos, one of live rooms with a shop_id cell — whose page_result.total was 0.
// Harness clock 2026-09-29 10:00 Beijing: 近7天 = 09-22 … 09-28.

const cmds = { compass: { 'ad-material-rank': mod } };
const go = (argv, fake) => run(['compass', 'ad-material-rank', ...argv], fake, cmds);
// `ad-material-rank` reads its page's date picker first (src/commands/compass/picker-window.mjs): the settlement app's picker asks GET /compass_api/config_center/date_range_v3?scene_key=... (not data_range_v2).
// Every fake here answers that read itself (the usual configuration, whose last day with data is yesterday of NOW; `{ config, status }` gives another). The configuration's request does not reach fake.sent,
// which keeps the command's own requests, so the tests written before the conversion keep their indexes; fake.order lists every request, configuration first.
const fakeTransport = (handler, opts = {}) => withPickerConfig(harnessTransport(handler), opts);
const FIRST = '10000001';
const SECOND = '20000002';
const DATE = { date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '', is_activity: 'false' };

const cateAnswer = () => ({
    st: 0, msg: '',
    data: {
        cate_id: SECOND, cate_name: '测试二级', industry_id: '7', industry_name: '测试行业',
        cate_list: [{ cate_id: '7', cate_name: '测试行业', children: [{ cate_id: FIRST, cate_name: '测试一级', children: [
            { cate_id: SECOND, cate_name: '测试二级', children: [{ cate_id: '30000003', cate_name: '测试三级' }] }, { cate_id: '20000009', cate_name: '测试二级乙' },
        ] }] }],
    },
});
const range = (lo, hi, unit) => ({ cell_type: 2, index_values: { extra_value: { lower: { unit, value: lo }, upper: { unit, value: hi } }, value: { unit: 6 } } });
const author = (i) => ({ author_id: `40000000000000000${10 + i}`, cover_url: 'https://example.invalid/a.png', fans_cnt: 1000 + i, nick_name: `测试作者${i}`, operate_type: 'self_employed', short_id: `t${i}` });
const videoRow = (i, base) => ({
    cell_info: {
        ad_costed_amt: range(base * 100, base * 200, 3), ad_receive_amt: range(base * 300, base * 400, 3), ad_watch_cnt: range(base, base * 2, 5),
        entity_info: { cell_type: 52, video: {
            author: author(i), duration: 15.5, is_ecom: true, play_url: 'https://example.invalid/v.mp4', publish_time: Date.parse('2026-09-25T02:00:00Z') / 1000,
            tags: [{ extra: { material_type: '2' }, tag_code: 'video_replicable', tag_desc: '', tag_name: '测试标签', tag_type: '1' }],
            video_cover: 'https://example.invalid/c.png', video_id: `50000000000000000${10 + i}`, video_status: 1, video_title: `测试视频${i}`,
        } },
        rank: { cell_type: 1, value: { unit: 5, value: i + 1 } },
    },
    extra: { is_viewable: i === 0 ? 'true' : 'false', not_viewable_reason: i === 0 ? '' : '测试：不可查看' },
});
const roomRow = (i, base) => ({
    cell_info: {
        ad_costed_amt: range(base * 100, base * 200, 3), ad_receive_amt: range(base * 300, base * 400, 3), ad_watch_cnt: range(base, base * 2, 5),
        entity_info: { cell_type: 51, room: {
            account_type: 1, author: author(i), cover_url: 'https://example.invalid/r.png', live_duration: 3600, live_end_ts: Date.parse('2026-09-26T13:00:00Z') / 1000,
            live_room_id: `60000000000000000${10 + i}`, live_room_title: `测试直播间${i}`, live_start_ts: Date.parse('2026-09-26T12:00:00Z') / 1000, live_status: 4,
        } },
        rank: { cell_type: 1, value: { unit: 5, value: i + 1 } },
        shop_id: { cell_type: 1, value: { unit: 5, value: 70000000 + i } },
    },
    extra: { is_viewable: '1', not_viewable_reason: '' },
});
const boardAnswer = (rows) => ({
    st: 0, msg: '',
    data: { module_data: { ad_analysis_item_rank: { compass_general_table_value: { basic_meta: [], data: rows, meta: [], page_result: { page_no: 1, page_size: 20, total: 0 } }, data_type: 100 } } },
});
const boards = {
    'lead-video': () => boardAnswer([videoRow(0, 10), videoRow(1, 9)]),
    video: () => boardAnswer([videoRow(0, 8), videoRow(1, 7), videoRow(2, 6)]),
    'live-room': () => boardAnswer([roomRow(0, 5)]),
};
const cardOfQuery = (q) => (q.content_type === '2' ? 'video' : q.material_type === '2' ? 'lead-video' : 'live-room');
const platform = (over = {}) => (req) => {
    const u = new URL(req.url);
    if (u.pathname === CATE_PATH) return over.cate ?? cateAnswer();
    if (u.pathname === PATH) { const c = cardOfQuery(query(req)); return over[c] ?? boards[c](); }
    return { st: 999, msg: `unexpected ${u.pathname}` };
};
const table = (a) => a.data.module_data.ad_analysis_item_rank.compass_general_table_value;

test('ad-material-rank: the category request, then the three cards in the page\'s order, with the page\'s values in the captured key order and both app headers', async () => {
    const fake = fakeTransport(platform());
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [CATE_PATH, PATH, PATH, PATH]);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.entries()], [
        ['scene', '4'], ['level', '4'], ['default_cate_to_level', '2'], ...Object.entries(DATE),
    ]);
    const common = (content, material) => [
        ['rank_type', '1'], ['industry_id', '7'], ['category_id', `${FIRST},${SECOND}`], ['content_type', content], ...(material ? [['material_type', material]] : []),
        ['sort_field', 'ad_costed_amt'], ['is_asc', 'false'], ...Object.entries(DATE), ['author_id', ''], ['operate_type', '0'], ['ad_view', '2'],
        ['data_key', 'trade_income_expense_ad_analysis'], ['page_no', '1'], ['page_size', '20'],
    ];
    assert.deepEqual([...new URL(fake.sent[1].url).searchParams.entries()], common('1', '2'), '引流短视频');
    assert.deepEqual([...new URL(fake.sent[2].url).searchParams.entries()], common('2', null), '带货短视频: no material_type');
    assert.deepEqual([...new URL(fake.sent[3].url).searchParams.entries()], common('1', '1'), '直播间画面');
    for (const q of fake.sent) {
        assert.deepEqual(q.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'exactly the two headers the captured requests carry');
        assert.equal(headerOf(q, 'agw-js-conv'), 'str');
        assert.equal(q.method, 'GET');
        assert.equal(q.body, null);
    }
    const j = r.json();
    assert.deepEqual(j.category, { industryId: '7', categoryId: `${FIRST},${SECOND}`, source: 'default (cate_list scene 4)', industryName: '测试行业', categoryName: '测试二级' });
    assert.deepEqual(j.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave');
    assert.deepEqual(j.board, { rankType: 1, name: '跑量榜', sortField: 'ad_costed_amt' });
    assert.deepEqual(j.boards.map((b) => [b.card, b.title, b.contentType, b.materialType, b.rows.length]), [
        ['lead-video', '引流短视频', 1, 2, 2], ['video', '带货短视频', 2, null, 3], ['live-room', '直播间画面', 1, 1, 1],
    ]);
    assert.deepEqual([fake.box.made, fake.box.closed], [1, 1]);
});

test('ad-material-rank: rows — rank, the entity (video or room) with its author, the three figures as ranges, viewable; images and play links are left out', async () => {
    const r = await go([], fakeTransport(platform()));
    assert.equal(r.code, 0, r.err);
    const [lead, , room] = r.json().boards;
    assert.equal(lead.reportedTotal, 0, 'passed on as sent: not a row count here');
    assert.deepEqual(lead.rows[0], {
        rank: 1,
        entity: {
            kind: 'video', id: '5000000000000000010', title: '测试视频0',
            author: { authorId: '4000000000000000010', nickName: '测试作者0', shortId: 't0', fansCount: 1000, operateType: 'self_employed' },
            publishedAt: '2026-09-25 10:00:00', duration: 15.5, isEcom: true, status: 1, tags: [{ code: 'video_replicable', name: '测试标签' }],
        },
        figures: {
            ad_costed_amt: { lower: 1000, upper: 2000, unit: 'fen', unitCode: 3, value: null },
            ad_receive_amt: { lower: 3000, upper: 4000, unit: 'fen', unitCode: 3, value: null },
            ad_watch_cnt: { lower: 10, upper: 20, unit: 'count', unitCode: 5, value: null },
        },
        viewable: true, notViewableReason: null,
    });
    assert.deepEqual([lead.rows[1].viewable, lead.rows[1].notViewableReason], [false, '测试：不可查看']);
    assert.deepEqual(room.rows[0].entity, {
        kind: 'room', id: '6000000000000000010', title: '测试直播间0',
        author: { authorId: '4000000000000000010', nickName: '测试作者0', shortId: 't0', fansCount: 1000, operateType: 'self_employed' },
        startAt: '2026-09-26 20:00:00', endAt: '2026-09-26 21:00:00', duration: 3600, status: 4, accountType: 1, shopId: '70000000',
    });
    assert.equal(room.rows[0].viewable, true);
    assert.doesNotMatch(r.out, /example\.invalid/, 'images, covers and play links are not projected');
});

test('ad-material-rank: --card reads one board; a given category skips the category request; both are checked before any transport', async () => {
    const one = fakeTransport(platform());
    const r = await go(['--card', 'live-room', '--industry-id', '9', '--category-id', '11,22'], one);
    assert.equal(r.code, 0, r.err);
    assert.equal(one.sent.length, 1, 'no category request');
    assert.deepEqual([query(one.sent[0]).industry_id, query(one.sent[0]).category_id, query(one.sent[0]).content_type, query(one.sent[0]).material_type], ['9', '11,22', '1', '1']);
    assert.deepEqual(r.json().category, { industryId: '9', categoryId: '11,22', source: 'given' });
    const zero = fakeTransport(platform());
    await go(['--card', 'video', '--industry-id', '007', '--category-id', '11,22'], zero);
    assert.equal(query(zero.sent[0]).industry_id, '7', 'the page sends Number(industry)');
    const none = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--card', 'product-card'], ['--card', 'graphic'], ['--card', ''], ['--card', 'constructor'], ['--industry-id', '9'], ['--category-id', '11,22'],
        ['--industry-id', 'x', '--category-id', '11,22'], ['--industry-id', '9', '--category-id', '22'], ['--date', '2026-09-27'], ['--board', 'efficiency'], ['--transport', 'browser'], ['extra']]) {
        assert.equal((await go(argv, none)).code, 2, argv.join(' '));
    }
    assert.deepEqual([none.sent.length, none.box.made], [0, 0]);
    assert.deepEqual(cardsOf({}), ['lead-video', 'video', 'live-room']);
    assert.deepEqual(Object.keys(CARDS), ['lead-video', 'video', 'live-room']);
});

test('ad-material-rank: a changed answer is SCHEMA_MISMATCH (exit 1, nothing printed) and stops the run at that request', async () => {
    const cases = [
        ['a category answer without cate_list', { cate: damaged(cateAnswer(), (a) => { delete a.data.cate_list; }) }, 1],
        ['a default category not at the second level', { cate: damaged(cateAnswer(), (a) => { a.data.cate_id = FIRST; }) }, 1],
        ['a board without module_data', { 'lead-video': { st: 0, msg: '', data: {} } }, 2],
        ['a board without its table', { 'lead-video': damaged(boards['lead-video'](), (a) => { delete a.data.module_data.ad_analysis_item_rank.compass_general_table_value; }) }, 2],
        ['rows that are an object', { 'lead-video': damaged(boards['lead-video'](), (a) => { table(a).data = {}; }) }, 2],
        ['a row without cell_info', { video: damaged(boards.video(), (a) => { delete table(a).data[1].cell_info; }) }, 3],
        ['a row without its rank', { video: damaged(boards.video(), (a) => { delete table(a).data[1].cell_info.rank; }) }, 3],
        ['a rank of 0', { video: damaged(boards.video(), (a) => { table(a).data[1].cell_info.rank.value.value = 0; }) }, 3],
        ['two rows with one rank', { video: damaged(boards.video(), (a) => { table(a).data[1].cell_info.rank.value.value = 1; }) }, 3],
        ['a row without a figure', { video: damaged(boards.video(), (a) => { delete table(a).data[0].cell_info.ad_watch_cnt; }) }, 3],
        ['a figure bound as text', { video: damaged(boards.video(), (a) => { table(a).data[0].cell_info.ad_costed_amt.index_values.extra_value.lower.value = '1'; }) }, 3],
        ['bounds in two units', { video: damaged(boards.video(), (a) => { table(a).data[0].cell_info.ad_costed_amt.index_values.extra_value.upper.unit = 5; }) }, 3],
        ['a video row on the room card', { 'live-room': boardAnswer([videoRow(0, 5)]) }, 4],
        ['a video without its id', { video: damaged(boards.video(), (a) => { delete table(a).data[0].cell_info.entity_info.video.video_id; }) }, 3],
        ['a video id too large to be read exactly', { video: damaged(boards.video(), (a) => { table(a).data[0].cell_info.entity_info.video.video_id = 2 ** 60; }) }, 3],
        ['a video without its author', { video: damaged(boards.video(), (a) => { delete table(a).data[0].cell_info.entity_info.video.author; }) }, 3],
        ['tags that are an object', { video: damaged(boards.video(), (a) => { table(a).data[0].cell_info.entity_info.video.tags = {}; }) }, 3],
        ['a room shop_id that is not an id', { 'live-room': damaged(boards['live-room'](), (a) => { table(a).data[0].cell_info.shop_id.value.value = 'x'; }) }, 4],
        ['a room shop_id of 0 outside unit 6', { 'live-room': damaged(boards['live-room'](), (a) => { table(a).data[0].cell_info.shop_id.value.value = 0; }) }, 4],
        ['a room shop_id too large to be read exactly', { 'live-room': damaged(boards['live-room'](), (a) => { table(a).data[0].cell_info.shop_id.value.value = 2 ** 60; }) }, 4],
        ['a room shop_id cell without a unit', { 'live-room': damaged(boards['live-room'](), (a) => { delete table(a).data[0].cell_info.shop_id.value.unit; }) }, 4],
        ['a room shop_id cell without its value object', { 'live-room': damaged(boards['live-room'](), (a) => { table(a).data[0].cell_info.shop_id = { cell_type: 1 }; }) }, 4],
        ['a page_result total as words', { 'live-room': damaged(boards['live-room'](), (a) => { table(a).page_result.total = 'many'; }) }, 4],
        ['an extra that is a list', { 'live-room': damaged(boards['live-room'](), (a) => { table(a).data[0].extra = []; }) }, 4],
    ];
    for (const [what, over, asked] of cases) {
        const fake = fakeTransport(platform(over));
        const r = await go([], fake);
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', `${what}: nothing printed`);
        assert.equal(fake.sent.length, asked, `${what}: ${asked} request(s)`);
    }
});

test('ad-material-rank: a room\'s shop_id under unit 6 (the platform\'s "no value") is no shop id, whatever sits beside it; no cell or no value is none; a 0 outside unit 6 is not an id', () => {
    const room = (shop) => boardOf(boardAnswer([damaged(roomRow(0, 5), (r) => { if (shop === undefined) delete r.cell_info.shop_id; else r.cell_info.shop_id = shop; })]), 'live-room').rows[0].entity.shopId;
    assert.equal(room({ cell_type: 1, value: { unit: 6, value: 0 } }), null);
    assert.equal(room({ cell_type: 1, value: { unit: 6 } }), null);
    assert.equal(room({ cell_type: 1, value: { unit: 5 } }), null);
    assert.equal(room(undefined), null);
    assert.equal(room({ cell_type: 1, value: { unit: 5, value: '70000009' } }), '70000009', 'a text id is read as sent');
    assert.throws(() => room({ cell_type: 1, value: { unit: 5, value: 0 } }), /SCHEMA_MISMATCH.*shop_id is not an id/);
    assert.throws(() => room({ cell_type: 1, value: { unit: 5, value: 1.5 } }), /SCHEMA_MISMATCH.*shop_id is not an id/);
    assert.throws(() => room({ cell_type: 1, value: { unit: 5, value: 2 ** 60 } }), /SCHEMA_MISMATCH.*shop_id is a number too large to be read exactly/);
});

test('ad-material-rank: an empty board is empty; the board reader ignores the total for counting; --raw keeps every answer and still checks them', async () => {
    const empty = await go(['--card', 'video'], fakeTransport(platform({ video: boardAnswer([]) })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().boards[0].rows, []);
    assert.equal(boardOf(boardAnswer([videoRow(0, 1)]), 'video').reportedTotal, 0, '20 rows with total 0 on the capture: total is not checked against the rows');
    const raw = await go(['--raw'], fakeTransport(platform()));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(Object.keys(raw.json().response.boards), ['lead-video', 'video', 'live-room']);
    assert.deepEqual(raw.json().response.category, cateAnswer());
    assert.equal(raw.json().boards, undefined);
    const broken = await go(['--raw'], fakeTransport(platform({ video: damaged(boards.video(), (a) => { delete table(a).data[0].cell_info.rank; }) })));
    assert.equal(broken.code, 1);
});

test('ad-material-rank: the platform\'s refusal and a login answer pass through (77); over HTTP the same requests go through fetch, an empty 200 is SCHEMA_MISMATCH with no retry', async () => {
    const refused = await go([], fakeTransport(platform({ video: { st: 100704, msg: '测试：服务器错误' } })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704/);
    const login = await go([], fakeTransport(platform({ cate: { st: 10008, msg: '账号未登录' } })));
    assert.equal(login.code, 77);
    const file = sessionAt(['compass']);
    const answer = (c) => platform()({ url: c.url.href });
    const ok = fakeFetch(withPickerFetch(answer));
    const a = await runHttpMain(['compass', 'ad-material-rank', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE_V3, CATE_PATH, PATH, PATH, PATH], 'the date configuration first, then the category, then the three boards');
    assert.deepEqual([...new URL(ok.calls[0].url).searchParams], [['scene_key', 'trade_income_expense_ad_analysis']]);
    assert.equal(a.json().transport.platformRequests, 5, 'the configuration read is one request more');
    const half = fakeFetch(withPickerFetch((c) => (c.url.pathname === PATH ? new Response('', { status: 200 }) : answer(c))));
    const b = await runHttpMain(['compass', 'ad-material-rank', '--transport', 'http', '--session-file', file], { fetch: half, extra: { commands: cmds, now: NOW } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON/);
    assert.equal(half.calls.length, 3, 'the configuration, the category, one board - no retry');
});

test('ad-material-rank: help is a read command\'s — the requests, the board, the cards offered and not offered, the total, and what was not verified', () => {
    const h = mod.help;
    assert.match(h.split('\n')[0], /^dy compass ad-material-rank — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /item_rank/);
    assert.match(h, /跑量榜 \(rank_type 1/);
    assert.match(h, /lead-video .*video .*live-room/);
    assert.match(h, /reportedTotal/);
    assert.match(h, /Not verified: .*HTTP form/);
    assert.equal(Object.hasOwn(mod.options, 'execute'), false);
});

// --- compass ad-material-rank reads its page's date picker first ------------------------------------------------------------
// The 结算分析 page (/shop/settlement-analysis) does not use the data_range_v2 picker: its date control is the settlement app's unified picker (transaction/static/js/7897.3717e506.js @444870), which asks
// GET /compass_api/config_center/date_range_v3 with scene_key = the scene's name (@530418; with its api switch off it would ask data_range_v2 with data_type = the scene's name). The scene of the 投放分析 section,
// which holds the 行业素材洞察 boards, is "trade_income_expense_ad_analysis" (shop_settlement_analysis.b85ea8fd.js, sceneKey; the section's boards take their date_info from the section's picker, @45710 …), and the
// capture asks exactly that once, before the section's requests (settlement.json, 2026-09-28: record 68, then index_card 99, cate_list 100, item_rank 106 - 108; the other scene of the page,
// trade_shop_trade_income_expense_overview, at record 62). Both answers hold the data_range_v2 contract (checked against date-windows.mjs dateWindowsOf, with their own range for 近1天 too) and both requests
// carried x-e2e-platform and Agw-Js-Conv. The picker's rule is the data_range_v2 one (the entry's min_date .. max_date when both are set, else the days ending max_date: @443886). At 02:38 on 2026-10-10
// `dy compass ad-material-rank` answered [PLATFORM_ERROR] st 100008 「日期校验失败」 on the first board (lead-video); the category request before it carried the same window and was not refused.

const AD_PICKER = { endpoint: 'date_range_v3', sceneKey: 'trade_income_expense_ad_analysis' };
// the configuration request as this command has always sent it (the bytes of the capture, settlement.json record 68: scene_key alone, x-e2e-platform then Agw-Js-Conv)
const AD_CONFIG_BEFORE = 'https://compass.jinritemai.com/compass_api/config_center/date_range_v3?scene_key=trade_income_expense_ad_analysis';
const CATE_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/config_center/category/cate_list?scene=4&level=4&default_cate_to_level=2&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false';
const BOARD_URL = (content, material) => `https://compass.jinritemai.com/compass_api/shop/common/trade/income_expense/ad_analysis/item_rank?rank_type=1&industry_id=9&category_id=2000000011%2C2000000022&content_type=${content}${material ? `&material_type=${material}` : ''}&sort_field=ad_costed_amt&is_asc=false&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false&author_id=&operate_type=0&ad_view=2&data_key=trade_income_expense_ad_analysis&page_no=1&page_size=20`;

pickerCommandTests({
    name: 'compass ad-material-rank', run: (argv, fake) => run(argv, fake, cmds), fakeOf: (handler, config) => fakeTransport(handler, config), argv: ['compass', 'ad-material-rank'], ok: platform(),
    picker: AD_PICKER, configBefore: { url: AD_CONFIG_BEFORE, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] },
    mod, label: '罗盘行业素材洞察', windowName: '近7天', dataPaths: [CATE_PATH, PATH, PATH, PATH], before: { url: CATE_URL_BEFORE, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] },
    result: 'analysis', otherShape: boardAnswer([videoRow(0, 1)]),
});

test('ad-material-rank: with a last day with data of yesterday the three board requests are byte-for-byte what they were; a given category skips the category request but not the configuration', async () => {
    const fake = fakeTransport(platform());
    const r = await go(['--industry-id', '9', '--category-id', '2000000011,2000000022'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE_V3, PATH, PATH, PATH]);
    assert.deepEqual(fake.sent.map((q) => q.url), [BOARD_URL('1', '2'), BOARD_URL('2', null), BOARD_URL('1', '1')]);
    for (const q of fake.sent) assert.deepEqual(q.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(r.err, '');
});

test('ad-material-rank: a last day with data two days before today puts that day in the category request and in all three boards, once on stderr', async () => {
    const fake = fakeTransport(platform(), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.configs.length, 1, 'one read of the configuration for the category and the three boards');
    for (const req of fake.sent) assert.deepEqual([query(req).begin_date, query(req).end_date, query(req).date_type], ['2026/09/21 00:00:00', '2026/09/27 00:00:00', '21']);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘行业素材洞察: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});
