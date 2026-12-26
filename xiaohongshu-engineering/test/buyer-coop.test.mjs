// 买手合作 (`buyer-coop`): the four pages of /app-distribution/* (商品合作, 买手广场, 合作管理, 买手数据) of the frontend ark-distribution, read only. The answers are simulated in the
// shapes the platform gave on 2026-10-13 (test/fixtures/buyer-coop-shapes.json, every value invented; identity fields carry ZZZ markers). Asserted: what is sent (paths, query keys and
// their order, JSON bodies, the signing and Authorization of the two base paths), what is registered as a read and what stays refused (the sibling writes, audits, invitations and
// reports of the same pages), the strict reading of each answer (a missing list or count is a changed answer, never an empty result or a zero), the page's own rules (agreements,
// windows, the badge numbers), the filters held to the rows (a platform that ignores one is told apart from an empty answer), and that no third party and no account identity is
// returned without --raw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addDays } from '../src/dates.mjs';
import { READ_POSTS, assertReadRequest, isReadRequest } from '../src/read-guard.mjs';
import { SIGN_PROFILES, decodeXsCommon, profileForPath } from '../src/sign.mjs';
import * as M from '../src/ark/buyer-coop.mjs';
import * as cmd from '../src/commands/buyer-coop.mjs';
import { NOW, failsWith, harness, mismatch, ok, runWith, usage } from './support/http-harness.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/buyer-coop-shapes.json', import.meta.url), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const platformError = (e) => e.code === 'PLATFORM_ERROR';
const DAY = '2026-10-07';                           // the board's day: the day before NOW (Beijing 2026-10-08)
const TODAY = '2026-10-08';

/** Every identity and third-party marker of the fixture: none may be returned without --raw. */
const MARKERS = [
    'SELLER-ID-ZZZ', 'SHOP-NAME-ZZZ', 'logo-ZZZ', 'USER-ID-ZZZ', 'BUYER-ID-ZZZ', 'BUYER-NAME-ZZZ', 'avatar.example', 'RED-ID-ZZZ', 'TEL-ZZZ', 'CITY-ZZZ',
    'ANCHOR-ID-ZZZ', 'ANCHOR-NAME-ZZZ', 'ANCHOR-RED-ZZZ', 'P-ZZZ-0001', 'SKU-NAME-ZZZ', 'item-ZZZ',
];
const leaks = (value) => { const text = JSON.stringify(value); return MARKERS.filter((m) => text.includes(m)); };

// ════════ registry: what these pages may send ════════

const POST_PATHS = ['rate', 'checks', 'permissions', 'shopPlan', 'cooperation', 'guide', 'featured', 'invitations', 'buyers', 'matching'];
const GET_PATHS = Object.keys(M.PATHS).filter((k) => !POST_PATHS.includes(k));

test('every path the pages are read through is signed as ark-distribution and sits under one of its two base paths', () => {
    for (const [name, path] of Object.entries(M.PATHS)) {
        assert.match(path, /^\/(api|app_api)\/edith\/[A-Za-z0-9_\-/]+$/, name);
        assert.deepEqual(profileForPath(path), { appId: 'ark-distribution', guessed: false }, name);
    }
    assert.equal(new Set(Object.values(M.PATHS)).size, Object.keys(M.PATHS).length, 'no path twice');
    assert.equal(M.BUYER_APP, 'ark-distribution');
});

test('the ten query POSTs are registered reads; a POST to a path the pages GET is not, and neither is PUT / DELETE anywhere', () => {
    for (const k of POST_PATHS) {
        assert.equal(isReadRequest('POST', M.PATHS[k], '{}'), true, k);
        assert.doesNotThrow(() => assertReadRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${M.PATHS[k]}`, body: '{}' }), k);
    }
    for (const k of GET_PATHS) {
        assert.equal(isReadRequest('GET', M.PATHS[k]), true, `${k} GET`);
        assert.equal(isReadRequest('POST', M.PATHS[k], '{}'), false, `${k}: the page GETs it; a POST is another call`);
    }
    for (const m of ['PUT', 'DELETE', 'PATCH']) for (const k of Object.keys(M.PATHS)) assert.equal(isReadRequest(m, M.PATHS[k], '{}'), false, `${m} ${k}`);
});

test('the writes, audits, invitations, assistant, contact lookups and reports of the same pages are refused as reads — under both base paths', () => {
    const siblings = [
        'distribution/plans/batch_create_plan', 'distribution/plans/batch_update_plan', 'distribution/plans/batch_update_distribution_plan', 'buyer/ark/plans/shop_common_plan/create',
        'distribution/plans/sample_order/audit', 'distribution/plans/sample_order/suspend/audit', 'distribution/plans/sample_order/release-order',
        'distribution/invite/kols/batch', 'distribution/invite/invitations/v2/create', 'distribution/cart/add',
        'buyer/agent/session/cold_start', 'distribution/selection-center/buyer/contact/info',
        'report/high-value-matching-filter', 'distribution/distributor-square/report/exposure',
        'distribution/coupon_template/upsert', 'distribution/batch-create-coupons', 'distribution/operate/coupon',
        'distribution/data-report/export', 'distribution/data-report/sellers/cps/order/export',
    ];
    for (const s of siblings) {
        for (const base of ['/api/edith/', '/app_api/edith/']) {
            assert.equal(isReadRequest('POST', `${base}${s}`, '{}'), false, `${base}${s}`);
            assert.throws(() => assertReadRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${base}${s}`, body: '{}' }), (e) => e.code === 'READ_GUARD' && /nothing was sent/.test(e.message), s);
        }
    }
});

test('the registered entries name the capture and the page code they copy', () => {
    for (const k of POST_PATHS) {
        const hit = READ_POSTS.filter(([p]) => p === M.PATHS[k]);
        assert.equal(hit.length, 1, k);
        assert.match(hit[0][1], /抓包 2026-10-13/, k);
        assert.match(hit[0][1], /ark-distribution/, k);
        assert.ok(hit[0][1].length > 60, k);
    }
});

// ════════ the requests, as the pages build them ════════

test('the shell asks the way AppLayout does: check names in the page\'s order, nothing else in the bodies', () => {
    assert.deepEqual(M.checksBody(), { check_names: ['default_not_need_return', 'commission_rate', 'guide_sample_switch', 'open_sample_switch', 'similar_buyer', 'k_recruitment', 'find_buyer_agent_gray', 't_brand_activity_spec'] });
    assert.deepEqual(Object.keys(M.COMMON_CHECKS), M.checksBody().check_names);
});

test('商品合作: the card, the guide and the goods list (keys in the page\'s order; empty filters are not sent; buyable is the boolean)', () => {
    assert.equal(JSON.stringify(M.cooperationBody()), '{"data_type":1,"plan_type":[1,2],"scene":"ARK_ALLIANCE"}');
    assert.equal(JSON.stringify(M.cooperationBody(3)), '{"data_type":3,"plan_type":[1,2],"scene":"ARK_ALLIANCE"}');
    const a = M.cooperationBody();
    a.plan_type.push(9);
    assert.deepEqual(M.cooperationBody().plan_type, [1, 2], 'the constant is not shared');
    for (const bad of [0, 4, '1', null]) assert.throws(() => M.cooperationBody(bad), usage);
    assert.equal(JSON.stringify(M.guideBody()), '{"limit":10,"page":1}');
    assert.equal(JSON.stringify(M.goodsQuery()), '{"page":1,"limit":50,"tab":1}');
    assert.equal(JSON.stringify(M.goodsQuery({ page: 3, limit: 10, tab: 2, keyword: 'abc', promotionStatus: 0, buyable: false })), '{"page":3,"limit":10,"keyword":"abc","promotion_status":0,"buyable":false,"tab":2}');
    assert.equal(JSON.stringify(M.goodsQuery({ keyword: '', promotionStatus: undefined, buyable: undefined })), '{"page":1,"limit":50,"tab":1}');
    assert.deepEqual(M.GOODS_PROMOTION_STATUS[1], { ready: 1, doing: 2 });
    assert.deepEqual(M.GOODS_PROMOTION_STATUS[2], { 'not-set': 0, finished: 3, closed: 5 });
    assert.deepEqual([M.GOODS_TABS.promoted, M.GOODS_TABS.unpromoted], [1, 2]);
    assert.deepEqual([...M.GOODS_PAGE_SIZES], [10, 20, 50]);
});

test('买手广场: the buyer list body (page_size, nick_name, query_param {page, limit, sort, asc, seed}), the tags query, the invitation body', () => {
    assert.equal(JSON.stringify(M.buyersBody()), '{"page_size":20,"query_param":{"page":1,"limit":20,"seed":1}}');
    assert.equal(JSON.stringify(M.buyersBody({ page: 2, nick: 'x', sort: 'fans_count', asc: true, seed: 77 })), '{"page_size":20,"nick_name":"x","query_param":{"page":2,"limit":20,"sort":"fans_count","asc":true,"seed":77}}');
    assert.equal(JSON.stringify(M.buyersBody({ sort: 'live_viewer', asc: false })), '{"page_size":20,"query_param":{"page":1,"limit":20,"sort":"live_viewer","asc":false,"seed":1}}');
    assert.throws(() => M.buyersBody({ sort: 'fans' }), usage);
    assert.throws(() => M.buyersBody({ sort: 'constructor' }), usage, 'an inherited name is not a sort key');
    assert.deepEqual(M.BUYER_SORTS.fans_count, 'fans_num');
    assert.equal(M.tagsQuery().types, 'content_category,distribution_category,user_design_tag,content_tag,buyer_group_tag,selected_blogger_tag');
    assert.deepEqual(M.featuredBody(), {});
    assert.deepEqual(M.invitationsBody(NOW.getTime()), { recently_visit_time: NOW.getTime() });
});

test('合作管理: the count and the list queries — order_id / target_id / grade first (as the page\'s first load), the status tab, the mode, then the paging; 先买后退 has no status', () => {
    assert.deepEqual(M.sampleCountQuery('free'), { sample_mode: 1 });
    assert.deepEqual(['free', 'after-buy', 'discount', 'apply'].map((m) => M.sampleCountQuery(m).sample_mode), [1, 3, 2, 0]);
    assert.equal(JSON.stringify(M.sampleListQuery()), '{"order_id":"","target_id":"","grade":0,"show_query_status":1,"sample_mode":1,"page":1,"limit":20}');
    assert.equal(JSON.stringify(M.sampleListQuery({ mode: 'discount', status: 'fulfilling', orderId: 'o1', targetId: 't1', grade: 2, page: 4 })),
        '{"order_id":"o1","target_id":"t1","grade":2,"show_query_status":4,"sample_mode":2,"page":4,"limit":20}');
    assert.equal(JSON.stringify(M.sampleListQuery({ mode: 'after-buy' })), '{"order_id":"","target_id":"","grade":0,"sample_mode":3,"page":1,"limit":20}');
    assert.deepEqual(Object.fromEntries(Object.entries(M.SAMPLE_STATUSES).map(([k, v]) => [k, v.code])), { reviewing: 1, delivering: 3, fulfilling: 4, returning: 10, finished: 5, cancelled: 6, violated: 7 });
    assert.throws(() => M.sampleListQuery({ mode: 'bogus' }), usage);
    assert.throws(() => M.sampleListQuery({ grade: 4 }), usage);
    assert.throws(() => M.sampleListQuery({ mode: 'discount', status: 'returning' }), usage, '优惠买样 has no 待还样 tab');
    assert.throws(() => M.sampleListQuery({ mode: 'apply', status: 'returning' }), usage);
    assert.doesNotThrow(() => M.sampleListQuery({ mode: 'free', status: 'returning' }));
    assert.throws(() => M.sampleListQuery({ status: 'nothing' }), usage);
    assert.deepEqual(M.statusesOf('after-buy'), []);
    assert.equal(M.statusesOf('free').length, 7);
    assert.equal(M.statusesOf('discount').length, 6);
});

test('买手数据: the window is the page\'s — 近1天 [d, d], 近7天 [d-6, d], 近30天 [d-29, d] from the board\'s day; the trend is the 30 days ending there; 自定义 is the two days given', () => {
    const w1 = M.dataWindow({ period: '1d', dataDay: DAY });
    assert.deepEqual([w1.startDate, w1.endDate, w1.days, w1.code, w1.label, w1.trendStart, w1.trendEnd], [DAY, DAY, 1, 1, '近1天', '2026-09-08', DAY]);
    const w7 = M.dataWindow({ period: '7d', dataDay: DAY });
    assert.deepEqual([w7.startDate, w7.endDate, w7.days, w7.code, w7.trendStart], ['2026-10-01', DAY, 7, 2, '2026-09-08']);
    const w30 = M.dataWindow({ period: '30d', dataDay: DAY });
    assert.deepEqual([w30.startDate, w30.endDate, w30.days, w30.code, w30.trendStart], ['2026-09-08', DAY, 30, 3, '2026-09-08']);
    const wc = M.dataWindow({ period: 'custom', from: '2026-09-07', to: '2026-10-07', dataDay: DAY, today: TODAY });
    assert.deepEqual([wc.startDate, wc.endDate, wc.days, wc.code, wc.trendStart, wc.trendEnd], ['2026-09-07', '2026-10-07', 31, 4, '2026-09-07', '2026-10-07']);
    assert.deepEqual(M.windowQuery(w7), { start_date: '2026-10-01', end_date: DAY });
    assert.deepEqual(M.trendQuery(w7), { start_date: '2026-09-08', end_date: DAY });
    assert.equal(M.dataWindow({ period: 'custom', from: '2026-10-07', to: '2026-10-07', dataDay: DAY, today: TODAY }).days, 1);
    // the page's own refusals
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2026-09-06', to: '2026-10-07', dataDay: DAY, today: TODAY }), usage, '32 days: the picker allows at most 31');
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2026-10-01', to: '2026-10-08', dataDay: DAY, today: TODAY }), usage, 'after the board\'s day');
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2026-10-07', to: '2026-10-01', dataDay: DAY, today: TODAY }), usage, 'to before from');
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2025-10-08', to: '2025-10-20', dataDay: DAY, today: TODAY }), usage, 'one year ago is not after one year ago');
    assert.doesNotThrow(() => M.dataWindow({ period: 'custom', from: '2025-10-09', to: '2025-10-20', dataDay: DAY, today: TODAY }));
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2026-10-01', dataDay: DAY, today: TODAY }), usage, 'needs both');
    assert.throws(() => M.dataWindow({ period: 'custom', to: '2026-10-01', dataDay: DAY, today: TODAY }), usage);
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2026-02-30', to: '2026-03-01', dataDay: DAY, today: TODAY }), usage, 'not a calendar day');
    assert.throws(() => M.dataWindow({ period: '7d', from: '2026-10-01', dataDay: DAY }), usage, 'from belongs to custom');
    assert.throws(() => M.dataWindow({ period: '7d', to: '2026-10-01', dataDay: DAY }), usage);
    assert.throws(() => M.dataWindow({ period: 'year', dataDay: DAY }), usage);
    assert.throws(() => M.dataWindow({ period: '1d', dataDay: '2026-10-7' }), mismatch, 'the board\'s own day must be a calendar day');
});

test('买手数据: the buyer / item table and the order list requests (the page\'s key order; asc and need_note_data as booleans; plan_types comma-joined)', () => {
    const w = M.dataWindow({ period: '1d', dataDay: DAY });
    assert.equal(JSON.stringify(M.tableQuery({ window: w })), `{"start_date":"${DAY}","end_date":"${DAY}","query":"","page":1,"limit":20,"sort":"sellerRealIncomeAmount","asc":false,"only_pkg_anchor":true}`);
    assert.equal(JSON.stringify(M.tableQuery({ window: w, query: 'q', page: 2, sort: 'dealPkgCnt', asc: true, onlyPkgAnchor: false })),
        `{"start_date":"${DAY}","end_date":"${DAY}","query":"q","page":2,"limit":20,"sort":"dealPkgCnt","asc":true,"only_pkg_anchor":false}`);
    assert.throws(() => M.tableQuery({ window: w, sort: 'liveCnt' }), usage, 'liveCnt is a column of the item table only');
    assert.doesNotThrow(() => M.tableQuery({ window: w, sort: 'liveCnt', dimension: 'item' }));
    assert.throws(() => M.tableQuery({ window: w, sort: 'sellAnchorLiveCnt', dimension: 'item' }), usage);
    assert.equal(JSON.stringify(M.ordersQuery({ window: w })),
        `{"start_date":"${DAY}","end_date":"${DAY}","order_package_status":"","source_type":"","plan_type":"","plan_types":"1,2,3","sku_query":"","anchor_query":"","order_id":"","page":1,"limit":20,"sort":"payTime","asc":false,"need_note_data":true}`);
    const q = M.ordersQuery({ window: w, status: '待配货', sourceType: '直播', planTypes: 'buyer-cooperation', skuQuery: 's', anchorQuery: 'a', orderId: 'o', page: 3, sort: 'returnTotalAmount', asc: true });
    assert.deepEqual([q.order_package_status, q.source_type, q.plan_types, q.sku_query, q.anchor_query, q.order_id, q.page, q.sort, q.asc], ['待配货', '直播', '3', 's', 'a', 'o', 3, 'returnTotalAmount', true]);
    assert.equal(M.ordersQuery({ window: w, planTypes: 'distribution-cooperation' }).plan_types, '1,2');
    assert.throws(() => M.ordersQuery({ window: w, planTypes: 'some' }), usage);
    assert.throws(() => M.ordersQuery({ window: w, sort: 'skuName' }), usage);
    assert.deepEqual(M.updateTimeQuery(), { key: 'PROMOTE_BOARD' });
    assert.deepEqual(Object.values(M.UPDATE_KEYS), ['PROMOTE_BOARD', 'CONVERT_BOARD', 'ORDER_BOARD']);
});

// ════════ the shell: the standing every page loads ════════

test('账号: the page\'s own rules are applied and named (open = has_permission; signed = exactly two agreements at status 2) and the identity fields are withheld by name', () => {
    const a = M.readAccount(clone(FX.account));
    assert.deepEqual(a.planSources, ['red']);
    assert.deepEqual(a.seller, {
        hasPermission: true, sellerType: 9, sellerTypeName: 'PERSONAL_SHOP', targetType: 'sku', source: 'red', bizTypes: [], usedPlan: false, permissionClosedManually: false, sellerLevelIsEliminated: false,
        agreements: [{ id: '1', status: 2, name: 'Agree' }, { id: '2', status: 2, name: 'Agree' }],
    });
    assert.deepEqual(a.certification, { role_status: 2, professional_account: true, strong_relation: true, individual_whitelist: false, role_type: 3 });
    assert.deepEqual(a.pageRule, { isOpenPermission: true, signedAgreements: 2, isSignAgreement: true, isOpenAndIsSign: true });
    assert.deepEqual(a.withheld, ['certification.user_id', 'seller.logo', 'seller.seller_id', 'seller.shop_name']);
    assert.deepEqual(leaks(a), []);
    // the rules
    const with_ = (f) => { const d = clone(FX.account); f(d); return M.readAccount(d); };
    assert.deepEqual(with_((d) => { d.seller.permission_map = { 1: 2, 2: 1 }; }).pageRule, { isOpenPermission: true, signedAgreements: 1, isSignAgreement: false, isOpenAndIsSign: false });
    assert.equal(with_((d) => { d.seller.permission_map = { 1: 2, 2: 2, 3: 2 }; }).pageRule.isSignAgreement, false, 'exactly two, as the page counts');
    assert.equal(with_((d) => { d.seller.permission_map = {}; }).pageRule.signedAgreements, 0);
    const closed = with_((d) => { d.seller.has_permission = false; });
    assert.deepEqual([closed.pageRule.isOpenPermission, closed.pageRule.isSignAgreement, closed.pageRule.isOpenAndIsSign], [false, true, false]);
    assert.deepEqual(with_((d) => { d.seller.permission_map = { 1: 7 }; }).seller.agreements, [{ id: '1', status: 7, name: null }]);
    assert.equal(with_((d) => { d.seller.seller_type = 1001; }).seller.sellerTypeName, 'INDIVIDUAL_BUSINESS');
    assert.equal(with_((d) => { d.seller.seller_type = 5; }).seller.sellerTypeName, null);
    // a field never seen is withheld by its name, not returned
    const extra = with_((d) => { d.seller.contact = 'CONTACT-ZZZ'; d.certification.mobile = 'MOBILE-ZZZ'; d.something = 'ELSE-ZZZ'; });
    assert.deepEqual(extra.withheld, ['certification.mobile', 'certification.user_id', 'seller.contact', 'seller.logo', 'seller.seller_id', 'seller.shop_name', 'something']);
    assert.equal(JSON.stringify(extra).includes('ZZZ'), false);
    // no certification is not an error; a changed shape is
    assert.equal(with_((d) => { delete d.certification; }).certification, null);
    assert.equal(with_((d) => { delete d.plan_sources; }).planSources, null);
    for (const bad of [(d) => { delete d.seller; }, (d) => { d.seller.has_permission = 'true'; }, (d) => { d.seller.permission_map = [2, 2]; }, (d) => { d.seller.permission_map = { 1: '2' }; },
        (d) => { d.certification = 'x'; }, (d) => { d.plan_sources = 'red'; }, (d) => { delete d.seller.has_permission; }]) {
        assert.throws(() => with_(bad), mismatch);
    }
    assert.throws(() => M.readAccount(null), mismatch);
    assert.throws(() => M.readAccount([]), mismatch);
    // the platform's own "no" inside an ok envelope
    assert.throws(() => M.readAccount({ ...clone(FX.account), result: { success: false, message: 'no way' } }), (e) => platformError(e) && /no way/.test(e.message));
    assert.throws(() => M.readAccount({ ...clone(FX.account), result: { code: 3 } }), mismatch, 'a verdict that is no boolean is a changed answer');
    assert.doesNotThrow(() => M.readAccount({ ...clone(FX.account), response: { success: true } }));
});

test('权限码、灰度开关、推荐佣金率、待处理招募', () => {
    const p = M.readPermissions(clone(FX.permissions));
    assert.deepEqual(p, {
        count: 3,
        codes: [{ code: 'main_page', description: '合作首页（测试）' }, { code: 'buyer_square', description: '买手广场' }, { code: 'sample_manage', description: '样品管理' }],
        relations: [{ code: 'main_page', subCodes: ['buyer_square'] }],
    });
    assert.equal(M.readPermissions({ ...clone(FX.permissions), seller_permission_relations: undefined }).relations, null);
    assert.throws(() => M.readPermissions({ result: { success: true } }), mismatch, 'a missing list is not "no permissions"');
    assert.throws(() => M.readPermissions({ seller_permission_codes: [{ desc: 'x' }] }), mismatch);
    assert.throws(() => M.readPermissions({ seller_permission_codes: [], seller_permission_relations: [{ sub_relations: [] }] }), mismatch);
    assert.deepEqual(M.readPermissions({ seller_permission_codes: [] }).count, 0);

    const g = M.readGrayFlags(clone(FX.checks));
    assert.deepEqual(g.flags, {
        default_not_need_return: true, commission_rate: true, guide_sample_switch: false, open_sample_switch: true, similar_buyer: true, k_recruitment: false, find_buyer_agent_gray: true, t_brand_activity_spec: true,
    });
    assert.deepEqual([g.notAnswered, g.unasked, g.problems], [[], [], []]);
    const partial = clone(FX.checks);
    delete partial.data.similar_buyer;
    partial.data.k_recruitment = 'maybe';
    partial.data.new_switch = 'true';
    const gp = M.readGrayFlags(partial);
    assert.equal(gp.flags.similar_buyer, null, 'not answered is not false');
    assert.equal(gp.flags.k_recruitment, null);
    assert.deepEqual(gp.notAnswered, ['similar_buyer']);
    assert.deepEqual(gp.unasked, ['new_switch']);
    assert.equal(gp.problems.length, 1);
    assert.match(gp.problems[0], /k_recruitment/);
    const nulled = clone(FX.checks);
    nulled.data.commission_rate = null;
    assert.deepEqual(M.readGrayFlags(nulled).notAnswered, ['commission_rate']);
    assert.throws(() => M.readGrayFlags({ result: { success: true } }), mismatch);
    assert.throws(() => M.readGrayFlags({ data: 'true' }), mismatch);

    assert.deepEqual(M.readRecommendedRate(clone(FX.rate)), { recommendedRate: '12', recommendedRateNumber: 12, sampleThreshold: 8 });
    assert.deepEqual(M.readRecommendedRate({ recommended_distribution_rate: 12.5, recommend_sample_threshold_num: 0 }), { recommendedRate: '12.5', recommendedRateNumber: 12.5, sampleThreshold: 0 });
    assert.equal(M.readRecommendedRate({ recommended_distribution_rate: 'n/a', recommend_sample_threshold_num: 1 }).recommendedRateNumber, null);
    assert.throws(() => M.readRecommendedRate({ recommend_sample_threshold_num: 1 }), mismatch);
    assert.throws(() => M.readRecommendedRate({ recommended_distribution_rate: '10' }), mismatch, 'a missing threshold is not 0');
    assert.throws(() => M.readRecommendedRate({ recommended_distribution_rate: '10', recommend_sample_threshold_num: '10' }), mismatch);

    assert.deepEqual(M.readPendingSellers(clone(FX.pending)), { pendingCount: 1, pendingActivityIds: ['act-001'] });
    assert.deepEqual(M.readPendingSellers({ pending_count: 0, pending_activity_ids: [] }), { pendingCount: 0, pendingActivityIds: [] });
    for (const bad of [{ pending_activity_ids: [] }, { pending_count: -1, pending_activity_ids: [] }, { pending_count: 1.5, pending_activity_ids: [] }, { pending_count: 1 }]) assert.throws(() => M.readPendingSellers(bad), mismatch);
});

// ════════ 商品合作 ════════

test('店铺通用计划: no plan_info is "no plan" (the page offers to set one up); a plan row has never been seen, so its fields are the ones the page reads and the rest are named', () => {
    const none = M.readShopPlan(clone(FX.shopPlanNone));
    assert.deepEqual([none.hasPlan, none.plan], [false, null]);
    assert.match(none.note, /no common distribution plan/);
    assert.equal(M.readShopPlan({ plan_info: null }).hasPlan, false);
    const row = { plan_id: 'plan-1', status: 2, rate: '12', sample_infos: [{ sample_mode: 3, return_money_sell_threshold: 5, spare: 1 }, { sample_mode: 9 }], owner: 'OWNER-ZZZ' };
    const p = M.readShopPlan({ plan_info: row });
    assert.equal(p.hasPlan, true);
    assert.deepEqual(p.plan, {
        planId: 'plan-1', status: 2, statusName: 'OPEN', rate: '12', withheld: ['owner'],
        sampleInfos: [{ sampleMode: 3, sampleModeName: 'BuyAfterReturn', returnMoneySellThreshold: 5, fields: ['return_money_sell_threshold', 'sample_mode', 'spare'] },
            { sampleMode: 9, sampleModeName: null, returnMoneySellThreshold: null, fields: ['sample_mode'] }],
    });
    assert.equal(JSON.stringify(p).includes('OWNER-ZZZ'), false, 'an unknown field is named, not returned');
    assert.deepEqual(M.readShopPlan({ plan_info: row }, { raw: true }).plan.raw, row, '--raw returns the row as sent');
    assert.equal(M.readShopPlan({ plan_info: { ...row, status: 5 } }).plan.statusName, 'CLOSE');
    assert.equal(M.readShopPlan({ plan_info: { ...row, status: 3 } }).plan.statusName, 'Finished');
    assert.equal(M.readShopPlan({ plan_info: { plan_id: 'p' } }).plan.sampleInfos, null);
    assert.throws(() => M.readShopPlan({ plan_info: 'x' }), mismatch);
    assert.throws(() => M.readShopPlan({ plan_info: { sample_infos: 'x' } }), mismatch);
    assert.throws(() => M.readShopPlan({ plan_info: { sample_infos: [1] } }), mismatch);
    assert.throws(() => M.readShopPlan(null), mismatch);
    assert.throws(() => M.readShopPlan({ result: { success: false, msg: '店铺未开通' } }), (e) => platformError(e) && /店铺未开通/.test(e.message));
});

test('分销合作数据: indicators with the page\'s own definitions; one the page defines and the answer leaves out is not answered', () => {
    const c = M.readCooperationData(clone(FX.cooperation), { period: 2 });
    assert.equal(c.period, 2);
    assert.equal(c.periodLabel, '近7天');
    assert.equal(c.items.length, 8);
    assert.deepEqual(c.items[0], { indicator: 'gmv', name: 'GMV', value: '12.5', number: 12.5, definition: '买手分销的GMV数据' });
    assert.deepEqual(c.notAnswered, ['contract_distributor_cnt']);
    assert.deepEqual([c.unknown, c.problems], [[], []]);
    assert.equal(M.readCooperationData(clone(FX.cooperation)).periodLabel, '昨日');
    const odd = clone(FX.cooperation);
    odd.live_cooperation_infos.push({ indicator: 'new_metric', indicator_name: 'N', indicator_value: 'abc' }, { indicator: 'gmv', indicator_name: 'GMV', indicator_value: '1' });
    const o = M.readCooperationData(odd);
    assert.deepEqual(o.unknown, ['new_metric']);
    assert.equal(o.problems.length, 2);
    assert.match(o.problems.join(' '), /new_metric/);
    assert.match(o.problems.join(' '), /more than once/);
    assert.equal(o.items.find((i) => i.indicator === 'new_metric').definition, null);
    const zero = M.readCooperationData({ live_cooperation_infos: [{ indicator: 'gmv', indicator_name: 'GMV', indicator_value: '0.0' }, { indicator: 'imp_pv' }] });
    assert.equal(zero.items[0].number, 0, 'zero is a number');
    assert.equal(zero.items[1].number, null, 'a missing value is not zero');
    assert.equal(zero.items[1].value, null);
    assert.equal(zero.problems.length, 1);
    assert.throws(() => M.readCooperationData({ result: { success: true } }), mismatch);
    assert.throws(() => M.readCooperationData({ live_cooperation_infos: [{ indicator_value: '1' }] }), mismatch);
    assert.deepEqual(Object.keys(M.COOPERATION_INDICATORS), ['gmv', 'order_cnt', 'out_order_cnt', 'out_commission', 'online_item_cnt', 'imp_pv', 'click_pv', 'contract_pv', 'contract_distributor_cnt']);
});

test('先买后退建议: only the total is the page\'s; a missing total or list is a changed answer', () => {
    assert.deepEqual(M.readSampleGuide({ total: 5, plan_infos: [{}, {}] }), { total: 5, rows: 2 });
    assert.deepEqual(M.readSampleGuide({ total: 0, plan_infos: [] }), { total: 0, rows: 0 });
    assert.throws(() => M.readSampleGuide({ plan_infos: [] }), mismatch);
    assert.throws(() => M.readSampleGuide({ total: 0 }), mismatch);
    assert.throws(() => M.readSampleGuide({ total: -1, plan_infos: [] }), mismatch);
});

test('商品合作商品列表: rows are the shop\'s goods with the plan they have; the seller id and the image link are withheld, a field never seen is named', () => {
    const g = M.readGoodsPage({ result: { success: true }, total: 3, plan_infos: clone(FX.goodsRows) });
    assert.equal(g.total, 3);
    assert.equal(g.rows.length, 3);
    assert.deepEqual(g.rows[0], {
        planId: null, status: 0, statusName: 'NotSet', statusLabel: '未设置', businessCode: 2,
        item: {
            item_id: 'item-001', name: 'ITEM-NAME-ZZZ-1', price_min: '10.00', price_max: '12.50', stock: 30, buyable: true, channel_item: false, category_ids: ['cat-a', 'cat-b'],
            carriage_insurance: false, buyer_hot_sale: false, potential_item: false, trending_product: false,
        },
    });
    assert.equal(g.rows[1].planId, null, 'a row with no plan_id');
    assert.deepEqual([g.rows[2].statusName, g.rows[2].statusLabel], ['Finished', '已结束']);
    assert.deepEqual(g.withheld, ['item_info.image', 'seller_id']);
    assert.deepEqual([g.otherFields, g.problems], [[], []]);
    assert.equal(g.rawRows.length, 3);
    assert.deepEqual(leaks(g.rows), []);
    // a plan id, an unknown field, a status the page has no name for
    const more = clone(FX.goodsRows).slice(0, 1);
    more[0].plan_id = 'plan-9';
    more[0].status = 4;
    more[0].extra_flag = true;
    more[0].item_info.margin = 1;
    const m = M.readGoodsPage({ total: 1, plan_infos: more });
    assert.equal(m.rows[0].planId, 'plan-9');
    assert.deepEqual([m.rows[0].statusName, m.rows[0].statusLabel], ['Deleted', null]);
    assert.deepEqual(m.otherFields, ['extra_flag', 'item_info.margin']);
    assert.deepEqual(m.rows[0].otherFields, ['extra_flag', 'item_info.margin']);
    assert.equal(JSON.stringify(m.rows).includes('margin":1'), false);
    // the empty promoted tab, and the page that has more rows than its total
    assert.deepEqual(M.readGoodsPage({ total: 0, plan_infos: [] }).rows, []);
    assert.match(M.readGoodsPage({ total: 1, plan_infos: clone(FX.goodsRows).slice(0, 2) }).problems.join(' '), /2 rows for a total of 1/);
    const odd = clone(FX.goodsRows).slice(0, 1);
    odd[0].status = '2';
    assert.match(M.readGoodsPage({ total: 1, plan_infos: odd }).problems.join(' '), /not a status number/);
    // a changed answer
    assert.throws(() => M.readGoodsPage({ total: 0 }), mismatch);
    assert.throws(() => M.readGoodsPage({ plan_infos: [] }), mismatch);
    assert.throws(() => M.readGoodsPage({ total: '1', plan_infos: [] }), mismatch);
    assert.throws(() => M.readGoodsPage({ total: 1, plan_infos: [{ status: 0 }] }), mismatch);
    assert.throws(() => M.readGoodsPage({ total: 1, plan_infos: [{ item_info: { name: 'x' } }] }), mismatch);
    assert.throws(() => M.readGoodsPage({ total: 1, plan_infos: [{ item_info: { item_id: '' } }] }), mismatch);
    assert.throws(() => M.readGoodsPage({ total: 1, plan_infos: [null] }), mismatch);
    assert.throws(() => M.readGoodsPage({ result: { success: false }, total: 0, plan_infos: [] }), platformError);
});

test('商品合作 filters: buyable and promotion status are held to the row exactly (an ignored one is an error, not a smaller list); the keyword is partial', () => {
    const rows = M.readGoodsPage({ total: 3, plan_infos: clone(FX.goodsRows) }).rows;
    const buyable = M.goodsFiltersChecked({ rows: [rows[0], rows[2]], filters: { buyable: true } });
    assert.deepEqual(buyable.map((e) => [e.filter, e.asked, e.verdict, e.rows_checked, e.rows_unverifiable]), [['buyable', 'true', 'verified', 2, 0]]);
    assert.throws(() => M.goodsFiltersChecked({ rows, filters: { buyable: true } }), mismatch);
    assert.throws(() => M.goodsFiltersChecked({ rows: [rows[0]], filters: { buyable: false } }), mismatch);
    const status = M.goodsFiltersChecked({ rows: [rows[0], rows[1]], filters: { promotionStatus: 0 } });
    assert.deepEqual([status[0].filter, status[0].asked, status[0].verdict, status[0].rows_checked], ['promotion-status', '0', 'verified', 2]);
    assert.throws(() => M.goodsFiltersChecked({ rows, filters: { promotionStatus: 0 } }), mismatch, 'the third row has status 3');
    assert.equal(M.goodsFiltersChecked({ rows: [rows[2]], filters: { promotionStatus: 3 } })[0].verdict, 'verified');
    const nofield = M.goodsFiltersChecked({ rows: [{ item: { item_id: 'x' }, status: null }], filters: { buyable: true, promotionStatus: 1 } });
    assert.deepEqual(nofield.map((e) => [e.verdict, e.rows_checked, e.unverifiable[0].reason]), [['unverified', 0, 'field_missing'], ['unverified', 0, 'field_missing']]);
    // the keyword: the id, or a part of the name; the platform also matches tokens, so a row showing neither is unverified, never wrong
    const kw = M.goodsFiltersChecked({ rows: [rows[0], rows[1]], filters: { keyword: 'ITEM-001' } });
    assert.deepEqual([kw[0].filter, kw[0].strength, kw[0].verdict, kw[0].rows_checked, kw[0].rows_unverifiable], ['keyword', 'partial', 'partial', 1, 1], 'the id, any case; the other row shows neither');
    assert.equal(kw[0].unverifiable[0].reason, 'no_row_check');
    const kw2 = M.goodsFiltersChecked({ rows: [rows[0], rows[1]], filters: { keyword: 'name-zzz-1' } });
    assert.deepEqual([kw2[0].verdict, kw2[0].rows_checked, kw2[0].rows_unverifiable], ['partial', 1, 1], 'a part of the name');
    const kw3 = M.goodsFiltersChecked({ rows: [rows[1]], filters: { keyword: 'ITEM-001' } });
    assert.deepEqual([kw3[0].verdict, kw3[0].rows_checked, kw3[0].rows_unverifiable], ['unverified', 0, 1], 'a row that shows neither is unverified, never wrong');
    assert.equal(M.goodsFiltersChecked({ rows: [rows[0]], filters: { keyword: 'item-00' } })[0].rows_checked, 0, 'the id is matched whole: a part of it is not shown by the row');
    assert.deepEqual(M.goodsFiltersChecked({ rows: [], filters: { buyable: true, keyword: 'k' } }).map((e) => [e.verdict, e.unverifiable.at(-1).reason]), [['unverified', 'no_rows'], ['unverified', 'no_rows']]);
    assert.deepEqual(M.goodsFiltersChecked({ rows, filters: { keyword: '' } }), [], 'an empty keyword is no filter');
    assert.deepEqual(M.goodsFiltersChecked({ rows, filters: {} }), []);
});

// ════════ 买手广场: third-party individuals ════════

const buyerRow = (n, { fans = 1000 * (4 - n), value = fans, telephone = `TEL-ZZZ-${n}` } = {}) => {
    const r = clone(FX.buyerRow);
    Object.assign(r.distributor_data_info, { distributor_id: `BUYER-ID-ZZZ-${n}`, distributor_name: `BUYER-NAME-ZZZ-${n}`, red_id: `RED-ID-ZZZ-${n}`, fans_num: fans, avg_sale_amount_value: value });
    if (telephone === null) delete r.distributor_extra_info.telephone;
    else r.distributor_extra_info.telephone = telephone;
    return r;
};
const buyersAnswer = (rows, extra = {}) => ({ response: { success: true }, total: rows.length, page_total: 1, seed: 1, req_id: 'r', distributor_info_list: rows, ...extra });

test('精选买手: counted and named by key path, never printed — the page\'s JSON text is read as a list of packs', () => {
    const text = JSON.stringify(clone(FX.featuredPacks));
    const f = M.readFeatured({ result: { success: true }, buyer_pack_result: text });
    assert.deepEqual([f.answered, f.packs, f.placeholders, f.buyers, f.withheld], [true, 2, 0, 2, 2]);
    assert.ok(f.fields.includes('buyerBasicInfo.buyerName'));
    assert.ok(f.fields.includes('buyerDataInfo.buyerCooCategories[].firstCategory'));
    assert.deepEqual(f.fields, [...f.fields].sort());
    assert.equal(f.rows, undefined);
    assert.deepEqual(leaks(f), []);
    const raw = M.readFeatured({ buyer_pack_result: text }, { raw: true });
    assert.equal(raw.rows.length, 2);
    assert.equal(raw.withheld, undefined);
    assert.equal(raw.rows[0].buyerBasicInfo.buyerName, 'BUYER-NAME-ZZZ-1');
    const withPlaceholder = JSON.stringify([...clone(FX.featuredPacks), { isPlaceholder: true }]);
    const p = M.readFeatured({ buyer_pack_result: withPlaceholder });
    assert.deepEqual([p.packs, p.placeholders, p.buyers], [3, 1, 2]);
    for (const none of [{}, { buyer_pack_result: null }, { buyer_pack_result: '' }]) {
        const n = M.readFeatured(none);
        assert.deepEqual([n.answered, n.packs, n.buyers], [false, 0, 0]);
        assert.match(n.note, /no buyer_pack_result/);
    }
    assert.deepEqual(M.readFeatured({ buyer_pack_result: '[]' }).packs, 0);
    for (const bad of [{ buyer_pack_result: 12 }, { buyer_pack_result: '{not json' }, { buyer_pack_result: '{"a":1}' }, { buyer_pack_result: '[1]' }, { buyer_pack_result: '[[]]' }]) assert.throws(() => M.readFeatured(bad), mismatch);
});

test('key paths: arrays walk as [], objects to the depth given, no value anywhere', () => {
    assert.deepEqual(M.keyPaths([{ a: { b: 1, c: [{ d: 1 }, { e: 2 }] }, f: [1, 2], g: null, h: 'SECRET-ZZZ' }]), ['a.b', 'a.c[].d', 'a.c[].e', 'f[]', 'g', 'h']);
    assert.deepEqual(M.keyPaths([{ a: { b: { c: { d: 1 } } } }], 2), ['a.b'], 'an object at the depth limit is a leaf');
    assert.deepEqual(M.keyPaths([{ a: { b: { c: { d: 1 } } } }], 3), ['a.b.c']);
    assert.deepEqual(M.keyPaths([{ a: { b: 1 } }], 1), ['a']);
    assert.deepEqual(M.keyPaths([]), []);
    assert.deepEqual(M.keyPaths([{ x: [] }, { x: [{ y: 1 }] }]), ['x[]', 'x[].y']);
    assert.equal(JSON.stringify(M.keyPaths([{ k: 'SECRET-ZZZ' }])).includes('SECRET'), false);
});

test('新邀约数、买手标签字典、高价值匹配', () => {
    assert.deepEqual(M.readInvitations({ response: { success: true }, new_invitation_num: 3 }), { newInvitationNum: 3 });
    assert.equal(M.readInvitations({ new_invitation_num: 0 }).newInvitationNum, 0);
    assert.throws(() => M.readInvitations({ response: { success: true } }), mismatch);
    assert.throws(() => M.readInvitations({ new_invitation_num: '0' }), mismatch);

    const t = M.readTags(clone(FX.tags));
    assert.deepEqual(Object.keys(t.groups), ['content_category', 'distribution_category', 'user_design_tag', 'content_tag', 'buyer_group_tag', 'selected_blogger_tag'], 'the page\'s order, whatever order the platform answered in');
    assert.deepEqual(t.groups.content_category, { firstCategories: 2, secondCategories: 2 });
    assert.deepEqual(t.groups.user_design_tag, { firstCategories: 1, secondCategories: 3 });
    assert.deepEqual(t.groups.selected_blogger_tag, { firstCategories: 1, secondCategories: 0 });
    assert.deepEqual(t.notAnswered, []);
    const named = M.readTags(clone(FX.tags), { names: true });
    assert.deepEqual(named.groups.content_category.categories, [{ name: '美妆', children: ['唇妆', '底妆'] }, { name: '服饰', children: [] }]);
    const lacking = clone(FX.tags);
    delete lacking.distributor_tag_map.content_tag;
    lacking.distributor_tag_map.zz_new = [{ first_category: 'x' }];
    lacking.distributor_tag_map.aa_new = [];
    const l = M.readTags(lacking);
    assert.deepEqual(l.notAnswered, ['content_tag']);
    assert.deepEqual(Object.keys(l.groups).slice(-2), ['aa_new', 'zz_new'], 'groups the page does not ask for follow, by name');
    assert.throws(() => M.readTags({ response: { success: true } }), mismatch);
    assert.throws(() => M.readTags({ distributor_tag_map: { content_category: 'x' } }), mismatch);
    assert.throws(() => M.readTags({ distributor_tag_map: { content_category: [{ second_category: [] }] } }), mismatch);

    const h = M.readHighValueMatching(clone(FX.matching));
    assert.deepEqual(h.tabs, [{ tabEnum: 2, tab: '你关注TA', status: 0 }, { tabEnum: 3, tab: 'TA关注你', status: 1 }, { tabEnum: 4, tab: '精准买手', status: 0 }]);
    assert.equal(M.readHighValueMatching({ new_high_value_data: [{ tab_enum: 9 }] }).tabs[0].tab, null);
    assert.equal(M.readHighValueMatching({ new_high_value_data: [{ tab_enum: 9 }] }).tabs[0].status, null);
    assert.throws(() => M.readHighValueMatching({}), mismatch);
    assert.throws(() => M.readHighValueMatching({ new_high_value_data: [{ status: 1 }] }), mismatch);
});

test('买手列表: a page of rows held in memory — counted, key paths listed, the seed must be the one asked; the name is a third party\'s and is not required', () => {
    const rows = [buyerRow(1), buyerRow(2, { telephone: '' }), buyerRow(3, { telephone: null })];
    rows[2].is_star = true;
    const b = M.readBuyersPage(buyersAnswer(rows, { total: 4400123, page_total: 5000 }), { seed: 1 });
    assert.deepEqual([b.total, b.pageTotal, b.seed, b.rows.length, b.stars, b.withContact, b.problems], [4400123, 5000, 1, 3, 1, 1, []]);
    assert.ok(b.fields.includes('distributor_data_info.distributor_id'));
    assert.ok(b.fields.includes('distributor_extra_info.telephone'));
    assert.ok(b.fields.includes('is_star'));
    assert.deepEqual(b.fields, [...b.fields].sort());
    assert.deepEqual(leaks(b.fields), []);
    // the count of rows with a contact telephone is a count of the field, not of its value
    assert.equal(M.readBuyersPage(buyersAnswer([buyerRow(1), buyerRow(2)])).withContact, 2);
    // no seed echoed is not a mismatch; another seed is
    assert.equal(M.readBuyersPage(buyersAnswer(rows.slice(0, 1), { seed: undefined }), { seed: 1 }).seed, null);
    assert.throws(() => M.readBuyersPage(buyersAnswer(rows.slice(0, 1), { seed: 2 }), { seed: 1 }), mismatch);
    assert.equal(M.readBuyersPage(buyersAnswer(rows.slice(0, 1), { seed: 2 })).seed, 2, 'no seed asked, none held to');
    // a row without a name is read; one without an id is not
    const nameless = buyerRow(1);
    delete nameless.distributor_data_info.distributor_name;
    assert.equal(M.readBuyersPage(buyersAnswer([nameless])).rows.length, 1);
    const idless = buyerRow(1);
    delete idless.distributor_data_info.distributor_id;
    assert.throws(() => M.readBuyersPage(buyersAnswer([idless])), mismatch);
    const named = buyerRow(1);
    named.distributor_data_info.distributor_name = 12;
    assert.throws(() => M.readBuyersPage(buyersAnswer([named])), mismatch);
    for (const bad of [{ ...buyersAnswer([]), total: undefined }, { ...buyersAnswer([]), total: -1 }, { ...buyersAnswer([]), distributor_info_list: undefined },
        { ...buyersAnswer([]), page_total: 'x' }, buyersAnswer([null]), buyersAnswer([{ distributor_extra_info: {} }])]) assert.throws(() => M.readBuyersPage(bad), mismatch);
    assert.equal(M.readBuyersPage({ ...buyersAnswer([]), page_total: undefined }).pageTotal, null);
    assert.match(M.readBuyersPage({ ...buyersAnswer([buyerRow(1), buyerRow(2)]), total: 1 }).problems.join(' '), /2 rows for a total of 1/);
    assert.throws(() => M.readBuyersPage({ ...buyersAnswer([]), response: { success: false, message: 'busy' } }), (e) => platformError(e) && /busy/.test(e.message));
});

test('买手列表 filters: the nickname is partial (the platform may match more); the order is held to the field the page sorts on, and an ignored sort is an error', () => {
    const rows = [buyerRow(1, { fans: 3000 }), buyerRow(2, { fans: 2000 }), buyerRow(3, { fans: 1000 })];
    const nick = M.buyersFiltersChecked({ rows, nick: 'name-zzz' });
    assert.deepEqual(nick.map((e) => [e.filter, e.asked, e.strength, e.verdict, e.rows_checked, e.rows_unverifiable]), [['nick', 'name-zzz', 'partial', 'partial', 3, 0]]);
    assert.equal(M.buyersFiltersChecked({ rows, nick: 'RED-ID-ZZZ-2' })[0].rows_checked, 1, 'the red id, whole');
    assert.equal(M.buyersFiltersChecked({ rows, nick: 'buyer-id-zzz-3' })[0].rows_checked, 1, 'the id, whole');
    const none = M.buyersFiltersChecked({ rows, nick: 'nobody' })[0];
    assert.deepEqual([none.verdict, none.rows_checked, none.rows_unverifiable, none.unverifiable[0].reason], ['unverified', 0, 3, 'no_row_check']);
    assert.equal(M.buyersFiltersChecked({ rows: [], nick: 'x' })[0].unverifiable.at(-1).reason, 'no_rows');
    // the order
    const desc = M.buyersFiltersChecked({ rows, sort: 'fans_count', asc: false });
    assert.deepEqual(desc.map((e) => [e.filter, e.asked, e.verdict, e.rows_checked]), [['sort', 'fans_count:desc', 'verified', 3]]);
    assert.match(desc[0].rule, /distributor_data_info\.fans_num is non-increasing/);
    assert.throws(() => M.buyersFiltersChecked({ rows, sort: 'fans_count', asc: true }), mismatch);
    assert.equal(M.buyersFiltersChecked({ rows: [...rows].reverse(), sort: 'fans_count', asc: true })[0].verdict, 'verified');
    assert.throws(() => M.buyersFiltersChecked({ rows: [...rows].reverse(), sort: 'fans_count', asc: false }), mismatch);
    const tie = M.buyersFiltersChecked({ rows: [buyerRow(1, { fans: 5 }), buyerRow(2, { fans: 5 })], sort: 'fans_count', asc: false });
    assert.equal(tie[0].verdict, 'verified', 'equal values are in order either way');
    const viaValue = M.buyersFiltersChecked({ rows: [buyerRow(1, { value: 9 }), buyerRow(2, { value: 8 })], sort: 'avg_agmv_90d', asc: false });
    assert.match(viaValue[0].rule, /avg_sale_amount_value/);
    // one row, or rows without the value, are said to be unchecked
    const one = M.buyersFiltersChecked({ rows: rows.slice(0, 1), sort: 'fans_count', asc: false })[0];
    assert.deepEqual([one.verdict, one.rows_checked, one.unverifiable[0].reason], ['unverified', 0, 'too_few_rows']);
    const missing = buyerRow(2);
    delete missing.distributor_data_info.fans_num;
    const m = M.buyersFiltersChecked({ rows: [rows[0], missing, rows[2]], sort: 'fans_count', asc: false })[0];
    assert.deepEqual([m.verdict, m.rows_checked, m.rows_unverifiable, m.unverifiable[0].reason], ['partial', 2, 1, 'field_missing']);
    assert.deepEqual(M.buyersFiltersChecked({ rows, nick: undefined, sort: undefined }), []);
    const textual = buyerRow(2);
    textual.distributor_data_info.fans_num = '2000';
    assert.equal(M.buyersFiltersChecked({ rows: [rows[0], textual], sort: 'fans_count', asc: false })[0].rows_checked, 2, 'numeric text is a number');
});

// ════════ 合作管理 ════════

test('样品订单计数: the statuses a mode shows must be answered; the others are "not answered", never 0', () => {
    const free = M.readSampleCounts(clone(FX.sampleCount), { mode: 'free' });
    assert.deepEqual(free.counts, { reviewing: 0, delivering: 0, fulfilling: 0, returning: 0, finished: 0, cancelled: 0, violated: 0 });
    assert.deepEqual([free.notAnswered, free.unknown, free.mode], [[], [], 'free']);
    assert.deepEqual(M.readSampleCounts({ reviewing_count: 2, delivering_count: 1, fulfilling_count: 0, finish_count: 7, violate_count: 1, cancel_count: 3, wait_return_count: 4 }).counts,
        { reviewing: 2, delivering: 1, fulfilling: 0, returning: 4, finished: 7, cancelled: 3, violated: 1 });
    const noReturn = clone(FX.sampleCount);
    delete noReturn.wait_return_count;
    assert.throws(() => M.readSampleCounts(noReturn, { mode: 'free' }), mismatch, 'the 免费样品 page shows 待还样');
    const d = M.readSampleCounts(noReturn, { mode: 'discount' });
    assert.equal(d.counts.returning, null);
    assert.deepEqual(d.notAnswered, ['returning']);
    const nulled = clone(FX.sampleCount);
    nulled.violate_count = null;
    assert.throws(() => M.readSampleCounts(nulled, { mode: 'apply' }), mismatch);
    assert.deepEqual(M.readSampleCounts({}, { mode: 'after-buy' }).notAnswered.length, 7, 'the 先买后退 page has no status tabs: nothing is required');
    const extra = clone(FX.sampleCount);
    extra.rejected_count = 1;
    assert.deepEqual(M.readSampleCounts(extra).unknown, ['rejected_count']);
    const bad = clone(FX.sampleCount);
    bad.finish_count = -1;
    assert.throws(() => M.readSampleCounts(bad), mismatch);
    bad.finish_count = '1';
    assert.throws(() => M.readSampleCounts(bad), mismatch);
    assert.throws(() => M.readSampleCounts(null), mismatch);
});

test('待审核样品数 and the order list: three counts in the page\'s order; the list is omitted when its total is 0 and only then', () => {
    assert.deepEqual(M.readReviewingCounts({ response: { success: true }, reviewing: [1, 2, 3] }), { apply: 1, free: 2, discount: 3 });
    for (const bad of [{}, { reviewing: [1, 2] }, { reviewing: [1, 2, 3, 4] }, { reviewing: [1, 2, -1] }, { reviewing: [1, 2, 1.5] }, { reviewing: [1, 2, '3'] }, { reviewing: 'x' }]) assert.throws(() => M.readReviewingCounts(bad), mismatch);

    const empty = M.readSampleList(clone(FX.sampleListEmpty));
    assert.deepEqual([empty.total, empty.rows, empty.listOmitted, empty.fields, empty.problems], [0, [], true, [], []]);
    const shown = M.readSampleList({ total_count: 0, sampe_orders: [] });
    assert.equal(shown.listOmitted, false);
    const rows = M.readSampleList({ total_count: 2, sampe_orders: [{ order_id: 'o1', buyer: { name: 'X' } }, { order_id: 'o2' }] });
    assert.deepEqual([rows.total, rows.rows.length, rows.fields], [2, 2, ['buyer.name', 'order_id']]);
    assert.throws(() => M.readSampleList({ total_count: 3 }), mismatch, 'rows are owed: a missing list is not an empty result');
    assert.throws(() => M.readSampleList({ total_count: 1, sampe_orders: null }), mismatch);
    assert.throws(() => M.readSampleList({ sampe_orders: [] }), mismatch);
    assert.throws(() => M.readSampleList({ total_count: 1, sampe_orders: 'x' }), mismatch);
    assert.throws(() => M.readSampleList({ total_count: 1, sampe_orders: [1] }), mismatch);
    assert.match(M.readSampleList({ total_count: 1, sampe_orders: [{}, {}] }).problems.join(' '), /2 rows for a total of 1/);
    // the page's spelling is the platform's: a correctly spelled list is not the list
    assert.throws(() => M.readSampleList({ total_count: 1, sample_orders: [{}] }), mismatch);
});

test('样品订单 numbers of the page against each other: the status badge is the list total; the 待审核 badge of a mode is that mode\'s reviewing count', () => {
    const counts = (over = {}) => ({ counts: { reviewing: 2, delivering: 0, fulfilling: 1, returning: 0, finished: 0, cancelled: 0, violated: 0, ...over } });
    const reviewing = { apply: 5, free: 2, discount: 1 };
    const good = M.sampleChecks({ mode: 'free', status: 'reviewing', counts: counts(), reviewing, listTotal: 2, unfiltered: true });
    assert.deepEqual(good.problems, []);
    assert.equal(good.checks.reviewingBadge.agree, true);
    assert.equal(good.checks.listTotalVsStatusCount.agree, true);
    assert.match(good.checks.reviewingBadge.basis, /assumed/);
    const bad = M.sampleChecks({ mode: 'apply', status: 'fulfilling', counts: counts({ reviewing: 4 }), reviewing, listTotal: 3, unfiltered: true });
    assert.equal(bad.problems.length, 3 - 1, 'the badge and the total disagree');
    assert.deepEqual([bad.checks.reviewingBadge.statusCount, bad.checks.reviewingBadge.reviewingCount, bad.checks.listTotalVsStatusCount.statusCount, bad.checks.listTotalVsStatusCount.listTotal], [4, 5, 1, 3]);
    // not asked of a filtered list, of 先买后退 (no tabs, no badge), or of a count that was not answered
    assert.deepEqual(M.sampleChecks({ mode: 'free', status: 'reviewing', counts: counts(), reviewing, listTotal: 9, unfiltered: false }).checks.listTotalVsStatusCount, undefined);
    const ab = M.sampleChecks({ mode: 'after-buy', status: 'reviewing', counts: counts(), reviewing, listTotal: 9, unfiltered: true });
    assert.deepEqual([ab.checks, ab.problems], [{}, []]);
    const nulled = M.sampleChecks({ mode: 'discount', status: 'reviewing', counts: counts({ reviewing: null }), reviewing, listTotal: 9, unfiltered: true });
    assert.deepEqual([nulled.checks, nulled.problems], [{}, []]);
    assert.equal(M.sampleChecks({ mode: 'free', status: 'reviewing', counts: null, reviewing: null, listTotal: 0, unfiltered: true }).problems.length, 0);
});

// ════════ 买手数据 ════════

const ZERO_DAY = { sell_anchor_uv: 0, deal_pkg_cnt: 0, deal_pkg_uv: 0, add_cart_cnt: 0, user_real_pay_amount: 0, seller_commission_amount: 0, deal_sku_cnt: 0, seller_real_income_amount: 0, sale_return_total_amount: 0, carrying_total_amount: 0, return_total_amount: 0, live_anchor_cnt: 0 };
/** The platform's by_date: `n` days ending on `end`, zero-filled, with `last` on the last one. */
const byDate = (end, { n = 30, last = FX.overview, extra = {} } = {}) => ({
    by_date: Array.from({ length: n }, (_, i) => {
        const date = addDays(end, i - (n - 1));
        return { date, ...(i === n - 1 ? last : ZERO_DAY), ...(i === 0 ? { seller_id: 'SELLER-ID-ZZZ' } : {}), ...(extra[date] ?? {}) };
    }),
});
const windowOf = (period = '1d', dataDay = DAY) => M.dataWindow({ period, dataDay });
const orderOf = (patch = {}) => ({ ...clone(FX.orderRow), ...patch });

test('更新日期: the day the board has, a calendar day or a changed answer', () => {
    assert.deepEqual(M.readUpdateTime(clone(FX.updateTime)), { key: 'PROMOTE_BOARD', day: DAY });
    assert.deepEqual(M.readUpdateTime({ update_time_map: { CONVERT_BOARD: '2026-10-01' } }, 'CONVERT_BOARD'), { key: 'CONVERT_BOARD', day: '2026-10-01' });
    for (const bad of [{}, { update_time_map: {} }, { update_time_map: { PROMOTE_BOARD: '2026-02-30' } }, { update_time_map: { PROMOTE_BOARD: '20261007' } }, { update_time_map: { PROMOTE_BOARD: 20261007 } },
        { update_time_map: { OTHER: '2026-10-07' } }]) assert.throws(() => M.readUpdateTime(bad), mismatch);
});

test('总览: the page\'s cards first, in the page\'s order (the platform\'s key order is not stable), then what the page has no card for; null data is "no data", never zeros', () => {
    const o = M.readOverview({ overview: clone(FX.overview) });
    assert.equal(o.answered, true);
    assert.deepEqual(o.metrics.map((m) => m.key), ['live_anchor_cnt', 'sell_anchor_uv', 'deal_pkg_cnt', 'deal_pkg_uv', 'deal_sku_cnt', 'seller_real_income_amount', 'user_real_pay_amount',
        'return_total_amount', 'carrying_total_amount', 'seller_commission_amount', 'add_cart_cnt', 'sale_return_total_amount']);
    const reversed = Object.fromEntries(Object.entries(clone(FX.overview)).reverse());
    assert.deepEqual(M.readOverview({ overview: reversed }).metrics.map((m) => m.key), o.metrics.map((m) => m.key));
    assert.deepEqual(Object.keys(M.readOverview({ overview: reversed }).values), o.metrics.map((m) => m.key));
    const income = o.metrics.find((m) => m.key === 'seller_real_income_amount');
    assert.deepEqual([income.label, income.kind, income.value, income.definition], ['商家实收金额', 'amount', 100, '实收金额 = 用户实付金额 + 平台优惠']);
    assert.equal(o.metrics.find((m) => m.key === 'deal_pkg_cnt').kind, 'count');
    assert.deepEqual(o.metrics.find((m) => m.key === 'add_cart_cnt'), { key: 'add_cart_cnt', label: null, kind: 'count', value: 0, definition: null });
    assert.deepEqual(o.notAnswered, []);
    assert.equal(o.values.user_real_pay_amount, 90.5);
    // a key the answer lacks is not answered (never 0); one the tool does not know is returned unlabelled, after the others
    const part = clone(FX.overview);
    delete part.deal_pkg_uv;
    part.zz_extra = 5;
    part.aa_extra = 6;
    const p = M.readOverview({ overview: part });
    assert.deepEqual(p.notAnswered, ['deal_pkg_uv']);
    assert.deepEqual(p.metrics.slice(-2).map((m) => [m.key, m.label, m.kind]), [['aa_extra', null, null], ['zz_extra', null, null]]);
    assert.equal('deal_pkg_uv' in p.values, false);
    // no data
    for (const none of [null, undefined]) {
        const n = M.readOverview(none);
        assert.deepEqual([n.answered, n.metrics, n.values], [false, [], null]);
        assert.match(n.note, /not measured zeros/);
    }
    for (const bad of [{}, { overview: [] }, { overview: { deal_pkg_cnt: '1' } }, { overview: { deal_pkg_cnt: null } }, { overview: { deal_pkg_cnt: NaN } }]) assert.throws(() => M.readOverview(bad), mismatch);
});

test('趋势: one row per day, ascending, inside the asked days; seller_id dropped; zero-filled days are said to be fills', () => {
    const w = windowOf('1d');
    const t = M.readTrend(byDate(DAY), w);
    assert.equal(t.answered, true);
    assert.equal(t.days.length, 30);
    assert.deepEqual([t.days[0].date, t.days.at(-1).date, t.problems], ['2026-09-08', DAY, []]);
    assert.equal('seller_id' in t.days[0].values, false);
    assert.deepEqual(Object.keys(t.days[0].values), Object.keys(ZERO_DAY).sort(), 'values by key name');
    assert.equal(t.days.at(-1).values.deal_pkg_cnt, 1);
    // problems: a day out of order or twice, outside the window, the wrong number of days
    const shuffled = byDate(DAY);
    [shuffled.by_date[3], shuffled.by_date[4]] = [shuffled.by_date[4], shuffled.by_date[3]];
    assert.match(M.readTrend(shuffled, w).problems.join(' '), /ascending/);
    const twice = byDate(DAY);
    twice.by_date[5] = clone(twice.by_date[4]);
    assert.match(M.readTrend(twice, w).problems.join(' '), /ascending/);
    assert.match(M.readTrend(byDate(DAY, { n: 29 }), w).problems.join(' '), /29 days for the 30 asked/);
    assert.match(M.readTrend(byDate('2026-10-08'), w).problems.join(' '), /outside 2026-09-08\.\.2026-10-07/);
    assert.match(M.readTrend(byDate('2026-09-07'), w).problems.join(' '), /outside/);
    assert.deepEqual(M.readTrend(byDate(DAY, { n: 29 })).problems, [], 'without a window nothing is held to it');
    // no data, and changed answers
    assert.deepEqual([M.readTrend(null, w).answered, M.readTrend(undefined, w).days], [false, []]);
    assert.deepEqual(M.readTrend({ by_date: [] }, w).days, []);
    assert.throws(() => M.readTrend({}, w), mismatch);
    assert.throws(() => M.readTrend({ by_date: [{ deal_pkg_cnt: 1 }] }, w), mismatch);
    assert.throws(() => M.readTrend({ by_date: [{ date: '2026-02-30' }] }, w), mismatch);
    assert.throws(() => M.readTrend({ by_date: [{ date: DAY, deal_pkg_cnt: '1' }] }, w), mismatch);
    assert.throws(() => M.readTrend({ by_date: [null] }, w), mismatch);
});

test('买手表与订单明细: rows held in memory with their key paths; data null is "no data"; the buyer table\'s id is required, the item table\'s row is not known', () => {
    const t = M.readTablePage({ detail: [clone(FX.anchorRow)], total: 1 });
    assert.deepEqual([t.answered, t.total, t.rows.length, t.fields.length, t.problems], [true, 1, 1, 20, []]);
    assert.deepEqual(leaks(t.fields), []);
    assert.deepEqual(M.readTablePage(null), { answered: false, total: 0, rows: [], fields: [], problems: [] });
    assert.deepEqual(M.readTablePage({ detail: [], total: 0 }).rows, []);
    const noName = clone(FX.anchorRow);
    delete noName.anchor_nickname;
    assert.equal(M.readTablePage({ detail: [noName], total: 1 }).rows.length, 1, 'the nickname is a third party\'s: not required');
    const noId = clone(FX.anchorRow);
    delete noId.anchor_id;
    assert.throws(() => M.readTablePage({ detail: [noId], total: 1 }), mismatch);
    const numericId = clone(FX.anchorRow);
    numericId.anchor_id = 7;
    assert.throws(() => M.readTablePage({ detail: [numericId], total: 1 }), mismatch);
    assert.equal(M.readTablePage({ detail: [{ item_x: 1 }], total: 1 }, { dimension: 'item' }).rows.length, 1);
    assert.deepEqual(M.readTablePage({ detail: [{ item_x: 1, item_y: [1] }], total: 1 }, { dimension: 'item' }).fields, ['item_x', 'item_y[]']);
    for (const bad of [{ detail: [] }, { total: 0 }, { detail: [], total: -2 }, { detail: [3], total: 1 }]) assert.throws(() => M.readTablePage(bad), mismatch);
    assert.match(M.readTablePage({ detail: [clone(FX.anchorRow), clone(FX.anchorRow)], total: 1 }).problems.join(' '), /2 rows for a total of 1/);

    const o = M.readOrdersPage({ order_detail: [orderOf()], total: 1 });
    assert.deepEqual([o.answered, o.total, o.rows.length, o.fields.length, o.problems], [true, 1, 1, 23, []]);
    assert.deepEqual(leaks(o.fields), []);
    assert.deepEqual(M.readOrdersPage(undefined), { answered: false, total: 0, rows: [], fields: [], problems: [] });
    assert.equal(M.readOrdersPage({ order_detail: [], total: 0 }).answered, true);
    for (const bad of [{ order_detail: [], total: undefined }, { total: 0 }, { order_detail: [{ sku_id: 'x' }], total: 1 }, { order_detail: [orderOf({ package_id: '' })], total: 1 },
        { order_detail: [orderOf({ user_real_pay_amount: '90.5' })], total: 1 }, { order_detail: [orderOf({ seller_rate: null })], total: 1 }, { order_detail: ['x'], total: 1 }]) assert.throws(() => M.readOrdersPage(bad), mismatch);
    const nothing = orderOf();
    delete nothing.return_total_amount;
    assert.equal(M.readOrdersPage({ order_detail: [nothing], total: 1 }).rows.length, 1, 'an amount the row lacks is not read as 0, and is not an error either');
});

test('买手数据 checks: 预估支出佣金 = 有效销售金额 × 佣金率 per order row; the order rows, the packages and the trend against the overview — only when what is compared is whole', () => {
    const ov = M.readOverview({ overview: clone(FX.overview) });
    const tr = M.readTrend(byDate(DAY), windowOf('1d'));
    const w = windowOf('1d');
    const orders = { answered: true, rows: [orderOf()], total: 1 };
    const good = M.dataChecks({ overview: ov, orders, ordersComplete: true, ordersFiltered: false, trend: tr, window: w });
    assert.deepEqual(good.problems, []);
    assert.deepEqual(good.checks.commissionIsCarryingTimesRate, { checked: 1, agree: 1, rule: '预估支出佣金 = 有效销售金额 × 佣金率 (page definition), per order row' });
    assert.deepEqual(good.checks.ordersAgainstOverview.rows.map((r) => [r.metric, r.overview, r.orderRows, r.agree]), [
        ['seller_real_income_amount', 100, 100, true], ['user_real_pay_amount', 90.5, 90.5, true], ['carrying_total_amount', 100, 100, true],
        ['seller_commission_amount', 15, 15, true], ['return_total_amount', 0, 0, true]]);
    assert.deepEqual(good.checks.packages, { overview: 1, orderRowPackages: 1, orderRows: 1, agree: true });
    assert.equal(good.checks.trendAgainstOverview.days, 1);
    assert.equal(good.checks.trendAgainstOverview.rows.length, 9);
    assert.ok(good.checks.trendAgainstOverview.rows.every((r) => r.agree));
    assert.equal(good.checks.trendAgainstOverview.rows.some((r) => r.metric === 'deal_pkg_uv'), false, 'distinct counts are not summed across days');
    assert.equal(good.checks.trendAgainstOverview.rows.some((r) => r.metric === 'sell_anchor_uv'), false);
    // a row that breaks the page's own definition
    const broken = M.dataChecks({ overview: ov, orders: { answered: true, rows: [orderOf({ seller_commission_amount: 14 })], total: 1 }, ordersComplete: false, ordersFiltered: false, trend: null, window: w });
    assert.deepEqual([broken.checks.commissionIsCarryingTimesRate.checked, broken.checks.commissionIsCarryingTimesRate.agree], [1, 0]);
    assert.match(broken.problems.join(' '), /1 order row\(s\) break/);
    // rounding to the cent is not a break
    assert.deepEqual(M.dataChecks({ overview: null, orders: { answered: true, rows: [orderOf({ carrying_total_amount: 33.33, seller_rate: 0.2, seller_commission_amount: 6.67 })], total: 1 }, ordersComplete: false, ordersFiltered: false }).problems, []);
    // rows without a rate are not checked
    assert.equal(M.dataChecks({ overview: null, orders: { answered: true, rows: [orderOf({ seller_rate: undefined })], total: 1 }, ordersComplete: false, ordersFiltered: false }).checks.commissionIsCarryingTimesRate.checked, 0);
    // the order rows against the overview: skipped when the read is not whole or was filtered
    const skipped = (extra) => M.dataChecks({ overview: ov, orders, ordersComplete: true, ordersFiltered: false, trend: null, window: w, ...extra }).checks;
    assert.equal(skipped({ ordersComplete: false }).ordersAgainstOverview, undefined);
    assert.equal(skipped({ ordersFiltered: true }).ordersAgainstOverview, undefined);
    assert.equal(skipped({ overview: { answered: false } }).ordersAgainstOverview, undefined);
    assert.equal(skipped({ orders: { answered: false, rows: [] } }).ordersAgainstOverview, undefined);
    // a disagreement is named
    const off = M.dataChecks({ overview: ov, orders: { answered: true, rows: [orderOf({ user_real_pay_amount: 80 })], total: 1 }, ordersComplete: true, ordersFiltered: false, trend: null, window: w });
    assert.match(off.problems.join(' '), /user_real_pay_amount \(90\.5\) is not the sum of the order rows \(80\)/);
    const two = M.dataChecks({ overview: ov, orders: { answered: true, rows: [orderOf(), orderOf({ package_id: 'P-ZZZ-0002' })], total: 2 }, ordersComplete: true, ordersFiltered: false, trend: null, window: w });
    assert.match(two.problems.join(' '), /overview counts 1 paid orders; the order rows hold 2 packages/);
    assert.equal(two.checks.packages.agree, false);
    // one package on two SKU lines is one package
    const lines = M.dataChecks({ overview: ov, orders: { answered: true, rows: [orderOf({ user_real_pay_amount: 45.25, seller_real_income_amount: 50, carrying_total_amount: 50, seller_commission_amount: 7.5 }),
        orderOf({ sku_id: 'sku-002', user_real_pay_amount: 45.25, seller_real_income_amount: 50, carrying_total_amount: 50, seller_commission_amount: 7.5 })], total: 2 }, ordersComplete: true, ordersFiltered: false, trend: null, window: w });
    assert.deepEqual([lines.problems, lines.checks.packages.orderRowPackages, lines.checks.packages.orderRows], [[], 1, 2]);
    // the trend: a day short of the window is not compared; a disagreement is named
    const short = M.dataChecks({ overview: ov, orders: null, ordersComplete: false, ordersFiltered: false, trend: M.readTrend(byDate(DAY, { n: 3 }), null), window: windowOf('7d') });
    assert.deepEqual([short.checks.trendAgainstOverview.rows, short.checks.trendAgainstOverview.days], [[], 3]);
    assert.match(short.checks.trendAgainstOverview.note, /3 of the window's 7 days: not compared/);
    const wrong = M.dataChecks({ overview: ov, orders: null, ordersComplete: false, ordersFiltered: false, trend: M.readTrend(byDate(DAY, { last: { ...FX.overview, deal_pkg_cnt: 2 } }), w), window: w });
    assert.match(wrong.problems.join(' '), /deal_pkg_cnt \(1\) is not the sum of the trend's days \(2\)/);
    const problemTrend = M.readTrend(byDate(DAY, { n: 29 }), w);
    assert.equal(M.dataChecks({ overview: ov, orders: null, ordersComplete: false, ordersFiltered: false, trend: problemTrend, window: w }).checks.trendAgainstOverview, undefined, 'a trend with problems is not compared');
    // the 7-day overview is the sum of its 7 days
    const seven = byDate(DAY, { last: { ...ZERO_DAY, deal_pkg_cnt: 2, user_real_pay_amount: 10 }, extra: { '2026-10-03': { deal_pkg_cnt: 1, user_real_pay_amount: 5.5 }, '2026-09-30': { deal_pkg_cnt: 4 } } });
    const ov7 = M.readOverview({ overview: { ...ZERO_DAY, deal_pkg_cnt: 3, user_real_pay_amount: 15.5 } });
    const c7 = M.dataChecks({ overview: ov7, orders: null, ordersComplete: false, ordersFiltered: false, trend: M.readTrend(seven, windowOf('7d')), window: windowOf('7d') });
    assert.deepEqual(c7.problems, [], 'the day before the window (2026-09-30) is not summed');
    assert.equal(c7.checks.trendAgainstOverview.days, 7);
});

test('订单明细 filters: echoed values are held exactly, the plan type by the plan\'s name, the texts the platform matches its own way are partial, the order is the page\'s', () => {
    const rows = [orderOf({ pay_time: '2026-10-07 20:00:00', order_id: 'o-1' }), orderOf({ package_id: 'P-ZZZ-0002', pay_time: '2026-10-07 10:00:00', order_id: 'o-2' })];
    const base = { status: '', sourceType: '', orderId: '', planTypes: 'all', skuQuery: '', anchorQuery: '', sort: 'payTime', asc: false };
    const check = (filters, over = rows) => M.ordersFiltersChecked({ rows: over, filters: { ...base, ...filters } });
    // the order alone: pay_time is a Beijing time text, compared as time
    assert.deepEqual(check({}).map((e) => [e.filter, e.asked, e.verdict, e.rows_checked]), [['sort', 'payTime:desc', 'verified', 2]]);
    assert.throws(() => check({ asc: true }), mismatch, 'newest first was returned, oldest first asked');
    assert.equal(check({ asc: true }, [...rows].reverse())[0].verdict, 'verified');
    const sameSecond = [orderOf({ pay_time: '2026-10-07 09:59:59' }), orderOf({ package_id: 'P-ZZZ-0003', pay_time: '2026-10-07 10:00:00' })];
    assert.throws(() => check({}, sameSecond), mismatch, 'by the clock, not by the text of a number');
    const byAmount = check({ sort: 'sellerRealIncomeAmount' }, [orderOf({ seller_real_income_amount: 9 }), orderOf({ seller_real_income_amount: 3 })]);
    assert.match(byAmount[0].rule, /seller_real_income_amount is non-increasing/);
    assert.throws(() => check({ sort: 'returnTotalAmount' }, [orderOf({ return_total_amount: 1 }), orderOf({ return_total_amount: 3 })]), mismatch);
    assert.equal(check({}, [orderOf({ pay_time: 'not a time' }), orderOf({ pay_time: 'x' })])[0].verdict, 'unverified');
    // echoed values: exact, and an ignored one is an error
    const status = check({ status: '待配货' });
    assert.deepEqual(status.slice(0, 1).map((e) => [e.filter, e.asked, e.verdict, e.rows_checked]), [['order-status', '待配货', 'verified', 2]]);
    assert.throws(() => check({ status: '已发货' }), mismatch);
    assert.throws(() => check({ sourceType: '笔记' }), mismatch);
    assert.equal(check({ sourceType: '直播' })[0].verdict, 'verified');
    const orderId = check({ orderId: 'o-1' }, [rows[0]]);
    assert.deepEqual([orderId[0].filter, orderId[0].verdict], ['order-id', 'verified']);
    assert.throws(() => check({ orderId: 'o-1' }), mismatch, 'the second row has another order id');
    // the platform's rows carry an empty order_id: the filter is then not checked on them, and says so
    const blank = check({ orderId: 'o-1' }, [orderOf({ order_id: '' })]);
    assert.deepEqual([blank[0].verdict, blank[0].rows_checked, blank[0].unverifiable[0].reason], ['unverified', 0, 'field_missing']);
    // the plan type: 买手合作 is the name of [3]; the names of [1, 2] have not been seen
    const buyer = check({ planTypes: 'buyer-cooperation' });
    assert.deepEqual([buyer[0].filter, buyer[0].strength, buyer[0].verdict, buyer[0].rows_checked], ['plan-types', 'exact', 'verified', 2]);
    assert.throws(() => check({ planTypes: 'buyer-cooperation' }, [orderOf({ plan_type: '分销合作' })]), mismatch);
    assert.throws(() => check({ planTypes: 'distribution-cooperation' }), mismatch, 'a 买手合作 row is not a distribution plan');
    const dist = check({ planTypes: 'distribution-cooperation' }, [orderOf({ plan_type: '分销合作' })]);
    assert.deepEqual([dist[0].strength, dist[0].verdict, dist[0].rows_checked, dist[0].rows_unverifiable], ['partial', 'unverified', 0, 1]);
    assert.deepEqual(check({ planTypes: 'buyer-cooperation' }, [orderOf({ plan_type: '' })])[0].unverifiable[0].reason, 'field_missing');
    assert.equal(check({ planTypes: 'all' }).length, 1, 'all three plan types is no filter');
    // the texts the platform matches its own way
    const sku = check({ skuQuery: 'SKU-001' });
    assert.deepEqual([sku[0].filter, sku[0].strength, sku[0].verdict, sku[0].rows_checked], ['sku-query', 'partial', 'partial', 2]);
    assert.equal(check({ skuQuery: 'name-zzz-1' })[0].rows_checked, 2, 'a part of the name');
    assert.deepEqual([check({ skuQuery: 'nothing' })[0].verdict, check({ skuQuery: 'nothing' })[0].unverifiable[0].reason], ['unverified', 'no_row_check']);
    assert.equal(check({ anchorQuery: 'anchor-red-zzz' })[0].rows_checked, 2, 'the red id, any case');
    assert.equal(check({ anchorQuery: 'ANCHOR-ID-ZZZ' })[0].rows_checked, 2);
    assert.equal(check({ anchorQuery: 'name-zzz' })[0].rows_checked, 2, 'a part of the nickname');
    assert.equal(check({ anchorQuery: 'zzz-red' })[0].rows_checked, 0, 'a part of a red id is not it');
    assert.deepEqual(check({ skuQuery: 'x', anchorQuery: 'y' }, []).map((e) => [e.filter, e.verdict, e.unverifiable.at(-1).reason]),
        [['sku-query', 'unverified', 'no_rows'], ['anchor-query', 'unverified', 'no_rows'], ['sort', 'unverified', 'no_rows']]);
});

test('买手表 filters: the search text is partial, the order is the page\'s column, and 只看出单买手 is held to deal_pkg_cnt', () => {
    const rows = [{ ...clone(FX.anchorRow), seller_real_income_amount: 300 }, { ...clone(FX.anchorRow), anchor_id: 'ANCHOR-ID-ZZZ-2', anchor_nickname: 'ANCHOR-NAME-ZZZ-2', seller_real_income_amount: 100 }];
    const f = (extra = {}, over = rows) => M.tableFiltersChecked({ rows: over, dimension: 'anchor', query: '', sort: 'sellerRealIncomeAmount', asc: false, onlyPkgAnchor: false, ...extra });
    assert.deepEqual(f().map((e) => [e.filter, e.asked, e.verdict, e.rows_checked]), [['sort', 'sellerRealIncomeAmount:desc', 'verified', 2]]);
    assert.throws(() => f({ asc: true }), mismatch);
    assert.throws(() => f({ sort: 'dealPkgCnt', asc: false }, [{ deal_pkg_cnt: 1 }, { deal_pkg_cnt: 2 }]), mismatch);
    assert.equal(f({ sort: 'carryingTotalAmount' })[0].asked, 'carryingTotalAmount:desc');
    const q = f({ query: 'name-zzz' });
    assert.deepEqual([q[0].filter, q[0].strength, q[0].verdict, q[0].rows_checked], ['query', 'partial', 'partial', 2]);
    assert.equal(f({ query: 'anchor-red-zzz' })[0].rows_checked, 2);
    assert.equal(f({ query: 'nobody' })[0].unverifiable[0].reason, 'no_row_check');
    const item = M.tableFiltersChecked({ rows: [{ item_name: 'Hat', item_id: 'i1' }], dimension: 'item', query: 'hat', sort: 'dealPkgCnt', asc: false, onlyPkgAnchor: false });
    assert.equal(item[0].rows_checked, 1);
    // only buyers with paid orders: a row without any is told
    const only = f({ onlyPkgAnchor: true });
    assert.deepEqual(only.map((e) => e.filter), ['sort', 'only-pkg-anchor']);
    assert.deepEqual([only[1].verdict, only[1].strength, only[1].rows_checked], ['partial', 'partial', 2]);
    const none = f({ onlyPkgAnchor: true }, [{ ...clone(FX.anchorRow), deal_pkg_cnt: 0, seller_real_income_amount: 3 }, { ...clone(FX.anchorRow), seller_real_income_amount: 2 }]);
    assert.deepEqual([none[1].rows_checked, none[1].rows_unverifiable, none[1].unverifiable[0].reason], [1, 1, 'no_row_check']);
    const absent = clone(FX.anchorRow);
    delete absent.deal_pkg_cnt;
    assert.equal(f({ onlyPkgAnchor: true }, [absent])[1].unverifiable[0].reason, 'field_missing');
    assert.equal(f({ onlyPkgAnchor: false }).some((e) => e.filter === 'only-pkg-anchor'), false, 'including the unordered buyers is not a filter');
});

test('the units are named per view, with where each comes from', () => {
    assert.deepEqual(Object.keys(M.unitsFor(['samples'])), ['counts']);
    assert.deepEqual(Object.keys(M.unitsFor(['shell'])), ['counts', 'commissionRate', 'sampleThreshold']);
    assert.deepEqual(Object.keys(M.unitsFor(['goods'])), ['counts', 'goodsPrice', 'cooperationData']);
    assert.deepEqual(Object.keys(M.unitsFor(['data'])), ['amounts', 'counts', 'commissionRate', 'dates']);
    assert.deepEqual(Object.keys(M.unitsFor(['shell', 'goods', 'square', 'samples', 'data'])).sort(), ['amounts', 'commissionRate', 'cooperationData', 'counts', 'dates', 'goodsPrice', 'sampleThreshold']);
    assert.match(M.unitsFor(['data']).amounts, /^元 /);
    assert.match(M.unitsFor(['data']).amounts, /订单 list/);
    assert.deepEqual(M.unitsFor([]), {});
});

// ════════ the command, against a simulated platform ════════

const goodsRow = (i, patch = {}) => {
    const r = clone(FX.goodsRows[0]);
    r.item_info.item_id = `item-${String(i).padStart(3, '0')}`;
    r.item_info.name = `ITEM-NAME-ZZZ-${i}`;
    return { ...r, ...patch };
};
const days = (start, end) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;

/**
 * The platform as the pages saw it: the account has no plan, no samples and nothing promoted; unpromoted goods, buyers and one order day. The goods list applies buyable,
 * promotion_status and keyword; the buyer list nick_name and sort; the board is the one the data answers are made from. `cfg` changes what it answers (and `ignore*` makes it
 * silently drop a filter, as the platform does for keys it does not know).
 */
function platform(cfg = {}) {
    const daily = (date) => cfg.daily?.[date] ?? (date === DAY ? (cfg.dayValues ?? FX.overview) : ZERO_DAY);
    const sumOver = (start, end) => {
        const total = { ...ZERO_DAY };
        for (let i = 0; i < days(start, end); i += 1) for (const [k, v] of Object.entries(daily(addDays(start, i)))) total[k] += v;
        return total;
    };
    const shuffle = (v) => (Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffle(x)])) : v);
    const answer = (r) => {
        const key = `${r.method} ${r.pathname}`;
        const q = new URLSearchParams(r.search);
        const body = r.rawBody ? JSON.parse(r.rawBody) : null;
        const over = cfg.override?.[key];
        if (over !== undefined) return typeof over === 'function' ? over({ q, body, r }) : over;
        switch (key) {
            case `GET ${M.PATHS.account}`: return ok(cfg.account ?? clone(FX.account));
            case `POST ${M.PATHS.permissions}`: return ok(clone(FX.permissions));
            case `POST ${M.PATHS.checks}`: return ok(clone(FX.checks));
            case `POST ${M.PATHS.rate}`: return ok(clone(FX.rate));
            case `GET ${M.PATHS.pending}`: return ok(clone(FX.pending));
            case `POST ${M.PATHS.shopPlan}`: return ok(cfg.shopPlan ?? clone(FX.shopPlanNone));
            case `POST ${M.PATHS.cooperation}`: return ok(clone(FX.cooperation));
            case `POST ${M.PATHS.guide}`: return ok({ total: 0, plan_infos: [] });
            case `GET ${M.PATHS.goods}`: {
                const tab = Number(q.get('tab'));
                let rows = tab === 1 ? (cfg.promoted ?? []) : (cfg.unpromoted ?? clone(FX.goodsRows));
                if (q.has('buyable') && !cfg.ignoreBuyable) rows = rows.filter((x) => String(x.item_info.buyable) === q.get('buyable'));
                if (q.has('promotion_status') && !cfg.ignoreStatus) rows = rows.filter((x) => String(x.status) === q.get('promotion_status'));
                if (q.has('keyword')) rows = rows.filter((x) => x.item_info.name.includes(q.get('keyword')) || x.item_info.item_id === q.get('keyword'));
                const page = Number(q.get('page'));
                const limit = Number(q.get('limit'));
                return ok({ result: { success: true }, total: cfg.goodsTotal?.[tab] ?? rows.length, plan_infos: rows.slice((page - 1) * limit, page * limit) });
            }
            case `POST ${M.PATHS.featured}`: return ok({ result: { success: true }, buyer_pack_result: JSON.stringify(cfg.packs ?? clone(FX.featuredPacks)) });
            case `POST ${M.PATHS.invitations}`: return ok({ response: { success: true }, new_invitation_num: 0 });
            case `GET ${M.PATHS.tags}`: return ok(clone(FX.tags));
            case `POST ${M.PATHS.matching}`: return ok(clone(FX.matching));
            case `POST ${M.PATHS.buyers}`: {
                let rows = cfg.buyers ?? [buyerRow(1), buyerRow(2), buyerRow(3)];
                const qp = body.query_param;
                if (body.nick_name && !cfg.ignoreNick) rows = rows.filter((x) => x.distributor_data_info.distributor_name.toLowerCase().includes(body.nick_name.toLowerCase()));
                if (qp.sort && !cfg.ignoreSort) {
                    const field = M.BUYER_SORTS[qp.sort];
                    rows = [...rows].sort((a, b) => (b.distributor_data_info[field] - a.distributor_data_info[field]) * (qp.asc ? -1 : 1));
                }
                const start = (qp.page - 1) * qp.limit;
                return ok({ response: { success: true }, total: cfg.buyersTotal ?? rows.length, page_total: cfg.pageTotal ?? Math.ceil(rows.length / qp.limit), seed: cfg.seedEcho ?? qp.seed, req_id: 'r', distributor_info_list: rows.slice(start, start + qp.limit) });
            }
            case `GET ${M.PATHS.sampleCount}`: return ok(cfg.sampleCount ?? clone(FX.sampleCount));
            case `GET ${M.PATHS.sampleReviewing}`: return ok(cfg.reviewing ?? clone(FX.reviewing));
            case `GET ${M.PATHS.sampleList}`: return ok(cfg.sampleList ?? clone(FX.sampleListEmpty));
            case `GET ${M.PATHS.updateTime}`: return ok({ update_time_map: { [q.get('key')]: cfg.boardDay ?? DAY } });
            case `GET ${M.PATHS.summary}`: return ok(cfg.noData ? null : { overview: sumOver(q.get('start_date'), q.get('end_date')) });
            case `GET ${M.PATHS.byDate}`: return ok(cfg.noData ? null : {
                by_date: Array.from({ length: days(q.get('start_date'), q.get('end_date')) }, (_, i) => ({ date: addDays(q.get('start_date'), i), ...daily(addDays(q.get('start_date'), i)) })),
            });
            case `GET ${M.PATHS.anchors}`: {
                const rows = cfg.anchors ?? [clone(FX.anchorRow)];
                const page = Number(q.get('page'));
                return ok({ detail: rows.slice((page - 1) * 20, page * 20), total: rows.length });
            }
            case `GET ${M.PATHS.items}`: return ok(cfg.itemRows ? { detail: cfg.itemRows, total: cfg.itemRows.length } : { detail: [], total: 0 });
            case `GET ${M.PATHS.orders}`: {
                let rows = cfg.orders ?? [orderOf()];
                if (q.get('order_package_status') && !cfg.ignoreOrderStatus) rows = rows.filter((x) => x.order_package_status === q.get('order_package_status'));
                const page = Number(q.get('page'));
                return ok({ order_detail: rows.slice((page - 1) * 20, page * 20), total: cfg.ordersTotal ?? rows.length });
            }
            default: throw new Error(`unexpected request ${key}`);
        }
    };
    return (r) => (cfg.shuffle ? shuffle(answer(r)) : answer(r));
}
const run = async (opts, cfg) => runWith(cmd, platform, opts, cfg);
const refuses = async (opts, check, cfg) => failsWith(cmd, platform, opts, cfg, check);
const sent = (h) => h.seen.map((s) => `${s.method} ${s.pathname}`);
const ALL_REQUESTS = [
    `GET ${M.PATHS.account}`, `POST ${M.PATHS.permissions}`, `POST ${M.PATHS.checks}`, `POST ${M.PATHS.rate}`, `GET ${M.PATHS.pending}`,
    `POST ${M.PATHS.shopPlan}`, `POST ${M.PATHS.cooperation}`, `POST ${M.PATHS.guide}`, `GET ${M.PATHS.goods}`, `GET ${M.PATHS.goods}`,
    `POST ${M.PATHS.featured}`, `POST ${M.PATHS.invitations}`, `GET ${M.PATHS.tags}`, `POST ${M.PATHS.matching}`, `POST ${M.PATHS.buyers}`,
    `GET ${M.PATHS.sampleCount}`, `GET ${M.PATHS.sampleReviewing}`, `GET ${M.PATHS.sampleList}`,
    `GET ${M.PATHS.updateTime}`, `GET ${M.PATHS.summary}`, `GET ${M.PATHS.byDate}`, `GET ${M.PATHS.anchors}`, `GET ${M.PATHS.orders}`,
];

test('--view all: the 23 reads the four pages make on load, in the pages\' order, each a registered read, signed as ark-distribution; nothing else is sent', async () => {
    const { out, h, r } = await run({}, {});
    assert.deepEqual(sent(h), ALL_REQUESTS);
    for (const s of h.seen) assert.equal(isReadRequest(s.method, s.pathname, s.rawBody), true, `${s.method} ${s.pathname}`);
    assert.deepEqual([r.site, r.view, r.problems, r.complete, out.sensitive], ['ark', 'all', [], true, false]);
    assert.deepEqual(Object.keys(r).filter((k) => ['shell', 'goods', 'square', 'samples', 'data'].includes(k)), ['shell', 'goods', 'square', 'samples', 'data']);
    assert.deepEqual(Object.keys(r.units).sort(), ['amounts', 'commissionRate', 'cooperationData', 'counts', 'dates', 'goodsPrice', 'sampleThreshold']);
    assert.equal(r.notes.length, 3);
    assert.match(r.notes[0], /^read only: nothing was opened, created, invited, audited, ended or exported/);
    assert.deepEqual(h.notes, [], 'nothing incomplete to say');
    assert.equal(h.sleeps.length, 0);
});

test('signing: every request carries X-s / X-t / X-S-Common of ark-distribution; Authorization only under /api/edith/ (the page\'s interceptor adds it to /edith/* and /api/edith/* only); a body brings a content type', async () => {
    const { h } = await run({}, {});
    for (const s of h.seen) {
        assert.ok(s.headers['x-s'] && s.headers['x-t'] && s.headers['x-s-common'], s.pathname);
        const c = decodeXsCommon(s.headers['x-s-common']);
        assert.deepEqual([c.x3, c.x1, c.x4], ['ark-distribution', '4.1.3', SIGN_PROFILES['ark-distribution'].appVersion], s.pathname);
        assert.equal(s.headers.authorization !== undefined, s.pathname.startsWith('/api/edith/'), s.pathname);
        assert.equal(s.headers['content-type'] !== undefined, s.rawBody !== null, s.pathname);
    }
    assert.equal(h.seen.filter((s) => s.pathname.startsWith('/app_api/')).length, 12, 'twelve calls under /app_api/ in a full run (3 shell, 4 goods, 5 square) carry no Authorization');
    assert.equal(h.seen.filter((s) => s.headers.authorization !== undefined).length, 11);
});

test('the requests of each view, byte for byte (query strings and JSON bodies in the page\'s key order)', async () => {
    const { h } = await run({}, {});
    const by = Object.fromEntries(h.seen.map((s, i) => [i, s]));
    const at = (i) => by[i];
    // shell
    assert.equal(at(0).search, '');
    assert.equal(at(1).rawBody, null, 'get_role_permission: a POST with no body, as the page sends it');
    assert.equal(at(2).rawBody, '{"check_names":["default_not_need_return","commission_rate","guide_sample_switch","open_sample_switch","similar_buyer","k_recruitment","find_buyer_agent_gray","t_brand_activity_spec"]}');
    assert.equal(at(3).rawBody, null, 'distributionrate: a POST with no body');
    assert.equal(at(4).search, '');
    // 商品合作
    assert.equal(at(5).rawBody, '{}');
    assert.equal(at(6).rawBody, '{"data_type":1,"plan_type":[1,2],"scene":"ARK_ALLIANCE"}');
    assert.equal(at(7).rawBody, '{"limit":10,"page":1}');
    assert.equal(at(8).search, '?page=1&limit=50&tab=1');
    assert.equal(at(9).search, '?page=1&limit=50&tab=2');
    // 买手广场
    assert.equal(at(10).rawBody, '{}');
    assert.deepEqual(JSON.parse(at(11).rawBody), { recently_visit_time: NOW.getTime() });
    assert.equal(at(12).search, '?types=content_category%2Cdistribution_category%2Cuser_design_tag%2Ccontent_tag%2Cbuyer_group_tag%2Cselected_blogger_tag');
    assert.equal(at(13).rawBody, '{}');
    assert.equal(at(14).rawBody, '{"page_size":20,"query_param":{"page":1,"limit":20,"seed":1}}');
    // 合作管理
    assert.equal(at(15).search, '?sample_mode=1');
    assert.equal(at(16).search, '');
    assert.equal(at(17).search, '?order_id=&target_id=&grade=0&show_query_status=1&sample_mode=1&page=1&limit=20');
    // 买手数据: the board's day first, then its window, the 30-day trend, the tables
    assert.equal(at(18).search, '?key=PROMOTE_BOARD');
    assert.equal(at(19).search, `?start_date=${DAY}&end_date=${DAY}`);
    assert.equal(at(20).search, '?start_date=2026-09-08&end_date=2026-10-07');
    assert.equal(at(21).search, `?start_date=${DAY}&end_date=${DAY}&query=&page=1&limit=20&sort=sellerRealIncomeAmount&asc=false&only_pkg_anchor=true`);
    assert.equal(at(22).search, `?start_date=${DAY}&end_date=${DAY}&order_package_status=&source_type=&plan_type=&plan_types=1%2C2%2C3&sku_query=&anchor_query=&order_id=&page=1&limit=20&sort=payTime&asc=false&need_note_data=true`);
});

test('each view sends only its own reads (5, 5, 5, 3, 5)', async () => {
    const counts = {};
    for (const view of ['shell', 'goods', 'square', 'samples', 'data']) {
        const { h, r } = await run({ view }, {});
        counts[view] = h.seen.length;
        assert.deepEqual(Object.keys(r).filter((k) => ['shell', 'goods', 'square', 'samples', 'data'].includes(k)), [view]);
        assert.equal(r.view, view);
    }
    assert.deepEqual(counts, { shell: 5, goods: 5, square: 5, samples: 3, data: 5 });
    const { r } = await run({ view: 'samples' }, {});
    assert.deepEqual(Object.keys(r.units), ['counts'], 'only the units of what was read');
});

test('the shell: the page\'s rules from the account, the platform\'s permission codes, the switches as booleans, the recommended rate with its two numbers', async () => {
    const { r } = await run({ view: 'shell' }, {});
    const s = r.shell;
    assert.deepEqual(s.account.pageRule, { isOpenPermission: true, signedAgreements: 2, isSignAgreement: true, isOpenAndIsSign: true });
    assert.equal(s.permissions.count, 3);
    assert.equal(s.switches.flags.guide_sample_switch, false);
    assert.deepEqual(s.recommendedRate, { recommendedRate: '12', recommendedRateNumber: 12, sampleThreshold: 8 });
    assert.deepEqual(s.pendingActivities, { pendingCount: 1, pendingActivityIds: ['act-001'] });
    assert.deepEqual(leaks(r), []);
    assert.equal(r.problems.length, 0);
});

test('a seller without the permission: the page asks no permission codes, and so does the command (4 reads), and says why', async () => {
    const closed = clone(FX.account);
    closed.seller.has_permission = false;
    const { h, r } = await run({ view: 'shell' }, { account: closed });
    assert.equal(h.seen.length, 4);
    assert.equal(sent(h).includes(`POST ${M.PATHS.permissions}`), false);
    assert.equal(r.shell.permissions.skipped, true);
    assert.match(r.shell.permissions.reason, /seller\.has_permission/);
    assert.equal(r.shell.account.pageRule.isOpenAndIsSign, false);
});

test('the shell: a switch the platform did not answer, or answered with another text, is a problem named by switch, never false', async () => {
    const odd = clone(FX.checks);
    odd.data.similar_buyer = 'maybe';
    delete odd.data.k_recruitment;
    const { r } = await run({ view: 'shell' }, { override: { [`POST ${M.PATHS.checks}`]: ok(odd) } });
    assert.equal(r.shell.switches.flags.similar_buyer, null);
    assert.equal(r.shell.switches.flags.k_recruitment, null);
    assert.deepEqual(r.shell.switches.notAnswered, ['k_recruitment']);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /^switches: similar_buyer/);
    assert.equal(r.complete, false);
});

test('商品合作: no plan, the card with the page\'s definitions, the two goods lists with their totals; the withheld fields are named', async () => {
    const { r } = await run({ view: 'goods' }, {});
    const g = r.goods;
    assert.deepEqual([g.shopPlan.hasPlan, g.shopPlan.plan], [false, null]);
    assert.equal(g.cooperationData.items.length, 8);
    assert.equal(g.cooperationData.items[0].definition, '买手分销的GMV数据');
    assert.deepEqual(g.cooperationData.notAnswered, ['contract_distributor_cnt']);
    assert.equal(g.openSampleGuide.total, 0);
    assert.deepEqual([g.lists.promoted.total, g.lists.promoted.read, g.lists.promoted.complete, g.lists.promoted.rows], [0, 0, true, []]);
    assert.match(g.lists.promoted.note, /never been seen/);
    const u = g.lists.unpromoted;
    assert.deepEqual([u.tab, u.label, u.total, u.read, u.complete, u.rows.length], [2, '未推广', 3, 3, true, 3]);
    assert.deepEqual(u.withheld, ['item_info.image', 'seller_id']);
    assert.deepEqual(u.rows[0].item.item_id, 'item-001');
    assert.deepEqual(u.filtersChecked, []);
    assert.equal(g.lists.unpromoted.note, undefined);
    assert.deepEqual(leaks(r), []);
});

test('商品合作 with a plan: the plan row is named by its fields; --raw returns it', async () => {
    const plan = { plan_info: { plan_id: 'plan-1', status: 2, rate: '12', sample_infos: [{ sample_mode: 3, return_money_sell_threshold: 10 }], owner: 'OWNER-ZZZ' } };
    const a = await run({ view: 'goods' }, { shopPlan: { result: { success: true }, ...plan } });
    assert.deepEqual([a.r.goods.shopPlan.hasPlan, a.r.goods.shopPlan.plan.planId, a.r.goods.shopPlan.plan.statusName, a.r.goods.shopPlan.plan.withheld], [true, 'plan-1', 'OPEN', ['owner']]);
    assert.equal(JSON.stringify(a.r).includes('OWNER-ZZZ'), false);
    assert.equal(a.out.sensitive, false);
    const b = await run({ view: 'goods', raw: true }, { shopPlan: { result: { success: true }, ...plan } });
    assert.equal(b.r.goods.shopPlan.plan.raw.owner, 'OWNER-ZZZ');
    assert.equal(b.out.sensitive, true);
    assert.ok(b.h.notes.some((n) => /the shop plan row/.test(n)));
});

test('商品合作 filters reach the page\'s request and are held to the rows: tab, keyword, buyable, promotion status', async () => {
    const a = await run({ view: 'goods', 'goods-tab': 'unpromoted', buyable: 'yes', keyword: 'ITEM-NAME-ZZZ-1', 'page-size': '10' }, {});
    assert.equal(a.h.seen.filter((s) => s.pathname === M.PATHS.goods).length, 1, 'one tab');
    assert.equal(a.h.seen.find((s) => s.pathname === M.PATHS.goods).search, '?page=1&limit=10&keyword=ITEM-NAME-ZZZ-1&buyable=true&tab=2');
    assert.deepEqual(a.r.goods.lists.unpromoted.rows.map((x) => x.item.item_id), ['item-001']);
    assert.deepEqual(a.r.goods.lists.unpromoted.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['buyable', 'verified', 1], ['keyword', 'partial', 1]]);
    assert.equal(a.r.goods.lists.promoted, undefined);
    const b = await run({ view: 'goods', 'goods-tab': 'unpromoted', 'promotion-status': 'finished' }, {});
    assert.equal(b.h.seen.find((s) => s.pathname === M.PATHS.goods).search, '?page=1&limit=50&promotion_status=3&tab=2');
    assert.deepEqual(b.r.goods.lists.unpromoted.rows.map((x) => x.item.item_id), ['item-003']);
    assert.deepEqual(b.r.goods.lists.unpromoted.filtersChecked.map((e) => [e.filter, e.asked, e.verdict]), [['promotion-status', '3', 'verified']]);
    const c = await run({ view: 'goods', 'goods-tab': 'promoted', 'promotion-status': 'doing', buyable: 'no' }, {});
    assert.equal(c.h.seen.find((s) => s.pathname === M.PATHS.goods).search, '?page=1&limit=50&promotion_status=2&buyable=false&tab=1');
    assert.deepEqual(c.r.goods.lists.promoted.filtersChecked.map((e) => [e.filter, e.verdict]), [['buyable', 'unverified'], ['promotion-status', 'unverified']], 'an empty answer checks nothing');
});

test('a platform that ignores a goods filter is told apart from an empty answer: SCHEMA_MISMATCH, nothing returned', async () => {
    await refuses({ view: 'goods', 'goods-tab': 'unpromoted', buyable: 'yes' }, mismatch, { ignoreBuyable: true });
    await refuses({ view: 'goods', 'goods-tab': 'unpromoted', buyable: 'no' }, mismatch, { ignoreBuyable: true });
    await refuses({ view: 'goods', 'goods-tab': 'unpromoted', 'promotion-status': 'not-set' }, mismatch, { ignoreStatus: true });
    // …while the filter that matches nothing is a real, empty, unverified answer
    const { r } = await run({ view: 'goods', 'goods-tab': 'unpromoted', keyword: 'nothing-like-this' }, {});
    assert.deepEqual([r.goods.lists.unpromoted.total, r.goods.lists.unpromoted.rows, r.goods.lists.unpromoted.filtersChecked[0].verdict], [0, [], 'unverified']);
});

test('the two goods tabs answering the same list means the platform did not apply the tab: said', async () => {
    const rows = clone(FX.goodsRows);
    const { r } = await run({ view: 'goods' }, { promoted: rows, unpromoted: rows });
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /answered the same list; the platform did not apply tab/);
    assert.equal(r.complete, false);
});

test('a list longer than the page read is not complete — said in the result and on stderr; --all reads the pages (the goods list in the page\'s sizes)', async () => {
    const many = Array.from({ length: 120 }, (_, i) => goodsRow(i + 1));
    const a = await run({ view: 'goods', 'goods-tab': 'unpromoted' }, { unpromoted: many });
    assert.deepEqual([a.r.goods.lists.unpromoted.total, a.r.goods.lists.unpromoted.read, a.r.goods.lists.unpromoted.complete, a.r.complete], [120, 50, false, false]);
    assert.ok(a.h.notes.some((n) => /^\[INCOMPLETE\] 商品合作 未推广: read 50 of 120 rows/.test(n)));
    const b = await run({ view: 'goods', 'goods-tab': 'unpromoted', all: true }, { unpromoted: many });
    assert.deepEqual([b.r.goods.lists.unpromoted.read, b.r.goods.lists.unpromoted.complete, b.r.complete], [120, true, true]);
    assert.deepEqual(b.h.seen.filter((s) => s.pathname === M.PATHS.goods).map((s) => new URLSearchParams(s.search).get('page')), ['1', '2', '3']);
    const c = await run({ view: 'goods', 'goods-tab': 'unpromoted', pages: '2', 'page-size': '20' }, { unpromoted: many });
    assert.deepEqual([c.r.goods.lists.unpromoted.read, c.r.goods.lists.unpromoted.complete], [40, false]);
});

test('商品合作: a list whose total is missing, or whose rows have no item id, is a changed answer — nothing is returned', async () => {
    await refuses({ view: 'goods' }, mismatch, { override: { [`GET ${M.PATHS.goods}`]: ok({ result: { success: true }, plan_infos: [] }) } });
    await refuses({ view: 'goods' }, mismatch, { override: { [`GET ${M.PATHS.goods}`]: ok({ result: { success: true }, total: 1, plan_infos: [{ item_info: {} }] }) } });
    await refuses({ view: 'goods' }, platformError, { override: { [`POST ${M.PATHS.cooperation}`]: ok({ result: { success: false, message: 'no data service' } }) } });
});

test('买手广场: the featured buyers, the dictionary and the buyer list — counts and key paths, never a third party; the invitation badge is asked with the current time', async () => {
    const { r, h, out } = await run({ view: 'square' }, {});
    const q = r.square;
    assert.deepEqual([q.featured.answered, q.featured.packs, q.featured.buyers, q.featured.withheld], [true, 2, 2, 2]);
    assert.equal(q.invitations.newInvitationNum, 0);
    assert.match(q.invitations.note, /current time/);
    assert.deepEqual(q.tags.groups.content_category, { firstCategories: 2, secondCategories: 2 });
    assert.equal(q.tags.groups.content_category.categories, undefined);
    assert.deepEqual(q.highValueMatching.tabs.map((t) => t.tabEnum), [2, 3, 4]);
    const b = q.buyers;
    assert.deepEqual([b.total, b.pageTotal, b.seed, b.read, b.complete, b.stars, b.withContactTelephone, b.withheld, b.rows], [3, 1, 1, 3, true, 0, 3, 3, undefined]);
    assert.equal(b.reachableRows, undefined);
    assert.ok(b.fields.includes('distributor_extra_info.telephone'));
    assert.deepEqual(b.filtersChecked, []);
    assert.deepEqual(leaks(r), []);
    assert.equal(out.sensitive, false);
    assert.equal(JSON.parse(h.seen[1].rawBody).recently_visit_time, NOW.getTime());
    // the dictionary's names only on request
    const named = await run({ view: 'square', tags: true }, {});
    assert.equal(named.r.square.tags.groups.content_category.categories[0].name, '美妆');
});

test('买手广场: --nick, --buyer-sort and --seed are sent as the page sends them and held to the rows', async () => {
    const a = await run({ view: 'square', nick: 'name-zzz', 'buyer-sort': 'fans_count', seed: '42' }, {});
    const body = JSON.parse(a.h.seen.find((s) => s.pathname === M.PATHS.buyers).rawBody);
    assert.deepEqual(body, { page_size: 20, nick_name: 'name-zzz', query_param: { page: 1, limit: 20, sort: 'fans_count', asc: false, seed: 42 } });
    assert.deepEqual(a.r.square.buyers.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['nick', 'partial', 3], ['sort', 'verified', 3]]);
    assert.equal(a.r.square.buyers.seed, 42);
    const b = await run({ view: 'square', 'buyer-sort': 'fans_count', 'buyer-asc': true }, {});
    assert.equal(JSON.parse(b.h.seen.find((s) => s.pathname === M.PATHS.buyers).rawBody).query_param.asc, true);
    assert.deepEqual(b.r.square.buyers.filtersChecked.map((e) => [e.asked, e.verdict]), [['fans_count:asc', 'verified']]);
    // the platform that does not sort, or that echoes another seed
    await refuses({ view: 'square', 'buyer-sort': 'fans_count' }, mismatch, { ignoreSort: true, buyers: [buyerRow(2, { fans: 10 }), buyerRow(1, { fans: 99 })] });
    await refuses({ view: 'square' }, mismatch, { seedEcho: 9 });
    // a nickname nobody has: an empty list, said as unverified
    const none = await run({ view: 'square', nick: 'nobody-at-all' }, {});
    assert.deepEqual([none.r.square.buyers.total, none.r.square.buyers.filtersChecked[0].verdict], [0, 'unverified']);
});

test('买手广场: the platform pages to page_total pages at most — a total beyond it is said to be unreachable', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => buyerRow(i + 1));
    const { r, h } = await run({ view: 'square' }, { buyers: rows, buyersTotal: 4400123, pageTotal: 5000 });
    const b = r.square.buyers;
    assert.deepEqual([b.total, b.pageTotal, b.read, b.complete, b.reachableRows], [4400123, 5000, 20, false, 100000]);
    assert.match(b.reachableNote, /5000 pages of 20/);
    assert.ok(h.notes.some((n) => /^\[INCOMPLETE\] 买手广场 买手: read 20 of 4400123 rows/.test(n)));
    assert.equal(r.complete, false);
    // two pages are two requests, the page number in the body
    const two = await run({ view: 'square', pages: '2' }, { buyers: Array.from({ length: 25 }, (_, i) => buyerRow(i + 1)) });
    assert.deepEqual(two.h.seen.filter((s) => s.pathname === M.PATHS.buyers).map((s) => JSON.parse(s.rawBody).query_param.page), [1, 2]);
    assert.deepEqual([two.r.square.buyers.read, two.r.square.buyers.complete], [25, true]);
});

test('买手广场 --raw: the buyers, the featured packs and their contact fields, as sent — and the result is marked sensitive with a note', async () => {
    const { r, out, h } = await run({ view: 'square', raw: true }, {});
    assert.equal(out.sensitive, true);
    assert.equal(r.square.buyers.rows.length, 3);
    assert.equal(r.square.buyers.rows[0].distributor_extra_info.telephone, 'TEL-ZZZ-1');
    assert.equal(r.square.buyers.withheld, undefined);
    assert.equal(r.square.featured.rows[0].buyerBasicInfo.buyerName, 'BUYER-NAME-ZZZ-1');
    assert.ok(h.notes.filter((n) => /^\[RAW\]/.test(n)).length >= 2);
});

test('合作管理: the counts of the mode, the badges, the list — an account with no sample orders gets zeros that are answers, and the two badge relations hold', async () => {
    const { r, h } = await run({ view: 'samples' }, {});
    const s = r.samples;
    assert.deepEqual([s.mode, s.modeLabel, s.status, s.statusLabel], ['free', '免费样品', 'reviewing', '待审核']);
    assert.deepEqual(s.counts, { reviewing: 0, delivering: 0, fulfilling: 0, returning: 0, finished: 0, cancelled: 0, violated: 0 });
    assert.equal(s.countsNotAnswered, undefined);
    assert.deepEqual(s.reviewingByMode, { 申请购买样品: 0, 免费样品: 0, 优惠买样: 0 });
    assert.deepEqual([s.list.total, s.list.read, s.list.complete, s.list.listOmitted, s.list.fields, s.list.filtersChecked], [0, 0, true, true, [], []]);
    assert.equal(s.list.note, undefined, 'no rows, nothing to withhold');
    assert.equal(s.checks.reviewingBadge.agree, true);
    assert.equal(s.checks.listTotalVsStatusCount.agree, true);
    assert.deepEqual(h.seen.map((x) => x.search), ['?sample_mode=1', '', '?order_id=&target_id=&grade=0&show_query_status=1&sample_mode=1&page=1&limit=20']);
});

test('合作管理: the other modes and statuses reach the page\'s request; filters of a list that has no rows are unverified with the reason', async () => {
    const a = await run({ view: 'samples', mode: 'discount', status: 'fulfilling', 'sample-order': 'o-1', 'sample-item': 'item-9', grade: '2' }, {});
    assert.equal(a.h.seen[0].search, '?sample_mode=2');
    assert.equal(a.h.seen[2].search, '?order_id=o-1&target_id=item-9&grade=2&show_query_status=4&sample_mode=2&page=1&limit=20');
    assert.deepEqual([a.r.samples.mode, a.r.samples.status, a.r.samples.statusLabel], ['discount', 'fulfilling', '待履约']);
    assert.deepEqual(a.r.samples.list.filtersChecked.map((e) => [e.filter, e.asked, e.verdict, e.unverifiable[0].reason, e.unverifiable[0].rows]), [
        ['sample-order', 'o-1', 'unverified', 'no_row_check', 0], ['sample-item', 'item-9', 'unverified', 'no_row_check', 0], ['grade', 2, 'unverified', 'no_row_check', 0]]);
    assert.equal(a.r.samples.checks.listTotalVsStatusCount, undefined, 'a filtered list is not the status badge');
    const ab = await run({ view: 'samples', mode: 'after-buy' }, {});
    assert.equal(ab.h.seen[2].search, '?order_id=&target_id=&grade=0&sample_mode=3&page=1&limit=20');
    assert.equal(ab.r.samples.status, undefined);
    assert.equal(ab.r.samples.statusLabel, undefined);
    assert.deepEqual(ab.r.samples.checks, {});
    const ap = await run({ view: 'samples', mode: 'apply', status: 'cancelled' }, {});
    assert.equal(ap.h.seen[2].search, '?order_id=&target_id=&grade=0&show_query_status=6&sample_mode=0&page=1&limit=20');
    assert.equal(ap.h.seen[0].search, '?sample_mode=0');
});

test('合作管理: counts the mode does not show may be absent — said, never 0; one the page shows may not', async () => {
    const lacking = clone(FX.sampleCount);
    delete lacking.wait_return_count;
    const d = await run({ view: 'samples', mode: 'discount' }, { sampleCount: lacking });
    assert.equal(d.r.samples.counts.returning, null);
    assert.deepEqual(d.r.samples.countsNotAnswered, ['returning']);
    await refuses({ view: 'samples', mode: 'free' }, mismatch, { sampleCount: lacking });
    const extra = { ...clone(FX.sampleCount), rejected_count: 1 };
    assert.deepEqual((await run({ view: 'samples' }, { sampleCount: extra })).r.samples.otherCountFields, ['rejected_count']);
});

test('合作管理: badges that disagree with each other are problems; rows (never seen) are withheld and named by key path, --raw returns them', async () => {
    const counts = { ...clone(FX.sampleCount), reviewing_count: 2 };
    const rows = [{ order_id: 'o-1', buyer: { name: 'BUYER-NAME-ZZZ-9' }, status: 1 }, { order_id: 'o-2', buyer: { name: 'BUYER-NAME-ZZZ-8' }, status: 1 }];
    const cfg = { sampleCount: counts, reviewing: { response: { success: true }, reviewing: [0, 2, 0] }, sampleList: { total_count: 2, sampe_orders: rows } };
    const a = await run({ view: 'samples' }, cfg);
    assert.deepEqual(a.r.problems, []);
    assert.deepEqual([a.r.samples.list.total, a.r.samples.list.read, a.r.samples.list.withheld, a.r.samples.list.fields, a.r.samples.list.listOmitted], [2, 2, 2, ['buyer.name', 'order_id', 'status'], false]);
    assert.match(a.r.samples.list.note, /no sample order has been seen before/);
    assert.equal(JSON.stringify(a.r).includes('BUYER-NAME-ZZZ-9'), false);
    assert.equal(a.out.sensitive, false);
    const b = await run({ view: 'samples', raw: true }, cfg);
    assert.equal(b.r.samples.list.rows[0].buyer.name, 'BUYER-NAME-ZZZ-9');
    assert.equal(b.out.sensitive, true);
    // the badge on the mode's tab says 1, the status badge says 2
    const off = await run({ view: 'samples' }, { ...cfg, reviewing: { response: { success: true }, reviewing: [0, 1, 0] } });
    assert.equal(off.r.problems.length, 1);
    assert.match(off.r.problems[0], /待审核 count of 免费样品 \(2\) is not the page's reviewing badge \(1\)/);
    assert.equal(off.r.complete, false);
    // the list total is not the status badge
    const total = await run({ view: 'samples' }, { ...cfg, sampleList: { total_count: 3, sampe_orders: [...rows, { order_id: 'o-3' }] } });
    assert.match(total.r.problems.join(' '), /list's total \(3\) is not the status count the page shows for 待审核 \(2\)/);
    // a list with a total and without rows is a changed answer
    await refuses({ view: 'samples' }, mismatch, { sampleCount: counts, sampleList: { total_count: 2 } });
});

// ════════ 买手数据 ════════

test('买手数据: the board\'s day, the window, the overview, the trend, the tables — and the page\'s numbers against each other (all agree on the simulated day)', async () => {
    const { r, out } = await run({ view: 'data' }, {});
    const d = r.data;
    assert.deepEqual([d.board.key, d.board.day], ['PROMOTE_BOARD', DAY]);
    assert.deepEqual(d.window, { period: '1d', label: '近1天', startDate: DAY, endDate: DAY, days: 1, trendStart: '2026-09-08', trendEnd: DAY, timezone: 'Asia/Shanghai' });
    assert.equal(d.overview.answered, true);
    assert.equal(d.overview.values.user_real_pay_amount, 90.5);
    assert.deepEqual([d.trend.answered, d.trend.days, d.trend.from, d.trend.to, d.trend.daysWithPaidOrders, d.trend.rows], [true, 30, '2026-09-08', DAY, 1, undefined]);
    assert.match(d.trend.note, /not a measured zero/);
    assert.deepEqual([d.table.dimension, d.table.answered, d.table.total, d.table.read, d.table.complete, d.table.withheld, d.table.rows, d.table.fields.length], ['anchor', true, 1, 1, true, 1, undefined, 20]);
    assert.deepEqual([d.orders.answered, d.orders.total, d.orders.read, d.orders.complete, d.orders.withheld, d.orders.rows, d.orders.fields.length], [true, 1, 1, true, 1, undefined, 23]);
    assert.deepEqual(d.checks.commissionIsCarryingTimesRate, { checked: 1, agree: 1, rule: '预估支出佣金 = 有效销售金额 × 佣金率 (page definition), per order row' });
    assert.ok(d.checks.ordersAgainstOverview.rows.every((x) => x.agree));
    assert.equal(d.checks.packages.agree, true);
    assert.ok(d.checks.trendAgainstOverview.rows.every((x) => x.agree));
    assert.deepEqual(r.problems, []);
    assert.equal(r.complete, true);
    assert.deepEqual(leaks(r), []);
    assert.equal(out.sensitive, false);
    assert.deepEqual(Object.keys(r.units), ['amounts', 'counts', 'commissionRate', 'dates']);
});

test('买手数据: 近7天 / 近30天 / 自定义 reach the page\'s requests; the trend of a custom window is the window; --trend returns the days', async () => {
    const seven = await run({ view: 'data', period: '7d', trend: true }, { daily: { '2026-10-03': { ...ZERO_DAY, deal_pkg_cnt: 2, user_real_pay_amount: 20 } } });
    assert.equal(seven.h.seen[1].search, '?start_date=2026-10-01&end_date=2026-10-07');
    assert.equal(seven.h.seen[2].search, '?start_date=2026-09-08&end_date=2026-10-07');
    assert.deepEqual([seven.r.data.window.label, seven.r.data.window.days], ['近7天', 7]);
    assert.equal(seven.r.data.overview.values.deal_pkg_cnt, 3);
    assert.equal(seven.r.data.trend.rows.length, 30);
    assert.equal(seven.r.data.trend.daysWithPaidOrders, 2);
    assert.deepEqual(seven.r.data.checks.trendAgainstOverview.days, 7);
    assert.deepEqual(seven.r.problems.filter((p) => !/order rows/.test(p)), []);
    const thirty = await run({ view: 'data', period: '30d' }, {});
    assert.equal(thirty.h.seen[1].search, '?start_date=2026-09-08&end_date=2026-10-07');
    const custom = await run({ view: 'data', period: 'custom', from: '2026-09-20', to: '2026-10-05' }, {});
    assert.equal(custom.h.seen[1].search, '?start_date=2026-09-20&end_date=2026-10-05');
    assert.equal(custom.h.seen[2].search, '?start_date=2026-09-20&end_date=2026-10-05');
    assert.deepEqual([custom.r.data.window.label, custom.r.data.window.days, custom.r.data.trend.days], ['自定义', 16, 16]);
    assert.equal(custom.r.data.overview.values.deal_pkg_cnt, 0);
    assert.equal(custom.r.data.checks.trendAgainstOverview.days, 16);
});

test('买手数据: no data for the window is said as such — the overview is not zeros, the checks are not run — and a board day other than yesterday is the window\'s end', async () => {
    const { r } = await run({ view: 'data' }, { noData: true });
    assert.equal(r.data.overview.answered, false);
    assert.equal(r.data.overview.values, null);
    assert.equal(r.data.trend.answered, false);
    assert.deepEqual([r.data.trend.days, r.data.trend.from], [0, null]);
    assert.equal(r.data.checks.trendAgainstOverview, undefined);
    const old = await run({ view: 'data' }, { boardDay: '2026-10-03' });
    assert.equal(old.h.seen[1].search, '?start_date=2026-10-03&end_date=2026-10-03');
    assert.deepEqual([old.r.data.board.day, old.r.data.window.endDate], ['2026-10-03', '2026-10-03']);
});

test('买手数据: the order list\'s filters are sent as the page sends them and held to the rows; one the platform ignored is an error', async () => {
    const a = await run({ view: 'data', 'order-status': '待配货', 'source-type': '直播', 'plan-types': 'buyer-cooperation', 'sku-query': 'SKU-NAME', 'anchor-query': 'ANCHOR-NAME', 'order-sort': 'sellerRealIncomeAmount', 'order-asc': true }, {});
    const search = a.h.seen.at(-1).search;
    assert.equal(search, `?start_date=${DAY}&end_date=${DAY}&order_package_status=%E5%BE%85%E9%85%8D%E8%B4%A7&source_type=%E7%9B%B4%E6%92%AD&plan_type=&plan_types=3&sku_query=SKU-NAME&anchor_query=ANCHOR-NAME&order_id=&page=1&limit=20&sort=sellerRealIncomeAmount&asc=true&need_note_data=true`);
    assert.deepEqual(a.r.data.orders.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [
        ['order-status', 'verified', 1], ['source-type', 'verified', 1], ['plan-types', 'verified', 1], ['sku-query', 'partial', 1], ['anchor-query', 'partial', 1], ['sort', 'unverified', 0]]);
    assert.equal(a.r.data.checks.ordersAgainstOverview, undefined, 'a filtered list is not the whole window');
    assert.equal(a.r.data.checks.packages, undefined);
    assert.deepEqual(a.r.problems, []);
    await refuses({ view: 'data', 'order-status': '已发货' }, mismatch, { ignoreOrderStatus: true, orders: [orderOf({ order_package_status: '待配货' })] });
});

test('买手数据: the buyer table\'s search, order and 展示未出单买手 reach the request; the item table is its own path and its rows are named, never returned', async () => {
    const a = await run({ view: 'data', query: 'ANCHOR', 'table-sort': 'dealPkgCnt', 'table-asc': true, 'with-unordered': true }, {});
    const t = a.h.seen.find((s) => s.pathname === M.PATHS.anchors);
    assert.equal(t.search, `?start_date=${DAY}&end_date=${DAY}&query=ANCHOR&page=1&limit=20&sort=dealPkgCnt&asc=true&only_pkg_anchor=false`);
    assert.deepEqual(a.r.data.table.filtersChecked.map((e) => [e.filter, e.verdict]), [['query', 'partial'], ['sort', 'unverified']]);
    const item = await run({ view: 'data', dimension: 'item', 'table-sort': 'liveCnt' }, { itemRows: [{ item_id: 'item-001', item_name: 'ITEM-NAME-ZZZ-1', deal_pkg_cnt: 1, seller_real_income_amount: 5 }] });
    assert.ok(sent(item.h).includes(`GET ${M.PATHS.items}`));
    assert.equal(sent(item.h).includes(`GET ${M.PATHS.anchors}`), false);
    assert.deepEqual([item.r.data.table.dimension, item.r.data.table.total, item.r.data.table.fields, item.r.data.table.withheld], ['item', 1, ['deal_pkg_cnt', 'item_id', 'item_name', 'seller_real_income_amount'], 1]);
    assert.match(item.r.data.table.note, /never been seen/);
    assert.equal(JSON.stringify(item.r).includes('ITEM-NAME-ZZZ-1'), false);
});

test('买手数据: the order rows that do not add up to the overview are a problem, and so is a commission that is not carrying × rate', async () => {
    const off = await run({ view: 'data' }, { orders: [orderOf({ user_real_pay_amount: 50 })] });
    assert.equal(off.r.problems.length, 1);
    assert.match(off.r.problems[0], /user_real_pay_amount \(90\.5\) is not the sum of the order rows \(50\)/);
    assert.equal(off.r.complete, false);
    const rate = await run({ view: 'data' }, { orders: [orderOf({ seller_commission_amount: 1 })] });
    assert.ok(rate.r.problems.some((p) => /break 预估支出佣金/.test(p)));
    // an order list longer than a page, read one page: not compared (an incomplete read is not "the window")
    const many = Array.from({ length: 25 }, (_, i) => orderOf({ package_id: `P-ZZZ-${1000 + i}`, pay_time: '2026-10-07 10:00:00' }));
    const part = await run({ view: 'data' }, { orders: many });
    assert.equal(part.r.data.orders.complete, false);
    assert.equal(part.r.data.checks.ordersAgainstOverview, undefined);
    assert.ok(part.h.notes.some((n) => /^\[INCOMPLETE\] 买手数据 订单明细: read 20 of 25 rows/.test(n)));
    assert.equal(part.r.complete, false);
});

test('买手数据: the trend must be the 30 days asked, ascending — a platform that answers other days is a problem; an overview that is not numbers is a changed answer', async () => {
    const short = await run({ view: 'data' }, { override: { [`GET ${M.PATHS.byDate}`]: ok(byDate(DAY, { n: 12 })) } });
    assert.ok(short.r.problems.some((p) => /买手数据趋势: the trend has 12 days for the 30 asked/.test(p)));
    await refuses({ view: 'data' }, mismatch, { override: { [`GET ${M.PATHS.summary}`]: ok({ overview: { deal_pkg_cnt: 'one' } }) } });
    await refuses({ view: 'data' }, mismatch, { override: { [`GET ${M.PATHS.updateTime}`]: ok({ update_time_map: {} }) } });
});

test('--raw: the rows of every third-party list, as sent; the result is sensitive; the account\'s own identity is still withheld by name', async () => {
    const { r, out, h } = await run({ raw: true }, {});
    assert.equal(out.sensitive, true);
    assert.equal(r.data.table.rows[0].anchor_nickname, 'ANCHOR-NAME-ZZZ');
    assert.equal(r.data.orders.rows[0].package_id, 'P-ZZZ-0001');
    assert.equal(r.data.orders.rows[0].sku_name, 'SKU-NAME-ZZZ-1');
    assert.equal(r.goods.lists.unpromoted.rows[0].item_info.item_id, 'item-001');
    assert.equal(r.square.buyers.rows.length, 3);
    // the shell's account is not a list: its identity fields stay withheld by name, --raw or not
    assert.equal(JSON.stringify(r.shell.account).includes('SELLER-ID-ZZZ'), false);
    assert.equal(JSON.stringify(r.shell.account).includes('SHOP-NAME-ZZZ'), false);
    assert.equal(JSON.stringify(r.shell.account).includes('USER-ID-ZZZ'), false);
    assert.ok(h.notes.filter((n) => /^\[RAW\]/.test(n)).length >= 4);
});

test('nothing but the default result leaks: no seller id, shop name, logo, user id, buyer, anchor, package, SKU or item image is in any default result of any view', async () => {
    for (const view of ['all', 'shell', 'goods', 'square', 'samples', 'data']) {
        const { r, out, h } = await run({ view, ...(['all', 'square'].includes(view) ? { tags: true } : {}) }, {});
        assert.deepEqual(leaks(r), [], view);
        assert.equal(out.sensitive, false, view);
        assert.deepEqual(h.notes.filter((n) => /^\[RAW\]/.test(n)), [], view);
    }
});

test('the result does not depend on the platform\'s key order (it is not stable: rows and maps come back reordered)', async () => {
    const a = await run({ tags: true }, {});
    const b = await run({ tags: true }, { shuffle: true });
    assert.equal(JSON.stringify(b.r), JSON.stringify(a.r));
    const rawA = await run({ view: 'data', raw: true, trend: true }, {});
    const rawB = await run({ view: 'data', raw: true, trend: true }, { shuffle: true });
    assert.deepEqual(rawB.r.data.overview, rawA.r.data.overview);
    assert.deepEqual(rawB.r.data.trend, rawA.r.data.trend);
});

// ════════ before anything is sent ════════

test('options are checked before a request is sent: a filter of another view, an unknown value, a window the page refuses', async () => {
    const bad = [
        [{ view: 'nope' }, /--view must be one of/],
        [{ view: 'goods', nick: 'x' }, /--nick belongs to --view square/],
        [{ view: 'square', keyword: 'x' }, /--keyword belongs to --view goods/],
        [{ view: 'samples', period: '7d' }, /--period belongs to --view data/],
        [{ view: 'shell', trend: true }, /--trend belongs to --view data/],
        [{ view: 'data', mode: 'free' }, /--mode belongs to --view samples/],
        [{ view: 'goods', 'page-size': '10', 'buyer-sort': 'fans_count' }, /--buyer-sort belongs to --view square/],
        [{ view: 'data', 'page-size': '10' }, /--page-size belongs to --view goods/],
        [{ view: 'goods', 'goods-tab': 'both', 'promotion-status': 'doing' }, /needs --goods-tab/],
        [{ view: 'goods', 'goods-tab': 'promoted', 'promotion-status': 'finished' }, /--promotion-status must be one of ready, doing/],
        [{ view: 'goods', 'goods-tab': 'unpromoted', 'promotion-status': 'doing' }, /--promotion-status must be one of not-set, finished, closed/],
        [{ view: 'goods', buyable: 'maybe' }, /--buyable must be one of yes, no/],
        [{ view: 'goods', 'goods-tab': 'all' }, /--goods-tab must be one of/],
        [{ view: 'goods', 'coop-period': 'year' }, /--coop-period must be one of/],
        [{ view: 'goods', 'page-size': '7' }, /--page-size must be one of 10, 20, 50/],
        [{ view: 'goods', 'page-size': '100' }, /at most 50/],
        [{ view: 'goods', keyword: '  ' }, /--keyword needs a text/],
        [{ view: 'square', 'buyer-asc': true }, /--buyer-asc needs --buyer-sort/],
        [{ view: 'square', 'buyer-sort': 'fans' }, /--buyer-sort must be one of/],
        [{ view: 'square', seed: 'abc' }, /--seed must be a non-negative integer/],
        [{ view: 'square', seed: '-1' }, /--seed must be a non-negative integer/],
        [{ view: 'samples', mode: 'after-buy', status: 'reviewing' }, /先买后退 has no status tabs/],
        [{ view: 'samples', mode: 'discount', status: 'returning' }, /--status must be one of reviewing, delivering, fulfilling, finished, cancelled, violated/],
        [{ view: 'samples', status: 'done' }, /--status must be one of/],
        [{ view: 'samples', mode: 'bogus' }, /--mode must be one of/],
        [{ view: 'samples', grade: '5' }, /--grade must be one of/],
        [{ view: 'samples', grade: 'x' }, /--grade must be one of/],
        [{ view: 'data', period: 'custom' }, /--period custom needs --from and --to/],
        [{ view: 'data', period: 'custom', from: '2026-09-01' }, /--period custom needs --from and --to/],
        [{ view: 'data', from: '2026-09-01', to: '2026-09-02' }, /belong to --period custom/],
        [{ view: 'data', period: 'custom', from: '2026-08-01', to: '2026-10-05' }, /at most 31 days/],
        [{ view: 'data', period: 'custom', from: '2026-09-01', to: '2026-10-09' }, /after the board's last day 2026-10-07/],
        [{ view: 'data', period: 'custom', from: '2025-10-08', to: '2025-10-20' }, /not after one year ago/],
        [{ view: 'data', dimension: 'plan' }, /--dimension must be one of/],
        [{ view: 'data', dimension: 'item', 'table-sort': 'sellAnchorLiveCnt' }, /--table-sort must be one of/],
        [{ view: 'data', 'table-sort': 'liveCnt' }, /--table-sort must be one of/],
        [{ view: 'data', 'plan-types': 'some' }, /--plan-types must be one of/],
        [{ view: 'data', 'order-sort': 'skuName' }, /--order-sort must be one of/],
        [{ view: 'data', 'order-id': ' ' }, /--order-id needs a text/],
    ];
    const needsTheBoardsDay = /after the board's last day|not after one year ago|at most 31 days|calendar day|--to is before --from/;
    for (const [opts, pattern] of bad) {
        const h = await refuses(opts, (e) => usage(e) && pattern.test(e.message), {});
        // an option error is refused before a request is sent; a window rule that needs the board's day is refused after the one read of that day, and before the data
        if (needsTheBoardsDay.test(pattern.source)) {
            assert.ok(h.seen.length <= 1, `${JSON.stringify(opts)} sent ${h.seen.length}`);
            if (h.seen.length === 1) assert.equal(h.seen[0].pathname, M.PATHS.updateTime);
        } else assert.equal(h.seen.length, 0, `${JSON.stringify(opts)} sent ${h.seen.length}`);
    }
});

test('the transport option is the plain read one: --transport http sends only GETs here (the harness is an HttpTransport); there is no write transport to ask for', async () => {
    const { h } = await run({ view: 'samples', transport: 'http' }, {});
    assert.equal(h.seen.length, 3);
    assert.equal(h.seen.every((s) => s.method === 'GET'), true);
});

// ════════ static ════════

test('the command and the module build requests and read answers; they do not send: the one send is readPlatform, behind the read guard', () => {
    const command = fs.readFileSync(new URL('../src/commands/buyer-coop.mjs', import.meta.url), 'utf8');
    const module = fs.readFileSync(new URL('../src/ark/buyer-coop.mjs', import.meta.url), 'utf8');
    assert.equal(/\.request\(|callPlatform\(|probeRead\(|writePlatform\(|fetch\(|XMLHttpRequest|node:https?/.test(command), false);
    assert.equal(/\.request\(|callPlatform\(|probeRead\(|writePlatform\(|readPlatform\(|fetch\(|node:https?|node:fs/.test(module), false);
    assert.equal((command.match(/readPlatform\(/g) ?? []).length, 1);
    assert.match(command, /readPlatform\(t, req\(/);
    assert.equal(/--execute|execute:/.test(command), false, 'a read command has no --execute');
    for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal(new RegExp(`method: '${method}'`).test(command), false);
});

test('every option the command takes is in its help; every option of a view belongs to it', () => {
    for (const name of Object.keys(cmd.options)) {
        if (['site', 'timeout', 'transport', 'session-file', 'no-open', 'out', 'pages', 'all', 'max-pages'].includes(name)) continue;
        assert.ok(cmd.help.includes(`--${name}`), `--${name} is not in the help`);
    }
    assert.match(cmd.help, /read only/);
    assert.match(cmd.help, /never been seen/);
});

test('the command is registered, with the four menu entries it answers', async () => {
    const { COMMANDS, usage: cliUsage } = await import('../src/cli.mjs');
    assert.equal(COMMANDS['buyer-coop'], cmd);
    assert.match(cliUsage(), /buyer-coop\s+买手合作/);
    const status = JSON.parse(fs.readFileSync(new URL('../reference/feature-status.json', import.meta.url), 'utf8'));
    for (const code of ['Live_Broadcast_Kol', 'Cooperation_Manage', 'Buyer_Data_Board']) assert.deepEqual(status.menu[code].commands, ['buyer-coop'], code);
    // 商品合作 also carries the 定向计划 tab and its create page: the plan groups are read by direct-plans and written by direct-plan (VALIDATION F62)
    assert.deepEqual(status.menu.Goods_Distribution.commands, ['buyer-coop', 'direct-plans', 'direct-plan']);
    assert.equal(status.commands['buyer-coop'].module, '买手');
    assert.equal(status.commands['buyer-coop'].kind, 'read');
});

// ════════ the tables of the page, and the edges of the options ════════

test('the page\'s tables: agreement and plan statuses with their names, the cooperation periods, the 带货等级', () => {
    assert.deepEqual({ ...M.AGREEMENT_STATUS }, { 1: 'Disagree', 2: 'Agree' });
    assert.deepEqual({ ...M.PLAN_STATUS }, { 0: 'NotSet', 1: 'Ready', 2: 'Doing', 3: 'Finished', 4: 'Deleted', 5: 'Paused', 6: 'WillFinished', 11: 'Opening', 12: 'Closing' });
    assert.deepEqual({ ...M.PLAN_STATUS_LABELS }, { 0: '未设置', 1: '未开始', 2: '进行中', 3: '已结束', 5: '已关闭', 11: '分销托管开启中', 12: '分销托管关闭中' });
    assert.deepEqual({ ...M.COOPERATION_PERIODS }, { yesterday: 1, '7d': 2, month: 3 });
    assert.deepEqual({ ...M.COOPERATION_PERIOD_LABELS }, { 1: '昨日', 2: '近7天', 3: '近1个月' });
    assert.deepEqual({ ...M.SELLER_TYPES }, { 1001: 'INDIVIDUAL_BUSINESS', 9: 'PERSONAL_SHOP' });
    assert.deepEqual({ ...M.HOST_STATUS }, { 2: 'OPEN', 5: 'CLOSE' });
    assert.deepEqual({ ...M.SAMPLE_MODE_NAMES }, { 0: 'ApplyBuySample', 1: 'ApplyFreeSample', 2: 'DiscountBuySample', 3: 'BuyAfterReturn' });
    assert.deepEqual({ ...M.BUYER_GRADES }, { 0: '不限', 1: 'V1买手', 2: 'V2买手', 3: 'V3买手' });
    assert.deepEqual({ ...M.DATA_PERIODS }, { '1d': 1, '7d': 2, '30d': 3, custom: 4 });
    assert.deepEqual({ ...M.PLAN_TYPES }, { all: [1, 2, 3], 'buyer-cooperation': [3], 'distribution-cooperation': [1, 2] });
    assert.deepEqual({ ...M.MATCHING_TABS }, { 2: '你关注TA', 3: 'TA关注你', 4: '精准买手' });
    assert.deepEqual({ ...M.GOODS_TAB_LABELS }, { 1: '推广中', 2: '未推广' });
    const a = M.readAccount((() => { const d = clone(FX.account); d.seller.permission_map = { 1: 1, 2: 2 }; return d; })());
    assert.deepEqual(a.seller.agreements, [{ id: '1', status: 1, name: 'Disagree' }, { id: '2', status: 2, name: 'Agree' }]);
    for (const [status, name] of [[0, 'NotSet'], [1, 'Ready'], [2, 'Doing'], [5, 'Paused'], [6, 'WillFinished'], [11, 'Opening'], [12, 'Closing']]) {
        const row = clone(FX.goodsRows).slice(0, 1);
        row[0].status = status;
        assert.equal(M.readGoodsPage({ total: 1, plan_infos: row }).rows[0].statusName, name, String(status));
    }
});

test('values the platform answers as empty text or zero are the answer, not "not answered"', async () => {
    const d = clone(FX.account);
    d.seller.source = '';
    d.seller.target_type = '';
    const a = M.readAccount(d);
    assert.deepEqual([a.seller.source, a.seller.targetType], ['', '']);
    assert.equal(M.readBuyersPage(buyersAnswer([buyerRow(1)], { seed: 0 }), { seed: 0 }).seed, 0);
    // a seed of 0 is a seed: it is sent, echoed and reported as 0
    const { h, r } = await run({ view: 'square', seed: '0' }, {});
    assert.equal(JSON.parse(h.seen.find((s) => s.pathname === M.PATHS.buyers).rawBody).query_param.seed, 0);
    assert.equal(r.square.buyers.seed, 0);
    // an overview whose definition and label are not known: null, not ''
    const o = M.readOverview({ overview: { deal_pkg_cnt: 1, brand_new: 2 } });
    assert.deepEqual(o.metrics.find((m) => m.key === 'brand_new'), { key: 'brand_new', label: null, kind: null, value: 2, definition: null });
    // numeric ids and zero values are text to search in
    const item = M.tableFiltersChecked({ rows: [{ item_id: 0, item_name: 'x' }], dimension: 'item', query: '0', sort: 'dealPkgCnt', asc: false, onlyPkgAnchor: false });
    assert.equal(item[0].rows_checked, 1);
});

test('the order of a list may repeat a value: equal neighbours are in order, ascending as well as descending', () => {
    const rows = [buyerRow(1, { fans: 5 }), buyerRow(2, { fans: 5 }), buyerRow(3, { fans: 9 })];
    const asc = M.buyersFiltersChecked({ rows, sort: 'fans_count', asc: true })[0];
    assert.deepEqual([asc.verdict, asc.rows_checked], ['verified', 3]);
    assert.throws(() => M.buyersFiltersChecked({ rows: [buyerRow(1, { fans: 5 }), buyerRow(2, { fans: 4 })], sort: 'fans_count', asc: true }), mismatch);
    assert.throws(() => M.buyersFiltersChecked({ rows: [buyerRow(1, { fans: 4 }), buyerRow(2, { fans: 5 })], sort: 'fans_count', asc: false }), mismatch);
});

test('an empty text for an option is a refusal, not the default; --from or --to alone is a refusal', async () => {
    for (const opts of [{ view: '' }, { view: 'goods', 'coop-period': '' }, { view: 'samples', mode: '' }, { view: 'data', 'table-sort': '' }, { view: 'data', 'order-sort': '' },
        { view: 'data', from: '2026-09-01' }, { view: 'data', to: '2026-09-01' }, { view: 'data', period: '' }, { view: 'goods', 'goods-tab': '' }]) {
        const h = await refuses(opts, usage, {});
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
    const { h } = await run({ view: 'goods', 'coop-period': '7d' }, {});
    assert.equal(h.seen[1].rawBody, '{"data_type":2,"plan_type":[1,2],"scene":"ARK_ALLIANCE"}');
    const month = await run({ view: 'goods', 'coop-period': 'month' }, {});
    assert.equal(JSON.parse(month.h.seen[1].rawBody).data_type, 3);
    assert.equal(month.r.goods.cooperationData.periodLabel, '近1个月');
});

test('the two goods tabs: only the same total AND the same first row is "the same list"', async () => {
    const same = clone(FX.goodsRows);
    // equal totals, other rows: two lists
    const a = await run({ view: 'goods' }, { promoted: same, unpromoted: [goodsRow(101), goodsRow(102), goodsRow(103)] });
    assert.deepEqual(a.r.problems, []);
    // the same first row, other totals: not the same list
    const b = await run({ view: 'goods' }, { promoted: [same[0]], unpromoted: same });
    assert.deepEqual(b.r.problems, []);
    // both empty: nothing to compare
    const c = await run({ view: 'goods' }, { promoted: [], unpromoted: [] });
    assert.deepEqual(c.r.problems, []);
    assert.deepEqual([c.r.goods.lists.promoted.total, c.r.goods.lists.unpromoted.total], [0, 0]);
    // one tab asked: nothing to compare
    const d = await run({ view: 'goods', 'goods-tab': 'unpromoted' }, { unpromoted: same, promoted: same });
    assert.deepEqual(d.r.problems, []);
});

test('合作管理: the status badge is compared with the list total only when no filter at all was given — each filter alone switches the comparison off', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ order_id: `o-${i}` }));
    const cfg = { sampleCount: { ...clone(FX.sampleCount), reviewing_count: 2 }, reviewing: { response: { success: true }, reviewing: [0, 2, 0] }, sampleList: { total_count: 5, sampe_orders: rows } };
    const plain = await run({ view: 'samples' }, cfg);
    assert.equal(plain.r.problems.length, 1, 'the list has 5 rows, the badge 2');
    assert.match(plain.r.problems[0], /list's total \(5\) is not the status count/);
    for (const filter of [{ 'sample-order': 'o-1' }, { 'sample-item': 'item-1' }, { grade: '1' }]) {
        const { r } = await run({ view: 'samples', ...filter }, cfg);
        assert.deepEqual(r.problems, [], JSON.stringify(filter));
        assert.equal(r.samples.checks.listTotalVsStatusCount, undefined, JSON.stringify(filter));
    }
    const zero = await run({ view: 'samples', grade: '0' }, cfg);
    assert.equal(zero.r.problems.length, 1, 'grade 0 is 不限: not a filter');
});

test('the tables are named in their notes: an unfinished 买手维度 / 商品维度 read says which', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...clone(FX.anchorRow), anchor_id: `ANCHOR-ID-ZZZ-${i}`, seller_real_income_amount: 100 - i }));
    const a = await run({ view: 'data' }, { anchors: many });
    assert.ok(a.h.notes.some((n) => /^\[INCOMPLETE\] 买手数据 买手维度: read 20 of 25 rows/.test(n)), a.h.notes.join('|'));
    assert.equal(a.r.data.table.complete, false);
    const items = Array.from({ length: 25 }, (_, i) => ({ item_id: `item-${i}`, deal_pkg_cnt: 1 }));
    const b = await run({ view: 'data', dimension: 'item', 'table-sort': 'dealPkgCnt' }, { override: { [`GET ${M.PATHS.items}`]: (x) => ok({ detail: items.slice((Number(x.q.get('page')) - 1) * 20, Number(x.q.get('page')) * 20), total: 25 }) } });
    assert.ok(b.h.notes.some((n) => /^\[INCOMPLETE\] 买手数据 商品维度: read 20 of 25 rows/.test(n)), b.h.notes.join('|'));
    const both = await run({ view: 'data', pages: '2' }, { anchors: many });
    assert.deepEqual([both.r.data.table.read, both.r.data.table.complete], [25, true]);
});

test('a buyer search nobody matches is an answer: no pages, a total of 0 and a page_total of 0 as the platform said', async () => {
    const { r } = await run({ view: 'square', nick: 'nobody-at-all' }, {});
    assert.deepEqual([r.square.buyers.total, r.square.buyers.pageTotal, r.square.buyers.read, r.square.buyers.complete], [0, 0, 0, true]);
});

// ════════ found by the mutants of the second seed ════════

test('an order list row carries a SKU: a package with two lines is modelled as two rows with one package_id — read whole, not "repeated across pages"', async () => {
    const lines = [orderOf({ user_real_pay_amount: 45.25, seller_real_income_amount: 50, carrying_total_amount: 50, seller_commission_amount: 7.5 }),
        orderOf({ sku_id: 'sku-002', user_real_pay_amount: 45.25, seller_real_income_amount: 50, carrying_total_amount: 50, seller_commission_amount: 7.5 })];
    const { r } = await run({ view: 'data' }, { orders: lines });
    assert.deepEqual([r.data.orders.total, r.data.orders.read, r.data.orders.complete], [2, 2, true]);
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.data.checks.packages, { overview: 1, orderRowPackages: 1, orderRows: 2, agree: true });
    assert.equal(r.complete, true);
    // …and the same SKU line twice is a repeat
    const twice = await run({ view: 'data' }, { orders: [orderOf(), orderOf()] });
    assert.ok(twice.r.problems.some((p) => /1 row\(s\) repeated across pages/.test(p)), twice.r.problems.join('|'));
});

test('the order checks are skipped for a list that is filtered (any one filter, the plan types alone included) or whose read has a problem even when it read as many rows as the total', async () => {
    const asked = async (opts, cfg = {}) => (await run({ view: 'data', ...opts }, cfg)).r.data.checks;
    assert.notEqual((await asked({})).ordersAgainstOverview, undefined, 'the unfiltered list is compared');
    assert.equal((await asked({ 'plan-types': 'buyer-cooperation' })).ordersAgainstOverview, undefined);
    assert.equal((await asked({ 'plan-types': 'distribution-cooperation' }, { orders: [orderOf({ plan_type: '分销合作' })] })).ordersAgainstOverview, undefined);
    for (const f of [{ 'order-status': '待配货' }, { 'source-type': '直播' }, { 'order-id': 'o-1' }, { 'sku-query': 'SKU' }, { 'anchor-query': 'ANCHOR' }]) {
        // the simulated platform answers the one order whatever is asked; only the rows' own fields are held to the filter
        const c = (await run({ view: 'data', ...f }, { orders: [orderOf({ order_id: 'o-1' })] })).r.data.checks;
        assert.equal(c.ordersAgainstOverview, undefined, JSON.stringify(f));
        assert.equal(c.packages, undefined, JSON.stringify(f));
    }
    // 26 rows are served as 20 + 6; the first page said 27 rows, the second 26: the total changed, and as many rows were read as the last total says
    const many = Array.from({ length: 26 }, (_, i) => orderOf({ package_id: `P-ZZZ-${2000 + i}`, pay_time: '2026-10-07 10:00:00' }));
    const { r } = await run({ view: 'data', pages: '2' }, {
        override: {
            [`GET ${M.PATHS.orders}`]: ({ q }) => {
                const page = Number(q.get('page'));
                return ok({ order_detail: many.slice((page - 1) * 20, page * 20), total: page === 1 ? 27 : 26 });
            },
        },
    });
    assert.deepEqual([r.data.orders.read, r.data.orders.total, r.data.orders.complete], [26, 26, false]);
    assert.match(r.problems.join(' '), /reported total changed from 27 to 26/);
    assert.equal(r.data.checks.ordersAgainstOverview, undefined, 'a read with a problem is not "the window"');
    assert.equal(r.problems.some((p) => /is not the sum of the order rows/.test(p)), false);
});

test('the window and the table errors say what they are about: the label of each period, the custom window\'s two days, the table the answer was of', () => {
    assert.deepEqual(['1d', '7d', '30d'].map((p) => M.dataWindow({ period: p, dataDay: DAY }).label), ['近1天', '近7天', '近30天']);
    assert.equal(M.dataWindow({ period: 'custom', from: '2026-10-01', to: '2026-10-07', dataDay: DAY, today: TODAY }).label, '自定义');
    assert.deepEqual({ ...M.DATA_PERIOD_LABELS }, { 1: '近1天', 2: '近7天', 3: '近30天', 4: '自定义' });
    assert.throws(() => M.dataWindow({ period: 'custom', dataDay: DAY, today: TODAY }), (e) => usage(e) && /--period custom needs --from and --to/.test(e.message));
    assert.throws(() => M.dataWindow({ period: 'custom', from: '2026-10-01', dataDay: DAY, today: TODAY }), (e) => usage(e) && /needs --from and --to/.test(e.message));
    assert.throws(() => M.readTablePage({ detail: [{}], total: 1 }), (e) => mismatch(e) && /买手数据买手表: row 0 has no anchor_id/.test(e.message));
    assert.throws(() => M.readTablePage({ total: 1 }, { dimension: 'item' }), (e) => mismatch(e) && /买手数据商品表/.test(e.message));
    assert.throws(() => M.readTablePage({ detail: [], total: 'x' }), (e) => mismatch(e) && /买手数据买手表/.test(e.message));
});

test('a trend of 31 days ending on the board\'s day: the first day is outside the 30 asked', () => {
    const w = windowOf('1d');
    const t = M.readTrend(byDate(DAY, { n: 31 }), w);
    assert.match(t.problems.join(' '), /days outside 2026-09-08\.\.2026-10-07/);
    assert.match(t.problems.join(' '), /31 days for the 30 asked/);
    // a day that starts the list too early alone is enough
    const early = byDate(DAY);
    early.by_date[0] = { ...early.by_date[0], date: '2026-09-07' };
    assert.match(M.readTrend(early, w).problems.join(' '), /days outside/);
});

test('numeric text and numbers in a row are text to search in (an id or a name that is a number)', () => {
    const rows = [orderOf({ sku_id: 0, sku_name: 'x' })];
    assert.equal(M.ordersFiltersChecked({ rows, filters: { skuQuery: '0', sort: 'payTime', asc: false } })[0].rows_checked, 1);
    const named = [orderOf({ anchor_nickname: 0, anchor_id: 'a', red_id: 'b' })];
    assert.equal(M.ordersFiltersChecked({ rows: named, filters: { anchorQuery: '0', sort: 'payTime', asc: false } })[0].rows_checked, 1);
});

test('the goods tabs: one row in each with the same first row is the same list; the buyers\' stars are summed; a total of exactly page_total pages is reachable', async () => {
    const one = clone(FX.goodsRows).slice(0, 1);
    const a = await run({ view: 'goods' }, { promoted: one, unpromoted: one });
    assert.equal(a.r.problems.length, 1);
    assert.match(a.r.problems[0], /answered the same list/);
    const stars = [buyerRow(1), buyerRow(2), buyerRow(3)];
    stars[0].is_star = true;
    stars[2].is_star = true;
    const s = await run({ view: 'square' }, { buyers: stars });
    assert.equal(s.r.square.buyers.stars, 2);
    const twoPages = await run({ view: 'square', pages: '2' }, { buyers: Array.from({ length: 25 }, (_, i) => ({ ...buyerRow(i + 1), is_star: i % 5 === 0 })) });
    assert.equal(twoPages.r.square.buyers.stars, 5);
    assert.equal(twoPages.r.square.buyers.withContactTelephone, 25);
    const edge = await run({ view: 'square' }, { buyers: Array.from({ length: 20 }, (_, i) => buyerRow(i + 1)), buyersTotal: 100, pageTotal: 5 });
    assert.equal(edge.r.square.buyers.reachableRows, undefined, 'total = page_total × 20: every row is reachable');
    const over = await run({ view: 'square' }, { buyers: Array.from({ length: 20 }, (_, i) => buyerRow(i + 1)), buyersTotal: 101, pageTotal: 5 });
    assert.equal(over.r.square.buyers.reachableRows, 100);
});

test('--plan-types and the other option texts: an empty text is a refusal', async () => {
    for (const opts of [{ view: 'data', 'plan-types': '' }, { view: 'data', dimension: '' }, { view: 'square', seed: '' }, { view: 'samples', grade: '' }, { view: 'samples', status: '' },
        { view: 'goods', buyable: '' }, { view: 'goods', 'promotion-status': '', 'goods-tab': 'promoted' }, { view: 'square', 'buyer-sort': '' }]) {
        await refuses(opts, usage, {});
    }
});

test('through the CLI: --help is the command\'s help; a refused option exits 2 and the browser is never touched', async () => {
    const chrome = await fakeChrome();
    try {
        const env = { XHS_CDP_ENDPOINT: chrome.endpoint };
        const help = await cli(['buyer-coop', '--help'], env);
        assert.deepEqual([help.code, help.stdout], [0, cmd.help]);
        for (const argv of [['buyer-coop', '--view', 'nope'], ['buyer-coop', '--view', 'goods', '--nick', 'x'], ['buyer-coop', '--period', 'custom'], ['buyer-coop', '--bogus'], ['buyer-coop', 'extra']]) {
            const r = await cli(argv, env);
            assert.equal(r.code, 2, argv.join(' '));
            assert.equal(r.stdout, '', argv.join(' '));
        }
        assert.equal(chrome.count(), 0, 'no connection to the debugging port');
    } finally {
        await chrome.close();
    }
});

// ════════ found by the mutants of the whole set ════════

test('a platform "no" inside an ok envelope is stated by the platform (platformStated), and a verdict that is no boolean is not', () => {
    try {
        M.readAccount({ ...clone(FX.account), result: { success: false, message: 'no way' } });
        assert.fail('must throw');
    } catch (e) {
        assert.equal(e.code, 'PLATFORM_ERROR');
        assert.equal(e.platformStated, true);
        assert.match(e.message, /买手合作账号: the platform answered result\.success false \(no way\)/);
    }
    try {
        M.readSampleCounts({ response: { success: false, code: 17 } });
        assert.fail('must throw');
    } catch (e) {
        assert.match(e.message, /response\.success false \(17\)/);
    }
    assert.throws(() => M.readRecommendedRate({ result: 'ok', recommended_distribution_rate: '1', recommend_sample_threshold_num: 1 }), (e) => mismatch(e) && /data\.result carries no boolean success/.test(e.message));
});

test('key paths of what was read are cut at the depth each list has: 3 for the featured packs, 2 for buyers and sample orders, 1 for the report\'s rows', () => {
    assert.deepEqual(M.keyPaths([{ a: { b: { c: { d: 1 } } } }]), ['a.b.c'], 'the default depth is 3');
    const deep = { a: { b: { c: { d: 1 } } }, list: [{ x: { y: { z: 1 } } }] };
    assert.deepEqual(M.readFeatured({ buyer_pack_result: JSON.stringify([deep]) }).fields, ['a.b.c', 'list[].x.y']);
    const row = buyerRow(1);
    row.distributor_data_info.deep = { more: { still: 1 } };
    const b = M.readBuyersPage(buyersAnswer([row]));
    assert.ok(b.fields.includes('distributor_data_info.deep'));
    assert.equal(b.fields.includes('distributor_data_info.deep.more'), false);
    assert.ok(b.fields.includes('distributor_data_info.live_base_info'));
    assert.equal(b.fields.includes('distributor_data_info.live_base_info.live_id'), false);
    assert.ok(b.fields.includes('distributor_data_info.note_base_infos[]'));
    const sample = M.readSampleList({ total_count: 1, sampe_orders: [{ buyer: { name: { first: 'x' } }, items: [{ sku: { id: 1 } }] }] });
    assert.deepEqual(sample.fields, ['buyer.name', 'items[].sku']);
    const o = M.readOrdersPage({ order_detail: [orderOf({ nested: { a: { b: 1 } } })], total: 1 });
    assert.ok(o.fields.includes('nested'));
    assert.equal(o.fields.includes('nested.a'), false);
    const t = M.readTablePage({ detail: [{ ...clone(FX.anchorRow), nested: { a: 1 } }], total: 1 });
    assert.ok(t.fields.includes('nested'));
    assert.equal(t.fields.includes('nested.a'), false);
});

test('no featured buyers answered: everything is 0 and the note says why; buyer_pack_result of another type is refused with its words', () => {
    assert.deepEqual(M.readFeatured({}), { answered: false, packs: 0, placeholders: 0, buyers: 0, fields: [], note: 'the answer carries no buyer_pack_result (the page shows no featured buyers then)' });
    assert.throws(() => M.readFeatured({ buyer_pack_result: 12 }), (e) => mismatch(e) && /buyer_pack_result is not text/.test(e.message));
    assert.throws(() => M.readFeatured({ buyer_pack_result: '{"a":1}' }), (e) => mismatch(e) && /is not a list/.test(e.message));
    assert.throws(() => M.readFeatured({ buyer_pack_result: '{oops' }), (e) => mismatch(e) && /is not JSON/.test(e.message));
});

test('zero is a value: sample mode 0 (申请购买), a threshold of 0, an indicator value of 0, an empty plan id and code', () => {
    const p = M.readShopPlan({ plan_info: { plan_id: '', status: 0, rate: '0', sample_infos: [{ sample_mode: 0, return_money_sell_threshold: 0 }] } });
    assert.deepEqual(p.plan.sampleInfos, [{ sampleMode: 0, sampleModeName: 'ApplyBuySample', returnMoneySellThreshold: 0, fields: ['return_money_sell_threshold', 'sample_mode'] }]);
    assert.deepEqual([p.plan.planId, p.plan.status, p.plan.statusName, p.plan.rate], ['', 0, 'NotSet', '0']);
    const c = M.readCooperationData({ live_cooperation_infos: [{ indicator: 'gmv', indicator_name: 'GMV', indicator_value: 0 }, { indicator: 'imp_pv', indicator_value: '' }] });
    assert.deepEqual([c.items[0].value, c.items[0].number], [0, 0]);
    assert.deepEqual([c.items[1].value, c.items[1].number], ['', null]);
    assert.deepEqual(M.readPermissions({ seller_permission_codes: [], seller_permission_relations: [{ code: 'a', sub_relations: [{ code: '' }, {}, null] }] }).relations[0].subCodes, ['', null, null]);
});

test('a row that is not an object is a changed answer in every list (and not a crash)', () => {
    assert.throws(() => M.readTablePage({ detail: [null], total: 1 }), (e) => mismatch(e) && /is not an object/.test(e.message));
    assert.throws(() => M.readTablePage({ detail: [7], total: 1 }, { dimension: 'item' }), (e) => mismatch(e) && /买手数据商品表: row 0 is not an object/.test(e.message));
    assert.throws(() => M.readOrdersPage({ order_detail: [null], total: 1 }), (e) => mismatch(e) && /买手数据订单明细: row 0 is not an object/.test(e.message));
    assert.throws(() => M.readOrdersPage({ order_detail: ['P-1'], total: 1 }), (e) => mismatch(e) && /is not an object/.test(e.message));
});

test('the shop plan row asked with --raw makes the result sensitive on its own', async () => {
    const plan = { result: { success: true }, plan_info: { plan_id: 'plan-1', status: 2 } };
    const a = await run({ view: 'goods', raw: true }, { shopPlan: plan, promoted: [], unpromoted: [] });
    assert.equal(a.out.sensitive, true);
    assert.ok(a.h.notes.some((n) => /the shop plan row/.test(n)));
    const b = await run({ view: 'goods', raw: true }, { promoted: [], unpromoted: [] });
    assert.equal(b.out.sensitive, false, 'no plan, no rows: nothing sensitive was returned');
    assert.deepEqual(b.h.notes, []);
});

test('--period custom needs both days before anything is read', async () => {
    for (const opts of [{ view: 'data', period: 'custom' }, { view: 'data', period: 'custom', from: '2026-09-01' }, { view: 'data', period: 'custom', to: '2026-09-01' }]) {
        const h = await refuses(opts, (e) => usage(e) && /--period custom needs --from and --to/.test(e.message), {});
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

// ════════ the last gaps the whole mutant set showed ════════

test('boundaries: an array of objects at the depth limit is a leaf; one row says it is one row; the default order is descending', () => {
    assert.deepEqual(M.keyPaths([{ a: [{ x: 1 }] }], 1), ['a[]']);
    assert.deepEqual(M.keyPaths([{ a: [{ x: 1 }] }], 2), ['a[].x']);
    const one = M.buyersFiltersChecked({ rows: [buyerRow(1)], sort: 'fans_count', asc: false })[0];
    assert.deepEqual(one.unverifiable[0], { reason: 'too_few_rows', detail: 'one row has no order to check', rows: 1 });
    const rows = [{ ...clone(FX.anchorRow), seller_real_income_amount: 300 }, { ...clone(FX.anchorRow), anchor_id: 'ANCHOR-ID-ZZZ-2', seller_real_income_amount: 100 }];
    const byDefault = M.tableFiltersChecked({ rows, dimension: 'anchor', query: '', onlyPkgAnchor: false });
    assert.deepEqual(byDefault.map((e) => [e.filter, e.asked, e.verdict]), [['sort', 'sellerRealIncomeAmount:desc', 'verified']]);
    assert.throws(() => M.tableFiltersChecked({ rows: [...rows].reverse(), dimension: 'anchor', query: '', onlyPkgAnchor: false }), mismatch);
});

test('zero is a value here too: seller type 0 and business code 0 are answers, not "not answered"', () => {
    const d = clone(FX.account);
    d.seller.seller_type = 0;
    const a = M.readAccount(d);
    assert.deepEqual([a.seller.sellerType, a.seller.sellerTypeName], [0, null]);
    const row = clone(FX.goodsRows).slice(0, 1);
    row[0].business_code = 0;
    assert.equal(M.readGoodsPage({ total: 1, plan_infos: row }).rows[0].businessCode, 0);
    const none = clone(FX.goodsRows).slice(0, 1);
    delete none[0].business_code;
    assert.equal(M.readGoodsPage({ total: 1, plan_infos: none }).rows[0].businessCode, null);
});

test('the overview against the order rows and the trend: an amount a row lacks adds nothing; a metric one side lacks is not compared; a cent of rounding is within the tolerance', () => {
    const w = windowOf('1d');
    const ov = M.readOverview({ overview: clone(FX.overview) });
    // a row without return_total_amount: the sum of the column is 0, which is the overview's
    const noReturn = orderOf();
    delete noReturn.return_total_amount;
    const a = M.dataChecks({ overview: ov, orders: { answered: true, rows: [noReturn], total: 1 }, ordersComplete: true, ordersFiltered: false, trend: null, window: w });
    assert.deepEqual(a.problems, []);
    assert.deepEqual(a.checks.ordersAgainstOverview.rows.find((r) => r.metric === 'return_total_amount'), { metric: 'return_total_amount', overview: 0, orderRows: 0, agree: true });
    // a metric the overview does not answer is not compared with the trend
    const { add_cart_cnt: _drop, ...withoutCart } = clone(FX.overview);
    const noCart = M.dataChecks({ overview: M.readOverview({ overview: withoutCart }), orders: null, ordersComplete: false, ordersFiltered: false, trend: M.readTrend(byDate(DAY), w), window: w });
    assert.deepEqual(noCart.problems, []);
    assert.equal(noCart.checks.trendAgainstOverview.rows.some((r) => r.metric === 'add_cart_cnt'), false);
    assert.equal(noCart.checks.trendAgainstOverview.rows.length, 8);
    // …nor one the trend's days do not carry
    const days = byDate(DAY);
    for (const day of days.by_date) delete day.deal_sku_cnt;
    const noSku = M.dataChecks({ overview: ov, orders: null, ordersComplete: false, ordersFiltered: false, trend: M.readTrend(days, w), window: w });
    assert.deepEqual(noSku.problems, []);
    assert.equal(noSku.checks.trendAgainstOverview.rows.some((r) => r.metric === 'deal_sku_cnt'), false);
    // 预估支出佣金 = 有效销售金额 × 佣金率 is held to a cent: 0.011 apart is within it, 0.02 apart is not
    const rate = (commission) => M.dataChecks({ overview: null, orders: { answered: true, rows: [orderOf({ carrying_total_amount: 0.011, seller_rate: 1, seller_commission_amount: commission })], total: 1 }, ordersComplete: false, ordersFiltered: false }).checks.commissionIsCarryingTimesRate;
    assert.deepEqual([rate(0).checked, rate(0).agree], [1, 1]);
    assert.deepEqual([rate(0.031).checked, rate(0.031).agree], [1, 0]);
});

test('the unit of the cooperation card is not claimed from the data report: the card prints no currency sign and says so', () => {
    const goods = M.unitsFor(['goods']);
    assert.equal('amounts' in goods, false, 'the data report\'s 元 evidence is not the card\'s');
    assert.match(goods.cooperationData, /prints no currency sign/);
    assert.match(goods.cooperationData, /not reconciled/);
    assert.match(goods.goodsPrice, /^元 as text/);
});
