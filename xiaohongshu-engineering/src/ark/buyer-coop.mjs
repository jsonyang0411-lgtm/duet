// 买手合作 (`buyer-coop`), read only: the four pages of /app-distribution/* — 商品合作 (create-promotion), 买手广场 (live-broadcast/kol), 合作管理 (sample-manage) and
// 买手数据 (dataView) — of the frontend `ark-distribution` (md5, launcher 4.1.3, src/sign.mjs). Pure: the requests the pages send (captured 2026-10-13; page code of the
// bundle's index.146d73ee.js, offsets in the comments) and a strict reading of each answer.
//
// What a caller must know (probed with the guarded `xhs probe`, 2026-10-13):
//   * the frontend asks two base paths of the same host, /api/edith/… and /app_api/edith/…: the page code names each endpoint with one of them, and so does this module. The
//     /app_api/ ones carry no Authorization header (the page's interceptor adds it for /edith/* and /api/edith/* only) and the platform answers them without it;
//   * the page's code is camelCase and its requests are snake_case on the wire (the launcher's `transform`): query and body keys are written snake_case here, and so are the answers
//     (the JSON text inside buyer_pack_result is the exception: camelCase);
//   * most answers carry a verdict of their own inside data — result.success (the shell, the goods and cooperation reads) or response.success (the sample counts, the square) — and
//     a false one is the platform's "no", whatever the outer envelope says; a few answers (the guide list, the tags, the data report) carry none;
//   * a list is omitted from the answer when its total is 0 (sample_order/list answers only total_count) and present as [] elsewhere (the goods lists, the orders): an omitted list
//     is accepted only next to a total of 0;
//   * the lists of the square are THIRD-PARTY individuals (buyers: name, avatar, red id, fans, contact telephone) and the data report names the buyers and the packages: they are
//     counted and held to the filters in memory, never printed — --raw only;
//   * amounts: the page prints "¥" and two decimals on every money column (page code), the unit is 元. Counts are what they say. Rates: the commission rate is a fraction on an
//     order row (0.15 = 15%: the page's definition 预估支出佣金 = 有效销售金额 × 佣金率, so 100 carried at 0.15 pays 15) and a percentage in the shell's recommended rate (the page's rate inputs refuse more than 80);
//   * an array in a query (plan_types) is accepted comma-joined or as repeated keys (probed: both applied the filter); this module sends it comma-joined.
//   * read live on 2026-10-13 (page transport; the shell and the sample counts also over HTTP): the buyer list answers a total in the millions with page_total 5000 (the page pages to
//     page_total only; the pages after it were not tried); an order row's amounts match
//     the 订单 list's for the same package (实付, 商家实收; 元); `data: null` from summaries is "no data" (the page draws zeros) and the trend fills the days without data with 0.
//   * an order row carries SKU fields (sku_id, sku_name, sku_num): it is read as a SKU line, so a package may be several rows with one package_id and the repeat key is
//     package_id/sku_id. Not seen: the package read had one line, so whether the amounts of a package's lines are shares or repeat the package's is not known (the check of the rows
//     against the overview would name a difference, not hide it).
//
// Never sent BY THIS READ MODULE: opening the distribution host (shop_common_plan/create), creating, updating or closing a plan (batch_create_plan, batch_update_plan, batch_update_distribution_plan,
// batch-create-coupons, operate/coupon — the 定向计划 writes are the registered writes of src/commands/direct-plan.mjs, read by src/commands/direct-plans.mjs), auditing or ending a sample order (sample_order/audit, suspend/audit, release-order), inviting a buyer (invite/kols/*), the cart, the buyer's
// contact lookups (selection-center/buyer/contact/info: personal data), the AI assistant (buyer/agent/*, session/cold_start — its body carries the seller id), the popup calls, the
// exposure and filter reports (report/high-value-matching-filter, distributor-square/report/exposure), exports. Never returned by default: the seller's id, shop name and logo,
// the user id, the buyers' personal fields, the order rows.

import { XhsError, usageError } from '../errors.mjs';
import { addDays, addMonths, beijingTimeMs, isCalendarDate } from '../dates.mjs';
import { filterEntry, settle, unverifiedRow } from '../filter-report.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const nonEmptyText = (v) => typeof v === 'string' && v !== '';

export const BUYER_APP = 'ark-distribution';

/** The paths each page asks, with the base path the page code names. */
export const PATHS = Object.freeze({
    account: '/api/edith/distribution/account/info',
    rate: '/app_api/edith/distribution/recommend/distributionrate',
    checks: '/app_api/edith/distribution/commoncheck/byuser',
    pending: '/api/edith/distribution/recruit/query_pending_seller_count',
    permissions: '/app_api/edith/distribution/selection-center/get_role_permission',
    shopPlan: '/app_api/edith/get/shop/plan',
    cooperation: '/app_api/edith/buyer/ark/get/cooperation/data',
    guide: '/api/edith/guide/open/sample/query_goods_list',
    goods: '/app_api/edith/distribution/query_goods_list',
    featured: '/app_api/edith/distribution/distributor-square/selected-relationship',
    invitations: '/app_api/edith/distribution/invite/invitations/v2/query/new_invitation_num',
    buyers: '/app_api/edith/distribution/distributor-square/live/buyers',
    tags: '/app_api/edith/distribution/distributor-square/distributors-tags',
    matching: '/app_api/edith/distribution/buyer-square/query/hight-value-matching/v2',
    sampleCount: '/api/edith/distribution/plans/sample_order/count',
    sampleReviewing: '/api/edith/distribution/plan/sample/reviewing/count',
    sampleList: '/api/edith/distribution/plans/sample_order/list',
    updateTime: '/api/edith/distribution/data-report/update-time',
    summary: '/api/edith/distribution/data-report/sellers/summaries/v2',
    byDate: '/api/edith/distribution/data-report/sellers/summaries/by_date',
    anchors: '/api/edith/distribution/data-report/sellers/anchor/data',
    items: '/api/edith/distribution/data-report/sellers/item/data',
    orders: '/api/edith/distribution/data-report/sellers/cps/order/v2',
});

// ── answer helpers ──

/**
 * The verdict an answer carries inside data (result.success, or response.success): a false one is the platform's "no" — PLATFORM_ERROR with its words — and one that is present
 * but not a boolean is a changed answer. Absent is fine: a few answers carry none.
 */
function innerVerdict(data, what) {
    for (const key of ['result', 'response']) {
        const v = data[key];
        if (v === undefined) continue;
        if (!isObject(v) || typeof v.success !== 'boolean') throw changed(`${what}: data.${key} carries no boolean success`);
        if (!v.success) {
            const words = [v.message, v.msg].find((w) => typeof w === 'string' && w.trim());
            throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered ${key}.success false (${words ?? v.code ?? 'no words'})`, { hint: 'The outer answer was ok; nothing was returned for it.', platformStated: true });
        }
    }
}

/** data as an object (never null), with its inner verdict checked. */
function body(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    innerVerdict(data, what);
    return data;
}

const number = (v, field, what) => {
    if (!finite(v)) throw changed(`${what}: "${field}" is not a number (${JSON.stringify(v)}); a missing count is not zero`);
    return v;
};
const count = (v, field, what) => {
    if (!wholeNumber(v) || v < 0) throw changed(`${what}: "${field}" is not a row count (${JSON.stringify(v)})`);
    return v;
};
const list = (v, field, what) => {
    if (!Array.isArray(v)) throw changed(`${what}: "${field}" is ${v === undefined ? 'absent' : 'not a list'}; a missing list is not an empty result`);
    return v;
};
/** A number, or numeric text, as a number; else null. */
const numeric = (v) => {
    if (finite(v)) return v;
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
    return null;
};
const unknownKeys = (obj, known) => Object.keys(obj).filter((k) => !known.includes(k)).sort();
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const snake = (camel) => camel.replace(/([A-Z])/g, '_$1').toLowerCase();
const round2 = (n) => Math.round(n * 100) / 100;

/** The key paths of rows (arrays walked as [], objects to `maxDepth` levels), without any value: what a withheld list is made of. */
export function keyPaths(rows, maxDepth = 3) {
    const seen = new Set();
    const walk = (v, path, depth) => {
        if (Array.isArray(v)) {
            if (v.some(isObject) && depth < maxDepth) v.forEach((x) => walk(x, `${path}[]`, depth));
            else seen.add(`${path}[]`);
            return;
        }
        if (isObject(v) && depth < maxDepth) {
            for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, depth + 1);
            return;
        }
        seen.add(path);
    };
    for (const r of rows) walk(r, '', 0);
    return [...seen].sort();
}

// ════════ the shell every page loads (AppLayout, index module 57301 @1058400) ════════

/** The agreement ids of permission_map and their statuses (page code @1014600: zI Disagree 1 / Agree 2; the page counts the entries with value 2 and wants exactly 2). */
export const AGREEMENT_STATUS = Object.freeze({ 1: 'Disagree', 2: 'Agree' });
/** seller_type (page code zN). */
export const SELLER_TYPES = Object.freeze({ 1001: 'INDIVIDUAL_BUSINESS', 9: 'PERSONAL_SHOP' });

const SELLER_KNOWN = ['target_type', 'seller_level_is_eliminated', 'permission_closed_manually', 'used_plan', 'seller_id', 'logo', 'biz_types', 'permission_map', 'source', 'has_permission', 'seller_type', 'shop_name'];
const SELLER_WITHHELD = ['seller_id', 'shop_name', 'logo'];
const CERT_KNOWN = ['role_status', 'professional_account', 'strong_relation', 'individual_whitelist', 'user_id', 'role_type'];
const CERT_WITHHELD = ['user_id'];

/**
 * GET distribution/account/info: the seller's standing in 买手合作. The page's own rules (page code @1014600) are applied and named: isOpenPermission = seller.has_permission;
 * isSignAgreement = exactly two entries of permission_map have status 2 (Agree); the page shows its content only when both hold, an intro to open the cooperation otherwise.
 * The seller's id, shop name and logo and the user id are withheld by name (so is any field never seen).
 */
export function readAccount(data) {
    const d = body(data, '买手合作账号');
    if (!isObject(d.seller)) throw changed('买手合作账号: the answer has no seller object');
    const s = d.seller;
    if (typeof s.has_permission !== 'boolean') throw changed('买手合作账号: seller.has_permission is not a boolean');
    if (!isObject(s.permission_map)) throw changed('买手合作账号: seller.permission_map is not an object');
    const planSources = d.plan_sources === undefined ? null : list(d.plan_sources, 'plan_sources', '买手合作账号');
    const agreements = Object.entries(s.permission_map).map(([id, status]) => {
        if (!wholeNumber(status)) throw changed(`买手合作账号: permission_map[${id}] is not a status number`);
        return { id, status, name: AGREEMENT_STATUS[status] ?? null };
    });
    const signed = agreements.filter((a) => a.status === 2).length;
    const withheld = [...SELLER_WITHHELD.filter((k) => k in s).map((k) => `seller.${k}`), ...unknownKeys(s, SELLER_KNOWN).map((k) => `seller.${k}`)];
    let certification = null;
    if (d.certification !== undefined) {
        if (!isObject(d.certification)) throw changed('买手合作账号: certification is not an object');
        const c = d.certification;
        certification = pick(c, CERT_KNOWN.filter((k) => !CERT_WITHHELD.includes(k)));
        withheld.push(...CERT_WITHHELD.filter((k) => k in c).map((k) => `certification.${k}`), ...unknownKeys(c, CERT_KNOWN).map((k) => `certification.${k}`));
    }
    withheld.push(...unknownKeys(d, ['plan_sources', 'seller', 'certification', 'result', 'response']));
    return {
        planSources,
        seller: {
            hasPermission: s.has_permission,
            sellerType: s.seller_type ?? null, sellerTypeName: SELLER_TYPES[s.seller_type] ?? null,
            targetType: s.target_type ?? null, source: s.source ?? null, bizTypes: Array.isArray(s.biz_types) ? s.biz_types : null,
            usedPlan: s.used_plan ?? null, permissionClosedManually: s.permission_closed_manually ?? null, sellerLevelIsEliminated: s.seller_level_is_eliminated ?? null,
            agreements,
        },
        certification,
        pageRule: { isOpenPermission: s.has_permission, signedAgreements: signed, isSignAgreement: signed === 2, isOpenAndIsSign: s.has_permission && signed === 2 },
        withheld: [...new Set(withheld)].sort(),
    };
}

/** POST selection-center/get_role_permission: the seller's permission codes (menu / function keys with the platform's description) and how they nest. */
export function readPermissions(data) {
    const d = body(data, '买手合作权限码');
    const codes = list(d.seller_permission_codes, 'seller_permission_codes', '买手合作权限码').map((c, i) => {
        if (!isObject(c) || !nonEmptyText(c.code)) throw changed(`买手合作权限码: entry ${i} has no code`);
        return { code: c.code, description: typeof c.desc === 'string' ? c.desc : null };
    });
    const relations = d.seller_permission_relations === undefined ? null : list(d.seller_permission_relations, 'seller_permission_relations', '买手合作权限码').map((r, i) => {
        if (!isObject(r) || !nonEmptyText(r.code)) throw changed(`买手合作权限码: relation ${i} has no code`);
        return { code: r.code, subCodes: Array.isArray(r.sub_relations) ? r.sub_relations.map((x) => x?.code ?? null) : [] };
    });
    return { count: codes.length, codes, relations };
}

/** The names the shell asks commoncheck/byuser for (page code @1058400), and what the page keeps each as. */
export const COMMON_CHECKS = Object.freeze({
    default_not_need_return: 'grayInfo.defaultNotNeedReturn',
    commission_rate: 'user.isCommRateNewVersion',
    guide_sample_switch: 'user.guideSampleSwitchOne',
    open_sample_switch: 'user.openSampleSwitchTwo',
    similar_buyer: 'grayInfo.isSimilarBuyer',
    k_recruitment: 'grayInfo.isKRecruitment',
    find_buyer_agent_gray: 'grayInfo.isFindBuyerAgent',
    t_brand_activity_spec: 'grayInfo.isBrandActivity',
});
export const checksBody = () => ({ check_names: Object.keys(COMMON_CHECKS) });

/**
 * POST commoncheck/byuser → data.data: one text per asked name, "true" / "false" — the switches the page keeps. A name the platform did not answer is not answered (never false);
 * a text that is neither is a problem; a name that was not asked is listed.
 */
export function readGrayFlags(data) {
    const d = body(data, '买手合作灰度开关');
    if (!isObject(d.data)) throw changed('买手合作灰度开关: data.data is not an object');
    const flags = {};
    const problems = [];
    const notAnswered = [];
    for (const name of Object.keys(COMMON_CHECKS)) {
        const v = d.data[name];
        if (v === undefined || v === null) { notAnswered.push(name); flags[name] = null; continue; }
        if (v === 'true') flags[name] = true;
        else if (v === 'false') flags[name] = false;
        else { flags[name] = null; problems.push(`${name}: ${JSON.stringify(v)} is neither "true" nor "false"`); }
    }
    return { flags, notAnswered, unasked: unknownKeys(d.data, Object.keys(COMMON_CHECKS)), problems };
}

/** POST recommend/distributionrate: the recommended commission rate (a percentage as text) and the sample threshold (settled orders) the page keeps. */
export function readRecommendedRate(data) {
    const d = body(data, '推荐佣金率');
    const text = d.recommended_distribution_rate;
    if (typeof text !== 'string' && !finite(text)) throw changed('推荐佣金率: recommended_distribution_rate is neither text nor a number');
    return { recommendedRate: String(text), recommendedRateNumber: numeric(text), sampleThreshold: number(d.recommend_sample_threshold_num, 'recommend_sample_threshold_num', '推荐佣金率') };
}

/** GET recruit/query_pending_seller_count: how many activities wait for the seller (the header's badge) and which. */
export function readPendingSellers(data) {
    const d = body(data, '待处理招募');
    return { pendingCount: count(d.pending_count, 'pending_count', '待处理招募'), pendingActivityIds: list(d.pending_activity_ids, 'pending_activity_ids', '待处理招募') };
}

// ════════ 商品合作 (create-promotion; index modules 53373 and 71782) ════════

/** data_type of the 分销合作数据 card (module 61186 Vb, labels in LP). */
export const COOPERATION_PERIODS = Object.freeze({ yesterday: 1, '7d': 2, month: 3 });
export const COOPERATION_PERIOD_LABELS = Object.freeze({ 1: '昨日', 2: '近7天', 3: '近1个月' });
/** The indicators of the card with the page's own definitions (module 71782 Overview). */
export const COOPERATION_INDICATORS = Object.freeze({
    gmv: '买手分销的GMV数据',
    order_cnt: '买手分销的订单数量',
    out_order_cnt: '有订单产生的买手数量',
    out_commission: '预计支付的佣金',
    online_item_cnt: '正在推广中的商品的数量',
    imp_pv: '分销中商品，在选品中心曝光给买手看到次数',
    click_pv: '分销中商品，买手查看商品次数',
    contract_pv: '分销中商品，被买手选品次数',
    contract_distributor_cnt: '分销中商品，参与选品的买手数',
});
export const COOPERATION_SCENE = 'ARK_ALLIANCE';
export const COOPERATION_PLAN_TYPES = Object.freeze([1, 2]);

/** The 分销合作数据 request, key order as the page builds it ({dataType, planType, scene}). */
export function cooperationBody(period = 1) {
    if (!Object.values(COOPERATION_PERIODS).includes(period)) throw usageError(`the cooperation period must be one of ${Object.values(COOPERATION_PERIODS).join(', ')} (got ${period})`);
    return { data_type: period, plan_type: [...COOPERATION_PLAN_TYPES], scene: COOPERATION_SCENE };
}

/** live_cooperation_infos: {indicator, indicator_name, indicator_value (numeric text)} per indicator. An indicator the page defines and the answer leaves out is not answered. */
export function readCooperationData(data, { period = 1 } = {}) {
    const d = body(data, '分销合作数据');
    const problems = [];
    const items = list(d.live_cooperation_infos, 'live_cooperation_infos', '分销合作数据').map((x, i) => {
        if (!isObject(x) || !nonEmptyText(x.indicator)) throw changed(`分销合作数据: indicator ${i} has no indicator key`);
        const n = numeric(x.indicator_value);
        if (n === null) problems.push(`${x.indicator}: ${JSON.stringify(x.indicator_value)} is not a number`);
        return { indicator: x.indicator, name: typeof x.indicator_name === 'string' ? x.indicator_name : null, value: x.indicator_value ?? null, number: n, definition: COOPERATION_INDICATORS[x.indicator] ?? null };
    });
    const keys = items.map((i) => i.indicator);
    if (new Set(keys).size !== keys.length) problems.push('an indicator is answered more than once');
    return {
        period, periodLabel: COOPERATION_PERIOD_LABELS[period] ?? null, items,
        notAnswered: Object.keys(COOPERATION_INDICATORS).filter((k) => !keys.includes(k)), unknown: keys.filter((k) => !(k in COOPERATION_INDICATORS)), problems,
    };
}

/** plan status codes of a distribution plan (module 53373 / 58600 F4) and the page's labels (module 61186). */
export const PLAN_STATUS = Object.freeze({ 0: 'NotSet', 1: 'Ready', 2: 'Doing', 3: 'Finished', 4: 'Deleted', 5: 'Paused', 6: 'WillFinished', 11: 'Opening', 12: 'Closing' });
export const PLAN_STATUS_LABELS = Object.freeze({ 0: '未设置', 1: '未开始', 2: '进行中', 3: '已结束', 5: '已关闭', 11: '分销托管开启中', 12: '分销托管关闭中' });
/** The shop plan's host status (module 53373 f): 2 open, 5 closed. */
export const HOST_STATUS = Object.freeze({ 2: 'OPEN', 5: 'CLOSE' });
export const SAMPLE_MODE_NAMES = Object.freeze({ 0: 'ApplyBuySample', 1: 'ApplyFreeSample', 2: 'DiscountBuySample', 3: 'BuyAfterReturn' });

/**
 * POST get/shop/plan → data.plan_info: the shop's common distribution plan. The page treats an answer without plan_info as "not set up" (its set-up prompt): said as hasPlan
 * false. The row has never been seen (the account has no plan): the fields the page code reads are returned, any other by name, the whole row only with --raw.
 */
export function readShopPlan(data, { raw = false } = {}) {
    const d = body(data, '店铺通用计划');
    if (d.plan_info === undefined || d.plan_info === null) return { hasPlan: false, plan: null, note: 'the answer carries no plan_info: the shop has no common distribution plan (the page then offers to set one up)' };
    if (!isObject(d.plan_info)) throw changed('店铺通用计划: plan_info is not an object');
    const p = d.plan_info;
    const sampleInfos = p.sample_infos === undefined ? null : list(p.sample_infos, 'sample_infos', '店铺通用计划').map((s, i) => {
        if (!isObject(s)) throw changed(`店铺通用计划: sample_infos[${i}] is not an object`);
        return { sampleMode: s.sample_mode ?? null, sampleModeName: SAMPLE_MODE_NAMES[s.sample_mode] ?? null, returnMoneySellThreshold: s.return_money_sell_threshold ?? null, fields: Object.keys(s).sort() };
    });
    return {
        hasPlan: true,
        plan: {
            planId: p.plan_id ?? null, status: p.status ?? null, statusName: HOST_STATUS[p.status] ?? PLAN_STATUS[p.status] ?? null, rate: p.rate ?? null, sampleInfos,
            withheld: unknownKeys(p, ['plan_id', 'status', 'rate', 'sample_infos']), ...(raw ? { raw: p } : {}),
        },
        note: 'a plan row has never been seen on the account this was built on: the fields are the ones the page code reads (status 2 = open, 5 = closed)',
    };
}

/** POST guide/open/sample/query_goods_list: the goods the page suggests opening 先买后退 for ({limit, page}); the page keeps only the total. */
export const guideBody = ({ page = 1, limit = 10 } = {}) => ({ limit, page });
export function readSampleGuide(data) {
    const d = body(data, '先买后退建议商品');
    return { total: count(d.total, 'total', '先买后退建议商品'), rows: list(d.plan_infos, 'plan_infos', '先买后退建议商品').length };
}

/** The goods list's tabs (module 53373 g: Promotion 1 推广中, WillPromotion 2 未推广) and page sizes (the page offers 10, 20, 50; default 50). */
export const GOODS_TABS = Object.freeze({ promoted: 1, unpromoted: 2 });
export const GOODS_TAB_LABELS = Object.freeze({ 1: '推广中', 2: '未推广' });
export const GOODS_PAGE_SIZES = Object.freeze([10, 20, 50]);
export const GOODS_PAGE_DEFAULT = 50;
/** promotionStatus options per tab (module 53373 R and w). */
export const GOODS_PROMOTION_STATUS = Object.freeze({
    1: Object.freeze({ ready: 1, doing: 2 }),
    2: Object.freeze({ 'not-set': 0, finished: 3, closed: 5 }),
});

/** One page of the goods list, as the page builds it: page, limit, then the filters that are given (the page drops empty ones; buyable is the boolean), then tab. */
export function goodsQuery({ page = 1, limit = GOODS_PAGE_DEFAULT, tab = 1, keyword, promotionStatus, buyable } = {}) {
    return {
        page, limit,
        ...(keyword !== undefined && keyword !== '' ? { keyword } : {}),
        ...(promotionStatus !== undefined ? { promotion_status: promotionStatus } : {}),
        ...(buyable !== undefined ? { buyable } : {}),
        tab,
    };
}

const ITEM_RETURNED = ['item_id', 'name', 'price_min', 'price_max', 'stock', 'buyable', 'channel_item', 'category_ids', 'carriage_insurance', 'buyer_hot_sale', 'potential_item', 'trending_product'];
const ITEM_KNOWN = [...ITEM_RETURNED, 'image'];
const GOODS_ROW_KNOWN = ['plan_id', 'status', 'seller_id', 'business_code', 'item_info'];

/**
 * GET query_goods_list → { total, plan_infos: [row] }. A row is { plan_id, status, seller_id, business_code, item_info: {item_id, name, price_min, price_max (text, ¥), stock,
 * buyable, …} }. The rows seen are the shop's goods that have no plan yet (status 0, plan_id "" or absent); a row of the promoted tab has never been seen. Returned per row: the
 * fields above except seller_id and the image link; any other field is listed by name; `rawRows` (as sent) are for --raw.
 */
export function readGoodsPage(data) {
    const d = body(data, '商品合作商品列表');
    const total = count(d.total, 'total', '商品合作商品列表');
    const problems = [];
    const withheld = new Set();
    const other = new Set();
    const rawRows = list(d.plan_infos, 'plan_infos', '商品合作商品列表');
    const rows = rawRows.map((r, i) => {
        if (!isObject(r) || !isObject(r.item_info) || !nonEmptyText(r.item_info.item_id)) throw changed(`商品合作商品列表: row ${i} has no item_info.item_id`);
        const it = r.item_info;
        if ('seller_id' in r) withheld.add('seller_id');
        if (it.image !== undefined) withheld.add('item_info.image');
        const extra = [...unknownKeys(r, GOODS_ROW_KNOWN), ...unknownKeys(it, ITEM_KNOWN).map((k) => `item_info.${k}`)];
        extra.forEach((k) => other.add(k));
        const status = r.status ?? null;
        if (status !== null && !wholeNumber(status)) problems.push(`row ${i}: status ${JSON.stringify(status)} is not a status number`);
        return {
            planId: nonEmptyText(r.plan_id) ? r.plan_id : null, status, statusName: PLAN_STATUS[status] ?? null, statusLabel: PLAN_STATUS_LABELS[status] ?? null, businessCode: r.business_code ?? null,
            item: pick(it, ITEM_RETURNED), ...(extra.length ? { otherFields: extra.sort() } : {}),
        };
    });
    if (rows.length > total) problems.push(`the page has ${rows.length} rows for a total of ${total}`);
    return { total, rows, rawRows, withheld: [...withheld].sort(), otherFields: [...other].sort(), problems };
}

/**
 * What the goods filters came to. buyable and promotion_status are on the row and held to it exactly (a row that does not satisfy one means the platform did not apply it: an
 * error); the keyword is the item id or a part of the name — the platform may also match tokens and other fields, so a row that shows neither is unverified, not wrong.
 * `rows` are the parsed rows of readGoodsPage (not raw).
 */
export function goodsFiltersChecked({ rows, filters }) {
    const out = [];
    const wrong = (what, row, detail) => new XhsError('SCHEMA_MISMATCH', `the goods list returned a row that does not satisfy ${what}; the platform did not apply that filter`, { hint: `${detail}. Nothing was returned.` });
    if (filters.buyable !== undefined) {
        const e = filterEntry('buyable', String(filters.buyable), `the row's item_info.buyable is ${filters.buyable}`);
        for (const r of rows) {
            const v = r.item?.buyable;
            if (typeof v !== 'boolean') { unverifiedRow(e, 'field_missing', 'item_info.buyable is absent'); continue; }
            if (v !== filters.buyable) throw wrong(`--buyable ${filters.buyable ? 'yes' : 'no'}`, r, `item_info.buyable of the row is ${v}`);
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    if (filters.promotionStatus !== undefined) {
        const e = filterEntry('promotion-status', String(filters.promotionStatus), `the row's status is ${filters.promotionStatus} (${PLAN_STATUS[filters.promotionStatus] ?? '?'})`);
        for (const r of rows) {
            if (r.status === null || r.status === undefined) { unverifiedRow(e, 'field_missing', 'status is absent'); continue; }
            if (r.status !== filters.promotionStatus) throw wrong(`--promotion-status ${filters.promotionStatus}`, r, `status of the row is ${r.status}`);
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    if (filters.keyword !== undefined && filters.keyword !== '') {
        const needle = filters.keyword.toLowerCase();
        const e = filterEntry('keyword', filters.keyword, 'the row\'s item id equals the text or its name contains it (the platform may also match name tokens, which this tool cannot reproduce)', 'partial');
        for (const r of rows) {
            const id = String(r.item?.item_id ?? '').toLowerCase();
            const name = String(r.item?.name ?? '').toLowerCase();
            if (id === needle || name.includes(needle)) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'neither the item id nor the name shows the text (the platform matches name tokens)');
        }
        out.push(settle(e, rows.length));
    }
    return out;
}

// ════════ 买手广场 (live-broadcast/kol; index @929751) ════════

/** The tag groups the page asks for (@957998). */
export const TAG_TYPES = Object.freeze(['content_category', 'distribution_category', 'user_design_tag', 'content_tag', 'buyer_group_tag', 'selected_blogger_tag']);
export const tagsQuery = () => ({ types: TAG_TYPES.join(',') });
/** The high-value tabs (the page's filter names → tabEnum, @957998). */
export const MATCHING_TABS = Object.freeze({ 2: '你关注TA', 3: 'TA关注你', 4: '精准买手' });
/** The page's sort keys of the buyer list (WR, @917634) that have a numeric field on the row, and that field (distributor_data_info.*). */
export const BUYER_SORTS = Object.freeze({
    fans_count: 'fans_num', live_viewer: 'live_viewer_num', avg_agmv_90d: 'avg_sale_amount_value', k_live_num_90d: 'distribution_live_num',
    active_fans_rate: 'active_fans_rate', note_engage_median: 'note_engage_median', live_day_cnt: 'live_day_cnt', note_read_median_num: 'note_read_median_num',
});
export const BUYER_PAGE_LIMIT = 20;
/** The seed the page keeps per visit (a random 0..9999 it stores as querySeed); fixed here so that one read is repeatable. */
export const BUYER_SEED_DEFAULT = 1;

/** selected-relationship's body: the page sends {scene} only when it has one (the 买手广场 page has none): {}. */
export const featuredBody = () => ({});
/** new_invitation_num's body: the visit time the page keeps in localStorage — which this bundle never writes — else now, in milliseconds. */
export const invitationsBody = (nowMs) => ({ recently_visit_time: nowMs });
/** live/buyers's body, as the page builds it: page_size, nick_name when searching, query_param {page, limit, sort, asc, seed} (undefined keys are not sent). */
export function buyersBody({ page = 1, nick, sort, asc, seed = BUYER_SEED_DEFAULT } = {}) {
    if (sort !== undefined && !Object.hasOwn(BUYER_SORTS, sort)) throw usageError(`--buyer-sort must be one of ${Object.keys(BUYER_SORTS).join(', ')} (got "${sort}")`);
    return {
        page_size: BUYER_PAGE_LIMIT,
        ...(nick ? { nick_name: nick } : {}),
        query_param: { page, limit: BUYER_PAGE_LIMIT, ...(sort !== undefined ? { sort } : {}), ...(asc !== undefined ? { asc } : {}), seed },
    };
}

/**
 * selected-relationship → data.buyer_pack_result: a JSON TEXT holding the featured buyers (packs of buyerBasicInfo / buyerDataInfo / buyerTag / buyerExposureInfo …). Counted:
 * the packs, the placeholders, the key paths; never printed (third-party individuals) — --raw returns the parsed packs. An answer without the field is "no featured buyers" for
 * the page (it empties its list): said as answered: false.
 */
export function readFeatured(data, { raw = false } = {}) {
    const d = body(data, '精选买手');
    const text = d.buyer_pack_result;
    if (text === undefined || text === null || text === '') return { answered: false, packs: 0, placeholders: 0, buyers: 0, fields: [], note: 'the answer carries no buyer_pack_result (the page shows no featured buyers then)' };
    if (typeof text !== 'string') throw changed('精选买手: buyer_pack_result is not text');
    let packs;
    try { packs = JSON.parse(text); } catch { throw changed('精选买手: buyer_pack_result is not JSON'); }
    if (!Array.isArray(packs)) throw changed('精选买手: buyer_pack_result is not a list');
    packs.forEach((p, i) => { if (!isObject(p)) throw changed(`精选买手: pack ${i} is not an object`); });
    const placeholders = packs.filter((p) => p.isPlaceholder === true).length;
    return { answered: true, packs: packs.length, placeholders, buyers: packs.length - placeholders, fields: keyPaths(packs, 3), ...(raw ? { rows: packs } : { withheld: packs.length }) };
}

/** new_invitation_num → data.new_invitation_num. */
export function readInvitations(data) {
    const d = body(data, '新邀约数');
    return { newInvitationNum: count(d.new_invitation_num, 'new_invitation_num', '新邀约数') };
}

/** distributors-tags → data.distributor_tag_map: per group a list of {first_category, second_category: [text]} — the platform's dictionary (nothing personal). */
export function readTags(data, { names = false } = {}) {
    const d = body(data, '买手标签');
    if (!isObject(d.distributor_tag_map)) throw changed('买手标签: distributor_tag_map is not an object');
    const groups = {};
    const present = Object.keys(d.distributor_tag_map);
    const ordered = [...TAG_TYPES.filter((t) => present.includes(t)), ...present.filter((n) => !TAG_TYPES.includes(n)).sort()];
    for (const group of ordered) {
        const entries = d.distributor_tag_map[group];
        const rows = list(entries, group, '买手标签').map((e, i) => {
            if (!isObject(e) || typeof e.first_category !== 'string') throw changed(`买手标签: ${group}[${i}] has no first_category`);
            return { first: e.first_category, second: Array.isArray(e.second_category) ? e.second_category.filter((x) => typeof x === 'string') : [] };
        });
        groups[group] = {
            firstCategories: rows.length, secondCategories: rows.reduce((n, r) => n + r.second.length, 0),
            ...(names ? { categories: rows.map((r) => ({ name: r.first, children: r.second })) } : {}),
        };
    }
    return { groups, notAnswered: TAG_TYPES.filter((t) => !(t in d.distributor_tag_map)) };
}

/** hight-value-matching/v2 → data.new_high_value_data: one {tab_enum, status} per tab (2 你关注TA, 3 TA关注你, 4 精准买手). The meaning of status is not stated by the page. */
export function readHighValueMatching(data) {
    const d = body(data, '高价值匹配');
    const tabs = list(d.new_high_value_data, 'new_high_value_data', '高价值匹配').map((t, i) => {
        if (!isObject(t) || !wholeNumber(t.tab_enum)) throw changed(`高价值匹配: entry ${i} has no tab_enum`);
        return { tabEnum: t.tab_enum, tab: MATCHING_TABS[t.tab_enum] ?? null, status: t.status ?? null };
    }).sort((a, b) => a.tabEnum - b.tabEnum);
    return { tabs };
}

/**
 * live/buyers → { distributor_info_list: [row], total, page_total, seed, req_id }. A row is {distributor_data_info (name, id, red id, avatar, fans, performance …),
 * distributor_extra_info (grade, telephone, willing categories …), invitation_info, activity_info?, is_star, show_data}: a third-party individual. The seed must be the one asked.
 * `rows` are the platform's (for the in-memory checks); the command returns counts and key paths, the rows only with --raw.
 */
export function readBuyersPage(data, { seed } = {}) {
    const d = body(data, '买手广场买手列表');
    const total = count(d.total, 'total', '买手广场买手列表');
    const rows = list(d.distributor_info_list, 'distributor_info_list', '买手广场买手列表');
    rows.forEach((r, i) => {
        const info = isObject(r) ? r.distributor_data_info : null;
        if (!isObject(info) || !nonEmptyText(info.distributor_id)) throw changed(`买手广场买手列表: row ${i} has no distributor_data_info with a distributor_id`);
        if (info.distributor_name !== undefined && typeof info.distributor_name !== 'string') throw changed(`买手广场买手列表: row ${i} distributor_name is not text`);
    });
    if (seed !== undefined && d.seed !== undefined && d.seed !== seed) throw changed(`买手广场买手列表: answered seed ${JSON.stringify(d.seed)} for ${seed}`);
    return {
        total, pageTotal: d.page_total === undefined ? null : count(d.page_total, 'page_total', '买手广场买手列表'), seed: d.seed ?? null, rows,
        fields: keyPaths(rows, 2), stars: rows.filter((r) => r.is_star === true).length, withContact: rows.filter((r) => nonEmptyText(r.distributor_extra_info?.telephone)).length,
        problems: rows.length > total ? [`the page has ${rows.length} rows for a total of ${total}`] : [],
    };
}

/** The ordered-by check shared by the lists: `value(row)` is a number or null; two rows with a value are needed to say anything. */
function orderedEntry(rows, { label, field, dir, value }) {
    const e = filterEntry('sort', label, `${field} is ${dir === 'asc' ? 'non-decreasing' : 'non-increasing'} in the order returned (one page)`);
    let prev = null;
    let known = 0;
    for (const r of rows) {
        const v = value(r);
        if (v === null) { unverifiedRow(e, 'field_missing', `${field} is absent or not a number`); continue; }
        if (prev !== null && (dir === 'asc' ? v < prev : v > prev)) {
            throw new XhsError('SCHEMA_MISMATCH', `the list is not in the ${dir} order of ${field} that was asked; the platform did not apply the sort`, { hint: 'Nothing was returned.' });
        }
        prev = v;
        known += 1;
    }
    e.rows_checked = known >= 2 ? known : 0;
    if (known === 1) e.unverifiable.push({ reason: 'too_few_rows', detail: 'one row has no order to check', rows: 1 });
    return settle(e, rows.length);
}

/** The filters of the buyer list held to the rows (in memory; nothing of a row is returned): the nickname and the order. */
export function buyersFiltersChecked({ rows, nick, sort, asc }) {
    const out = [];
    if (nick) {
        const needle = nick.toLowerCase();
        const e = filterEntry('nick', nick, 'the row\'s distributor_name contains the text, or its red id / distributor id equals it (the platform may match more)', 'partial');
        for (const r of rows) {
            const info = r.distributor_data_info;
            if (String(info.distributor_name ?? '').toLowerCase().includes(needle) || String(info.red_id ?? '').toLowerCase() === needle || String(info.distributor_id ?? '').toLowerCase() === needle) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'neither the name nor the ids show the text (the platform may match another field)');
        }
        out.push(settle(e, rows.length));
    }
    if (sort !== undefined) {
        const field = BUYER_SORTS[sort];
        const dir = asc === true ? 'asc' : 'desc';
        out.push(orderedEntry(rows, { label: `${sort}:${dir}`, field: `distributor_data_info.${field}`, dir, value: (r) => numeric(r.distributor_data_info[field]) }));
    }
    return out;
}

// ════════ 合作管理 (sample-manage; index @1367831) ════════

/** The four sample modes (the page's tabs, in its order; sampleMode of the requests: module 72141 LH). */
export const SAMPLE_MODES = Object.freeze({
    free: Object.freeze({ code: 1, page: 'freeApply', label: '免费样品' }),
    'after-buy': Object.freeze({ code: 3, page: 'applyFreeSampleAfterBuy', label: '先买后退' }),
    discount: Object.freeze({ code: 2, page: 'discountBuy', label: '优惠买样' }),
    apply: Object.freeze({ code: 0, page: 'applyBuy', label: '申请购买样品' }),
});
/** The status tabs (ZF) and the count each shows (the page's p keys → the answer's *_count). 先买后退 has no status tabs. */
export const SAMPLE_STATUSES = Object.freeze({
    reviewing: Object.freeze({ code: 1, label: '待审核', count: 'reviewing_count' }),
    delivering: Object.freeze({ code: 3, label: '待发货', count: 'delivering_count' }),
    fulfilling: Object.freeze({ code: 4, label: '待履约', count: 'fulfilling_count' }),
    returning: Object.freeze({ code: 10, label: '待还样', count: 'wait_return_count' }),
    finished: Object.freeze({ code: 5, label: '已完成', count: 'finish_count' }),
    cancelled: Object.freeze({ code: 6, label: '已取消', count: 'cancel_count' }),
    violated: Object.freeze({ code: 7, label: '未履约', count: 'violate_count' }),
});
/** The statuses a mode shows (free: all seven; 优惠买样 and 申请购买样品: without 待还样; 先买后退: none). */
export const statusesOf = (mode) => (mode === 'after-buy' ? [] : mode === 'free' ? Object.keys(SAMPLE_STATUSES) : Object.keys(SAMPLE_STATUSES).filter((s) => s !== 'returning'));
export const SAMPLE_PAGE_LIMIT = 20;
/** The 带货等级 choices of the page's filter (r). */
export const BUYER_GRADES = Object.freeze({ 0: '不限', 1: 'V1买手', 2: 'V2买手', 3: 'V3买手' });

/** sample_order/count's query. */
export const sampleCountQuery = (mode = 'free') => ({ sample_mode: SAMPLE_MODES[mode].code });
/**
 * sample_order/list's query, in the page's order: the table's filters (order_id, target_id, grade — 0 when none, as the page's first load), show_query_status (not for 先买后退),
 * sample_mode, then page and limit.
 */
export function sampleListQuery({ mode = 'free', status = 'reviewing', orderId = '', targetId = '', grade = 0, page = 1, limit = SAMPLE_PAGE_LIMIT } = {}) {
    if (!Object.hasOwn(SAMPLE_MODES, mode)) throw usageError(`--mode must be one of ${Object.keys(SAMPLE_MODES).join(', ')} (got "${mode}")`);
    if (!Object.hasOwn(BUYER_GRADES, grade)) throw usageError(`--grade must be one of ${Object.keys(BUYER_GRADES).join(', ')} (got "${grade}")`);
    if (mode !== 'after-buy' && !statusesOf(mode).includes(status)) throw usageError(`--status ${status} is not a tab of 合作管理 / ${SAMPLE_MODES[mode].label}: ${statusesOf(mode).join(', ')}`);
    return {
        order_id: orderId, target_id: targetId, grade,
        ...(mode === 'after-buy' ? {} : { show_query_status: SAMPLE_STATUSES[status].code }),
        sample_mode: SAMPLE_MODES[mode].code, page, limit,
    };
}

/**
 * sample_order/count → the seven counts the page keeps (reviewing, delivering, fulfilling, finish, violate, cancel, wait_return) for ONE mode. The page keeps all seven whatever the
 * mode and shows the badges of the statuses its tabs have (statusesOf): those must be answered, as counts; another one is read when it is there and is "not answered" otherwise
 * (null, never 0) — only the free-sample mode was read live, so the other modes' answers are not assumed to carry all seven.
 */
export function readSampleCounts(data, { mode = 'free' } = {}) {
    const d = body(data, '样品订单计数');
    const shown = statusesOf(mode);
    const counts = {};
    const notAnswered = [];
    for (const [s, def] of Object.entries(SAMPLE_STATUSES)) {
        const v = d[def.count];
        if (v === undefined || v === null) {
            if (shown.includes(s)) throw changed(`样品订单计数: "${def.count}" is ${v === null ? 'null' : 'absent'}; the ${SAMPLE_MODES[mode]?.label ?? mode} page shows it, and a missing count is not zero`);
            counts[s] = null;
            notAnswered.push(s);
        } else counts[s] = count(v, def.count, '样品订单计数');
    }
    return { mode, counts, notAnswered, unknown: unknownKeys(d, [...Object.values(SAMPLE_STATUSES).map((s) => s.count), 'result', 'response']) };
}

/** reviewing/count → data.reviewing: [申请购买样品, 免费样品, 优惠买样] (page code @1367831: t[0] applyBuy, t[1] freeApply, t[2] discountBuy). */
export function readReviewingCounts(data) {
    const d = body(data, '待审核样品数');
    const r = list(d.reviewing, 'reviewing', '待审核样品数');
    if (r.length !== 3 || r.some((n) => !wholeNumber(n) || n < 0)) throw changed(`待审核样品数: reviewing is not three counts (${JSON.stringify(r)})`);
    return { apply: r[0], free: r[1], discount: r[2] };
}

/**
 * sample_order/list → { total_count, sampe_orders: [row] } (the platform's spelling). The list is omitted when the total is 0; a total above 0 without the list is a changed
 * answer. No row has ever been seen: `rows` are the platform's, the command returns the total and the key paths and the rows only with --raw.
 */
export function readSampleList(data) {
    const d = body(data, '样品订单列表');
    const total = count(d.total_count, 'total_count', '样品订单列表');
    let rows = [];
    if (d.sampe_orders === undefined || d.sampe_orders === null) {
        if (total > 0) throw changed(`样品订单列表: total_count is ${total} but the answer has no sampe_orders; a missing list is not an empty result`);
    } else {
        rows = list(d.sampe_orders, 'sampe_orders', '样品订单列表');
        rows.forEach((r, i) => { if (!isObject(r)) throw changed(`样品订单列表: row ${i} is not an object`); });
    }
    return { total, rows, listOmitted: d.sampe_orders === undefined, fields: keyPaths(rows, 2), problems: rows.length > total ? [`the page has ${rows.length} rows for a total of ${total}`] : [] };
}

/**
 * The relations of the page's own numbers, held to what was read. (a) The status tab's badge is the list's total — the page fills the badge from the count and the table from the
 * list, for the same mode and status; checked only for an unfiltered list. (b) The 待审核 badge of a mode (the count answer's reviewing_count) is that mode's entry of the
 * reviewing/count answer (the badge on the mode's tab): assumed from the page's layout — the account has only ever answered zeros — so a difference is reported as a difference.
 */
export function sampleChecks({ mode, status, counts, reviewing, listTotal, unfiltered }) {
    const checks = {};
    const problems = [];
    const key = { free: 'free', discount: 'discount', apply: 'apply' }[mode];
    if (counts && reviewing && key !== undefined && counts.counts.reviewing !== null) {
        const agree = counts.counts.reviewing === reviewing[key];
        checks.reviewingBadge = { statusCount: counts.counts.reviewing, reviewingCount: reviewing[key], agree, basis: 'assumed from the page: the same number shown on two badges (only zeros have been answered)' };
        if (!agree) problems.push(`the 待审核 count of ${SAMPLE_MODES[mode].label} (${counts.counts.reviewing}) is not the page's reviewing badge (${reviewing[key]})`);
    }
    if (counts && Number.isInteger(listTotal) && unfiltered && mode !== 'after-buy' && status in counts.counts && counts.counts[status] !== null) {
        const agree = counts.counts[status] === listTotal;
        checks.listTotalVsStatusCount = { status, statusCount: counts.counts[status], listTotal, agree };
        if (!agree) problems.push(`the list's total (${listTotal}) is not the status count the page shows for ${SAMPLE_STATUSES[status].label} (${counts.counts[status]})`);
    }
    return { checks, problems };
}

// ════════ 买手数据 (dataView; index @1139167, DataBoard @1202104) ════════

/** update-time's keys (U4): the dates the boards have data for. */
export const UPDATE_KEYS = Object.freeze({ promote: 'PROMOTE_BOARD', convert: 'CONVERT_BOARD', order: 'ORDER_BOARD' });
export const updateTimeQuery = (key = UPDATE_KEYS.promote) => ({ key });
/** update-time → data.update_time_map[key]: a YYYY-MM-DD day (Beijing): the last day the board has. */
export function readUpdateTime(data, key = UPDATE_KEYS.promote) {
    const d = body(data, '买手数据更新日期');
    if (!isObject(d.update_time_map)) throw changed('买手数据更新日期: update_time_map is not an object');
    const day = d.update_time_map[key];
    if (typeof day !== 'string' || !isCalendarDate(day)) throw changed(`买手数据更新日期: ${key} is ${JSON.stringify(day)}, not a YYYY-MM-DD day`);
    return { key, day };
}

/** The periods of the page's date switch (U6: 1 近1天, 2 近7天, 3 近30天, 4 自定义). */
export const DATA_PERIODS = Object.freeze({ '1d': 1, '7d': 2, '30d': 3, custom: 4 });
export const DATA_PERIOD_LABELS = Object.freeze({ 1: '近1天', 2: '近7天', 3: '近30天', 4: '自定义' });
const PERIOD_BACK = Object.freeze({ 1: 0, 2: 6, 3: 29 });

/**
 * The window of a read as the page computes it from the board's day d (update-time): 近1天 [d, d], 近7天 [d-6, d], 近30天 [d-29, d]; 自定义 is the two days given — the page's
 * picker allows the days up to d and after one year ago (today minus a year, exclusive), and a span of at most 31 days (the two days differ by at most 30). The trend asks the 30
 * days ending on the window's end, unless the window is custom (then the window itself).
 */
export function dataWindow({ period = '1d', from, to, dataDay, today } = {}) {
    if (!Object.hasOwn(DATA_PERIODS, period)) throw usageError(`--period must be one of ${Object.keys(DATA_PERIODS).join(', ')} (got "${period}")`);
    if (!isCalendarDate(dataDay)) throw changed(`the board's day ${JSON.stringify(dataDay)} is not a YYYY-MM-DD day`);
    const code = DATA_PERIODS[period];
    if (code !== 4) {
        if (from !== undefined || to !== undefined) throw usageError('--from and --to belong to --period custom');
        return { period, code, label: DATA_PERIOD_LABELS[code], startDate: addDays(dataDay, -PERIOD_BACK[code]), endDate: dataDay, days: PERIOD_BACK[code] + 1, trendStart: addDays(dataDay, -29), trendEnd: dataDay };
    }
    if (!from || !to) throw usageError('--period custom needs --from and --to (YYYY-MM-DD)');
    for (const [name, v] of [['from', from], ['to', to]]) if (!isCalendarDate(v)) throw usageError(`--${name} must be a real calendar day YYYY-MM-DD (got "${v}")`);
    if (to < from) throw usageError('--to is before --from');
    if (to > dataDay) throw usageError(`--to ${to} is after the board's last day ${dataDay} (the page's picker disables later days)`);
    if (today && from <= addMonths(today, -12)) throw usageError(`--from ${from} is not after one year ago (${addMonths(today, -12)}); the page's picker disables it`);
    const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
    if (span > 30) throw usageError('the window is at most 31 days (the page refuses a longer one: 开始和结束最大时间间隔不超过31天)');
    return { period, code, label: DATA_PERIOD_LABELS[4], startDate: from, endDate: to, days: span + 1, trendStart: from, trendEnd: to };
}

export const windowQuery = (w) => ({ start_date: w.startDate, end_date: w.endDate });
export const trendQuery = (w) => ({ start_date: w.trendStart, end_date: w.trendEnd });

/** The overview cards (U2: key → the page's label, definition, and whether it is an amount). Keys the answer carries beyond these are returned unlabelled. */
export const OVERVIEW_CARDS = Object.freeze({
    live_anchor_cnt: { label: '直播合作买手', kind: 'count', definition: null },
    sell_anchor_uv: { label: '出单买手', kind: 'count', definition: '若选中时间周期买手没有直播，但是有订单出现。有三种可能：1 通过买手直播回放购买 2 通过买手清单&好物购买 3 买手直播后的持续归因（用户在直播间点了商品没买，但是在24小时内下单 & 24小时加购7天内下单）' },
    deal_pkg_cnt: { label: '支付订单数', kind: 'count', definition: null },
    deal_pkg_uv: { label: '支付买家数', kind: 'count', definition: null },
    deal_sku_cnt: { label: '支付商品件数', kind: 'count', definition: null },
    seller_real_income_amount: { label: '商家实收金额', kind: 'amount', definition: '实收金额 = 用户实付金额 + 平台优惠' },
    user_real_pay_amount: { label: '用户实付金额', kind: 'amount', definition: '用户实际支付的钱款，包含运费，不包含商家优惠和平台优惠' },
    return_total_amount: { label: '退款金额', kind: 'amount', definition: '退款金额的统计日期为订单的下单支付日期，与千帆的退款分析统计时间周期不一致' },
    carrying_total_amount: { label: '有效销售金额', kind: 'amount', definition: '有效销售金额 = 用户实付金额 + 平台优惠 - 运费 - 税金。该指标是用来给买手计佣的基数。注：在2.24日以前，有效销售金额不包含【平台优惠】。' },
    seller_commission_amount: { label: '预估支出佣金', kind: 'amount', definition: '支出佣金 = 有效销售金额 × 佣金率。商家的支出佣金 × 80% = 买手收入佣金（其中20%的部分是平台收取的平台技术费）。' },
});
/** Keys the answers carry that the page shows no card for (its own zero fallback lists them). */
export const OVERVIEW_EXTRA = Object.freeze({ add_cart_cnt: { kind: 'count' }, sale_return_total_amount: { kind: 'amount' } });
const ADDITIVE = Object.freeze(['deal_pkg_cnt', 'deal_sku_cnt', 'seller_real_income_amount', 'user_real_pay_amount', 'carrying_total_amount', 'seller_commission_amount', 'return_total_amount', 'sale_return_total_amount', 'add_cart_cnt']);

const metricOf = (key, value) => {
    const def = OVERVIEW_CARDS[key] ?? null;
    return { key, label: def?.label ?? null, kind: def?.kind ?? OVERVIEW_EXTRA[key]?.kind ?? null, value, definition: def?.definition ?? null };
};

/**
 * summaries/v2 → data.overview: the metrics of the window. data: null is the platform's "no data for this window" (the page then draws zeros): answered false, never 0.
 * Every value must be a number.
 */
export function readOverview(data) {
    if (data === null || data === undefined) return { answered: false, metrics: [], values: null, note: 'the platform answered no data for the window (the page then shows zeros: they are not measured zeros)' };
    const d = body(data, '买手数据总览');
    if (!isObject(d.overview)) throw changed('买手数据总览: data.overview is not an object');
    const known = [...Object.keys(OVERVIEW_CARDS), ...Object.keys(OVERVIEW_EXTRA)];
    const keys = Object.keys(d.overview);
    // the platform's key order is not stable: the page's card order first, any other key after, by name
    const metrics = [...known.filter((k) => keys.includes(k)), ...keys.filter((k) => !known.includes(k)).sort()].map((k) => {
        const v = d.overview[k];
        if (!finite(v)) throw changed(`买手数据总览: ${k} is not a number (${JSON.stringify(v)})`);
        return metricOf(k, v);
    });
    return { answered: true, metrics, values: Object.fromEntries(metrics.map((m) => [m.key, m.value])), notAnswered: Object.keys(OVERVIEW_CARDS).filter((k) => !(k in d.overview)) };
}

/**
 * summaries/by_date → data.by_date: one row per day (date + the metrics; a seller_id some rows carry is dropped), ascending, inside the days asked. The platform fills the days
 * with no data with zeros — also the days before the account had any — so a zero here is not a measured zero for such a day.
 */
export function readTrend(data, window) {
    if (data === null || data === undefined) return { answered: false, days: [], problems: [], note: 'the platform answered no data for the window' };
    const d = body(data, '买手数据趋势');
    const problems = [];
    const days = list(d.by_date, 'by_date', '买手数据趋势').map((r, i) => {
        if (!isObject(r) || typeof r.date !== 'string' || !isCalendarDate(r.date)) throw changed(`买手数据趋势: row ${i} has no date`);
        const values = {};
        for (const k of Object.keys(r).sort()) {
            if (k === 'date' || k === 'seller_id') continue;
            if (!finite(r[k])) throw changed(`买手数据趋势: ${r.date} ${k} is not a number (${JSON.stringify(r[k])})`);
            values[k] = r[k];
        }
        return { date: r.date, values };
    });
    const dates = days.map((x) => x.date);
    if (!dates.every((x, i) => i === 0 || x > dates[i - 1])) problems.push('the days are not in ascending order (or one repeats)');
    if (window && dates.length) {
        if (dates[0] < window.trendStart || dates.at(-1) > window.trendEnd) problems.push(`days outside ${window.trendStart}..${window.trendEnd}`);
        const asked = Math.round((Date.parse(`${window.trendEnd}T00:00:00Z`) - Date.parse(`${window.trendStart}T00:00:00Z`)) / 86400000) + 1;
        if (dates.length !== asked) problems.push(`the trend has ${dates.length} days for the ${asked} asked`);
    }
    return { answered: true, days, problems };
}

/** The sort keys of the tables (the page's column keys, camelCase as sent). */
export const ANCHOR_SORTS = Object.freeze([
    'sellAnchorLiveCnt', 'liveItemImpressionNum', 'liveItemViewNum', 'addCartCnt', 'dealPkgUv', 'dealSkuCnt', 'dealPkgCnt', 'sellerRealIncomeAmount', 'carryingTotalAmount', 'sellerRate', 'sellerCommissionAmount',
]);
export const ITEM_SORTS = Object.freeze([
    'liveCnt', 'liveItemImpressionNum', 'liveItemViewNum', 'addCartCnt', 'dealPkgUv', 'dealPkgCnt', 'sellerRealIncomeAmount', 'carryingTotalAmount', 'sellerCommissionAmount',
]);
export const ORDER_SORTS = Object.freeze(['payTime', 'sellerRealIncomeAmount', 'userRealPayAmount', 'returnTotalAmount', 'carryingTotalAmount', 'sellerRate', 'sellerCommissionAmount']);
export const DATA_PAGE_LIMIT = 20;
export const TABLE_SORT_DEFAULT = 'sellerRealIncomeAmount';
export const ORDER_SORT_DEFAULT = 'payTime';

/** The buyer / item table's request, in the page's order (startDate, endDate, query, page, limit, sort, asc, onlyPkgAnchor). */
export function tableQuery({ window, query = '', page = 1, sort = TABLE_SORT_DEFAULT, asc = false, onlyPkgAnchor = true, dimension = 'anchor' }) {
    const allowed = dimension === 'anchor' ? ANCHOR_SORTS : ITEM_SORTS;
    if (!allowed.includes(sort)) throw usageError(`--table-sort must be one of ${allowed.join(', ')} for the ${dimension} table (got "${sort}")`);
    return { start_date: window.startDate, end_date: window.endDate, query, page, limit: DATA_PAGE_LIMIT, sort, asc, only_pkg_anchor: onlyPkgAnchor };
}

/** plan_types: the page's three choices (Kj). */
export const PLAN_TYPES = Object.freeze({ all: [1, 2, 3], 'buyer-cooperation': [3], 'distribution-cooperation': [1, 2] });
/** The order list's request, in the page's order (startDate … needNoteData; planTypes replaced by the list, comma-joined). */
export function ordersQuery({ window, status = '', sourceType = '', planTypes = 'all', skuQuery = '', anchorQuery = '', orderId = '', page = 1, sort = ORDER_SORT_DEFAULT, asc = false }) {
    if (!Object.hasOwn(PLAN_TYPES, planTypes)) throw usageError(`--plan-types must be one of ${Object.keys(PLAN_TYPES).join(', ')} (got "${planTypes}")`);
    if (!ORDER_SORTS.includes(sort)) throw usageError(`--order-sort must be one of ${ORDER_SORTS.join(', ')} (got "${sort}")`);
    return {
        start_date: window.startDate, end_date: window.endDate, order_package_status: status, source_type: sourceType, plan_type: '', plan_types: PLAN_TYPES[planTypes].join(','),
        sku_query: skuQuery, anchor_query: anchorQuery, order_id: orderId, page, limit: DATA_PAGE_LIMIT, sort, asc, need_note_data: true,
    };
}

const TABLE_ROW_REQUIRED = Object.freeze({ anchor: ['anchor_id'], item: [] });

/**
 * anchor/data (the 买手维度) and item/data (the 商品维度) → { detail: [row], total }. A row of the buyer table: anchor_id, anchor_nickname, anchor_avatar, red_id and the
 * numbers (live_cnt, sell_anchor_live_cnt, live_item_*, add_cart_cnt, deal_pkg_cnt, deal_pkg_uv, seller_real_income_amount, carrying_total_amount, seller_commission_amount,
 * seller_rate, …). One buyer row has been seen; the item table's row never: its fields are the page's column keys. `data: null` is "no data".
 */
export function readTablePage(data, { dimension = 'anchor' } = {}) {
    const what = dimension === 'anchor' ? '买手数据买手表' : '买手数据商品表';
    if (data === null || data === undefined) return { answered: false, total: 0, rows: [], fields: [], problems: [] };
    const d = body(data, what);
    const total = count(d.total, 'total', what);
    const rows = list(d.detail, 'detail', what);
    rows.forEach((r, i) => {
        if (!isObject(r)) throw changed(`${what}: row ${i} is not an object`);
        for (const k of TABLE_ROW_REQUIRED[dimension]) if (typeof r[k] !== 'string') throw changed(`${what}: row ${i} has no ${k}`);
    });
    return { answered: true, total, rows, fields: keyPaths(rows, 1), problems: rows.length > total ? [`the page has ${rows.length} rows for a total of ${total}`] : [] };
}

/** cps/order/v2 → { order_detail: [row], total }. One row seen: ids of the package and the SKU line, the amounts, the third-party anchor; withheld without --raw. */
export function readOrdersPage(data) {
    if (data === null || data === undefined) return { answered: false, total: 0, rows: [], fields: [], problems: [] };
    const d = body(data, '买手数据订单明细');
    const total = count(d.total, 'total', '买手数据订单明细');
    const rows = list(d.order_detail, 'order_detail', '买手数据订单明细');
    rows.forEach((r, i) => {
        if (!isObject(r)) throw changed(`买手数据订单明细: row ${i} is not an object`);
        if (!nonEmptyText(r.package_id)) throw changed(`买手数据订单明细: row ${i} has no package_id`);
        for (const k of ['seller_real_income_amount', 'user_real_pay_amount', 'carrying_total_amount', 'seller_commission_amount', 'return_total_amount', 'seller_rate']) {
            if (r[k] !== undefined && !finite(r[k])) throw changed(`买手数据订单明细: row ${i} ${k} is not a number`);
        }
    });
    return { answered: true, total, rows, fields: keyPaths(rows, 1), problems: rows.length > total ? [`the page has ${rows.length} rows for a total of ${total}`] : [] };
}

const near = (a, b, eps = 0.011) => Math.abs(a - b) <= eps;
const sumOf = (rows, key) => round2(rows.reduce((n, r) => n + (finite(r[key]) ? r[key] : 0), 0));

/**
 * The relations of the page's own numbers, held to what was read (only where every number is there):
 *   * the page's definition 预估支出佣金 = 有效销售金额 × 佣金率, on each order row (the row's seller_rate is a fraction);
 *   * the order list read to its end for the whole window with no filter: its sums are the overview's, and its packages are the overview's 支付订单数;
 *   * the trend (read for the window): the overview's additive metrics are the sums of the trend's days inside the window.
 */
export function dataChecks({ overview, orders, ordersComplete, ordersFiltered, trend, window }) {
    const checks = {};
    const problems = [];
    if (orders?.rows?.length) {
        let checked = 0;
        let agree = 0;
        for (const r of orders.rows) {
            if (![r.carrying_total_amount, r.seller_rate, r.seller_commission_amount].every(finite)) continue;
            checked += 1;
            if (near(r.carrying_total_amount * r.seller_rate, r.seller_commission_amount)) agree += 1;
        }
        checks.commissionIsCarryingTimesRate = { checked, agree, rule: '预估支出佣金 = 有效销售金额 × 佣金率 (page definition), per order row' };
        if (checked !== agree) problems.push(`${checked - agree} order row(s) break 预估支出佣金 = 有效销售金额 × 佣金率`);
    }
    if (overview?.answered && orders?.answered && ordersComplete && !ordersFiltered) {
        const rows = [];
        for (const k of ['seller_real_income_amount', 'user_real_pay_amount', 'carrying_total_amount', 'seller_commission_amount', 'return_total_amount']) {
            if (!(k in overview.values)) continue;
            const detail = sumOf(orders.rows, k);
            const agree = near(detail, overview.values[k]);
            rows.push({ metric: k, overview: overview.values[k], orderRows: detail, agree });
            if (!agree) problems.push(`the overview's ${k} (${overview.values[k]}) is not the sum of the order rows (${detail})`);
        }
        checks.ordersAgainstOverview = { rows, rule: 'the order list read to its end for the window, unfiltered: its sums are the overview\'s' };
        if ('deal_pkg_cnt' in overview.values) {
            const packages = new Set(orders.rows.map((r) => r.package_id)).size;
            const agree = packages === overview.values.deal_pkg_cnt;
            checks.packages = { overview: overview.values.deal_pkg_cnt, orderRowPackages: packages, orderRows: orders.rows.length, agree };
            if (!agree) problems.push(`the overview counts ${overview.values.deal_pkg_cnt} paid orders; the order rows hold ${packages} packages`);
        }
    }
    if (overview?.answered && trend?.answered && trend.problems.length === 0 && window) {
        const inside = trend.days.filter((x) => x.date >= window.startDate && x.date <= window.endDate);
        if (inside.length === window.days) {
            const rows = [];
            for (const k of ADDITIVE) {
                if (!(k in overview.values) || !inside.every((x) => finite(x.values[k]))) continue;
                const s = round2(inside.reduce((n, x) => n + x.values[k], 0));
                const agree = near(s, overview.values[k]);
                rows.push({ metric: k, overview: overview.values[k], trendSum: s, agree });
                if (!agree) problems.push(`the overview's ${k} (${overview.values[k]}) is not the sum of the trend's days (${s})`);
            }
            checks.trendAgainstOverview = { days: inside.length, rows, rule: 'additive metrics only: the distinct counts (buyers, anchors) do not add up across days' };
        } else {
            checks.trendAgainstOverview = { days: inside.length, rows: [], note: `the trend holds ${inside.length} of the window's ${window.days} days: not compared` };
        }
    }
    return { checks, problems };
}

/** A row's pay_time as epoch ms (Beijing time text), or null. */
const payTimeMs = (r) => beijingTimeMs(r.pay_time);

/** The filters of the order list held to the rows (rows are not returned): echoed values exactly; texts the platform matches its own way as partial; the order. */
export function ordersFiltersChecked({ rows, filters }) {
    const out = [];
    const wrong = (what, row, field, v) => new XhsError('SCHEMA_MISMATCH', `the order list returned a row that does not satisfy ${what}; the platform did not apply that filter`, { hint: `${field} of the row is ${JSON.stringify(v)}. Nothing was returned.` });
    const echo = (name, asked, field, flag) => {
        if (asked === undefined || asked === '') return;
        const e = filterEntry(name, asked, `the row's ${field} equals the text asked`);
        for (const r of rows) {
            const v = r[field];
            if (typeof v !== 'string' || v === '') { unverifiedRow(e, 'field_missing', `${field} is absent or empty on the row`); continue; }
            if (v !== asked) throw wrong(flag, r, field, v);
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    };
    echo('order-status', filters.status, 'order_package_status', `--order-status ${filters.status}`);
    echo('source-type', filters.sourceType, 'source_type', `--source-type ${filters.sourceType}`);
    echo('order-id', filters.orderId, 'order_id', `--order-id ${filters.orderId}`);
    if (filters.planTypes !== undefined && filters.planTypes !== 'all') {
        // a row shows the plan's name: 买手合作 for [3]; the names of [1, 2] have not been seen, so for those a row can only be shown not to be 买手合作
        const buyer = filters.planTypes === 'buyer-cooperation';
        const e = filterEntry('plan-types', filters.planTypes, buyer ? 'the row\'s plan_type is 买手合作' : 'the row\'s plan_type is not 买手合作 (the names of the distribution plans have not been seen)', buyer ? 'exact' : 'partial');
        for (const r of rows) {
            if (typeof r.plan_type !== 'string' || r.plan_type === '') { unverifiedRow(e, 'field_missing', 'plan_type is absent or empty'); continue; }
            if (buyer && r.plan_type !== '买手合作') throw wrong(`--plan-types ${filters.planTypes}`, r, 'plan_type', r.plan_type);
            if (!buyer && r.plan_type === '买手合作') throw wrong(`--plan-types ${filters.planTypes}`, r, 'plan_type', r.plan_type);
            if (buyer) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'the row is not a 买手合作 plan, but the distribution plans\' names are not known to hold it to');
        }
        out.push(settle(e, rows.length));
    }
    if (filters.skuQuery) {
        const needle = filters.skuQuery.toLowerCase();
        const e = filterEntry('sku-query', filters.skuQuery, 'the row\'s sku_id equals the text or its sku_name contains it (the platform may match more)', 'partial');
        for (const r of rows) {
            if (String(r.sku_id ?? '').toLowerCase() === needle || String(r.sku_name ?? '').toLowerCase().includes(needle)) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'neither the SKU id nor the SKU name shows the text');
        }
        out.push(settle(e, rows.length));
    }
    if (filters.anchorQuery) {
        const needle = filters.anchorQuery.toLowerCase();
        const e = filterEntry('anchor-query', filters.anchorQuery, 'the row\'s anchor_id or red_id equals the text, or its anchor_nickname contains it', 'partial');
        for (const r of rows) {
            if ([r.anchor_id, r.red_id].some((x) => String(x ?? '').toLowerCase() === needle) || String(r.anchor_nickname ?? '').toLowerCase().includes(needle)) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'neither the anchor ids nor the nickname show the text');
        }
        out.push(settle(e, rows.length));
    }
    const dir = filters.asc === true ? 'asc' : 'desc';
    const sort = filters.sort ?? ORDER_SORT_DEFAULT;
    const field = sort === 'payTime' ? 'pay_time' : snake(sort);
    out.push(orderedEntry(rows, { label: `${sort}:${dir}`, field, dir, value: sort === 'payTime' ? payTimeMs : (r) => numeric(r[field]) }));
    return out;
}

/** The buyer / item table's search text, order and the unordered-buyers switch held to the rows (rows are not returned). */
export function tableFiltersChecked({ rows, dimension, query, sort = TABLE_SORT_DEFAULT, asc = false, onlyPkgAnchor }) {
    const out = [];
    if (query) {
        const needle = query.toLowerCase();
        const fields = dimension === 'anchor' ? ['anchor_nickname', 'red_id', 'anchor_id'] : ['item_name', 'item_id', 'spu_name'];
        const e = filterEntry('query', query, `a row's ${fields.join(' / ')} contains the text (the platform may match more)`, 'partial');
        for (const r of rows) {
            if (fields.some((f) => String(r[f] ?? '').toLowerCase().includes(needle))) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', `none of ${fields.join(', ')} shows the text`);
        }
        out.push(settle(e, rows.length));
    }
    const dir = asc === true ? 'asc' : 'desc';
    const field = snake(sort);
    out.push(orderedEntry(rows, { label: `${sort}:${dir}`, field, dir, value: (r) => numeric(r[field]) }));
    if (onlyPkgAnchor === true) {
        const e = filterEntry('only-pkg-anchor', 'true', 'every row has paid orders (deal_pkg_cnt above 0)', 'partial');
        for (const r of rows) {
            if (!finite(r.deal_pkg_cnt)) { unverifiedRow(e, 'field_missing', 'deal_pkg_cnt is absent'); continue; }
            if (r.deal_pkg_cnt > 0) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'the row has no paid order although only buyers with orders were asked for');
        }
        out.push(settle(e, rows.length));
    }
    return out;
}

/**
 * The units and meanings of the numbers, with where each comes from (stated so that no figure is read as more than it is). Each entry names the views it belongs to; a result
 * carries the entries of the views it read (unitsFor).
 */
export const BUYER_UNIT_NOTES = Object.freeze({
    amounts: {
        views: ['data'],
        text: '元 — the page prints ¥ and two decimals on every money column (page code), and the 订单 list agrees: a package of the data report\'s board day matched on 实付 (user_real_pay_amount = actualPaid, 元), 商家实收 (seller_real_income_amount = actualSellerReceiveAmount) and 商家实收 = 实付 + 平台补贴 (redDiscountAmount); one package is the evidence',
    },
    counts: { views: ['shell', 'goods', 'square', 'samples', 'data'], text: 'as named (买手数 / 订单数 / 件数 / 人数); a count the platform omits is not answered, never 0' },
    commissionRate: {
        views: ['shell', 'data'],
        text: 'an order row\'s seller_rate is a fraction (0.15 = 15%) and the buyer table\'s seller_rate is not that (it was 0 where the order row had a rate); the shell\'s recommended rate is a percentage (the page\'s rate inputs refuse above 80)',
    },
    dates: { views: ['data'], text: 'YYYY-MM-DD days in Beijing time; pay_time is a Beijing time text; the board\'s day is update-time\'s (the page notes: updated by 14:00 each day at the latest)' },
    goodsPrice: { views: ['goods'], text: '元 as text ("12.34": the page prints ¥) — not compared with the item list (分)' },
    cooperationData: {
        views: ['goods'],
        text: 'the 分销合作数据 card: numeric text; the page shows gmv and out_commission with two decimals and any value from 1e4 on as w (万) / from 1e8 as 亿, and prints no currency sign — read as 元 by what the figures are, not reconciled with another source',
    },
    sampleThreshold: { views: ['shell'], text: 'settled orders (带货结算单量) the 先买后退 refund waits for (the page\'s own words: "带货结算单量达标，返还样品全款")' },
});
export const unitsFor = (views) => Object.fromEntries(Object.entries(BUYER_UNIT_NOTES).filter(([, u]) => u.views.some((v) => views.includes(v))).map(([k, u]) => [k, u.text]));
