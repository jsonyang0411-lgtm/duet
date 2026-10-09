import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as liveAccounts from '../src/commands/compass/live-accounts.mjs';
import * as liveReview from '../src/commands/compass/live-review.mjs';
import { BOARDS } from '../src/commands/compass/live-common.mjs';
import { damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 直播复盘 (live-accounts, live-review). Every id, name and number here is made up. Five parts of live-review use the answer shapes the 2026-09-28 captures showed; the trend, the
// table and the product boards were EMPTY in the capture (the account had no live session), so their rows here follow the page's own front-end code (evidence grade B) and say so in
// the test names. The clock is the harness's (2026-09-29 10:00 Beijing): the window is 2026-09-22 … 2026-09-28, p_date the epoch of 2026-09-28 00:00 Beijing.

const COMMANDS = { compass: { 'live-accounts': liveAccounts, 'live-review': liveReview } };
const AUTHOR = '71234567890123';
const P_DATE = String(Date.parse('2026-09-28T00:00:00+08:00') / 1000);
const BASE = `/compass_api/content_live/shop/live_review`;
const PATHS = {
    overview: `${BASE}/account_overview`, cards: `${BASE}/formula_info`, abnormal: `${BASE}/abnormal_overview`, indexes: `${BASE}/query_index`, roi: `${BASE}/roi_info`,
    trend: `${BASE}/live_trend`, table: `${BASE}/trend_analysis_table`, products: `${BASE}/product_board_v2`,
};
const ORDER = ['overview', 'cards', 'abnormal', 'indexes', 'roi', 'trend', 'table', 'products'];
const baseQuery = () => ({
    data_range: '0', date_type: '21', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', is_activity: 'false', p_date: P_DATE, app_id: '1128', author_id: AUTHOR,
});

const env = (data) => ({ st: 0, msg: '', data });
const fig = (unit, value) => (value === undefined ? { unit } : { unit, value });

// ---- fixtures (each number its own) ---------------------------------------------------------------------------------------------------------------------
const FIX = {
    overview: env({
        author_info: { app_id: 1128, author_id: AUTHOR, author_img: 'https://example.invalid/a.png', author_level: 7, author_name: '测试直播账号', author_type: 3, aweme_id: '58123456789', industry_name: '测试行业' },
        index_data: [
            { index_name: 'live_cnt', index_display: '开播场次', index_tip: '提示甲', value: fig('nan', 0), change_value: fig('nan', 0), total_value: {} },
            { index_name: 'live_day_cnt', index_display: '开播天数', index_tip: '提示乙', value: fig('number', 5), change_value: fig('ratio', 0.25), total_value: fig('number', 9) },
            { index_name: 'penalize_cnt', index_display: '处罚次数', index_tip: '', value: fig('number', 2), change_value: fig('nan', 1), total_value: {} },
            { index_name: 'flow_support', index_display: '流量扶持', index_tip: '提示丁', value: fig('number', 3), change_value: fig('nan', 4), total_value: {} },
        ],
    }),
    cards: env({
        card_list: [
            { index_name: 'pay_amt', index_display: '用户支付金额', index_tip: '', index_value: fig('price', 12345), excellent_value: fig('price', 23456), change: fig('ratio', 0.1), excellent_compared: fig('ratio', -0.4) },
            { index_name: 'live_duration', index_display: '开播时长', index_tip: '说明', index_value: fig('time', 3600), excellent_value: fig('time', 7200), change: fig('nan', 0), excellent_compared: fig('nan', 0) },
            { index_name: 'avg_hour_live_show_cnt', index_display: '场均曝光', index_tip: '', index_value: fig('number', 77), excellent_value: fig('number', 88), change: fig('nan', 0), excellent_compared: fig('nan', 0) },
            { index_name: 'watch_live_show_cnt_ratio', index_display: '观看率', index_tip: '', index_value: fig('ratio', 0.05), excellent_value: fig('ratio', 0.06), change: fig('nan', 0), excellent_compared: fig('nan', 0) },
            { index_name: 'gpm', index_display: '千次观看成交', index_tip: '', index_value: fig('price', 450), excellent_value: fig('price', 550), change: fig('nan', 0), excellent_compared: fig('nan', 0) },
        ],
    }),
    abnormal: env({ ad_roi_info: { version: 2 }, days_cnt: '近7天', flow_fluctuate_cnt: 3, flow_low_cnt: 1, room_info: {} }),
    indexes: env({ index_list: [['watch_ucnt', '观看人数'], ['pay_ucnt', '成交人数'], ['pay_amt', '成交金额'], ['live_duration', '开播时长'], ['watch_ucnt_per_hour', '小时观看'], ['pay_amt_per_hour', '小时成交']].map(([c, n]) => ({ index_code: c, index_name: n })) }),
    roi: env({ ad_roi_info: { version: 4 } }),
    // grade B: rows as the page's own code reads them (6699.d758f089.js: horizontal / vertical / point_name / date_time / display_name / problem_room_info)
    trend: env({
        index_trend: {
            unit: { watch_ucnt: 'number' },
            trends: [
                { horizontal: '09/27', vertical: 120, point_name: '本场', date_time: 1790000000, display_name: '观看人数' },
                { horizontal: '09/28', vertical: 240.5, point_name: '本场', date_time: 1790086400, display_name: '观看人数', problem_room_info: { room_id: '7100000000000000001', start_time: 1790086000, problem_index: { index_name: '观看', index_value: { value: 3, unit: 'number' } } } },
            ],
        },
    }),
    // grade B: a row as the page's column builder reads it (6699.d758f089.js `Pu`)
    table: env({
        ad_roi_info: { version: 2 },
        data_head: [{ index_name: 'live_show_cnt', index_display: '曝光次数' }, { index_name: 'watch_cnt', index_display: '观看次数' }, { index_name: 'pay_amt', index_display: '成交金额' }, { index_name: 'live_start_ts', index_display: '开播时间' }],
        data_result: [
            { room_id: '7100000000000000001', room_title: '测试直播间一', room_cover: 'https://example.invalid/r1.png', live_start_time: '2026-09-27 20:00', live_duration: fig('time', 5400), live_show_cnt: fig('number', 1000), watch_cnt: fig('number', 400), pay_amt: fig('price', 99900), diagnosis_result: ['问题一', '问题二'], operation: { show_detail: true, live_room_id: '7100000000000000001', diagnose_flow_decline: true, diagnose_flow_low: false } },
            { room_id: '7100000000000000002', room_title: '测试直播间二', room_cover: 'https://example.invalid/r2.png', live_start_time: '2026-09-28 20:00', live_show_cnt: fig('number', 2000), watch_cnt: fig('number', 800), pay_amt: fig('nan') },
        ],
        index_groups: [{ group_name: 'basic', group_display: '基础', list: [{ index_name: 'live_show_cnt', index_display: '曝光次数' }, { index_name: 'watch_cnt', index_display: '观看次数' }] }, { group_name: 'pay', group_display: '成交', list: [{ index_name: 'pay_amt', index_display: '成交金额' }] }],
        index_selected: ['live_show_cnt', 'watch_cnt', 'pay_amt', 'live_start_ts'],
    }),
    // grade B: board rows as the page's 热卖商品榜top5 reads them (7506.2d44879a.js)
    products: env({
        pay_amt_board: [{ product_id: '3000000000000000001', product_name: '测试商品甲', product_img: 'https://example.invalid/p1.png', ecom_live_cnt: 4, pay_amt: 88800 }],
        gpm_board: [{ product_id: '3000000000000000002', product_name: '测试商品乙', product_img: 'https://example.invalid/p2.png', ecom_live_cnt: 2, gpm: 1234 }],
        new_pay_ucnt_board: [{ product_id: '3000000000000000003', product_name: '测试商品丙', product_img: 'https://example.invalid/p3.png', ecom_live_cnt: 1, new_pay_ucnt: 17 }],
    }),
};
const EMPTY = {
    trend: env({ index_trend: { unit: { watch_ucnt: 'number' }, trends: [] } }),
    table: env({ ad_roi_info: { version: 2 }, data_head: FIX.table.data.data_head, data_result: [], index_groups: [], index_selected: [] }),
    products: env({ pay_amt_board: [], gpm_board: [], new_pay_ucnt_board: [] }),
};
const answerFor = (overrides = {}) => (req) => {
    const path = new URL(req.url).pathname;
    const name = ORDER.find((p) => PATHS[p] === path);
    if (!name) throw new Error(`unexpected request ${path}`);
    return JSON.parse(JSON.stringify(overrides[name] ?? FIX[name]));
};
const go = (argv, fake) => run(['compass', 'live-review', ...argv], fake, COMMANDS);

// ---- live-accounts ------------------------------------------------------------------------------------------------------------------------------------

const ACCOUNTS = env({ author_list: [
    { app_id: 1128, author_id: '71234567890123', author_img: 'https://example.invalid/a1.png', author_name: '测试账号甲', author_type: 3, aweme_id: '58123456781' },
    { app_id: 1128, author_id: '71234567890124', author_img: 'https://example.invalid/a2.png', author_name: '测试账号乙', author_type: 4, aweme_id: '58123456782' },
] });

readMatrix({
    command: 'live-accounts', mod: liveAccounts, path: '/compass_api/shop/live/live_review/account_list', expectedQuery: () => ({}), expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer: () => JSON.parse(JSON.stringify(ACCOUNTS)),
    emptyAnswer: () => env({ author_list: [] }), expectEmpty: (r) => assert.deepEqual(r.accounts, []),
    expectResult: (r) => {
        assert.equal(r.window, undefined);
        assert.deepEqual(r.accounts, [
            { appId: 1128, authorId: '71234567890123', name: '测试账号甲', type: 3, awemeId: '58123456781' },
            { appId: 1128, authorId: '71234567890124', name: '测试账号乙', type: 4, awemeId: '58123456782' },
        ]);
    },
    breakers: {
        'author_list missing': (a) => { delete a.data.author_list; },
        'author_list an object': (a) => { a.data.author_list = {}; },
        'an account that is null': (a) => { a.data.author_list[0] = null; },
        'an account without author_id': (a) => { delete a.data.author_list[0].author_id; },
        'an author_id that is a number': (a) => { a.data.author_list[0].author_id = 71234567890123; },
        'an author_id that is not digits': (a) => { a.data.author_list[0].author_id = 'abc'; },
        'an account listed twice': (a) => { a.data.author_list[1].author_id = a.data.author_list[0].author_id; },
        'app_id text': (a) => { a.data.author_list[0].app_id = '1128'; },
        'author_type missing': (a) => { delete a.data.author_list[0].author_type; },
        'author_name missing': (a) => { delete a.data.author_list[0].author_name; },
        'aweme_id missing': (a) => { delete a.data.author_list[0].aweme_id; },
    },
});

// ---- live-review: the requests ------------------------------------------------------------------------------------------------------------------------

test('live-review: eight GETs in the page\'s order, each with the base query in the captured key order and the headers of ITS endpoint (only account_overview carries x-e2e-platform)', async () => {
    const fake = fakeTransport(answerFor());
    const r = await go(['--author-id', AUTHOR], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), ORDER.map((p) => PATHS[p]));
    for (const q of fake.sent) { assert.equal(q.method, 'GET'); assert.equal(q.body, null); }
    const keys = Object.keys(baseQuery());
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], keys);
    assert.deepEqual(query(fake.sent[0]), baseQuery());
    assert.deepEqual(query(fake.sent[5]), { ...baseQuery(), index_code: 'watch_ucnt' });
    assert.deepEqual([...new URL(fake.sent[5].url).searchParams.keys()], [...keys, 'index_code']);
    assert.deepEqual(query(fake.sent[6]), { ...baseQuery(), index_selected: '', sort_field: '', is_asc: 'false' });
    assert.deepEqual([...new URL(fake.sent[6].url).searchParams.keys()], [...keys, 'index_selected', 'sort_field', 'is_asc']);
    for (const i of [1, 2, 3, 4, 7]) assert.deepEqual(query(fake.sent[i]), baseQuery(), ORDER[i]);
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    for (const i of [1, 2, 3, 4, 5, 6, 7]) {
        assert.equal(headerOf(fake.sent[i], 'x-e2e-platform'), undefined, ORDER[i]);
        assert.equal(headerOf(fake.sent[i], 'agw-js-conv'), 'str', ORDER[i]);
    }
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
    assert.equal(r.json().authorId, AUTHOR);
});

test('live-review: --part sends that one request only; --index changes only the trend\'s index_code', async () => {
    for (const part of ORDER) {
        const fake = fakeTransport(answerFor());
        const r = await go(['--author-id', AUTHOR, '--part', part], fake);
        assert.equal(r.code, 0, `${part}: ${r.err}`);
        assert.equal(fake.sent.length, 1, part);
        assert.equal(new URL(fake.sent[0].url).pathname, PATHS[part]);
        assert.deepEqual(Object.keys(r.json()).filter((k) => ORDER.includes(k)), [part]);
    }
    for (const code of ['pay_ucnt', 'pay_amt', 'live_duration', 'watch_ucnt_per_hour', 'pay_amt_per_hour']) {
        const fake = fakeTransport(answerFor({ trend: env({ index_trend: { unit: { [code]: 'number' }, trends: [] } }) }));
        const r = await go(['--author-id', AUTHOR, '--part', 'trend', '--index', code], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(query(fake.sent[0]).index_code, code);
        assert.equal(r.json().trend.index, code);
    }
    const other = await go(['--author-id', AUTHOR, '--part', 'cards', '--index', 'pay_amt'], fakeTransport(answerFor()));
    assert.equal(other.code, 0, 'the index option is only read by the trend');
});

// ---- live-review: projections ------------------------------------------------------------------------------------------------------------------------

test('live-review overview: the account and the four indexes, each figure read as itself — a unit of nan carries no number (value null) even with one beside it, total_value {} is null', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'overview'], fakeTransport(answerFor()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().overview.author, { appId: 1128, authorId: AUTHOR, name: '测试直播账号', type: 3, awemeId: '58123456789', level: 7, industry: '测试行业' });
    assert.deepEqual(r.json().overview.indexes, [
        { index: 'live_cnt', label: '开播场次', tip: '提示甲', value: { value: null, unit: 'nan', unitName: 'none' }, change: { value: null, unit: 'nan', unitName: 'none' }, total: null },
        { index: 'live_day_cnt', label: '开播天数', tip: '提示乙', value: { value: 5, unit: 'number', unitName: 'count' }, change: { value: 0.25, unit: 'ratio', unitName: 'ratio' }, total: { value: 9, unit: 'number', unitName: 'count' } },
        { index: 'penalize_cnt', label: '处罚次数', tip: null, value: { value: 2, unit: 'number', unitName: 'count' }, change: { value: null, unit: 'nan', unitName: 'none' }, total: null },
        { index: 'flow_support', label: '流量扶持', tip: '提示丁', value: { value: 3, unit: 'number', unitName: 'count' }, change: { value: null, unit: 'nan', unitName: 'none' }, total: null },
    ]);
});

test('live-review cards: the five core figures against the excellent line; price is fen, time keeps the platform\'s number, a real 0 stays 0', async () => {
    const zero = damaged(FIX.cards, (a) => { a.data.card_list[2].index_value = fig('number', 0); });
    const r = await go(['--author-id', AUTHOR, '--part', 'cards'], fakeTransport(answerFor({ cards: zero })));
    assert.equal(r.code, 0, r.err);
    const cards = r.json().cards.cards;
    assert.deepEqual(cards.map((c) => c.index), ['pay_amt', 'live_duration', 'avg_hour_live_show_cnt', 'watch_live_show_cnt_ratio', 'gpm']);
    assert.deepEqual(cards[0], { index: 'pay_amt', label: '用户支付金额', tip: null, value: { value: 12345, unit: 'price', unitName: 'fen' }, excellent: { value: 23456, unit: 'price', unitName: 'fen' }, change: { value: 0.1, unit: 'ratio', unitName: 'ratio' }, excellentCompared: { value: -0.4, unit: 'ratio', unitName: 'ratio' } });
    assert.deepEqual(cards[1].value, { value: 3600, unit: 'time', unitName: 'time' });
    assert.deepEqual(cards[2].value, { value: 0, unit: 'number', unitName: 'count' });
    assert.equal(cards[1].tip, '说明');
});

test('live-review: abnormal, indexes and roi are read as themselves; a flagged room_info object is passed on as the platform sent it', async () => {
    const flagged = damaged(FIX.abnormal, (a) => { a.data.room_info = { room_id: '7100000000000000009', whatever: 1 }; });
    const r = await go(['--author-id', AUTHOR], fakeTransport(answerFor({ abnormal: flagged })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().abnormal, { days: '近7天', flowFluctuateCount: 3, flowLowCount: 1, roiVersion: 2, roomInfo: { room_id: '7100000000000000009', whatever: 1 } });
    assert.deepEqual(r.json().indexes.indexes, [['watch_ucnt', '观看人数'], ['pay_ucnt', '成交人数'], ['pay_amt', '成交金额'], ['live_duration', '开播时长'], ['watch_ucnt_per_hour', '小时观看'], ['pay_amt_per_hour', '小时成交']].map(([code, name]) => ({ code, name })));
    assert.deepEqual(r.json().roi, { roiVersion: 4 });
});

test('live-review trend (rows per the page\'s code, grade B): points, the flagged point\'s problem room, optional fields null', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'trend'], fakeTransport(answerFor()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().trend, {
        index: 'watch_ucnt', unit: { word: 'number', name: 'count' },
        points: [
            { label: '09/27', value: 120, series: '本场', timestamp: 1790000000, name: '观看人数', problemRoom: null },
            { label: '09/28', value: 240.5, series: '本场', timestamp: 1790086400, name: '观看人数', problemRoom: { roomId: '7100000000000000001', startTime: 1790086000, problemIndex: { index_name: '观看', index_value: { value: 3, unit: 'number' } } } },
        ],
    });
    const bare = damaged(FIX.trend, (a) => { a.data.index_trend.trends = [{ horizontal: 7, vertical: 0, point_name: 1 }]; });
    const b = await go(['--author-id', AUTHOR, '--part', 'trend'], fakeTransport(answerFor({ trend: bare })));
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().trend.points, [{ label: 7, value: 0, series: 1, timestamp: null, name: null, problemRoom: null }], 'a number label is kept, a real 0 stays 0');
});

test('live-review table (rows per the page\'s code, grade B): the columns, the groups, the rows with their figures — a nan figure is null, a missing one null, live_start_ts is not a metric column', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'table'], fakeTransport(answerFor()));
    assert.equal(r.code, 0, r.err);
    const t = r.json().table;
    assert.deepEqual(t.columns, [{ indicator: 'live_show_cnt', label: '曝光次数' }, { indicator: 'watch_cnt', label: '观看次数' }, { indicator: 'pay_amt', label: '成交金额' }, { indicator: 'live_start_ts', label: '开播时间' }]);
    assert.deepEqual(t.groups.map((g) => [g.group, g.label, g.indexes.length]), [['basic', '基础', 2], ['pay', '成交', 1]]);
    assert.deepEqual(t.selected, ['live_show_cnt', 'watch_cnt', 'pay_amt', 'live_start_ts']);
    assert.equal(t.rows.length, 2);
    assert.deepEqual(t.rows[0], {
        roomId: '7100000000000000001', title: '测试直播间一', cover: 'https://example.invalid/r1.png', startTime: '2026-09-27 20:00', duration: { value: 5400, unit: 'time', unitName: 'time' },
        metrics: { live_show_cnt: { value: 1000, unit: 'number', unitName: 'count' }, watch_cnt: { value: 400, unit: 'number', unitName: 'count' }, pay_amt: { value: 99900, unit: 'price', unitName: 'fen' } },
        diagnosis: ['问题一', '问题二'], operation: { showDetail: true, liveRoomId: '7100000000000000001', diagnoseFlowDecline: true, diagnoseFlowLow: false },
    });
    assert.equal(t.rows[1].metrics.pay_amt.value, null, 'unit nan: no value');
    assert.deepEqual(t.rows[1].diagnosis, []);
    assert.equal(t.rows[1].operation, null);
    assert.equal(t.rows[1].duration, null);
    assert.equal(Object.hasOwn(t.rows[0].metrics, 'live_start_ts'), false);
});

test('live-review products (rows per the page\'s code, grade B): each board\'s amount is read from ITS key — pay_amt, gpm (price: fen) and new_pay_ucnt (a count) — and never from another board\'s', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'products'], fakeTransport(answerFor()));
    assert.equal(r.code, 0, r.err);
    const b = r.json().products.boards;
    assert.deepEqual(Object.keys(b), ['pay_amt_board', 'gpm_board', 'new_pay_ucnt_board']);
    assert.deepEqual(b.pay_amt_board, { title: '成交高', amount: { key: 'pay_amt', unit: 'price', unitName: 'fen' }, rows: [{ productId: '3000000000000000001', name: '测试商品甲', image: 'https://example.invalid/p1.png', liveCount: 4, amount: 88800 }] });
    assert.deepEqual(b.gpm_board.rows, [{ productId: '3000000000000000002', name: '测试商品乙', image: 'https://example.invalid/p2.png', liveCount: 2, amount: 1234 }]);
    assert.deepEqual(b.new_pay_ucnt_board.amount, { key: 'new_pay_ucnt', unit: 'number', unitName: 'count' });
    assert.equal(b.new_pay_ucnt_board.rows[0].amount, 17);
    assert.deepEqual(Object.values(BOARDS).map((x) => x.amount), ['pay_amt', 'gpm', 'new_pay_ucnt']);
});

test('live-review: an account with no live session answers empty trend, table and boards — a result, not an error; the page-level lists themselves must still be there', async () => {
    const r = await go(['--author-id', AUTHOR], fakeTransport(answerFor(EMPTY)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().trend.points, []);
    assert.deepEqual(r.json().table.rows, []);
    assert.deepEqual(Object.values(r.json().products.boards).map((b) => b.rows), [[], [], []]);
    for (const [part, fn] of [['trend', (a) => { delete a.data.index_trend.trends; }], ['table', (a) => { delete a.data.data_result; }], ['products', (a) => { delete a.data.gpm_board; }]]) {
        const bad = await go(['--author-id', AUTHOR, '--part', part], fakeTransport(answerFor({ [part]: damaged(EMPTY[part], fn) })));
        assert.equal(bad.code, 1, part);
        assert.match(bad.err, /SCHEMA_MISMATCH/, part);
    }
});

// ---- live-review: contract violations -----------------------------------------------------------------------------------------------------------------

const BREAKERS = {
    overview: {
        'data missing': (a) => { delete a.data; },
        'author_info missing': (a) => { delete a.data.author_info; },
        'author_id a number': (a) => { a.data.author_info.author_id = 71234567890123; },
        'author_level text': (a) => { a.data.author_info.author_level = 'high'; },
        'industry_name missing': (a) => { delete a.data.author_info.industry_name; },
        'index_data missing': (a) => { delete a.data.index_data; },
        'index_data an object': (a) => { a.data.index_data = {}; },
        'an index without index_name': (a) => { delete a.data.index_data[0].index_name; },
        'an index listed twice': (a) => { a.data.index_data[1].index_name = 'live_cnt'; },
        'a value without unit': (a) => { delete a.data.index_data[1].value.unit; },
        'a value that is text': (a) => { a.data.index_data[1].value.value = '5'; },
        'a number unit without a value': (a) => { delete a.data.index_data[1].value.value; },
        'a nan unit with a text value': (a) => { a.data.index_data[0].value.value = 'x'; },
        'value missing': (a) => { delete a.data.index_data[1].value; },
        'change_value missing': (a) => { delete a.data.index_data[1].change_value; },
        'a total_value with a unit but no value': (a) => { a.data.index_data[1].total_value = { unit: 'number' }; },
        'index_display missing': (a) => { delete a.data.index_data[1].index_display; },
    },
    cards: {
        'card_list missing': (a) => { delete a.data.card_list; },
        'a card without index_value': (a) => { delete a.data.card_list[0].index_value; },
        'a card without excellent_value': (a) => { delete a.data.card_list[0].excellent_value; },
        'a card without change': (a) => { delete a.data.card_list[0].change; },
        'a card listed twice': (a) => { a.data.card_list[1].index_name = 'pay_amt'; },
        'an index_value text': (a) => { a.data.card_list[0].index_value.value = 'x'; },
        'an empty unit': (a) => { a.data.card_list[0].index_value.unit = ''; },
    },
    abnormal: {
        'ad_roi_info missing': (a) => { delete a.data.ad_roi_info; },
        'version text': (a) => { a.data.ad_roi_info.version = '2'; },
        'days_cnt a number': (a) => { a.data.days_cnt = 7; },
        'flow_fluctuate_cnt text': (a) => { a.data.flow_fluctuate_cnt = '3'; },
        'flow_low_cnt with a fraction': (a) => { a.data.flow_low_cnt = 1.5; },
        'room_info missing': (a) => { delete a.data.room_info; },
        'room_info a list': (a) => { a.data.room_info = []; },
    },
    indexes: {
        'index_list missing': (a) => { delete a.data.index_list; },
        'an index without code': (a) => { delete a.data.index_list[0].index_code; },
        'a code listed twice': (a) => { a.data.index_list[1].index_code = 'watch_ucnt'; },
        'an index name that is a number': (a) => { a.data.index_list[0].index_name = 5; },
    },
    roi: { 'ad_roi_info missing': (a) => { delete a.data.ad_roi_info; }, 'version missing': (a) => { delete a.data.ad_roi_info.version; } },
    trend: {
        'index_trend missing': (a) => { delete a.data.index_trend; },
        'unit missing': (a) => { delete a.data.index_trend.unit; },
        'the unit map does not name the requested index': (a) => { a.data.index_trend.unit = { pay_amt: 'price' }; },
        'the unit is empty': (a) => { a.data.index_trend.unit.watch_ucnt = ''; },
        'trends missing': (a) => { delete a.data.index_trend.trends; },
        'trends an object': (a) => { a.data.index_trend.trends = {}; },
        'a point that is null': (a) => { a.data.index_trend.trends[0] = null; },
        'a point without vertical': (a) => { delete a.data.index_trend.trends[0].vertical; },
        'a vertical that is text': (a) => { a.data.index_trend.trends[0].vertical = '120'; },
        'a point without horizontal': (a) => { delete a.data.index_trend.trends[0].horizontal; },
        'a horizontal that is an object': (a) => { a.data.index_trend.trends[0].horizontal = {}; },
        'a point without point_name': (a) => { delete a.data.index_trend.trends[0].point_name; },
        'a date_time with a fraction': (a) => { a.data.index_trend.trends[0].date_time = 1.5; },
        'a display_name that is a number': (a) => { a.data.index_trend.trends[0].display_name = 5; },
        'a problem room without room_id': (a) => { delete a.data.index_trend.trends[1].problem_room_info.room_id; },
        'a problem room id that is not digits': (a) => { a.data.index_trend.trends[1].problem_room_info.room_id = 'x'; },
        'a problem room that is a list': (a) => { a.data.index_trend.trends[1].problem_room_info = []; },
    },
    table: {
        'data_head missing': (a) => { delete a.data.data_head; },
        'a head without index_name': (a) => { delete a.data.data_head[0].index_name; },
        'a column listed twice': (a) => { a.data.data_head[1].index_name = 'live_show_cnt'; },
        'data_result missing': (a) => { delete a.data.data_result; },
        'data_result an object': (a) => { a.data.data_result = {}; },
        'index_groups missing': (a) => { delete a.data.index_groups; },
        'a group that is null': (a) => { a.data.index_groups[0] = null; },
        'a group without group_name': (a) => { delete a.data.index_groups[0].group_name; },
        'a group list that is an object': (a) => { a.data.index_groups[0].list = {}; },
        'index_selected missing': (a) => { delete a.data.index_selected; },
        'an index_selected entry that is a number': (a) => { a.data.index_selected[0] = 5; },
        'a row that is null': (a) => { a.data.data_result[0] = null; },
        'a row without room_id': (a) => { delete a.data.data_result[0].room_id; },
        'a room_id that is a number': (a) => { a.data.data_result[0].room_id = 7100000000000000001; },
        'a room listed twice': (a) => { a.data.data_result[1].room_id = a.data.data_result[0].room_id; },
        'a row without room_title': (a) => { delete a.data.data_result[0].room_title; },
        'a metric that is text': (a) => { a.data.data_result[0].watch_cnt = '400'; },
        'a metric without unit': (a) => { a.data.data_result[0].watch_cnt = { value: 400 }; },
        'a metric with a unit and no value': (a) => { a.data.data_result[0].watch_cnt = { unit: 'number' }; },
        'live_duration text': (a) => { a.data.data_result[0].live_duration = 5400; },
        'diagnosis_result a string': (a) => { a.data.data_result[0].diagnosis_result = 'x'; },
        'diagnosis_result with a number in it': (a) => { a.data.data_result[0].diagnosis_result = ['a', 5]; },
        'operation a list': (a) => { a.data.data_result[0].operation = []; },
        'show_detail text': (a) => { a.data.data_result[0].operation.show_detail = 'true'; },
        'operation.live_room_id not digits': (a) => { a.data.data_result[0].operation.live_room_id = 'x'; },
    },
    products: {
        'a board missing': (a) => { delete a.data.pay_amt_board; },
        'a board an object': (a) => { a.data.gpm_board = {}; },
        'a row that is null': (a) => { a.data.pay_amt_board[0] = null; },
        'a row without product_id': (a) => { delete a.data.pay_amt_board[0].product_id; },
        'a product_id that is a number': (a) => { a.data.pay_amt_board[0].product_id = 3000000000000000001; },
        'a row without product_name': (a) => { delete a.data.pay_amt_board[0].product_name; },
        'a row without ecom_live_cnt': (a) => { delete a.data.pay_amt_board[0].ecom_live_cnt; },
        'ecom_live_cnt text': (a) => { a.data.pay_amt_board[0].ecom_live_cnt = '4'; },
        'a row without its board\'s amount': (a) => { delete a.data.gpm_board[0].gpm; },
        'a row with ANOTHER board\'s amount only': (a) => { a.data.gpm_board[0] = { ...a.data.gpm_board[0], pay_amt: 5 }; delete a.data.gpm_board[0].gpm; },
        'an amount that is text': (a) => { a.data.new_pay_ucnt_board[0].new_pay_ucnt = '17'; },
        'a product listed twice on a board': (a) => { a.data.pay_amt_board.push(JSON.parse(JSON.stringify(a.data.pay_amt_board[0]))); },
    },
};

test('live-review: a changed answer is SCHEMA_MISMATCH (exit 1, nothing printed) for every part — never "no data"', async () => {
    let n = 0;
    for (const [part, cases] of Object.entries(BREAKERS)) {
        for (const [what, fn] of Object.entries(cases)) {
            const r = await go(['--author-id', AUTHOR, '--part', part], fakeTransport(answerFor({ [part]: damaged(FIX[part], fn) })));
            assert.equal(r.code, 1, `${part}: ${what}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, `${part}: ${what}`);
            assert.equal(r.out, '', `${part}: ${what}: nothing is printed`);
            n += 1;
        }
    }
    for (const [part, cases] of Object.entries(BREAKERS)) assert.ok(Object.keys(cases).length >= 2, `${part} has breakers`);
    assert.ok(n >= 80, `${n} breakers`);
});

test('live-review: the first part that breaks ends the run and nothing of the parts before it is printed as if it were the whole', async () => {
    const r = await go(['--author-id', AUTHOR], fakeTransport(answerFor({ roi: damaged(FIX.roi, (a) => { delete a.data.ad_roi_info; }) })));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
});

test('live-review: the platform\'s own refusal passes through with its code and words; a login answer is 77 — each stops the run at that request', async () => {
    const seen = [];
    const refuse = fakeTransport((req) => { seen.push(new URL(req.url).pathname); return new URL(req.url).pathname === PATHS.cards ? { st: 100704, msg: '测试：服务器错误' } : FIX.overview; });
    const a = await go(['--author-id', AUTHOR], refuse);
    assert.equal(a.code, 1);
    assert.match(a.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
    assert.deepEqual(seen, [PATHS.overview, PATHS.cards], 'the run stopped at the request that got the refusal');
    const login = await go(['--author-id', AUTHOR], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('live-review: --raw keeps every platform answer by part name (and still checks them)', async () => {
    const r = await go(['--author-id', AUTHOR, '--raw'], fakeTransport(answerFor()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(Object.keys(r.json().response), ORDER);
    assert.deepEqual(r.json().response.trend, FIX.trend);
    assert.equal(r.json().overview, undefined);
    const broken = await go(['--author-id', AUTHOR, '--raw'], fakeTransport(answerFor({ roi: damaged(FIX.roi, (a) => { delete a.data; }) })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('live-review: usage errors send nothing and open no transport — the account is required and digits, --part and --index are own keys only', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    const argvs = [
        [], ['--author-id'], ['--author-id', 'abc'], ['--author-id', '0123'], ['--author-id', '-5'], ['--author-id', '1.5'], ['--author-id', '7123456789012345678901234567890123'], ['--author-id', ''],
        ['--author-id', AUTHOR, '--part', 'constructor'], ['--author-id', AUTHOR, '--part', '__proto__'], ['--author-id', AUTHOR, '--part', 'toString'], ['--author-id', AUTHOR, '--part', 'all'], ['--author-id', AUTHOR, '--part', ''],
        ['--author-id', AUTHOR, '--index', 'constructor'], ['--author-id', AUTHOR, '--index', '__proto__'], ['--author-id', AUTHOR, '--index', 'hasOwnProperty'], ['--author-id', AUTHOR, '--index', 'gpm'], ['--author-id', AUTHOR, '--index', ''],
        ['--author-id', AUTHOR, '--date', '2026-09-27'], ['--author-id', AUTHOR, '--data-range', '1'], ['--author-id', AUTHOR, '--limit', '1'], ['--author-id', AUTHOR, '--transport', 'browser'], ['--author-id', AUTHOR, 'extra'],
    ];
    for (const argv of argvs) {
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('live-review over HTTP: the same eight GETs through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request (the first part), never "no live session"', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(({ url }) => { const name = ORDER.find((p) => PATHS[p] === url.pathname); return JSON.parse(JSON.stringify(FIX[name])); });
    const a = await runHttpMain(['compass', 'live-review', '--author-id', AUTHOR, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), ORDER.map((p) => PATHS[p]));
    assert.equal(a.json().transport.kind, 'http');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttpMain(['compass', 'live-review', '--author-id', AUTHOR, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry, and the run stopped at the first part');
    assert.equal(b.out, '');
});

test('live-review: the fixture tells its fields apart — every figure of the five captured parts is its own number, and each enumeration (unit word, board) occurs', () => {
    const nums = [
        ...FIX.overview.data.index_data.flatMap((d) => [d.value.value, d.change_value.value, d.total_value.value].filter((v) => v !== undefined)),
        ...FIX.cards.data.card_list.flatMap((c) => [c.index_value.value, c.excellent_value.value]),
    ];
    // the nan-unit zeros are the platform's "no value" and repeat on purpose; every other number differs
    const real = [...FIX.overview.data.index_data.filter((d) => d.value.unit !== 'nan').map((d) => d.value.value), ...FIX.cards.data.card_list.flatMap((c) => [c.index_value.value, c.excellent_value.value])].filter((v) => v !== 0);
    assert.equal(new Set(real).size, real.length);
    assert.ok(nums.length > 10);
    const units = new Set([...FIX.overview.data.index_data.map((d) => d.value.unit), ...FIX.cards.data.card_list.map((c) => c.index_value.unit)]);
    assert.deepEqual([...units].sort(), ['nan', 'number', 'price', 'ratio', 'time']);
    assert.equal(new Set(Object.values(BOARDS).map((b) => b.amount)).size, 3);
});

test('live-review and live-accounts: help says what they read, the window, which rows are grade B and what was not verified; both are read commands', () => {
    for (const [name, mod] of Object.entries({ 'live-accounts': liveAccounts, 'live-review': liveReview })) {
        assert.match(mod.help.split('\n')[0], new RegExp(`^dy compass ${name} — .* \\(read only\\)$`), name);
        assert.match(mod.help, /Not verified/, name);
        assert.equal(Object.hasOwn(mod.options, 'execute'), false, name);
    }
    assert.match(liveReview.help, /grade B/);
    assert.match(liveReview.help, /--author-id <id>/);
    assert.match(liveReview.help, /nan = no value/);
});
