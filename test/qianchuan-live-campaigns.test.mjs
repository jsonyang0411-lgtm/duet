import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as liveCampaigns from '../src/commands/qianchuan/live-campaigns.mjs';
import {
    BID_VIEWS, LIVE_LIST_MODULES, LIVE_METRICS, STATUS_FILTERS, availabilityOf, hasDeliveryResults, hoursText, liveBody, livePage, liveRow, roomOf,
} from '../src/commands/qianchuan/live-common.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    AAVID, GFVERSION, HAS_PATH, LIST_PATH, bodyOf, fakeTransport, hasAnswer, liveAd, liveAnswer, operationBlock, pathOf, queryOf, roomEntry, runLive,
} from './qianchuan-live-helpers.mjs';

// `qianchuan uni-live-campaigns` (QC-03, the live plan list): the request equals, literally, the one the plan table's live view builds (index~39 `tr` + loader 825819 `b`
// + module 870436 `T`, see live-common.mjs); the projection of an answer in the shape the page's code and the captured product rows show; the answer contract; paging; usage
// errors before anything is made; --raw; the HTTP form. Every id, name and number is made up; no live answer was ever captured, so no fixture here is a capture.

const NAME = 'uni-live-campaigns';
const DAY = ['--start', '2026-09-30', '--end', '2026-09-30'];

/** The 35 names the page's `y()` builds from the live module's 17 selected columns (each column and its basic_metric, then stat_cost_for_roi2), written out literally. */
const METRICS = [
    'stat_cost', 'stat_cost_for_roi2_primary', 'total_prepay_and_pay_order_roi2', 'total_prepay_and_pay_order_roi2_primary',
    'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2_primary', 'total_pay_order_count_for_roi2', 'total_pay_order_count_for_roi2_primary',
    'total_cost_per_pay_order_for_roi2', 'total_cost_per_pay_order_for_roi2_primary', 'total_pay_order_gmv_for_roi2', 'total_pay_order_gmv_for_roi2_primary',
    'total_ecom_platform_subsidy_amount_for_roi2', 'total_ecom_platform_subsidy_amount_for_roi2_primary', 'stat_cost_for_overall_roi2', 'stat_cost_for_overall_roi2_primary',
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h_primary', 'total_cost_per_pay_order_settle_for_overall_roi2_1h',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h_primary', 'total_prepay_and_pay_settle_roi2_1h', 'total_prepay_and_pay_settle_roi2_1h_primary',
    'total_order_settle_amount_for_roi2_1h', 'total_order_settle_amount_for_roi2_1h_primary', 'total_order_settle_count_for_roi2_1h', 'total_order_settle_count_for_roi2_1h_primary',
    'total_cost_per_pay_order_settle_for_roi2_1h', 'total_cost_per_pay_order_settle_for_roi2_1h_primary', 'total_order_real_settle_amount_for_roi2_1h',
    'total_order_real_settle_amount_for_roi2_1h_primary', 'total_order_settle_amount_rate_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h_primary',
    'total_refund_order_gmv_for_roi2_1h_rate', 'total_refund_order_gmv_for_roi2_1h_rate_primary', 'stat_cost_for_roi2',
];

/**
 * The request the table's live view builds, written out from the page's code: keys in the order `tr` puts them (index~39 @72739: mar_goal … adlabScene, then what the live
 * branch's `T` adds — search, status), then the loader's `{ ...y, metrics, listModules, needRequestOptional, DiscardTotalNum }` (index~160 @36840: `metrics` is NOT among the `tr`
 * params, it comes right before listModules), the request layer's `_origin_ajax_` first and aavid last.
 */
const expectedBody = (over = {}) => ({
    _origin_ajax_: 1, mar_goal: 2, dataSetKey: 'site_promotion_list', page: 1, page_size: 20, order_by_type: 2, order_by_field: 'create_time',
    start_time: '2026-09-30 00:00:00', end_time: '2026-09-30 23:59:59', smartBidType: 0, adlabScene: 0,
    metrics: METRICS, listModules: [10, 4, 20, 25, 254, 25, 7], needRequestOptional: false, DiscardTotalNum: true, aavid: AAVID, ...over,
});

/** The key NAMES (no values) of the captured 推商品 list request of the same table (全店托管 view, evidence dir, read with evtool), in the order they were sent. */
const CAPTURED_PRODUCT_KEYS = ['_origin_ajax_', 'mar_goal', 'dataSetKey', 'page', 'page_size', 'order_by_type', 'order_by_field', 'start_time', 'end_time', 'smartBidType', 'adlabScene',
    'uniPromShopView', 'ad_status_filter_type', 'metrics', 'listModules', 'needRequestOptional', 'DiscardTotalNum', 'aavid'];

/** A platform: the has-delivery read answers per scene, the list read answers `list(req)`. */
const platform = ({ list = () => liveAnswer([]), has = null } = {}) => (req) => {
    const p = pathOf(req);
    if (p === HAS_PATH) return has ? has(req) : hasAnswer({ scene: queryOf(req).AdlabScene === '1' ? 1 : null });
    if (p === LIST_PATH) return list(req);
    return { status_code: 999, message: `unexpected ${p}` };
};

/** Run the command; every run asserts its cleanup (as many transports closed as made; a usage error made none). */
async function go(argv, fake, { expectMade = 1 } = {}) {
    const r = await runLive(argv, fake, { module: liveCampaigns, name: NAME });
    assert.equal(fake.state.closed, fake.state.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(fake.state.made, expectMade, `transports made (${argv.join(' ')})`);
    return r;
}
const lists = (fake) => fake.sent.filter((s) => pathOf(s) === LIST_PATH);
const hases = (fake) => fake.sent.filter((s) => pathOf(s) === HAS_PATH);

// ---------------------------------------------------------------------------------------------------------------------------------------
// The request

test('the request is the plan table\'s live view request, literally: path, method, query, and the body with its keys in the order the page builds them', async () => {
    const fake = fakeTransport(platform());
    const r = await go(['--bid', 'custom', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(hases(fake).length, 2, 'the two has-delivery reads the table makes first');
    const [req] = lists(fake);
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), LIST_PATH);
    assert.deepEqual(queryOf(req), { aavid: AAVID, gfversion: GFVERSION }, 'the account and the front-end version in the query, nothing else');
    assert.equal(req.body, JSON.stringify(expectedBody()), 'the very text the page would post (key order included)');
    assert.deepEqual(req.headers.map(([k]) => k), ['Content-Type']);
    assert.match(req.headers[0][1], /^application\/json/);
    // the request the table sends for this view has none of the 推商品 branch's keys
    for (const key of ['uniPromShopView', 'ad_cost_status', 'create_start_date', 'search_keyword', 'search_type', 'ad_status_filter_type', 'in_target_user']) assert.equal(Object.hasOwn(bodyOf(req), key), false, key);
    assert.deepEqual(r.json().listings[0].request, { mar_goal: 2, smartBidType: 0, adlabScene: 0, dataSetKey: 'site_promotion_list' });
});

test('the key order is the loader\'s: the table\'s own params, then metrics, listModules, needRequestOptional, DiscardTotalNum — the captured 推商品 request of the same table shows the same order, metrics included', () => {
    const base = { aavid: AAVID, smartBidType: 0, start: '2026-09-30', end: '2026-09-30', page: 1, pageSize: 20 };
    // the live branch has no uniPromShopView and sends the status filter only when it is not 0: every other key of the capture is there, in the capture's order
    assert.deepEqual(Object.keys(liveBody({ ...base, statusFilter: 21 })), CAPTURED_PRODUCT_KEYS.filter((k) => k !== 'uniPromShopView'));
    assert.deepEqual(Object.keys(liveBody(base)), CAPTURED_PRODUCT_KEYS.filter((k) => k !== 'uniPromShopView' && k !== 'ad_status_filter_type'));
    // the search keys come from the live branch's `T`, after the table's own params and before the status filter
    const all = Object.keys(liveBody({ ...base, search: 'x', statusFilter: 21 }));
    assert.deepEqual(all.slice(all.indexOf('adlabScene'), all.indexOf('metrics') + 1), ['adlabScene', 'search_keyword', 'search_type', 'ad_status_filter_type', 'metrics']);
    assert.ok(all.indexOf('metrics') > all.indexOf('adlabScene') && all.indexOf('metrics') < all.indexOf('listModules'), 'metrics is between the table\'s params and listModules');
});

test('the 放量 view differs only in smartBidType; with no --bid both views are asked, in the table\'s order, each with its own request', async () => {
    const fake = fakeTransport(platform());
    const r = await go(DAY, fake);
    assert.equal(r.code, 0, r.err);
    const reqs = lists(fake);
    assert.deepEqual(reqs.map((q) => bodyOf(q).smartBidType), [0, 7]);
    assert.equal(reqs[0].body, JSON.stringify(expectedBody({ smartBidType: 0 })));
    assert.equal(reqs[1].body, JSON.stringify(expectedBody({ smartBidType: 7 })));
    assert.deepEqual(r.json().listings.map((l) => [l.view, l.bid]), [['控成本投放', 'custom'], ['放量投放', 'nobid']]);
    const only = fakeTransport(platform());
    await go(['--bid', 'nobid', ...DAY], only);
    assert.deepEqual(lists(only).map((q) => bodyOf(q).smartBidType), [7]);
});

test('the table\'s search box and status filter: the search adds search_keyword and search_type (1 for a plan, 4 for a 抖音号), the status adds ad_status_filter_type only when it is not "all" — and after the layer\'s own keys', async () => {
    const searched = fakeTransport(platform());
    await go(['--bid', 'custom', '--search', '20260930_测试', ...DAY], searched);
    const body = bodyOf(lists(searched)[0]);
    assert.equal(body.search_keyword, '20260930_测试');
    assert.equal(body.search_type, 1, 'the box defaults to the plan');
    assert.deepEqual(Object.keys(body).slice(Object.keys(body).indexOf('adlabScene')), ['adlabScene', 'search_keyword', 'search_type', 'metrics', 'listModules', 'needRequestOptional', 'DiscardTotalNum', 'aavid']);
    const aweme = fakeTransport(platform());
    await go(['--bid', 'custom', '--search', '测试抖音号', '--search-type', 'aweme', ...DAY], aweme);
    assert.equal(bodyOf(lists(aweme)[0]).search_type, 4);
    const status = fakeTransport(platform());
    await go(['--bid', 'nobid', '--status', 'frozen', ...DAY], status);
    const withStatus = bodyOf(lists(status)[0]);
    assert.equal(withStatus.ad_status_filter_type, 21);
    assert.deepEqual(Object.keys(withStatus).slice(Object.keys(withStatus).indexOf('adlabScene')), ['adlabScene', 'ad_status_filter_type', 'metrics', 'listModules', 'needRequestOptional', 'DiscardTotalNum', 'aavid']);
    const all = fakeTransport(platform());
    await go(['--bid', 'nobid', '--status', 'all', ...DAY], all);
    assert.equal(Object.hasOwn(bodyOf(lists(all)[0]), 'ad_status_filter_type'), false, '"all" (0) is not sent, as the page does not send it');
    const both = fakeTransport(platform());
    const r = await go(['--bid', 'custom', '--search', 'x', '--status', 'deleted', ...DAY], both);
    assert.deepEqual(Object.keys(bodyOf(lists(both)[0])).filter((k) => ['search_keyword', 'search_type', 'ad_status_filter_type'].includes(k)), ['search_keyword', 'search_type', 'ad_status_filter_type']);
    assert.deepEqual(r.json().listings[0].request, { mar_goal: 2, smartBidType: 0, adlabScene: 0, dataSetKey: 'site_promotion_list', search_type: 1, ad_status_filter_type: 1 });
    assert.equal(r.json().filters.status, 'deleted');
    assert.deepEqual(r.json().filters.search, { kind: 'ad' }, 'the searched text itself is not echoed');
    assert.doesNotMatch(r.out, /"search_keyword"|"x"/);
});

test('the has-delivery reads are the table\'s own: GET, the account in the query, the second one with AdlabScene=1; --no-availability sends neither', async () => {
    const fake = fakeTransport(platform());
    await go(['--bid', 'custom', ...DAY], fake);
    const [first, second] = hases(fake);
    assert.equal(first.method, 'GET');
    assert.deepEqual(queryOf(first), { aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(queryOf(second), { AdlabScene: '1', aavid: AAVID, gfversion: GFVERSION });
    assert.equal(first.body, null);
    assert.deepEqual(fake.sent.map((s) => `${s.method} ${pathOf(s)}`), [`GET ${HAS_PATH}`, `GET ${HAS_PATH}`, `POST ${LIST_PATH}`], 'availability first, then the list');
    const off = fakeTransport(platform());
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], off);
    assert.deepEqual(off.sent.map((s) => `${s.method} ${pathOf(s)}`), [`POST ${LIST_PATH}`]);
    assert.equal(r.json().availability, null);
});

test('liveBody itself: refuses what the table never sends (another bid, a page below 1, a search kind or a status the table does not have)', () => {
    const base = { aavid: AAVID, smartBidType: 0, start: '2026-09-30', end: '2026-09-30', page: 1, pageSize: 20 };
    assert.equal(liveBody(base).mar_goal, 2);
    assert.deepEqual(LIVE_METRICS, METRICS, 'the metric list is the page\'s y() over the captured selected columns');
    assert.deepEqual(LIVE_LIST_MODULES, [10, 4, 20, 25, 254, 25, 7]);
    for (const bad of [{ smartBidType: 106 }, { smartBidType: '0' }, { page: 0 }, { pageSize: 0 }, { page: 1.5 }, { searchType: 2 }, { statusFilter: 99 }]) assert.throws(() => liveBody({ ...base, ...bad }), TypeError, JSON.stringify(bad));
    assert.equal(Object.hasOwn(liveBody({ ...base, search: '' }), 'search_keyword'), false, 'an empty box sends nothing');
    assert.equal(Object.hasOwn(liveBody({ ...base, statusFilter: 0 }), 'ad_status_filter_type'), false);
    assert.deepEqual(Object.values(BID_VIEWS).map((v) => v.smartBidType), [0, 7]);
    assert.equal(STATUS_FILTERS.all, 0);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The projection

const CUSTOM_ROWS = () => [
    liveAd('1000000000000000001'),
    liveAd('1000000000000000002', {
        name: '第二个测试直播计划', budget: '45000000', adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停', ecpRoi2Goal: 3.25, dailyDeliverySeconds: '0',
        hasTommorrowLivePlan: false, isLivePlanAccurateYesterday: true, startTime: '1790000400', endTime: '1790000500', createTime: '1790000600', modifyTime: '1790000700',
        operation: operationBlock({ optStatusOperation: { editable: false, hasUniPromInvalidMaterial: true, code: 1, msg: '开关被平台锁定' }, transferOperation: { transferable: true } }),
    }),
];
const NOBID_ROWS = () => [
    liveAd('1000000000000000003', { smartBidType: 7, ecpRoi2Goal: undefined, dailyDeliverySeconds: '5400', budget: '12000000', adOptType: 2, adDeliveryType: 51, adDeliveryName: '已冻结', name: '放量测试直播计划' }),
];
const answerBySmartBidType = (req) => {
    const bid = bodyOf(req).smartBidType;
    return bid === 0 ? liveAnswer(CUSTOM_ROWS(), { rooms: { '1000000000000000001': roomEntry(1), '1000000000000000002': roomEntry(2, { roomStatus: 3 }) } })
        : liveAnswer(NOBID_ROWS(), { rooms: { '1000000000000000003': roomEntry(3, { roomStatus: 77 }) } });
};

test('projection: one row per plan with its status, budget, goal, times (Beijing), 抖音号 and room, 每日投放时长, 直播规划 flags and the platform\'s operation flags', async () => {
    const fake = fakeTransport(platform({ list: answerBySmartBidType }));
    const r = await go(DAY, fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.goal, res.complete], ['qianchuan', 'uni-live-campaigns', 'live', true]);
    assert.deepEqual(res.window, { start: '2026-09-30', end: '2026-09-30' });
    const [custom, nobid] = res.listings;
    assert.deepEqual([custom.total, custom.returned, custom.complete, custom.pages], [2, 2, true, 1]);
    const [a, b] = custom.rows;
    assert.deepEqual([a.id, a.name, a.marGoal, a.smartBidType, a.smartBidTypeName], ['1000000000000000001', '1000000000000000001-测试直播计划', 2, 0, 'CUSTOM']);
    assert.deepEqual(a.status, {
        switch: 'on', adOptType: 0, switchEditable: true, switchLockedBecause: null, delivery: '投放中', deliveryType: 45, deliveryTypeName: 'PreOnline',
        frozenReasonType: 0, diagnosis: null,
    }, 'adDeliveryType 45 is the front end\'s PreOnline; no list-optional was asked, so the diagnosis is unknown (null)');
    assert.deepEqual([a.budget, a.budgetYuan, a.budgetMode, a.roi2Goal, a.externalAction], ['30000000', 300, 0, 2.5, '直播整体支付']);
    assert.deepEqual([a.startTime, a.endTime, a.createTime, a.modifyTime], ['2026-09-21 22:15:00', '2026-09-22 22:15:00', '2026-09-21 22:16:40', '2026-09-21 22:18:20']);
    assert.deepEqual(a.aweme, { id: '6600000000000000001', uniqueId: 'dy-live-1', name: '测试抖音号1' });
    assert.deepEqual(a.room, { id: '7400000000000000001', status: 2, statusName: 'Living' });
    assert.deepEqual([a.dailyDeliverySeconds, a.dailyDeliveryHours], [21600, '6']);
    assert.deepEqual(a.livePlan, { hasTomorrowPlan: true, accurateYesterday: false });
    assert.equal(Object.hasOwn(a, 'products'), false, 'a live plan has no goods');
    // the operation flags: allowed / reason, each flag by its own name
    assert.deepEqual(a.operations.optStatusOperation, { allowed: true, reason: null });
    assert.deepEqual(a.operations.bidEditOperation, { allowed: false, reason: '出价暂不可改' });
    assert.deepEqual(a.operations.copyOperation, { allowed: true, reason: '复制提示文案' });
    assert.deepEqual(a.operations.transferOperation, { allowed: false, reason: null });
    assert.deepEqual(a.operations.dailyDeliverySecondsOperation, { allowed: true, reason: null });
    assert.deepEqual(a.operations.landingPageSwitch, { allowed: true, reason: null });
    assert.deepEqual(a.operations.ecpRoiGoalEdit, { allowed: false, reason: null });
    // the second plan reads differently in every field the first one reads
    assert.deepEqual([b.status.switch, b.status.delivery, b.status.deliveryTypeName, b.status.switchEditable, b.status.switchLockedBecause], ['off', '已暂停', 'Disable', false, '开关被平台锁定']);
    assert.deepEqual([b.budgetYuan, b.roi2Goal, b.dailyDeliverySeconds, b.dailyDeliveryHours, b.room.status, b.room.statusName], [450, 3.25, 0, '0', 3, 'Pause']);
    assert.deepEqual(b.livePlan, { hasTomorrowPlan: false, accurateYesterday: true });
    assert.deepEqual([b.startTime, b.endTime, b.createTime, b.modifyTime], ['2026-09-21 22:20:00', '2026-09-21 22:21:40', '2026-09-21 22:23:20', '2026-09-21 22:25:00']);
    assert.deepEqual(b.operations.transferOperation, { allowed: true, reason: null });
    // the 放量 view: no ROI goal, 1.5 hours a day, a switch code that is neither on nor off stays a code, an unknown room status stays a code with no name
    const [n] = nobid.rows;
    assert.deepEqual([n.smartBidType, n.smartBidTypeName, n.roi2Goal, n.dailyDeliverySeconds, n.dailyDeliveryHours, n.budgetYuan], [7, 'NO_BID', null, 5400, '1.5', 120]);
    assert.deepEqual([n.status.switch, n.status.adOptType, n.status.deliveryTypeName], ['unknown', 2, 'Frozen']);
    assert.deepEqual(n.room, { id: '7400000000000000003', status: 77, statusName: null });
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}`), 'the account id is not in the output');
});

test('the fixture tells its fields apart: the values a projection shows for different source fields are all different', async () => {
    const fake = fakeTransport(platform({ list: answerBySmartBidType }));
    const r = await go(['--bid', 'custom', ...DAY], fake);
    const row = r.json().listings[0].rows[0];
    const shown = [row.startTime, row.endTime, row.createTime, row.modifyTime, row.budgetYuan, row.dailyDeliverySeconds, row.roi2Goal, row.aweme.id, row.room.id, row.aweme.uniqueId, row.aweme.name, row.room.status];
    assert.equal(new Set(shown.map(String)).size, shown.length, JSON.stringify(shown));
});

test('truth table of the row\'s small codes: the switch (0 on, 1 off, anything else unknown but kept), the two live-plan flags and each operation flag by its own value', () => {
    const project = (over) => liveRow({ ad: liveAd('1000000000000000009', over), room: { aweme: null, room: null } });
    for (const [code, name] of [[0, 'on'], [1, 'off'], [2, 'unknown'], [3, 'unknown'], [-1, 'unknown'], [99, 'unknown']]) {
        const row = project({ adOptType: code });
        assert.deepEqual([row.status.switch, row.status.adOptType], [name, code], String(code));
    }
    for (const [tomorrow, yesterday] of [[true, true], [true, false], [false, true], [false, false]]) {
        assert.deepEqual(project({ hasTommorrowLivePlan: tomorrow, isLivePlanAccurateYesterday: yesterday }).livePlan, { hasTomorrowPlan: tomorrow, accurateYesterday: yesterday });
    }
    assert.deepEqual(project({ hasTommorrowLivePlan: undefined, isLivePlanAccurateYesterday: undefined }).livePlan, { hasTomorrowPlan: null, accurateYesterday: null }, 'absent is null, not false');
    for (const editable of [true, false]) {
        const row = project({ operation: operationBlock({ roi2GoalOperation: { editable, msg: editable ? '' : '目标锁定' }, budgetEditOperation: { editable: !editable, msg: '' } }) });
        assert.equal(row.operations.roi2GoalOperation.allowed, editable);
        assert.equal(row.operations.budgetEditOperation.allowed, !editable, 'each flag reads from its own operation');
    }
    // an operation without a boolean flag is unknown (allowed null), not editable
    assert.equal(project({ operation: operationBlock({ dailyDeliverySecondsOperation: { msg: '只有文字' } }) }).operations.dailyDeliverySecondsOperation.allowed, null);
    assert.equal(project({ dailyDeliverySeconds: undefined }).dailyDeliverySeconds, null);
    assert.equal(project({ dailyDeliverySeconds: '5401' }).dailyDeliveryHours, null, 'not a whole number of half hours: the seconds stay, the hours are not invented');
    assert.equal(project({ dailyDeliverySeconds: '5401' }).dailyDeliverySeconds, 5401);
    assert.throws(() => project({ dailyDeliverySeconds: '9007199254740993' }), /SCHEMA_MISMATCH.*not a count this tool can hold exactly/);
});

test('hoursText: whole half hours only, canonical; anything else is null', () => {
    for (const [seconds, text] of [[0, '0'], [1800, '0.5'], [3600, '1'], [5400, '1.5'], [7200, '2'], [43200, '12'], [86400, '24'], [88200, '24.5']]) assert.equal(hoursText(seconds), text, String(seconds));
    for (const bad of [1, 1799, 1801, 3601, -1800, 1.5, NaN, '3600', null, undefined]) assert.equal(hoursText(bad), null, String(bad));
});

test('roomOf: an entry gives the 抖音号 and the room; none (or an empty list) gives nulls; a broken entry is SCHEMA_MISMATCH; keys of Object.prototype are not entries', () => {
    const id = '1000000000000000001';
    assert.deepEqual(roomOf({}, id, 'x'), { aweme: null, room: null });
    assert.deepEqual(roomOf({ [id]: [] }, id, 'x'), { aweme: null, room: null });
    assert.deepEqual(roomOf({ [id]: [{ roomStatus: 4 }] }, id, 'x'), { aweme: null, room: { id: null, status: 4, statusName: 'Finish' } }, 'no anchor: no 抖音号, the room still reads');
    assert.deepEqual(roomOf({ [id]: [{ anchor: { id: 12 } }] }, id, 'x').aweme, { id: 12, uniqueId: null, name: null }, 'a safe number id is kept as it came, not turned into text');
    assert.deepEqual(roomOf({ [id]: [{ anchor: {}, roomStatus: 0 }] }, id, 'x'), { aweme: { id: null, uniqueId: null, name: null }, room: { id: null, status: 0, statusName: 'Unknown' } });
    // the empty text where an id is expected (a 抖音号 with no unique id set, a room not opened yet) is "no id": null, like an absent one — these are display fields the page reads
    // unvalidated (lodash get), and one such row must not stop the listing of every other plan; "0" and an empty name are kept as they came
    assert.deepEqual(roomOf({ [id]: [{ anchor: { id: '66', uniqueId: '', name: 'n' }, roomStatus: 2, id: '' }] }, id, 'x'),
        { aweme: { id: '66', uniqueId: null, name: 'n' }, room: { id: null, status: 2, statusName: 'Living' } });
    assert.deepEqual(roomOf({ [id]: [{ anchor: { id: '', uniqueId: '', name: '' }, id: '0' }] }, id, 'x'),
        { aweme: { id: null, uniqueId: null, name: '' }, room: { id: '0', status: null, statusName: null } });
    for (const bad of [{ [id]: {} }, { [id]: 'x' }, { [id]: [null] }, { [id]: ['x'] }, { [id]: [[]] }, { [id]: [{ anchor: [] }] }, { [id]: [{ anchor: 'x' }] }, { [id]: [{ roomStatus: '2' }] },
        { [id]: [{ roomStatus: 1.5 }] }, { [id]: [{ anchor: { id: true } }] }, { [id]: [{ anchor: { id: 1e30 } }] }, { [id]: [{ anchor: { name: 5 } }] }, { [id]: [{ anchor: { uniqueId: [] } }] }, { [id]: [{ id: {} }] }]) {
        assert.throws(() => roomOf(bad, id, 'x'), /SCHEMA_MISMATCH/, JSON.stringify(bad));
    }
    // a row id that is a name on Object.prototype must not find one (ids are digits, but the lookup is the same function): nothing inherited is an entry
    assert.deepEqual(roomOf({}, 'constructor', 'x'), { aweme: null, room: null });
    assert.deepEqual(roomOf({}, 'toString', 'x'), { aweme: null, room: null });
    assert.deepEqual(roomOf({}, '__proto__', 'x'), { aweme: null, room: null });
});

test('one plan whose 抖音号 has no unique id (""), or whose room has no id (""), does not stop the listing: every plan is listed, the empty ids read as none, --raw keeps the text as sent', async () => {
    const [a, b, c] = ['1000000000000000001', '1000000000000000002', '1000000000000000003'];
    const rooms = {
        [a]: roomEntry(1), [b]: [{ anchor: { id: '6600000000000000002', uniqueId: '', name: '测试抖音号2' }, roomStatus: 1, id: '7400000000000000002' }],
        [c]: [{ anchor: { id: '6600000000000000003', uniqueId: 'dy-live-3', name: '测试抖音号3' }, roomStatus: 0, id: '' }],
    };
    const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd(a), liveAd(b), liveAd(c)], { rooms }) }));
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    const rows = r.json().listings[0].rows;
    assert.deepEqual(rows.map((x) => x.id), [a, b, c]);
    assert.deepEqual(rows[1].aweme, { id: '6600000000000000002', uniqueId: null, name: '测试抖音号2' });
    assert.deepEqual(rows[1].room, { id: '7400000000000000002', status: 1, statusName: 'Prepare' });
    assert.deepEqual(rows[2].aweme, { id: '6600000000000000003', uniqueId: 'dy-live-3', name: '测试抖音号3' });
    assert.deepEqual(rows[2].room, { id: null, status: 0, statusName: 'Unknown' });
    const raw = fakeTransport(platform({ list: () => liveAnswer([liveAd(b)], { rooms }) }));
    const x = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], raw);
    assert.equal(x.json().listings[0].rows[0].adRoomInfo[0].anchor.uniqueId, '', '--raw has the text as the platform sent it');
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The answer contract

test('a legitimate empty answer (an empty list, a total of 0, no rooms) is a complete empty listing, not an error', async () => {
    const fake = fakeTransport(platform());
    const r = await go(DAY, fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.complete, true);
    for (const l of res.listings) assert.deepEqual([l.total, l.returned, l.complete, l.rows], [0, 0, true, []]);
    assert.equal(lists(fake).length, 2, 'one request per view, no more');
});

/** Every way the answer can stop being the shape the command was built on; each must be SCHEMA_MISMATCH (exit 1) and never an empty or partial listing. */
const one = (over = {}) => liveAnswer([liveAd('1000000000000000001', over)]);
const withData = (patch) => { const a = liveAnswer([liveAd('1000000000000000001')]); Object.assign(a.data, patch); return a; };
const BREAKERS = {
    'data missing': { status_code: 0, message: 'success' },
    'data is a list': { status_code: 0, message: 'success', data: [] },
    'adInfos missing': (() => { const a = liveAnswer([]); delete a.data.adInfos; return a; })(),
    'adInfos is null': withData({ adInfos: null }),
    'adInfos is an object': withData({ adInfos: {} }),
    'adInfos is a string': withData({ adInfos: 'none' }),
    'row is null': withData({ adInfos: [null] }),
    'row is an empty object': withData({ adInfos: [{}] }),
    'row without id': one({ id: undefined }),
    'row id is not digits': one({ id: 'abc' }),
    'row id is a number': one({ id: 1000000000000000 }),
    'row id above 2^53 as a number': (() => { const a = one(); a.data.adInfos[0].id = 1000000000000000001; return a; })(),
    'pagination missing': (() => { const a = one(); delete a.data.pagination; return a; })(),
    'totalNum missing': withData({ pagination: { page: 1, pageSize: 20 } }),
    'totalNum is text': withData({ pagination: { totalNum: 'several' } }),
    'totalNum is negative': withData({ pagination: { totalNum: '-1' } }),
    'totalNum is a fraction': withData({ pagination: { totalNum: 1.5 } }),
    'totalNum is null': withData({ pagination: { totalNum: null } }),
    'adRoomInfoMap missing': (() => { const a = one(); delete a.data.adRoomInfoMap; return a; })(),
    'adRoomInfoMap is a list': withData({ adRoomInfoMap: [] }),
    'adRoomInfoMap is null': withData({ adRoomInfoMap: null }),
    'adStatsMap is a list': withData({ adStatsMap: [] }),
    'room entry is an object': withData({ adRoomInfoMap: { '1000000000000000001': {} } }),
    'room entry starts with null': withData({ adRoomInfoMap: { '1000000000000000001': [null] } }),
    'anchor is a list': withData({ adRoomInfoMap: { '1000000000000000001': [{ anchor: [] }] } }),
    'roomStatus is text': withData({ adRoomInfoMap: { '1000000000000000001': [{ roomStatus: 'living' }] } }),
    'marGoal missing': one({ marGoal: undefined }),
    'marGoal is text': one({ marGoal: '2' }),
    'marGoal is 推商品 (the platform ignored mar_goal)': one({ marGoal: 1 }),
    'smartBidType is the other view\'s': one({ smartBidType: 7 }),
    'smartBidType missing': one({ smartBidType: undefined }),
    'adOptType missing': one({ adOptType: undefined }),
    'adOptType is text': one({ adOptType: '0' }),
    'adDeliveryType is text': one({ adDeliveryType: '45' }),
    'budget missing': one({ budget: undefined }),
    'budget is a number': one({ budget: 30000000 }),
    'budget has a decimal point': one({ budget: '300.5' }),
    'budgetMode missing': one({ budgetMode: undefined }),
    'name missing': one({ name: undefined }),
    'name is a number': one({ name: 5 }),
    'operation missing': one({ operation: undefined }),
    'operation is a list': one({ operation: [] }),
    'operation is null': one({ operation: null }),
    'dailyDeliverySeconds is text': one({ dailyDeliverySeconds: 'six hours' }),
    'dailyDeliverySeconds is a number': one({ dailyDeliverySeconds: 21600 }),
    'hasTommorrowLivePlan is text': one({ hasTommorrowLivePlan: 'yes' }),
    'isLivePlanAccurateYesterday is a number': one({ isLivePlanAccurateYesterday: 0 }),
    'ecpRoi2Goal is a list': one({ ecpRoi2Goal: [2.5] }),
    'ecpRoi2Goal is text that is no number': one({ ecpRoi2Goal: 'high' }),
    'an operation flag is text': one({ operation: operationBlock({ optStatusOperation: 'yes' }) }),
};

for (const [name, answer] of Object.entries(BREAKERS)) {
    test(`contract: ${name} -> SCHEMA_MISMATCH, exit 1, nothing partial, transport closed`, async () => {
        const fake = fakeTransport(platform({ list: () => answer }));
        const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
        assert.equal(r.code, 1, `${name}: ${r.out}${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', 'no result is printed for an answer that cannot be read');
        assert.equal(lists(fake).length, 1, 'one request, not retried');
    });
}

test('--raw keeps what the platform sent, so the checks that project a row do not run on it — but the listing contract (rows, total, rooms) still does', async () => {
    const fake = fakeTransport(platform({ list: () => one({ operation: operationBlock({ optStatusOperation: 'yes' }) }) }));
    const r = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().listings[0].rows[0].ad.operation.optStatusOperation, 'yes');
    const broken = fakeTransport(platform({ list: () => withData({ adInfos: {} }) }));
    const bad = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], broken);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
});

test('--raw: the plan as sent, its entry of the room map and of the statistics map, untouched', async () => {
    const rows = CUSTOM_ROWS();
    const answer = liveAnswer(rows, { rooms: { '1000000000000000001': roomEntry(1), '1000000000000000002': roomEntry(2) }, stats: { '1000000000000000001': { metrics: { m: { value: 7 } } } } });
    const fake = fakeTransport(platform({ list: () => answer }));
    const r = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    const [a, b] = r.json().listings[0].rows;
    assert.deepEqual(a, { ad: rows[0], adRoomInfo: roomEntry(1), adStats: { metrics: { m: { value: 7 } } } });
    assert.deepEqual(b, { ad: rows[1], adRoomInfo: roomEntry(2), adStats: null }, 'a plan with no statistics entry has null, not an invented one');
});

test('a business error passes through with its code and words (exit 1); the platform\'s login words are a lost login (exit 77); a wall stops (exit 76)', async () => {
    const refused = fakeTransport(platform({ list: () => ({ status_code: 40001, message: '没有权限查看直播计划' }) }));
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*status_code 40001 — 没有权限查看直播计划/);
    const login = fakeTransport(platform({ list: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }));
    const l = await go(['--bid', 'custom', '--no-availability', ...DAY], login);
    assert.equal(l.code, 77);
    assert.match(l.err, /\[SESSION_EXPIRED\]/);
    const wall = fakeTransport(platform({ list: () => ({ __raw: { status: 429, text: '{}', headerNames: [] } }) }));
    const w = await go(['--bid', 'custom', '--no-availability', ...DAY], wall);
    assert.equal(w.code, 76);
    assert.match(w.err, /\[RISK_CONTROL\]/);
    assert.equal(lists(wall).length, 1, 'a wall is not retried');
});

test('two views, the second one refused: the whole run fails with the platform\'s words and prints no result (a half listing is not a result); the first view was read once, the second once', async () => {
    const fake = fakeTransport(platform({ list: (req) => (bodyOf(req).smartBidType === 0 ? liveAnswer([liveAd('1000000000000000001')]) : { status_code: 40001, message: '没有权限查看放量直播计划' }) }));
    const r = await go(['--no-availability', ...DAY], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*推直播间 › 放量投放 page 1.*status_code 40001 — 没有权限查看放量直播计划/);
    assert.equal(r.out, '');
    assert.deepEqual(lists(fake).map((q) => bodyOf(q).smartBidType), [0, 7]);
});

test('availability is information, not a gate: a refusal or an answer of another shape is kept as `error` and the list still runs; a lost login or a wall stops', async () => {
    const refused = fakeTransport(platform({ has: () => ({ status_code: 40001, message: '暂无权限' }), list: () => liveAnswer([liveAd('1000000000000000001')]) }));
    const r = await go(['--bid', 'custom', ...DAY], refused);
    assert.equal(r.code, 0, r.err);
    assert.match(r.json().availability.error, /PLATFORM_ERROR|status_code 40001/);
    assert.equal(r.json().availability.defaultScene, null);
    assert.equal(r.json().listings[0].rows.length, 1, 'the listing went on');
    assert.equal(hases(refused).length, 1, 'the second read is not made after the first one failed');
    for (const bad of [{ data: {}, status_code: 0, message: '' }, { data: { results: {} }, status_code: 0, message: '' }, { data: { results: [null] }, status_code: 0, message: '' },
        { data: { results: [{ marGoal: 2, smartBidType: 0, hasPcDelivery: 'yes' }] }, status_code: 0, message: '' }, { data: { results: [{ marGoal: '2', smartBidType: 0, hasPcDelivery: true }] }, status_code: 0, message: '' }]) {
        const fake = fakeTransport(platform({ has: () => bad }));
        const x = await go(['--bid', 'custom', ...DAY], fake);
        assert.equal(x.code, 0, `${JSON.stringify(bad)}: ${x.err}`);
        assert.match(x.json().availability.error, /SCHEMA_MISMATCH|not the one this command was built on/);
    }
    // an HTTP error status on the read (a 5xx, a bare 403: HTTP_STATUS) is the same kind of thing — the platform failing on an endpoint the list does not depend on: kept, the listing goes on
    for (const bad of [{ status: 500, text: 'oops' }, { status: 502, text: '<html>Bad Gateway</html>' }, { status: 503, text: '' }, { status: 403, text: '' }, { status: 500, text: '{"message":"boom"}' }]) {
        const fake = fakeTransport(platform({ has: () => ({ __raw: { ...bad, headerNames: [] } }), list: () => liveAnswer([liveAd('1000000000000000001')]) }));
        const x = await go(['--bid', 'custom', ...DAY], fake);
        assert.equal(x.code, 0, `HTTP ${bad.status} ${bad.text}: ${x.err}`);
        assert.match(x.json().availability.error, new RegExp(`HTTP ${bad.status}`), `HTTP ${bad.status}`);
        assert.equal(x.json().availability.defaultScene, null);
        assert.equal(x.json().listings[0].rows.length, 1, 'the listing went on');
        assert.equal(hases(fake).length, 1, 'the second read is not made after the first one failed');
        assert.equal(lists(fake).length, 1);
    }
    // what is NOT kept: losing the page or the connection is not "the platform said no" — it stops the run before the list (as a wall and a lost login do)
    const gone = fakeTransport(platform({ has: () => ({ __raw: { networkError: true, headerNames: [] } }) }));
    const g = await go(['--bid', 'custom', ...DAY], gone);
    assert.equal(g.code, 1);
    assert.match(g.err, /\[NO_ANSWER\]/);
    assert.equal(lists(gone).length, 0, 'nothing is listed when the availability read got no answer at all');
    const login = fakeTransport(platform({ has: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }));
    const l = await go(['--bid', 'custom', ...DAY], login);
    assert.equal(l.code, 77);
    assert.equal(lists(login).length, 0, 'nothing is listed once the login is gone');
    const wall = fakeTransport(platform({ has: () => ({ __raw: { status: 429, text: '{}', headerNames: [] } }) }));
    const w = await go(['--bid', 'custom', ...DAY], wall);
    assert.equal(w.code, 76);
    assert.equal(lists(wall).length, 0);
});

test('availability as the table reads it: the default scene\'s custom / nobid flags (marGoal 2 × smartBidType 0 / 7) and whether the overall scene has live delivery', async () => {
    const seen = (live, overallLive) => fakeTransport(platform({
        has: (req) => (queryOf(req).AdlabScene === '1' ? hasAnswer({ scene: 1, live: overallLive }) : hasAnswer({ scene: null, live })),
    }));
    for (const [live, overall, expected] of [
        [{ 0: true, 7: false }, { 0: false, 7: false }, { defaultScene: { custom: true, nobid: false }, overallScene: { liveDelivery: false }, error: null }],
        [{ 0: false, 7: true }, { 0: false, 7: true }, { defaultScene: { custom: false, nobid: true }, overallScene: { liveDelivery: true }, error: null }],
        [{ 0: false, 7: false }, { 0: true, 7: false }, { defaultScene: { custom: false, nobid: false }, overallScene: { liveDelivery: true }, error: null }],
    ]) {
        const r = await go(['--bid', 'custom', ...DAY], seen(live, overall));
        assert.deepEqual(r.json().availability, expected);
    }
    // unit: the product entries never leak into the live flags, and a missing entry is null (unknown), not false
    const product = hasDeliveryResults(hasAnswer({ scene: null, product: { 0: true, 7: true }, live: { 0: false, 7: false } }), 'x');
    assert.deepEqual(availabilityOf(product, []).defaultScene, { custom: false, nobid: false });
    assert.deepEqual(availabilityOf([], []), { defaultScene: { custom: null, nobid: null }, overallScene: { liveDelivery: null } });
    assert.deepEqual(availabilityOf([{ adlabScene: null, marGoal: 2, smartBidType: 0, hasPcDelivery: true }], []).defaultScene, { custom: true, nobid: null });
    // an overall-scene entry in the default answer is not the default scene's
    assert.deepEqual(availabilityOf([{ adlabScene: 1, marGoal: 2, smartBidType: 0, hasPcDelivery: true }], []).defaultScene, { custom: null, nobid: null });
});

test('--help says the availability is information, not a gate (what stops the run and what does not) and that an id sent as empty text reads as null', async () => {
    const r = await go(['--help'], fakeTransport(platform()), { expectMade: 0 });
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /The availability is information, not a gate: a refusal, an answer of another shape or an HTTP error status on those two reads is kept as availability\.error and the listing goes on; losing the connection, a wall \(exit 76\) or a lost login \(exit 77\) stops the run/);
    assert.match(flat, /an id sent as empty text — a 抖音号 with no unique id, a room not open yet — reads as null/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Paging

const pageAnswer = (req, total, ids) => {
    const b = bodyOf(req);
    const start = (b.page - 1) * b.page_size;
    const slice = ids.slice(start, start + b.page_size);
    return liveAnswer(slice.map((id) => liveAd(id)), { total, page: b.page, pageSize: b.page_size });
};
const ids = (n) => Array.from({ length: n }, (_, i) => String(1000000000000000100n + BigInt(i)));

test('paging: several numbered pages (page, page_size), a short last page ends the read, every row once, in order', async () => {
    const all = ids(25);
    const fake = fakeTransport(platform({ list: (req) => (bodyOf(req).smartBidType === 0 ? pageAnswer(req, 25, all) : liveAnswer([])) }));
    const r = await go(['--page-size', '10', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    const custom = r.json().listings[0];
    assert.deepEqual(custom.rows.map((x) => x.id), all);
    assert.deepEqual([custom.total, custom.returned, custom.complete, custom.pages], [25, 25, true, 3]);
    assert.deepEqual(lists(fake).filter((q) => bodyOf(q).smartBidType === 0).map((q) => [bodyOf(q).page, bodyOf(q).page_size]), [[1, 10], [2, 10], [3, 10]]);
    assert.equal(r.json().listings[1].complete, true);
});

test('paging: --limit stops after enough pages and says the listing is incomplete; --max-pages caps the requests; both keep the platform\'s own total', async () => {
    const all = ids(27);
    const limited = fakeTransport(platform({ list: (req) => pageAnswer(req, 27, all) }));
    const r = await go(['--bid', 'custom', '--page-size', '10', '--limit', '13', '--no-availability', ...DAY], limited);
    assert.equal(r.code, 0, r.err);
    const l = r.json().listings[0];
    assert.deepEqual([l.total, l.returned, l.complete, l.pages], [27, 13, false, 2]);
    assert.deepEqual(l.rows.map((x) => x.id), all.slice(0, 13));
    assert.equal(r.json().complete, false, 'the whole result says so too');
    const capped = fakeTransport(platform({ list: (req) => pageAnswer(req, 27, all) }));
    const c = await go(['--bid', 'custom', '--page-size', '10', '--max-pages', '1', '--no-availability', ...DAY], capped);
    assert.deepEqual([c.json().listings[0].returned, c.json().listings[0].complete, c.json().listings[0].pages], [10, false, 1]);
    assert.equal(lists(capped).length, 1);
});

test('paging: a platform that ignores the page number (the same first row again) is SCHEMA_MISMATCH, never read twice; a total that the rows exceed is not complete', async () => {
    const again = fakeTransport(platform({ list: (req) => liveAnswer(ids(10).map((id) => liveAd(id)), { total: 25, page: bodyOf(req).page, pageSize: 10 }) }));
    const r = await go(['--bid', 'custom', '--page-size', '10', '--no-availability', ...DAY], again);
    assert.equal(r.code, 1);
    assert.match(r.err, /opens with the same first row as page 1; the page parameter is not being honoured/);
    // the rows of two pages together exceed the answer's own total: reported as such, not complete (one page over its total: the test below)
    // (two full pages, then nothing: with the end confirmed — a full page is not the proven end of a 千川 plan table — a platform that answered full pages for ever would be read to --max-pages)
    const over = fakeTransport(platform({ list: (req) => liveAnswer(bodyOf(req).page > 2 ? [] : ids(10).map((id, i) => liveAd(String(BigInt(id) + BigInt(bodyOf(req).page * 100 + i)))), { total: 15, page: bodyOf(req).page, pageSize: 10 }) }));
    const o = await go(['--bid', 'custom', '--page-size', '10', '--no-availability', ...DAY], over);
    assert.equal(o.code, 0, o.err);
    const l = o.json().listings[0];
    assert.equal(l.complete, false);
    assert.deepEqual(l.totalExceeded, { reported: 15, returned: 20 });
    assert.deepEqual(lists(over).map((q) => bodyOf(q).page), [1, 2, 3]);
});

test('paging: a FULL page that brings the rows to the total is not the proven end (the plan tables\' total lags after a write): one more page is asked — empty: complete; a row on it: kept, and the read is not complete (audit P2-8)', async () => {
    const all = ids(20);
    const exact = fakeTransport(platform({ list: (req) => pageAnswer(req, 20, all) }));
    const r = await go(['--bid', 'custom', '--page-size', '10', '--no-availability', ...DAY], exact);
    assert.equal(r.code, 0, r.err);
    const l = r.json().listings[0];
    assert.deepEqual([l.total, l.returned, l.complete, l.totalExceeded], [20, 20, true, undefined]);
    assert.deepEqual(lists(exact).map((q) => bodyOf(q).page), [1, 2, 3], 'the third page only confirms the end');
    // the total lags by one: the 21st plan is on the confirming page, and is not lost
    const more = ids(21);
    const lagging = fakeTransport(platform({ list: (req) => pageAnswer(req, 20, more) }));
    const g = await go(['--bid', 'custom', '--page-size', '10', '--no-availability', ...DAY], lagging);
    assert.equal(g.code, 0, g.err);
    const gl = g.json().listings[0];
    assert.deepEqual(gl.rows.map((x) => x.id), more);
    assert.equal(gl.complete, false);
    assert.deepEqual(gl.totalExceeded, { reported: 20, returned: 21 });
    assert.equal(g.json().complete, false);
});

test('paging: a total that is a whole number of pages read to exactly --max-pages is NOT complete (the confirming page counts against --max-pages and was not asked); one page more confirms it', async () => {
    const all = ids(20);
    const capped = fakeTransport(platform({ list: (req) => pageAnswer(req, 20, all) }));
    const r = await go(['--bid', 'custom', '--page-size', '10', '--max-pages', '2', '--no-availability', ...DAY], capped);
    assert.equal(r.code, 0, r.err);
    const l = r.json().listings[0];
    assert.deepEqual([l.total, l.returned, l.complete, l.pages], [20, 20, false, 2]);
    assert.deepEqual(l.rows.map((x) => x.id), all);
    assert.equal(r.json().complete, false);
    assert.deepEqual(lists(capped).map((q) => bodyOf(q).page), [1, 2], 'no third request beyond --max-pages');
    const room = fakeTransport(platform({ list: (req) => pageAnswer(req, 20, all) }));
    const ok = await go(['--bid', 'custom', '--page-size', '10', '--max-pages', '3', '--no-availability', ...DAY], room);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual([ok.json().listings[0].complete, ok.json().listings[0].pages], [true, 3]);
    const h = await go(['--help'], fakeTransport(platform()), { expectMade: 0 });
    assert.match(h.out.replace(/\s+/g, ' '), /--max-pages 2\) is therefore complete: false/);
});

test('one page holding more rows than its own total (a total that lags: a new plan is listed, the count is not yet) keeps the rows and says the read is not complete — the listing does not fail', async () => {
    const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd(ids(1)[0])], { total: 0, page: 1, pageSize: 20 }) }));
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    const l = r.json().listings[0];
    assert.deepEqual(l.rows.map((x) => x.id), ids(1));
    assert.equal(l.complete, false);
    assert.deepEqual(l.totalExceeded, { reported: 0, returned: 1 });
    assert.equal(r.json().complete, false);
    assert.equal(lists(fake).length, 1);
    // the one-plan readers of the same answer (heat-common, plan-live-videos) keep the refusal: livePage's default
    assert.throws(() => livePage(liveAnswer([liveAd(ids(1)[0])], { total: 0, page: 1, pageSize: 20 }), 'x', { smartBidType: 0 }), /the page holds 1 rows but the answer's own total is 0/);
    assert.equal(livePage(liveAnswer([liveAd(ids(1)[0])], { total: 0, page: 1, pageSize: 20 }), 'x', { smartBidType: 0, totalMayLag: true }).rows.length, 1);
});

test('paging: the same plan on two pages means the listing shifted while it was read: duplicateIds, not complete', async () => {
    const dup = ids(20);
    const second = [...dup.slice(10, 19), dup[3]]; // page 2 carries one plan that page 1 already had
    const fake = fakeTransport(platform({ list: (req) => (bodyOf(req).page === 1 ? liveAnswer(dup.slice(0, 10).map((id) => liveAd(id)), { total: 20, page: 1, pageSize: 10 }) : liveAnswer(second.map((id) => liveAd(id)), { total: 20, page: 2, pageSize: 10 })) }));
    const r = await go(['--bid', 'custom', '--page-size', '10', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().listings[0].complete, r.json().listings[0].duplicateIds], [false, [dup[3]]]);
});

test('--page-size is one of the sizes the page offers (10, 20, 50, 100; default 20) and is sent as it is; any other size is refused before a transport exists (the platform answered "pageSize is invalid" to 5)', async () => {
    assert.deepEqual([...liveCampaigns.LIVE_PAGE_SIZES], [10, 20, 50, 100]);
    for (const size of liveCampaigns.LIVE_PAGE_SIZES) {
        const fake = fakeTransport(platform({ list: () => liveAnswer([]) }));
        const r = await go(['--bid', 'custom', '--page-size', String(size), '--no-availability', ...DAY], fake);
        assert.equal(r.code, 0, `${size}: ${r.err}`);
        assert.deepEqual(lists(fake).map((q) => bodyOf(q).page_size), [size]);
    }
    const dflt = fakeTransport(platform({ list: () => liveAnswer([]) }));
    await go(['--bid', 'custom', '--no-availability', ...DAY], dflt);
    assert.deepEqual(lists(dflt).map((q) => bodyOf(q).page_size), [20]);
    for (const size of ['1', '5', '9', '11', '19', '21', '30', '49', '51', '99']) {
        const fake = fakeTransport(platform());
        const r = await go(['--page-size', size, ...DAY], fake, { expectMade: 0 });
        assert.equal(r.code, 2, `${size}: ${r.err}`);
        assert.match(r.err, /--page-size must be one of 10, 20, 50, 100: the sizes the page's pager offers/);
        assert.equal(fake.sent.length, 0, `${size}: nothing was sent`);
    }
    const help = await go(['--help'], fakeTransport(platform()), { expectMade: 0 });
    assert.match(help.out.replace(/\s+/g, ' '), /--page-size must be 10, 20, 50, 100 \(default 20\).*"pageSize is invalid" to 5/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Usage errors come before anything is made

test('usage errors happen before any transport or request exists: nothing is made, nothing is sent', async () => {
    const bad = [
        ['--bid', 'both'], ['--bid', 'constructor'], ['--bid', '__proto__'], ['--bid', 'toString'], ['--bid', ''],
        ['--status', 'nope'], ['--status', 'constructor'], ['--status', '__proto__'], ['--status', '18'],
        ['--search-type', 'aweme'], ['--search', ''], ['--search', '   '], ['--search', ' x'], ['--search', 'x '], ['--search', 'x'.repeat(101)],
        ['--search', 'x', '--search-type', 'plan'], ['--search', 'x', '--search-type', 'constructor'],
        ['--start', '2026-13-01'], ['--start', 'yesterday'], ['--end', '2026-02-30'], ['--start', '2026-10-02', '--end', '2026-10-01'],
        ['--aavid', 'abc'], ['--aavid', '12x'],
        ['--page-size', '0'], ['--page-size', '101'], ['--page-size', 'x'], ['--page-size', '5'], ['--page-size', '2'], ['--page-size', '30'], ['--page-size', '99'], ['--limit', '0'], ['--limit', '-1'], ['--max-pages', '0'],
        ['--transport', 'carrier-pigeon'],
    ];
    for (const argv of bad) {
        const fake = fakeTransport(platform());
        const r = await go(argv, fake, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing was sent`);
    }
});

test('cleanup: every way a run can end closes the transport it made — a result, SCHEMA_MISMATCH, a platform error, a lost login, a wall', async () => {
    const answers = [platform(), platform({ list: () => ({ data: {}, status_code: 0, message: 'success' }) }), platform({ list: () => ({ status_code: 40001, message: 'no' }) }),
        platform({ list: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }), platform({ list: () => ({ __raw: { status: 429, text: '{}', headerNames: [] } }) })];
    for (const handler of answers) {
        const fake = fakeTransport(handler);
        await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
        assert.equal(fake.state.made, 1);
        assert.equal(fake.state.closed, 1);
    }
});

test('--out writes the JSON result to the file and leaves stdout empty; the transport is closed as always', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-live-out-')), 'live.json');
    const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd('1000000000000000001')]) }));
    const r = await go(['--bid', 'custom', '--out', file, ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual([written.command, written.listings[0].rows.map((x) => x.id)], ['uni-live-campaigns', ['1000000000000000001']]);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The livePage contract as a function

test('livePage returns the rows with their room and statistics entries, the platform\'s total and the module errors when there are any', () => {
    const answer = liveAnswer([liveAd('1000000000000000001')], { extra: { moduleErrors: { 20: '模块加载失败' } } });
    const page = livePage(answer, 'x', { smartBidType: 0 });
    assert.equal(page.total, 1);
    assert.deepEqual(page.moduleErrors, { 20: '模块加载失败' });
    assert.equal(page.rows[0].ad.id, '1000000000000000001');
    assert.deepEqual(livePage(liveAnswer([]), 'x', { smartBidType: 7 }), { rows: [], total: 0, moduleErrors: null });
});

test('module errors of a page are kept as notes of the listing, not lost and not an error', async () => {
    const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd('1000000000000000001')], { extra: { moduleErrors: { 25: '兄弟计划信息获取失败' } } }) }));
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().listings[0].notes, [{ page: 1, moduleErrors: { 25: '兄弟计划信息获取失败' } }]);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Over HTTP (the same request through fetch; a 200 with an empty body is not "no data")

const csrf = () => new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,1' } });

test('over HTTP: the same request through fetch (path, query, body), the answer projected the same way', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const fetch = fakeFetch(({ url }) => {
        if (url.pathname === '/getSecsdkCsrfToken') return csrf();
        if (url.pathname === HAS_PATH) return hasAnswer({ scene: url.searchParams.get('AdlabScene') === '1' ? 1 : null });
        return liveAnswer([liveAd('1000000000000000001')]);
    });
    const r = await httpRun(['qianchuan', NAME, '--bid', 'custom', ...DAY, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: { qianchuan: { [NAME]: liveCampaigns } } } });
    assert.equal(r.code, 0, r.err);
    const post = fetch.calls.find((c) => c.method === 'POST' && new URL(c.url).pathname === LIST_PATH);
    assert.deepEqual(Object.fromEntries(new URL(post.url).searchParams), { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(post.body, JSON.stringify(expectedBody()), 'the same body text over HTTP');
    assert.equal(r.json().listings[0].rows[0].id, '1000000000000000001');
    assert.equal(r.json().transport.kind, 'http');
});

test('over HTTP: a 200 with an empty body is SCHEMA_MISMATCH (never "no data"), with exactly ONE list request — no retry', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const fetch = fakeFetch(({ url }) => {
        if (url.pathname === '/getSecsdkCsrfToken') return csrf();
        if (url.pathname === HAS_PATH) return hasAnswer();
        return new Response('', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const r = await httpRun(['qianchuan', NAME, '--bid', 'custom', ...DAY, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: { qianchuan: { [NAME]: liveCampaigns } } } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\); an empty body is not an answer/);
    assert.equal(fetch.calls.filter((c) => c.method === 'POST' && new URL(c.url).pathname === LIST_PATH).length, 1, 'exactly one list request');
    assert.equal(r.out, '');
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Default core statistics (overall + basic)

const sampleStatsEntry = () => ({
    metrics: {
        statCostForRoi2: { value: 1234.56, controlType: 1, valueStr: '1,234.56' },
        totalPayOrderCountForRoi2: { value: 89, controlType: 1, valueStr: '89' },
        totalPayOrderGmvIncludeCouponForRoi2: { value: 9876.5, controlType: 1, valueStr: '9,876.50' },
        totalPrepayAndPayOrderRoi2: { value: 8.0, controlType: 1, valueStr: '8.00' },
        totalPrepayAndPaySettleRoi21H: { value: 6.54, controlType: 1, valueStr: '6.54' },
        statCostForRoi2Primary: { value: 456.78, controlType: 1, valueStr: '456.78' },
        totalPayOrderCountForRoi2Primary: { value: 41, controlType: 1, valueStr: '41' },
        totalPayOrderGmvIncludeCouponForRoi2Primary: { value: 5432.1, controlType: 1, valueStr: '5,432.10' },
        totalPrepayAndPayOrderRoi2Primary: { value: 11.89, controlType: 1, valueStr: '11.89' },
        totalPrepayAndPaySettleRoi21HPrimary: { value: 9.75, controlType: 1, valueStr: '9.75' },
        // 非核心指标不会进入默认 stats，也不触发报错
        statCost: { value: 1234.56, controlType: 1, valueStr: '1,234.56' },
        totalRefundOrderGmvForRoi21HRate: { value: 12.34, controlType: 1, valueStr: '12.34%' },
    },
});

test('core stats mapping: every overall and basic metric is already requested in LIVE_METRICS, with no duplicates', () => {
    const overallNames = Object.values(liveCampaigns.LIVE_CORE_STATS_METRICS.overall);
    const basicNames = Object.values(liveCampaigns.LIVE_CORE_STATS_METRICS.basic);
    assert.deepEqual(Object.keys(liveCampaigns.LIVE_CORE_STATS_METRICS.overall), ['costYuan', 'payOrderCount', 'payOrderGmvYuan', 'payRoi', 'netRoi']);
    assert.deepEqual(Object.keys(liveCampaigns.LIVE_CORE_STATS_METRICS.basic), ['costYuan', 'payOrderCount', 'payOrderGmvYuan', 'payRoi', 'netRoi']);
    const all = [...overallNames, ...basicNames];
    assert.equal(new Set(all).size, 10);
    for (const m of all) assert.ok(LIVE_METRICS.includes(m), `${m} is in LIVE_METRICS`);
});

test('default output includes core stats split by overall and basic calibers; all 10 values stay distinct and --raw stays untouched', async () => {
    const [aId, bId] = ['1000000000000000001', '1000000000000000002'];
    const stats = { [aId]: sampleStatsEntry() };
    const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd(aId), liveAd(bId)], { stats }) }));
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    const [a, b] = r.json().listings[0].rows;
    assert.deepEqual(a.stats, {
        overall: { costYuan: 1234.56, payOrderCount: 89, payOrderGmvYuan: 9876.5, payRoi: 8, netRoi: 6.54 },
        basic: { costYuan: 456.78, payOrderCount: 41, payOrderGmvYuan: 5432.1, payRoi: 11.89, netRoi: 9.75 },
    });
    const values = [...Object.values(a.stats.overall), ...Object.values(a.stats.basic)];
    assert.equal(new Set(values).size, 10, 'every core metric reads its own source field');
    assert.equal(b.stats, null, 'a plan absent from adStatsMap has stats null, never zeros');
    assert.equal(r.json().listings[0].notes, undefined);

    // --raw 行为完全不变
    const rawFake = fakeTransport(platform({ list: () => liveAnswer([liveAd(aId), liveAd(bId)], { stats }) }));
    const raw = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], rawFake);
    assert.equal(raw.code, 0, raw.err);
    const [ra, rb] = raw.json().listings[0].rows;
    assert.deepEqual(ra.adStats, sampleStatsEntry());
    assert.equal(rb.adStats, null);
    assert.equal(Object.hasOwn(ra, 'stats'), false, '--raw row uses adStats, not projected stats');
});

test('core stats edge values: genuine zero stays 0, valueStr "-" and absent cells become null, numeric text and lowercase 1h / snake_case keys are accepted', () => {
    const parsed = liveCampaigns.liveStatsOf({
        metrics: {
            statCostForRoi2: { value: 0, controlType: 1, valueStr: '0.00' },
            totalPayOrderCountForRoi2: { value: 0, controlType: 1, valueStr: '0' },
            totalPayOrderGmvIncludeCouponForRoi2: { value: 0, controlType: 1, valueStr: '-' },
            totalPrepayAndPayOrderRoi2: { value: '3.45', controlType: 1, valueStr: '3.45' },
            totalPrepayAndPaySettleRoi21h: { value: 2.1, controlType: 1, valueStr: '2.10' },
            stat_cost_for_roi2_primary: { value: '0', controlType: 1, valueStr: '0.00' },
            totalPayOrderCountForRoi2Primary: { value: '', controlType: 1, valueStr: '' },
            totalPayOrderGmvIncludeCouponForRoi2Primary: { value: '-', controlType: 1, valueStr: '-' },
            // totalPrepayAndPayOrderRoi2Primary intentionally omitted
            totalPrepayAndPaySettleRoi21HPrimary: null,
        },
    }, 'test', '1000000000000000001');
    assert.deepEqual(parsed, {
        overall: { costYuan: 0, payOrderCount: 0, payOrderGmvYuan: null, payRoi: 3.45, netRoi: 2.1 },
        basic: { costYuan: 0, payOrderCount: null, payOrderGmvYuan: null, payRoi: null, netRoi: null },
    });
    assert.equal(liveCampaigns.liveStatsOf(null, 'test', '1'), null);
    assert.equal(liveCampaigns.liveStatsOf(undefined, 'test', '1'), null);
    assert.deepEqual(liveCampaigns.liveStatsOf({}, 'test', '1'), {
        overall: { costYuan: null, payOrderCount: null, payOrderGmvYuan: null, payRoi: null, netRoi: null },
        basic: { costYuan: null, payOrderCount: null, payOrderGmvYuan: null, payRoi: null, netRoi: null },
    });
});

test('missing adStatsMap on a non-empty page gives stats null and records statsMissing note in default mode; --raw keeps no extra note', async () => {
    const noStatsMap = () => {
        const a = liveAnswer([liveAd('1000000000000000001')]);
        delete a.data.adStatsMap;
        return a;
    };
    const fake = fakeTransport(platform({ list: noStatsMap }));
    const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().listings[0].rows[0].stats, null);
    assert.deepEqual(r.json().listings[0].notes, [{ page: 1, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' }]);

    const rawFake = fakeTransport(platform({ list: noStatsMap }));
    const raw = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], rawFake);
    assert.equal(raw.code, 0, raw.err);
    assert.equal(raw.json().listings[0].rows[0].adStats, null);
    assert.equal(raw.json().listings[0].notes, undefined);
});

test('broken adStatsMap entries or cells throw SCHEMA_MISMATCH without leaking raw numbers; --raw skips projection checks', async () => {
    const SECRET_FIGURE = 7654321;
    const id = '1000000000000000001';
    const brokenCases = [
        ['entry is a number', { [id]: SECRET_FIGURE }],
        ['entry metrics is a number', { [id]: { metrics: SECRET_FIGURE } }],
        ['cell is a number', { [id]: { metrics: { statCostForRoi2: SECRET_FIGURE } } }],
        ['cell valueStr is a number', { [id]: { metrics: { statCostForRoi2: { value: 1, valueStr: SECRET_FIGURE } } } }],
        ['cell value is non-numeric text', { [id]: { metrics: { statCostForRoi2: { value: `secret-${SECRET_FIGURE}`, valueStr: 'x' } } } }],
        ['cell value is boolean', { [id]: { metrics: { statCostForRoi2: { value: true } } } }],
        ['cell controlType is non-integer', { [id]: { metrics: { statCostForRoi2: { value: 1, controlType: SECRET_FIGURE + 0.5 } } } }],
        ['metric answered under two keys', { [id]: { metrics: { statCostForRoi2: { value: 1 }, stat_cost_for_roi2: { value: 2 } } } }],
    ];
    for (const [label, stats] of brokenCases) {
        const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd(id)], { stats }) }));
        const r = await go(['--bid', 'custom', '--no-availability', ...DAY], fake);
        assert.equal(r.code, 1, `${label}: ${r.out}${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', `${label}: nothing printed`);
        assert.ok(!r.err.includes(String(SECRET_FIGURE)), `${label}: raw figure must not leak in error: ${r.err}`);
    }
    assert.throws(() => liveCampaigns.liveStatsOf({ metrics: { statCostForRoi2: { value: Infinity } } }, 'x', id), /SCHEMA_MISMATCH.*not a finite number/);
    // --raw keeps untouched adStats without running projection checks
    const rawFake = fakeTransport(platform({ list: () => liveAnswer([liveAd(id)], { stats: { [id]: { metrics: { statCostForRoi2: { value: 'non-numeric' } } } } }) }));
    const raw = await go(['--bid', 'custom', '--raw', '--no-availability', ...DAY], rawFake);
    assert.equal(raw.code, 0, raw.err);
    assert.equal(raw.json().listings[0].rows[0].adStats.metrics.statCostForRoi2.value, 'non-numeric');
});

test('--fields can select nested stats.overall and stats.basic fields cleanly', async () => {
    const id = '1000000000000000001';
    const fake = fakeTransport(platform({ list: () => liveAnswer([liveAd(id)], { stats: { [id]: sampleStatsEntry() } }) }));
    const r = await go(['--bid', 'custom', '--no-availability', '--fields', 'id,stats.overall.costYuan,stats.overall.netRoi,stats.basic.costYuan,stats.basic.netRoi', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().listings[0].rows, [{
        id,
        'stats.overall.costYuan': 1234.56,
        'stats.overall.netRoi': 6.54,
        'stats.basic.costYuan': 456.78,
        'stats.basic.netRoi': 9.75,
    }]);
});

test('--help documents core stats (overall and basic calibers, five core metrics, "-" / absent as null, and --raw)', async () => {
    const r = await go(['--help'], fakeTransport(platform()), { expectMade: 0 });
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /stats splits two calibers — overall \(整体，含追投\) and basic \(基础，计划自己，\*Primary 字段\)/);
    for (const token of [
        'costYuan', 'statCostForRoi2', 'statCostForRoi2Primary',
        'payOrderCount', 'totalPayOrderCountForRoi2', 'totalPayOrderCountForRoi2Primary',
        'payOrderGmvYuan', 'totalPayOrderGmvIncludeCouponForRoi2', 'totalPayOrderGmvIncludeCouponForRoi2Primary',
        'payRoi', 'totalPrepayAndPayOrderRoi2', 'totalPrepayAndPayOrderRoi2Primary',
        'netRoi', 'totalPrepayAndPaySettleRoi21H', 'totalPrepayAndPaySettleRoi21HPrimary',
        'valueStr "-" read as null',
    ]) {
        assert.ok(flat.includes(token), `--help mentions ${token}`);
    }
});
