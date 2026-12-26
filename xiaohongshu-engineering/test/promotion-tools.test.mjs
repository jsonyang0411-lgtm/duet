// src/ark/promotion-tools.mjs — request shapes equal what the pages sent (captured 2026-09-29), filters are validated and
// checked, "no list" is empty only next to a total of 0, and the platform's habit of answering an unknown id with an
// ok-but-empty (or all-zero) answer is handled. Fixtures use the real structure with invented values.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { beijingDayEnd, beijingDayStart } from '../src/dates.mjs';
import {
    GROUP_TOOLS, TOOL_FAMILIES, TOOL_PATHS, UNVERIFIABLE, activityDataQuery, activityInfoOrNull, activityInfoRow, activityTypeRows, assertCouponRows, cardRow, cardRows, channelCatalogRows, checkCouponRows, couponDetailRow,
    couponFilters, couponItemInfosPath, couponItemRows, couponListQuery, enrolSkuRow, findTool, groupTool, hasCouponFilters, innerData, listOrEmptyAtZero, liveFlashQuery, parseRoute,
    poolItemBody, poolItemPath, poolItemRow, productSkuQuery, promotionsQuery, shareQuery, signupTargetBody, statusCountRows, toolCatalog, toolRow, trendRows, unverifiedFilters,
} from '../src/ark/promotion-tools.mjs';

const ark = getSite('ark');
const urlOf = (path, query) => { const u = new URL(buildRequest({ site: ark, path, method: 'GET', query, headers: [] }).url); return decodeURIComponent(u.pathname + u.search); };
const bodyOf = (path, body) => buildRequest({ site: ark, path, method: 'POST', query: {}, body, headers: [] }).body;
const T = 'c0ffee00c0ffee00c0ffee01';

// ── requests are what the pages sent ──

test('coupon list requests equal the pages\' (decoded), key order included', () => {
    assert.equal(urlOf(TOOL_PATHS.couponTemplates, couponListQuery(couponFilters({}), { page: 1, pageSize: 20 })), '/api/edith/coupon/templates/v2?page=1&page_size=20', 'no filter: the 优惠券中心 page');
    assert.equal(urlOf(TOOL_PATHS.couponTemplates, couponListQuery(couponFilters({ channel: ['1001'], status: '2' }), { page: 1, pageSize: 10 })),
        '/api/edith/coupon/templates/v2?page=1&page_size=10&promotion_channels=1001&display_status=2');
    assert.equal(urlOf(TOOL_PATHS.couponTemplates, couponListQuery(couponFilters({ channel: ['11,13'], status: '2' }), { page: 1, pageSize: 10 })),
        '/api/edith/coupon/templates/v2?page=1&page_size=10&promotion_channels=11,13&display_status=2');
    assert.equal(urlOf(TOOL_PATHS.couponTemplates, couponListQuery(couponFilters({ templateId: [T] }), { page: 1, pageSize: 10 })),
        `/api/edith/coupon/templates/v2?page=1&page_size=10&template_ids=${T}&promotion_channels=`, 'the 券管理 page always sends promotion_channels, empty when unset');
    const full = couponListQuery(couponFilters({ name: '券', templateId: [T], channel: ['57'], status: '3', claimFrom: '2026-09-01', claimTo: '2026-09-29', useFrom: '2026-09-01', useTo: '2026-10-05' }), { page: 2, pageSize: 5 });
    assert.deepEqual(Object.keys(full), ['page', 'page_size', 'activity_name', 'template_ids', 'promotion_channels', 'display_status', 'claim_start_ts_second', 'claim_end_ts_second', 'use_start_ts_second', 'use_end_ts_second']);
    assert.equal(full.claim_start_ts_second, Math.floor(beijingDayStart('2026-09-01') / 1000), 'start of the Beijing day, in seconds');
    assert.equal(full.claim_end_ts_second, Math.floor(beijingDayEnd('2026-09-29') / 1000), 'end of the Beijing day, in seconds');
});

test('the status, activity and tool paths', () => {
    assert.equal(urlOf(TOOL_PATHS.statusCount, { activity_type: 'COUPON' }), '/api/edith/mkt/query_activity_status_count?activity_type=COUPON');
    assert.equal(urlOf(TOOL_PATHS.activityInfo, activityDataQuery({ id: T })), `/api/edith/mkt/query_marketing_activity_info?activity_id=${T}&activity_biz_type=COUPON`);
    assert.equal(urlOf(TOOL_PATHS.activityAnalysisData, activityDataQuery({ id: T, range: '2026-08-30|2026-09-29' })),
        `/api/edith/mkt/query_marketing_activity_analysis_data?activity_id=${T}&activity_biz_type=COUPON&date_range=2026-08-30|2026-09-29`);
    assert.equal(couponItemInfosPath(T), `edith:/coupon/templates/${T}/item_infos`);
    assert.throws(() => couponItemInfosPath('../x'), (e) => e.code === 'USAGE');
    assert.throws(() => poolItemPath('a/b'), (e) => e.code === 'USAGE');
});

test('promotions / groups / live flash / share requests equal the pages\'', () => {
    assert.equal(urlOf(TOOL_PATHS.activitySearch, promotionsQuery({ pageIdx: 1, pageSize: 10, status: 'started' })), '/api/edith/mkt/activity_search?pageIdx=1&pageSize=10&activityStatus=started');
    const q = promotionsQuery({ pageIdx: 2, pageSize: 5, item: 'i', activity: 'a', type: 'itemSpecialOffer', status: 'end', from: '2026-09-01', to: '2026-09-29' });
    assert.deepEqual(Object.keys(q), ['pageIdx', 'pageSize', 'itemKey', 'activityKey', 'activityType', 'activityStatus', 'activityStartTime', 'activityEndTime']);
    assert.equal(q.activityStartTime, beijingDayStart('2026-09-01'));
    assert.equal(q.activityEndTime, beijingDayEnd('2026-09-29'));
    assert.equal(urlOf(TOOL_PATHS.promotionGroups, GROUP_TOOLS.single_price.query({ page: 1, perPage: 10, keyword: '' })),
        '/api/edith/promotion/groups?page=1&per_page=10&sku_keyword=&target_query_type=1&sort=_id&new_promotion=true&promotion_type=100');
    assert.equal(urlOf(TOOL_PATHS.promotionGroups, GROUP_TOOLS.full_discount.query({ page: 1, perPage: 10, keyword: '' })),
        '/api/edith/promotion/groups?sort=_id&new_promotion=true&page=1&per_page=10&sku_keyword=&promotion_type=200&cb_types=[{"conditionType":"1","benefitType":"5"},{"conditionType":"4","benefitType":"5"},{"conditionType":"5","benefitType":"1"}]');
    assert.equal(urlOf(TOOL_PATHS.promotionGroups, GROUP_TOOLS.gift.query({ page: 1, perPage: 10, keyword: '' })),
        '/api/edith/promotion/groups?sort=_id&new_promotion=true&page=1&per_page=10&sku_keyword=&promotion_type=200&cb_types=[{"conditionType":"1","benefitType":"7"},{"conditionType":"4","benefitType":"7"},{"conditionType":"5","benefitType":"7"},{"conditionType":"11","benefitType":"7"},{"conditionType":"9","benefitType":"7"}]');
    assert.equal(urlOf(TOOL_PATHS.liveFlashGroups, liveFlashQuery({ page: 1, pageSize: 10 })), '/api/edith/live-flash/group?status=4&page_no=1&page_size=10&frontend_version=1');
    assert.equal(urlOf(TOOL_PATHS.shareActivities, shareQuery({ sellerId: 'S', page: 1, pageSize: 10 })), '/api/edith/review/v2/activity_list?seller_id=S&page=0&page_size=10', 'the share page counts from 0');
    assert.equal(shareQuery({ sellerId: 'S', page: 3, pageSize: 10 }).page, 2);
    assert.throws(() => groupTool('nope'), (e) => e.code === 'USAGE');
    assert.equal(GROUP_TOOLS.single_price.app, 'promotionark');
    assert.equal(GROUP_TOOLS.full_discount.app, 'ark');
    assert.equal(GROUP_TOOLS.gift.app, 'ark');
});

test('enrolment requests equal the itemV2 and activity-registeredV2 pages\'', () => {
    assert.equal(bodyOf(poolItemPath('b0b0b0b0b0b0b0b0b0b0b001'), poolItemBody({ scene: 'registrable', page: 1, perPage: 20 })),
        '{"page":1,"per_page":20,"scene_type":1,"item_status":1,"sort":"goods_total_30d","direction":"desc"}');
    assert.equal(bodyOf(poolItemPath('b0b0b0b0b0b0b0b0b0b0b001'), poolItemBody({ scene: 'unregistrable', page: 1, perPage: 1 })), '{"page":1,"per_page":1,"scene_type":2,"item_status":1}', 'the counting call has no sort');
    assert.equal(bodyOf(TOOL_PATHS.searchSignupTarget, signupTargetBody({ subActivityId: 'b0b0b0b0b0b0b0b0b0b0b001', page: 1, perPage: 50 })),
        '{"sub_activity_id":"b0b0b0b0b0b0b0b0b0b0b001","page":1,"per_page":50,"target_status_list":[],"keyword":"","keyword_type":"sku"}');
    assert.equal(urlOf(TOOL_PATHS.productSku, productSkuQuery({ itemId: 'd1d1d1d1d1d1d1d1d1d1d101', subActivityId: 'b0b0b0b0b0b0b0b0b0b0b001' })),
        '/api/edith/campaign/product_sku?item_id=d1d1d1d1d1d1d1d1d1d1d101&sub_activity_id=b0b0b0b0b0b0b0b0b0b0b001');
    assert.throws(() => poolItemBody({ scene: 'registered', page: 1, perPage: 1 }), (e) => e.code === 'USAGE');
});

// ── filters: validated before anything is sent ──

test('the platform ignores an unknown display_status, so only 1–4 pass', () => {
    for (const bad of ['99', '0', '5', 'x', '', '2.5', '-1']) assert.throws(() => couponFilters({ status: bad }), (e) => e.code === 'USAGE' && /ignores any other value/.test(e.message), bad);
    for (const good of ['1', '2', '3', '4', 1, 4]) assert.equal(couponFilters({ status: good }).status, Number(good));
});

test('the other filters are validated too', () => {
    assert.throws(() => couponFilters({ channel: ['abc'] }), (e) => e.code === 'USAGE');
    assert.throws(() => couponFilters({ channel: ['1001', '-3'] }), (e) => e.code === 'USAGE');
    assert.deepEqual(couponFilters({ channel: ['11,13', '57'] }).channels, [11, 13, 57]);
    assert.throws(() => couponFilters({ name: '' }), (e) => e.code === 'USAGE');
    assert.throws(() => couponFilters({ name: 'x'.repeat(61) }), (e) => e.code === 'USAGE');
    assert.throws(() => couponFilters({ templateId: ['../x'] }), (e) => e.code === 'USAGE');
    assert.throws(() => couponFilters({ claimFrom: '2026-09-01' }), (e) => e.code === 'USAGE' && /lone bound/.test(e.message));
    assert.throws(() => couponFilters({ useTo: '2026-09-01' }), (e) => e.code === 'USAGE');
    assert.throws(() => couponFilters({ claimFrom: '2026-09-10', claimTo: '2026-09-01' }), (e) => e.code === 'USAGE');
    assert.throws(() => couponFilters({ claimFrom: '2026-02-30', claimTo: '2026-03-01' }), (e) => e.code === 'USAGE' && /real calendar day/.test(e.message));
    assert.equal(hasCouponFilters(couponFilters({})), false);
    assert.equal(hasCouponFilters(couponFilters({ name: 'x' })), true);
});

test('promotions filters: status set, dates in pairs', () => {
    assert.throws(() => promotionsQuery({ pageIdx: 1, pageSize: 10, status: 'running' }), (e) => e.code === 'USAGE');
    assert.throws(() => promotionsQuery({ pageIdx: 1, pageSize: 10, from: '2026-09-01' }), (e) => e.code === 'USAGE');
    assert.throws(() => promotionsQuery({ pageIdx: 1, pageSize: 10, from: '2026-09-09', to: '2026-09-01' }), (e) => e.code === 'USAGE');
});

// ── filters: the returned rows must satisfy them ──

const row = (over = {}) => ({
    basic_info: {
        template_id: T, template_name: 'Spring Coupon', activity_name: 'Spring Coupon', display_status: 3, promotion_channel: 57, coupon_type: 1,
        claim_time_config: { claim_start_ts_second: 1000, claim_end_ts_second: 2000 }, use_time_config: { use_time_type: 1, use_start_ts_second: 3000, use_end_ts_second: 4000, valid_seconds_after_claim: 0 },
        ...over.basic_info,
    },
    discount_info: { discount_amount_fen: 500, threshold_amount_fen: 2000, discount_type: 0, cost_bearer: 1, platform_bear_cost_ratio: 0 },
    claim_limit: { claim_member_limit_type: 1, claim_amount_info: { claimed_amount: 51, total_stock: -1 } },
    use_limit: { use_member_limit_type: 1, product_use_limit: { seller_id: 'SELLER', item_id: 'ITEM1' } },
    create_info: { creator_id: 'U1', creator_name: 'Some Person', finish_operator_id: 'U2', finish_operator_name: 'Other Person', department_id: 7, create_ts_second: 900, high_risk: false },
});

const verdicts = (entries) => entries.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]);
const AT = (day) => Math.floor(beijingDayStart(day) / 1000);

test('a row the platform returned that cannot satisfy a filter means the filter was not applied', () => {
    const f = (o) => couponFilters(o);
    const entries = checkCouponRows([row()], f({ status: '3', channel: ['57'], templateId: [T], name: 'spring' }));
    assert.deepEqual(verdicts(entries), [['status', 'verified', 1, 0], ['channel', 'verified', 1, 0], ['template-id', 'verified', 1, 0], ['name', 'verified', 1, 0]], 'name is case-insensitive');
    assert.ok(entries.every((e) => e.strength === 'exact' && e.unverifiable.length === 0 && typeof e.rule === 'string'));
    assert.throws(() => checkCouponRows([row()], f({ status: '2' })), (e) => e.code === 'SCHEMA_MISMATCH' && /--status 2/.test(e.message), 'the platform returned a status-3 row for status 2');
    assert.throws(() => checkCouponRows([row()], f({ channel: ['1001'] })), (e) => e.code === 'SCHEMA_MISMATCH' && /--channel/.test(e.message));
    assert.throws(() => checkCouponRows([row()], f({ templateId: ['000000000000000000000000'] })), (e) => e.code === 'SCHEMA_MISMATCH' && /--template-id/.test(e.message));
    assert.throws(() => checkCouponRows([row()], f({ name: 'zzz' })), (e) => e.code === 'SCHEMA_MISMATCH' && /--name/.test(e.message));
    assert.throws(() => checkCouponRows([row({ basic_info: { template_id: undefined } })], f({ templateId: [T] })), (e) => e.code === 'SCHEMA_MISMATCH', 'a row without an id cannot satisfy an id filter');
    assert.deepEqual(checkCouponRows([row()], f({})), [], 'no filter asked: nothing to report');
});

test('filtersChecked: an empty answer checks nothing — every asked filter is unverified, with its reason (an ignored filter looks the same)', () => {
    const f = couponFilters({ status: '2', channel: ['1001'], templateId: [T], name: 'x', claimFrom: '2026-09-01', claimTo: '2026-09-29', useFrom: '2026-09-01', useTo: '2026-09-29' });
    const entries = checkCouponRows([], f);
    assert.deepEqual(entries.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]), [
        ['status', 'unverified', 0, 0], ['channel', 'unverified', 0, 0], ['template-id', 'unverified', 0, 0], ['name', 'unverified', 0, 0], ['claim window', 'unverified', 0, 0], ['use window', 'unverified', 0, 0]]);
    for (const e of entries) assert.deepEqual(e.unverifiable, [{ reason: 'no_rows', detail: UNVERIFIABLE.no_rows, rows: 0 }], e.filter);
    assert.deepEqual(entries.find((e) => e.filter === 'claim window').asked, { from: '2026-09-01', to: '2026-09-29' });
});

test('filtersChecked: a row without the field a filter is judged on is not checked on it, and the entry says which field and how many rows', () => {
    const f = couponFilters({ status: '3', channel: ['57'], name: 'spring' });
    const rows = [row(), row({ basic_info: { display_status: undefined, promotion_channel: undefined, activity_name: undefined, template_name: undefined } })];
    const e = Object.fromEntries(checkCouponRows(rows, f).map((x) => [x.filter, x]));
    assert.deepEqual([e.status.verdict, e.status.rows_checked, e.status.rows_unverifiable], ['partial', 1, 1]);
    assert.deepEqual(e.status.unverifiable, [{ reason: 'field_missing', detail: 'basic_info.display_status is absent', rows: 1 }]);
    assert.deepEqual(e.channel.unverifiable, [{ reason: 'field_missing', detail: 'basic_info.promotion_channel is absent', rows: 1 }]);
    assert.deepEqual(e.name.unverifiable, [{ reason: 'field_missing', detail: 'neither basic_info.activity_name nor basic_info.template_name is present', rows: 1 }]);
    // every row lacking it: nothing was checked at all
    const bare = row({ basic_info: { display_status: undefined } });
    const all = checkCouponRows([bare, bare], couponFilters({ status: '3' }))[0];
    assert.deepEqual([all.verdict, all.rows_checked, all.rows_unverifiable, all.unverifiable[0].rows], ['unverified', 0, 2, 2]);
    // a row that does have the field is still held to it, next to one that does not
    assert.throws(() => checkCouponRows([row({ basic_info: { display_status: 2 } }), bare], couponFilters({ status: '3' })), (x) => x.code === 'SCHEMA_MISMATCH');
});

test('time windows: a row entirely outside the asked window is refused; anything that overlaps is fine — and only "not entirely outside" is ever verified', () => {
    const inWindow = row({ basic_info: { claim_time_config: { claim_start_ts_second: AT('2026-09-05'), claim_end_ts_second: AT('2026-09-20') } } });
    const before = row({ basic_info: { claim_time_config: { claim_start_ts_second: AT('2026-08-01'), claim_end_ts_second: AT('2026-08-10') } } });
    const after = row({ basic_info: { claim_time_config: { claim_start_ts_second: AT('2026-10-10'), claim_end_ts_second: AT('2026-10-20') } } });
    const f = couponFilters({ claimFrom: '2026-09-01', claimTo: '2026-09-29' });
    const [ok1] = checkCouponRows([inWindow], f);
    assert.deepEqual([ok1.filter, ok1.strength, ok1.rows_checked, ok1.verdict], ['claim window', 'disjoint-only', 1, 'partial'], 'a weaker rule: never "verified"');
    assert.match(ok1.rule, /not entirely outside/);
    assert.throws(() => checkCouponRows([before], f), (e) => e.code === 'SCHEMA_MISMATCH' && /claim window/.test(e.message));
    assert.throws(() => checkCouponRows([after], f), (e) => e.code === 'SCHEMA_MISMATCH');
    const straddles = row({ basic_info: { claim_time_config: { claim_start_ts_second: AT('2026-08-01'), claim_end_ts_second: AT('2026-10-30') } } });
    assert.equal(checkCouponRows([straddles], f)[0].rows_checked, 1, 'a coupon whose window contains the asked one overlaps it');
    const useAfter = row({ basic_info: { use_time_config: { use_time_type: 1, use_start_ts_second: AT('2026-12-01'), use_end_ts_second: AT('2026-12-09') } } });
    assert.throws(() => checkCouponRows([useAfter], couponFilters({ useFrom: '2026-09-01', useTo: '2026-09-29' })), (e) => e.code === 'SCHEMA_MISMATCH' && /use window/.test(e.message));
});

test('filtersChecked: a row with no window, a long-term coupon and a coupon valid N days after each claim are listed with their reasons, not skipped in silence', () => {
    const claim = couponFilters({ claimFrom: '2026-09-01', claimTo: '2026-09-29' });
    const use = couponFilters({ useFrom: '2026-09-01', useTo: '2026-09-29' });
    const noWindow = row({ basic_info: { claim_time_config: {} } });
    const longTerm = row({ basic_info: { long_time_valid: true, claim_time_config: { claim_start_ts_second: AT('2026-09-05'), claim_end_ts_second: 0 } } });
    const relative = row({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 86400 } } });
    const fixed = row({ basic_info: { use_time_config: { use_time_type: 1, use_start_ts_second: AT('2026-09-05'), use_end_ts_second: AT('2026-09-20'), valid_seconds_after_claim: 0 } } });
    const noUse = row({ basic_info: { use_time_config: { use_time_type: 1, use_start_ts_second: 0, use_end_ts_second: 0 } } });
    const longUse = row({ basic_info: { long_time_valid: true, use_time_config: { use_time_type: 1, use_start_ts_second: 0, use_end_ts_second: 0 } } });

    const [c] = checkCouponRows([noWindow, longTerm], claim);
    assert.deepEqual([c.verdict, c.rows_checked, c.rows_unverifiable], ['unverified', 0, 2]);
    assert.deepEqual(c.unverifiable.map((u) => [u.reason, u.rows]), [['no_window', 1], ['long_time_valid', 1]]);

    const [u] = checkCouponRows([relative, fixed, noUse, longUse], use);
    assert.deepEqual([u.verdict, u.rows_checked, u.rows_unverifiable], ['partial', 1, 3], 'one row could be checked (weakly), three could not');
    assert.deepEqual(u.unverifiable.map((x) => [x.reason, x.rows]), [['relative_use_window', 1], ['no_window', 1], ['long_time_valid', 1]]);
    assert.equal(u.unverifiable[0].detail, UNVERIFIABLE.relative_use_window);
    // none of it repeats a row's own values
    assert.equal(JSON.stringify([c, u]).includes(T), false);
});

test('a coupon row must name itself: no basic_info or no template_id is a changed answer, not a row to skip', () => {
    for (const bad of [{}, { basic_info: {} }, { basic_info: { template_id: '' } }, { basic_info: { template_id: 5 } }, null, 'x']) {
        assert.throws(() => assertCouponRows([row(), bad], 'the coupon list'), (e) => e.code === 'SCHEMA_MISMATCH' && /row 2/.test(e.message), JSON.stringify(bad));
        assert.throws(() => checkCouponRows([bad], couponFilters({})), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
    assert.deepEqual(assertCouponRows([], 'x'), []);
});

test('unverifiedFilters: the filters of a list whose rows are never checked are listed as asked and unverified, with the reason', () => {
    assert.deepEqual(unverifiedFilters([], 0), [], 'no filter asked: nothing to report');
    const [empty] = unverifiedFilters([{ filter: 'status', asked: 'started' }], 0);
    assert.deepEqual([empty.filter, empty.asked, empty.verdict, empty.rows_checked, empty.rule], ['status', 'started', 'unverified', 0, null]);
    assert.deepEqual(empty.unverifiable.map((u) => u.reason), ['no_row_check', 'no_rows']);
    const [some] = unverifiedFilters([{ filter: 'keyword', asked: 'k' }], 3, 'because');
    assert.deepEqual([some.verdict, some.rows_unverifiable], ['unverified', 3]);
    assert.deepEqual(some.unverifiable, [{ reason: 'no_row_check', detail: 'because', rows: 3 }], 'rows exist but there is no rule to hold them to the filter');
    assert.ok(Object.keys(UNVERIFIABLE).every((k) => typeof UNVERIFIABLE[k] === 'string' && UNVERIFIABLE[k].length > 20));
});

// ── "no list" ──

test('a missing list is empty only next to a total of 0', () => {
    assert.deepEqual(listOrEmptyAtZero({ total: 2, activities: [{ a: 1 }, { a: 2 }] }, 'activities', 'x'), [{ a: 1 }, { a: 2 }]);
    assert.deepEqual(listOrEmptyAtZero({ total: 0 }, 'activities', 'x'), [], 'seen on activity_search, search-signup-target, pool-item scene 2');
    assert.deepEqual(listOrEmptyAtZero({ total: '0' }, 'activities', 'x'), [], 'a total given as digits');
    assert.deepEqual(listOrEmptyAtZero({ total: 0, activities: null }, 'activities', 'x'), []);
    for (const bad of [{ total: 3 }, {}, { total: null }, { total: 'many' }, { total: -1 }, { total: 3, activities: null }, { total: 1, activities: 'x' }, { total: 0, activities: {} }]) {
        assert.throws(() => listOrEmptyAtZero(bad, 'activities', 'x'), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
    for (const bad of [null, undefined, 'x', 5]) assert.throws(() => listOrEmptyAtZero(bad, 'activities', 'x'), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.deepEqual(listOrEmptyAtZero({ total_count: 0 }, 'templates', 'x', 'total_count'), [], 'another total field');
});

// ── the tool catalog ──

const CATALOG = {
    tool_groups: [
        { group_code: 'conversion', group_name: '提升转化', order: 1, tools: [
            { tool_key: 'base_coupon', tool_name: '基础优惠券', configured: false, tag: '', manage_url: '/app-promotion/promotion-tools/coupon/home?tab=manage&channel=1001&fromPage=promotion_tools' },
            { tool_key: 'shop_live_coupon', tool_name: '直播间专属券', configured: false, manage_url: '/app-promotion/promotion-tools/coupon/home?tab=manage&channel=11,13' },
            { tool_key: 'talent_distribution_coupon', tool_name: '达人分销券', configured: false, manage_url: '/app-promotion/promotion-tools/coupon/home?channel=8001,8002&from=ark-login&from=ark-login&tab=manage' },
            { tool_key: 'single_price', tool_name: '单品特价', configured: false, tag: '商品转化+7.8%', manage_url: '/app-promotion/single-item-special-price/list' },
            { tool_key: 'live_flash', tool_name: '直播间秒杀', configured: false, manage_url: '/app-promotion/live-flash-sale' },
            { tool_key: 'share_gift', tool_name: '晒单有礼', configured: false, manage_url: '/app-promotion/share/list' },
            { tool_key: 'installment', tool_name: '分期免息', configured: false, manage_url: '/ark/promotion/fenqi/index/2' },
        ] },
        { group_code: 'basket', group_name: '提升客单', order: 2, tools: [
            { tool_key: 'full_discount', tool_name: '满减/打折', manage_url: '/ark/promotion/group/seller_v2/discount' },
            { tool_key: 'gift', tool_name: '赠品', manage_url: '/ark/promotion/group/seller_v2/gift' },
            { tool_key: 'brand_new_tool', tool_name: '新工具', manage_url: '/app-promotion/brand-new/list' },
        ] },
    ],
    recommend_tools: [{ tool_key: 'shop_car_coupon', tool_name: '购物车惊喜券', tag: 'x', sub_title: 'y', host_info: { ignored: true } }],
};

test('the catalog: each card\'s manage page decides its family; a card this tool does not know is unclassified, not folded in', () => {
    const c = toolCatalog(CATALOG);
    const byKey = Object.fromEntries(c.groups.flatMap((g) => g.tools).map((t) => [t.tool_key, t]));
    assert.equal(c.toolCount, 10);
    assert.equal(byKey.base_coupon.family, 'coupon-center');
    assert.deepEqual(byKey.base_coupon.channels, [1001]);
    assert.deepEqual(byKey.shop_live_coupon.channels, [11, 13]);
    assert.deepEqual(byKey.talent_distribution_coupon.channels, [8001, 8002], 'a repeated from= does not disturb the channel');
    assert.equal(byKey.base_coupon.command, 'coupons --tool base_coupon');
    assert.equal(byKey.single_price.family, 'promotion-groups');
    assert.equal(byKey.single_price.command, 'promotion-groups --tool single_price');
    assert.equal(byKey.full_discount.command, 'promotion-groups --tool full_discount');
    assert.equal(byKey.gift.command, 'promotion-groups --tool gift');
    assert.equal(byKey.live_flash.command, 'live-flash');
    assert.equal(byKey.share_gift.command, 'share-gift');
    assert.equal(byKey.installment.family, 'legacy-installment');
    assert.equal(byKey.installment.command, null, 'no list request was ever seen for 分期免息');
    assert.equal(byKey.brand_new_tool.family, null);
    assert.equal(byKey.brand_new_tool.command, null);
    const fam = Object.fromEntries(c.families.map((f) => [f.family, f]));
    assert.deepEqual(fam['coupon-center'].tools, ['base_coupon', 'shop_live_coupon', 'talent_distribution_coupon']);
    assert.equal(fam['coupon-center'].shared, true);
    assert.equal(fam['live-flash'].shared, false);
    assert.match(fam['(unclassified)'].note, /not one this tool knows/);
    assert.deepEqual(c.recommend, [{ tool_key: 'shop_car_coupon', tool_name: '购物车惊喜券', tag: 'x', sub_title: 'y' }], 'only the public fields');
});

test('the catalog refuses an answer without its groups; findTool lists the keys when it does not know one', () => {
    assert.throws(() => toolCatalog({}), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => toolCatalog({ tool_groups: [{ group_code: 'x' }] }), (e) => e.code === 'SCHEMA_MISMATCH');
    const c = toolCatalog(CATALOG);
    assert.equal(findTool(c, 'gift').tool_name, '赠品');
    assert.throws(() => findTool(c, 'nope'), (e) => e.code === 'USAGE' && /base_coupon/.test(e.hint));
});

test('routes: repeated keys are kept, an external host is marked', () => {
    assert.deepEqual(parseRoute('/a/b?x=1&x=2&y=3'), { host: null, path: '/a/b', query: { x: ['1', '2'], y: '3' } });
    assert.equal(parseRoute('https://pgy.xiaohongshu.com/microapp/x?source=1').host, 'pgy.xiaohongshu.com');
    assert.equal(parseRoute(''), null);
    assert.equal(parseRoute(undefined), null);
    assert.equal(toolRow({ tool_key: 'x', manage_url: 'https://pgy.xiaohongshu.com/m' }, {}).manage.externalHost, 'pgy.xiaohongshu.com');
});

test('every family has its own page and a command shape', () => {
    assert.equal(new Set(TOOL_FAMILIES.map((f) => f.path)).size, TOOL_FAMILIES.length);
    for (const f of TOOL_FAMILIES) {
        assert.match(f.path, /^\//);
        assert.equal(typeof f.command, 'function');
        assert.ok(f.list && f.frontend && f.app && f.evidence);
    }
});

// ── status counts, channels, types ──

test('status counts and the channel catalog are read strictly', () => {
    const counts = statusCountRows({ data: [{ activity_biz_type: 'COUPON', status_counts: [{ status_desc: '全部状态', status_value: '', count: 1 }, { status_desc: '领取中', status_value: '2', count: 0 }] }], success: true });
    assert.deepEqual(counts, [{ status: '', desc: '全部状态', count: 1 }, { status: '2', desc: '领取中', count: 0 }]);
    assert.throws(() => statusCountRows({ data: [] }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => statusCountRows({ data: [{ status_counts: [{ status_desc: 'x', status_value: '1' }] }] }), (e) => e.code === 'SCHEMA_MISMATCH' && /not zero/.test(e.message), 'a missing count is not 0');
    assert.deepEqual(channelCatalogRows({ groups: [{ title: 'g', indicators: [{ promotion_channel: 1001, promotion_channel_name: '基础', enable: true, promotion_channel_type: 1, types: [0], description: 'd' }] }] }),
        [{ group: 'g', channels: [{ channel: 1001, name: '基础', enabled: true, type: 1 }] }]);
    assert.throws(() => channelCatalogRows({}), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.deepEqual(activityTypeRows([{ activityTypeName: '单品特价', activityTypeCode: 'itemSpecialOffer' }]), [{ code: 'itemSpecialOffer', name: '单品特价' }]);
    assert.throws(() => activityTypeRows({}), (e) => e.code === 'SCHEMA_MISMATCH');
});

// ── an unknown id is answered ok, so it is looked up ──

test('activity info: present, absent (unknown id or wrong type) and broken are three different things', () => {
    const info = { activity_id: T, activity_name: 'n', activity_biz_type: 'COUPON', status: 'END', create_time: 't', extra: 'x' };
    assert.deepEqual(activityInfoRow(activityInfoOrNull({ success: true, code: 0, data: info })), { activity_id: T, activity_name: 'n', activity_biz_type: 'COUPON', status: 'END', create_time: 't' });
    assert.equal(activityInfoOrNull({ success: true, code: 0 }), null, 'seen for an unknown id and for an id under another type: ok, no inner data');
    assert.throws(() => activityInfoOrNull({}), (e) => e.code === 'SCHEMA_MISMATCH', 'neither an activity nor a success flag');
    assert.throws(() => activityInfoOrNull(null), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => activityInfoOrNull({ success: true, data: [] }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => innerData({ data: null }, 'x'), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('cards and trends: a list is required, money cards are marked, the rest is dropped', () => {
    const payload = { data_cards: [
        { metric_key: 'PROMOTION_COST', metric_name: '优惠金额', unit: '', value: '80', display_value: '¥80.00', description: 'long text', sub_indicators: [], crowd_indicators: [{ crowd_key: 'a' }], order: 7 },
        { metric_key: 'USE_COUPON_COUNT', metric_name: '使用', unit: '张', value: '2', display_value: '2', order: 10 },
        { metric_key: 'ROI', unit: '', value: '8.975', display_value: '8.98' },
    ], data_trends: [{ metric_key: 'PROMOTION_COST', title: 't', trend_data: { '2026-09-05': [{ series_key: 's', series_name: 'n', value: 1 }] } }] };
    const cards = cardRows(payload, 'x');
    assert.deepEqual(cards[0], { metric_key: 'PROMOTION_COST', metric_name: '优惠金额', unit: '', value: '80', display_value: '¥80.00', order: 7, money_unit: '元' });
    assert.equal('money_unit' in cards[1], false, 'a count is not money');
    assert.equal('money_unit' in cards[2], false, 'a ratio is not money');
    assert.equal('description' in cards[0] || 'crowd_indicators' in cards[0], false);
    assert.equal(cardRow(undefined).money_unit, undefined);
    assert.deepEqual(trendRows(payload, 'x'), [{ metric_key: 'PROMOTION_COST', title: 't', days: { '2026-09-05': [{ series_key: 's', series_name: 'n', value: 1 }] } }]);
    assert.throws(() => cardRows({}, 'x'), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => trendRows({}, 'x'), (e) => e.code === 'SCHEMA_MISMATCH');
});

// ── row shapes ──

test('the coupon detail leaves out the people and ids of the account; amounts stay in 分', () => {
    const d = couponDetailRow(row());
    const text = JSON.stringify(d);
    for (const secret of ['Some Person', 'Other Person', 'U1', 'U2', 'SELLER', 'department', 'creator', 'operator']) assert.equal(text.includes(secret), false, secret);
    assert.equal(d.template_id, T);
    assert.equal(d.display_status_desc, '已结束');
    assert.equal(d.discount.discount_amount_fen, 500);
    assert.equal(d.discount.threshold_amount_fen, 2000);
    assert.deepEqual(d.claim_time, { claim_start_ts_second: 1000, claim_end_ts_second: 2000 });
    assert.equal(d.claim_limit.claimed_amount, 51);
    assert.equal(d.use_limit.product_use_limit_item_id, 'ITEM1');
    assert.equal(d.created.create_ts_second, 900);
    assert.deepEqual(couponDetailRow(undefined).claim_time, {}, 'a row without parts still has a shape');
});

test('item_infos and enrolment rows: images and target info are left out, the price unit is kept as sent', () => {
    assert.deepEqual(couponItemRows({ item_infos: [{ item_id: 'I', item_name: 'n', min_price: 12900, max_price: 12900, total_stock: 33, images: [{ url: 'u' }] }] }), [{ item_id: 'I', item_name: 'n', min_price: 12900, max_price: 12900, total_stock: 33 }]);
    assert.throws(() => couponItemRows({}), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.deepEqual(couponItemRows({ item_infos: [] }), []);
    const item = poolItemRow({ item_id: 'I', item_name: 'n', item_short_title: 's', price: '129~129', stock: 5, item_status: 1, sign_up: false, can_cover: false, image: 'u', item_target_info: '{}', extra_info_map: {}, channel: 0, first_category_name: 'a', second_category_name: 'b' });
    assert.equal(item.price, '129~129', '元 as text, exactly as sent');
    assert.equal('image' in item || 'item_target_info' in item || 'extra_info_map' in item, false);
    const sku = enrolSkuRow({ sku_id: 'S', item_id: 'I', name: 'n', price: 129, original_price: 0, price_tax: { post_tax: 129 }, stock: 3, available: true, buyable: true, sign_up: false, can_cover: false, is_channel: false, price_type: 1, tax_type: 1, images: [1] });
    assert.equal(sku.price, 129);
    assert.equal('images' in sku, false);
});
