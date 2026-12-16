import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as liveAccounts from '../src/commands/compass/live-accounts.mjs';
import * as liveReview from '../src/commands/compass/live-review.mjs';
import { BOARDS, productsOf, tableOf, trendOf } from '../src/commands/compass/live-common.mjs';
import { NOW, damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import {
    LATEST_EARLY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 直播复盘 (live-accounts, live-review). Every id, name and number here is made up. Five parts of live-review use the answer shapes the 2026-09-28 captures showed; the trend, the
// table and the product boards were EMPTY in the capture (the account had no live session), so their rows here follow the page's own front-end code (evidence grade B) and say so in
// the test names. The clock is the harness's (2026-09-29 10:00 Beijing): the window is 2026-09-22 … 2026-09-28, p_date the epoch of 2026-09-28 00:00 Beijing.
//
// live-review reads its page's date picker first (src/commands/compass/picker-window.mjs): the 直播复盘 page (/shop/live-review) has one picker, shop_live_review. The stand-in platform answers
// its configuration (the usual one: the last day with data is yesterday of the clock, so the windows below are the usual ones); the section at the end of the file runs the command with a last
// day with data two days before today. live-accounts has no window and reads no configuration.

const COMMANDS = { compass: { 'live-accounts': liveAccounts, 'live-review': liveReview } };
/** A stand-in platform that also answers the 直播复盘 page's date configuration (the usual one unless `picker` gives another): live-review reads it first; its requests do not reach `sent`. */
const liveFake = (handler, picker = true) => fakeTransport(handler, { picker });
// the picker, as a literal: the page asks GET data_range_v2 with these two values (capture live-review.json, record 77)
const LIVE_PICKER = { biz: 'shop_live_review', path: '/shop/live-review' };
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
    const fake = liveFake(answerFor());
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
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(r.json().authorId, AUTHOR);
});

test('live-review: --part sends that one request only; --index changes only the trend\'s index_code', async () => {
    for (const part of ORDER) {
        const fake = liveFake(answerFor());
        const r = await go(['--author-id', AUTHOR, '--part', part], fake);
        assert.equal(r.code, 0, `${part}: ${r.err}`);
        assert.equal(fake.sent.length, 1, part);
        assert.equal(new URL(fake.sent[0].url).pathname, PATHS[part]);
        assert.deepEqual(Object.keys(r.json()).filter((k) => ORDER.includes(k)), [part]);
    }
    for (const code of ['pay_ucnt', 'pay_amt', 'live_duration', 'watch_ucnt_per_hour', 'pay_amt_per_hour']) {
        const fake = liveFake(answerFor({ trend: env({ index_trend: { unit: { [code]: 'number' }, trends: [] } }) }));
        const r = await go(['--author-id', AUTHOR, '--part', 'trend', '--index', code], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(query(fake.sent[0]).index_code, code);
        assert.equal(r.json().trend.index, code);
    }
    const other = await go(['--author-id', AUTHOR, '--part', 'cards', '--index', 'pay_amt'], liveFake(answerFor()));
    assert.equal(other.code, 0, 'the index option is only read by the trend');
});

// ---- live-review: projections ------------------------------------------------------------------------------------------------------------------------

test('live-review overview: the account and the four indexes, each figure read as itself — a unit of nan carries no number (value null) even with one beside it, total_value {} is null', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'overview'], liveFake(answerFor()));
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
    const r = await go(['--author-id', AUTHOR, '--part', 'cards'], liveFake(answerFor({ cards: zero })));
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
    const r = await go(['--author-id', AUTHOR], liveFake(answerFor({ abnormal: flagged })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().abnormal, { days: '近7天', flowFluctuateCount: 3, flowLowCount: 1, roiVersion: 2, roomInfo: { room_id: '7100000000000000009', whatever: 1 } });
    assert.deepEqual(r.json().indexes.indexes, [['watch_ucnt', '观看人数'], ['pay_ucnt', '成交人数'], ['pay_amt', '成交金额'], ['live_duration', '开播时长'], ['watch_ucnt_per_hour', '小时观看'], ['pay_amt_per_hour', '小时成交']].map(([code, name]) => ({ code, name })));
    assert.deepEqual(r.json().roi, { roiVersion: 4 });
});

test('live-review trend (rows per the page\'s code, grade B): points, the flagged point\'s problem room, optional fields null', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'trend'], liveFake(answerFor()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().trend, {
        index: 'watch_ucnt', unit: { word: 'number', name: 'count' },
        points: [
            { label: '09/27', value: 120, series: '本场', timestamp: 1790000000, name: '观看人数', problemRoom: null },
            { label: '09/28', value: 240.5, series: '本场', timestamp: 1790086400, name: '观看人数', problemRoom: { roomId: '7100000000000000001', startTime: 1790086000, problemIndex: { index_name: '观看', index_value: { value: 3, unit: 'number' } } } },
        ],
    });
    const bare = damaged(FIX.trend, (a) => { a.data.index_trend.trends = [{ horizontal: 7, vertical: 0, point_name: 1 }]; });
    const b = await go(['--author-id', AUTHOR, '--part', 'trend'], liveFake(answerFor({ trend: bare })));
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().trend.points, [{ label: 7, value: 0, series: 1, timestamp: null, name: null, problemRoom: null }], 'a number label is kept, a real 0 stays 0');
});

test('live-review table (rows per the page\'s code, grade B): the columns, the groups, the rows with their figures — a nan figure is null, a missing one null, live_start_ts is not a metric column', async () => {
    const r = await go(['--author-id', AUTHOR, '--part', 'table'], liveFake(answerFor()));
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
    const r = await go(['--author-id', AUTHOR, '--part', 'products'], liveFake(answerFor()));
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
    const r = await go(['--author-id', AUTHOR], liveFake(answerFor(EMPTY)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().trend.points, []);
    assert.deepEqual(r.json().table.rows, []);
    assert.deepEqual(Object.values(r.json().products.boards).map((b) => b.rows), [[], [], []]);
    for (const [part, fn] of [['trend', (a) => { delete a.data.index_trend.trends; }], ['table', (a) => { delete a.data.data_result; }], ['products', (a) => { delete a.data.gpm_board; }]]) {
        const bad = await go(['--author-id', AUTHOR, '--part', part], liveFake(answerFor({ [part]: damaged(EMPTY[part], fn) })));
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
            const r = await go(['--author-id', AUTHOR, '--part', part], liveFake(answerFor({ [part]: damaged(FIX[part], fn) })));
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
    const r = await go(['--author-id', AUTHOR], liveFake(answerFor({ roi: damaged(FIX.roi, (a) => { delete a.data.ad_roi_info; }) })));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
});

test('live-review: the platform\'s own refusal passes through with its code and words; a login answer is 77 — each stops the run at that request', async () => {
    const seen = [];
    const refuse = liveFake((req) => { seen.push(new URL(req.url).pathname); return new URL(req.url).pathname === PATHS.cards ? { st: 100704, msg: '测试：服务器错误' } : FIX.overview; });
    const a = await go(['--author-id', AUTHOR], refuse);
    assert.equal(a.code, 1);
    assert.match(a.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
    assert.deepEqual(seen, [PATHS.overview, PATHS.cards], 'the run stopped at the request that got the refusal');
    const login = await go(['--author-id', AUTHOR], liveFake(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('live-review: --raw keeps every platform answer by part name (and still checks them)', async () => {
    const r = await go(['--author-id', AUTHOR, '--raw'], liveFake(answerFor()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(Object.keys(r.json().response), ORDER);
    assert.deepEqual(r.json().response.trend, FIX.trend);
    assert.equal(r.json().overview, undefined);
    const broken = await go(['--author-id', AUTHOR, '--raw'], liveFake(answerFor({ roi: damaged(FIX.roi, (a) => { delete a.data; }) })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('live-review: usage errors send nothing and open no transport — the account is required and digits, --part and --index are own keys only', async () => {
    const fake = liveFake(() => { throw new Error('nothing may be sent'); });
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
    const ok = fakeFetch(withPickerFetch(({ url }) => { const name = ORDER.find((p) => PATHS[p] === url.pathname); return JSON.parse(JSON.stringify(FIX[name])); }));
    const a = await runHttpMain(['compass', 'live-review', '--author-id', AUTHOR, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [RANGE, ...ORDER.map((p) => PATHS[p])], 'the page\'s date configuration first, then the eight parts');
    assert.equal(a.json().transport.kind, 'http');
    const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const b = await runHttpMain(['compass', 'live-review', '--author-id', AUTHOR, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: () => Date.parse('2026-09-29T10:00:00+08:00') } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(empty).length, 1, 'no retry, and the run stopped at the first part (after the one configuration read)');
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

// ---- live-review reads its page's date picker first --------------------------------------------------------------------------------------------
// The 直播复盘 page (/shop/live-review) asks GET data_range_v2 with data_type shop_live_review and that path before it asks for the account list or any review part (capture live-review.json: the
// configuration at record 77, account_list at 78, the review parts at 92 … 109), and every part is asked with the picker's value (page code shop_live_review.543fad5a.js: the picker @3795, its onChange
// @4778 puts { date_type, begin_date, end_date, is_activity, p_date } into the page's common parameters, p_date being the configuration's own max_date). `compass live-review` needs --author-id, so the
// 02:38 sweep on 2026-10-10 did not run it (exit 2); run at 03:18 the same night with an author id from live-accounts, with the 7 days ending "yesterday" by the clock (2026-10-09), it was accepted (exit 0, 8 requests).

const LIVE_BASE = 'https://compass.jinritemai.com/compass_api/content_live/shop/live_review';
/** What the command sent with the test clock BEFORE it read the configuration (printed from the parent commit, author 71234567890123): the usual case must still send exactly this. */
const BASE_BEFORE = 'data_range=0&date_type=21&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&is_activity=false&p_date=1790524800&app_id=1128&author_id=71234567890123';
const URLS_BEFORE = [
    `${LIVE_BASE}/account_overview?${BASE_BEFORE}`,
    `${LIVE_BASE}/formula_info?${BASE_BEFORE}`,
    `${LIVE_BASE}/abnormal_overview?${BASE_BEFORE}`,
    `${LIVE_BASE}/query_index?${BASE_BEFORE}`,
    `${LIVE_BASE}/roi_info?${BASE_BEFORE}`,
    `${LIVE_BASE}/live_trend?${BASE_BEFORE}&index_code=watch_ucnt`,
    `${LIVE_BASE}/trend_analysis_table?${BASE_BEFORE}&index_selected=&sort_field=&is_asc=false`,
    `${LIVE_BASE}/product_board_v2?${BASE_BEFORE}`,
];
const HEADERS_BEFORE = [[['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], ...Array.from({ length: 7 }, () => [['Agw-Js-Conv', 'str']])];
const epochDay = (day) => String(Date.parse(`${day}T00:00:00+08:00`) / 1000);
const earlyFake = (answers = answerFor()) => liveFake(answers, { config: pickerConfig({ latest: LATEST_EARLY }) });
const WINDOW_EARLY = { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' };

test('live-review: the first request is the page\'s date configuration (shop_live_review, /shop/live-review); the eight parts follow with the dates the configuration gives - a last day with data two days before today, no request carries yesterday - and the result and ONE note say so', async () => {
    const fake = earlyFake();
    const r = await go(['--author-id', AUTHOR], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, ...ORDER.map((p) => PATHS[p])], 'the configuration alone first, once, then the eight parts in the page\'s order');
    assertConfigRequest(fake.order[0], LIVE_PICKER);
    assert.deepEqual(liveReview.PICKER, LIVE_PICKER);
    for (const req of fake.sent) {
        const q = query(req);
        assert.deepEqual([q.date_type, q.begin_date, q.end_date, q.p_date], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00', epochDay('2026-09-27')], new URL(req.url).pathname);
    }
    assert.doesNotMatch(fake.sent.map((x) => x.url).join('\n'), /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, WINDOW_EARLY);
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘直播复盘: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('live-review: the note is on stderr BEFORE the first part is asked - not after the parts, not after the first one, not when the transport closes - and it stays the only note whichever part the platform refuses', async () => {
    // At night the case the note explains is a part being refused (st 100008 for the clock's window): the note must already be there when the part request is made, and be the only one. live-review is the one
    // command of its family that calls pickerWindow itself, so the shared runners' ordering tests (compass-picker-runners.test.mjs) do not cover it.
    const note = '[WINDOW_NOT_YESTERDAY] 罗盘直播复盘: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n';
    const notes = (text) => text.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length;
    for (const refused of ORDER) {
        for (const argv of [['--author-id', AUTHOR], ['--author-id', AUTHOR, '--part', refused]]) {
            const atRequest = [];
            const ok = answerFor();
            const fake = earlyFake((req) => {
                atRequest.push(fake.stderrNow());
                return new URL(req.url).pathname === PATHS[refused] ? { st: 100704, msg: '测试：服务器错误' } : ok(req);
            });
            const at = `${argv.slice(2).join(' ') || 'all parts'}, ${refused} refused`;
            const r = await go(argv, fake);
            assert.equal(r.code, 1, `${at}: ${r.err}`);
            assert.match(r.err, /\[PLATFORM_ERROR\] 罗盘直播复盘.+: st 100704 — 测试：服务器错误/, at);
            const asked = argv.includes('--part') ? 1 : ORDER.indexOf(refused) + 1;
            assert.deepEqual(atRequest, Array.from({ length: asked }, () => note), `${at}: the run ended at the refused part, and the note was already written when each part request was made`);
            assert.equal(notes(r.err), 1, `${at}: the only note`);
            assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), `${at}: before the refusal`);
            assert.equal(r.out, '', `${at}: no result`);
        }
    }
});

test('live-review: with a last day with data of yesterday every request is byte-for-byte the one sent before the configuration was read - the same URLs, the same per-endpoint headers, p_date included - and the run is silent', async () => {
    const fake = liveFake(answerFor());
    const r = await go(['--author-id', AUTHOR], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, ...ORDER.map((p) => PATHS[p])]);
    assert.deepEqual(fake.sent.map((x) => x.url), URLS_BEFORE);
    assert.deepEqual(fake.sent.map((x) => x.headers), HEADERS_BEFORE, 'only account_overview carries x-e2e-platform; the configuration read carries Agw-Js-Conv alone');
    for (const x of fake.sent) { assert.equal(x.method, 'GET'); assert.equal(x.body, null); }
    assert.equal(r.err, '');
    assert.equal(r.json().window.endsYesterday, true);
    // the picker's own rule when the configuration has no entry for 近7天: the 7 days ending the last day with data - the same window
    const bare = liveFake(answerFor(), { config: pickerConfig({ without: [21] }) });
    const b = await go(['--author-id', AUTHOR], bare);
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(bare.sent.map((x) => x.url), URLS_BEFORE);
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('live-review: p_date is the epoch of the configuration\'s own max_date, as the page sends it (its onChange: p_date = the picker configuration\'s max_date) - not recomputed from the clock', async () => {
    // the usual case and the early case: the window ends on the configuration's max_date, so p_date is the epoch of the window's last day
    const early = earlyFake();
    await go(['--author-id', AUTHOR, '--part', 'cards'], early);
    assert.equal(query(early.sent[0]).p_date, '1790438400', '2026-09-27 00:00 Beijing');
    // a configuration whose entry for 近7天 ends one day BEFORE its max_date (not seen on the platform): the window ends where the entry ends, p_date stays the configuration's max_date
    const own = liveFake(answerFor(), { config: pickerConfig({ own: { 21: { from: '2026-09-21', to: '2026-09-27' } } }) });
    const o = await go(['--author-id', AUTHOR, '--part', 'cards'], own);
    assert.equal(o.code, 0, o.err);
    assert.deepEqual([query(own.sent[0]).end_date, query(own.sent[0]).p_date], ['2026/09/27 00:00:00', epochDay('2026-09-28')]);
    assert.deepEqual([o.json().window.end, o.json().window.latestDate], ['2026-09-27', '2026-09-28']);
    // a configuration with no max_date (0) but a range of its own for 近7天 (not seen either): the page would send p_date 0; the command keeps the one value it has always sent, the window's last day
    const none = liveFake(answerFor(), { config: pickerConfig({ latest: 0, own: { 21: { from: '2026-09-22', to: '2026-09-28' } } }) });
    const n = await go(['--author-id', AUTHOR, '--part', 'cards'], none);
    assert.equal(n.code, 0, n.err);
    assert.deepEqual([query(none.sent[0]).end_date, query(none.sent[0]).p_date], ['2026/09/28 00:00:00', epochDay('2026-09-28')]);
    assert.equal(n.json().window.latestDate, null);
});

test('live-review: a configuration that cannot be read ends the run with its own error before any part is asked - nothing falls back to yesterday, nothing is sent twice', async () => {
    for (const [what, f] of Object.entries(configFailures('罗盘直播复盘', { otherShape: FIX.overview }))) {
        for (const argv of [['--author-id', AUTHOR], ['--author-id', AUTHOR, '--part', 'trend']]) {
            const fake = liveFake(() => { throw new Error('must not send'); }, { config: f.config, status: f.status ?? 200 });
            const r = await go(argv, fake);
            assert.equal(r.code, f.code, `${what} ${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, f.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
            assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
            assert.equal(fake.sent.length, 0, what);
            assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
        }
    }
});

test('live-review: --part and --raw change nothing about the window - the configuration is read once, whatever the parts; a usage error is raised before the transport exists', async () => {
    for (const part of ORDER) {
        const one = earlyFake();
        const r = await go(['--author-id', AUTHOR, '--part', part], one);
        assert.equal(r.code, 0, `${part}: ${r.err}`);
        assert.deepEqual(pathsOf(one.order), [RANGE, PATHS[part]], `--part ${part}: one configuration read, then that part`);
        assert.deepEqual([query(one.sent[0]).end_date, query(one.sent[0]).p_date], ['2026/09/27 00:00:00', epochDay('2026-09-27')], part);
        assert.equal(r.err.split('\n').filter(Boolean).length, 1, `${part}: and one note`);
    }
    const raw = earlyFake();
    const w = await go(['--author-id', AUTHOR, '--raw'], raw);
    assert.equal(w.code, 0, w.err);
    assert.deepEqual(pathsOf(raw.order), [RANGE, ...ORDER.map((p) => PATHS[p])]);
    assert.deepEqual(Object.keys(w.json().response), ORDER);
    assert.deepEqual(w.json().window, WINDOW_EARLY);
    const none = liveFake(() => { throw new Error('must not send'); });
    for (const argv of [[], ['--author-id', 'abc'], ['--author-id', AUTHOR, '--part', 'all']]) assert.equal((await go(argv, none)).code, 2, argv.join(' '));
    assert.deepEqual([none.order.length, none.box.made], [0, 0], 'not even the configuration is read');
});

test('live-review over HTTP: the configuration is read first through fetch in the picker\'s form, then the eight parts with its window; a wall on the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: COMMANDS, now: NOW };
    const args = ['compass', 'live-review', '--author-id', AUTHOR, '--transport', 'http', '--session-file', file];
    const early = fakeFetch(withPickerFetch(({ url }) => { const name = ORDER.find((p) => PATHS[p] === url.pathname); return JSON.parse(JSON.stringify(FIX[name])); }, () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttpMain(args, { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((x) => new URL(x.url).pathname), [RANGE, ...ORDER.map((p) => PATHS[p])]);
    const [first, ...rest] = early.calls;
    assert.equal(first.method, 'GET');
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', LIVE_PICKER.biz], ['path', LIVE_PICKER.path]]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.deepEqual(rest.map((x) => new URL(x.url).searchParams.get('end_date')), ORDER.map(() => '2026/09/27 00:00:00'));
    assert.deepEqual(rest.map((x) => new URL(x.url).searchParams.get('p_date')), ORDER.map(() => epochDay('2026-09-27')));
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 9, 'the configuration read is one request more than the eight parts');
    assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttpMain(args, { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
});

// -- an OPTIONAL field sent as null reads as "not there", like the other optional fields of the same rows (audit P2-8); a required one, or a wrong type, is still a changed answer --------------

test('live-review rows: optional fields sent as null read as null (room_cover, live_start_time, operation.*, product_img, problem_room_info.start_time / problem_index); a wrong type and a required null are SCHEMA_MISMATCH', () => {
    const ROOM = '7100000000000000001';
    const trend = (room) => ({ data: { index_trend: { unit: { watch_cnt: 'number' }, trends: [{ horizontal: '09/28', vertical: 1, point_name: '本场', problem_room_info: { room_id: ROOM, ...room } }] } } });
    assert.deepEqual(trendOf(trend({ start_time: null, problem_index: null }), 'x', 'watch_cnt').points[0].problemRoom, { roomId: ROOM, startTime: null, problemIndex: null });
    assert.deepEqual(trendOf(trend({}), 'x', 'watch_cnt').points[0].problemRoom, { roomId: ROOM, startTime: null, problemIndex: null });
    assert.equal(trendOf(trend({ start_time: 1790086000 }), 'x', 'watch_cnt').points[0].problemRoom.startTime, 1790086000);
    assert.throws(() => trendOf(trend({ start_time: 'soon' }), 'x', 'watch_cnt'), /SCHEMA_MISMATCH/);
    assert.throws(() => trendOf(trend({ room_id: null }), 'x', 'watch_cnt'), /SCHEMA_MISMATCH/);

    const table = (row) => ({ data: { data_head: [{ index_name: 'watch_cnt', index_display: '观看人数' }], index_groups: [], index_selected: [], data_result: [{ room_id: ROOM, room_title: '测试直播间一', ...row }] } });
    const nulls = tableOf(table({ room_cover: null, live_start_time: null, live_duration: null, watch_cnt: null, diagnosis_result: null, operation: { show_detail: null, live_room_id: null, diagnose_flow_decline: null, diagnose_flow_low: null } }), 'x').rows[0];
    assert.deepEqual(nulls, { roomId: ROOM, title: '测试直播间一', cover: null, startTime: null, duration: null, metrics: { watch_cnt: null }, diagnosis: [], operation: { showDetail: null, liveRoomId: null, diagnoseFlowDecline: null, diagnoseFlowLow: null } });
    const full = tableOf(table({ room_cover: 'https://example.invalid/r1.png', live_start_time: '2026-09-27 20:00', operation: { show_detail: true, live_room_id: ROOM, diagnose_flow_decline: false, diagnose_flow_low: true } }), 'x').rows[0];
    assert.deepEqual([full.cover, full.startTime, full.operation], ['https://example.invalid/r1.png', '2026-09-27 20:00', { showDetail: true, liveRoomId: ROOM, diagnoseFlowDecline: false, diagnoseFlowLow: true }]);
    for (const [name, row] of Object.entries({
        'room_cover a number': { room_cover: 5 }, 'live_start_time an object': { live_start_time: {} }, 'show_detail text': { operation: { show_detail: 'yes' } },
        'live_room_id not digits': { operation: { live_room_id: 'x' } }, 'diagnose_flow_decline a number': { operation: { diagnose_flow_decline: 1 } }, 'diagnose_flow_low text': { operation: { diagnose_flow_low: 'no' } },
        'room_id null (required)': { room_id: null }, 'room_title null (required)': { room_title: null },
    })) assert.throws(() => tableOf(table(row), 'x'), /SCHEMA_MISMATCH/, name);

    const boards = (row) => ({ data: { pay_amt_board: [{ product_id: '3000000000000000001', product_name: '测试商品甲', ecom_live_cnt: 4, pay_amt: 88800, ...row }], gpm_board: [], new_pay_ucnt_board: [] } });
    assert.equal(productsOf(boards({ product_img: null }), 'x').boards.pay_amt_board.rows[0].image, null);
    assert.equal(productsOf(boards({}), 'x').boards.pay_amt_board.rows[0].image, null);
    assert.equal(productsOf(boards({ product_img: 'https://example.invalid/p1.png' }), 'x').boards.pay_amt_board.rows[0].image, 'https://example.invalid/p1.png');
    for (const [name, row] of Object.entries({ 'product_img a number': { product_img: 7 }, 'product_name null (required)': { product_name: null }, 'ecom_live_cnt null (required)': { ecom_live_cnt: null }, 'the amount null (required)': { pay_amt: null }, 'product_id null (required)': { product_id: null } })) {
        assert.throws(() => productsOf(boards(row), 'x'), /SCHEMA_MISMATCH/, name);
    }
});
