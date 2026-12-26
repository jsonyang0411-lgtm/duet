// 商品机会 (item-opportunity), read only: /app-item/opportunity/center (the menu entry Opportunity_Center) and its sub-page 我的商机 (/app-item/opportunity/mine), the frontend `itemark` (XYS).
// Pure: the requests the pages send (captured 2026-10-13, page code of itemark chunks 4152 / 343 / index) and a strict reading of each answer. What the platform does that a caller must
// know (read live with the guarded `xhs probe`, docs/VALIDATION.md):
//
//   * the keys' case differs per call: the launcher's client converts camelCase to snake_case (and back) for `transform: true` calls and leaves `transform: false` calls alone — so
//     itemopportunity/list, registered/listv2 and seller_overview are snake_case on the wire (request AND answer), and hottrendlist, hotitemlist, category, newhitgray, checkrelativeitem,
//     activity_basic_config and cascader_find_category are camelCase;
//   * seller_overview answers {data: {data: {...}}} (one `data` more than the others); every figure of it is a count, a ratio or a flow, all 0 on an account with no registration;
//   * hottrendlist: `isRecommend: true` is the page's 为你推荐 (the shop's own); WITHOUT it the platform answers for the shop's 主营类目 — an account whose main category yields nothing
//     gets total 0 — or for the category given. The rank values the page hides from an account (newhitgray.visibleRankOrder) are still answered. Rows of a market-wide rank
//     (no isRecommend, a category) are in descending demandHot for HOT_SCORE and HOT_SEARCH; the recommended list and the DEMAND rank (供需缺口) carry no field that shows their order;
//   * hotitemlist: an unknown sortType is answered ok with a default order (not an error), so only the page's four values are sent; a category with too few levels answers total 0;
//   * itemopportunity/list: source 5 is the page's 为你推荐 (its order is the platform's own), source 1 the market list sorted by the field asked (verified: community_hot_score
//     descending), source 3 with has_favorite the 我的收藏 tab; type 2 / 4 / 5 are 潜力商品 / 热门款式 / 机会类目; total is capped at 10000;
//   * a row's opportunityType is JSON text of a list of names (`["HOT_TREND_SECOND_CATE"]`), the supplyAndDemandGap one of SUPER_SCARCE / SCARCE / SATURATION.
//
// Never sent: favourite / unfavourite, relating items (batch_relate), reward claims (activity_reward_item), registration and anything that publishes a note. Never returned by default:
// the reference notes and items of a trend (redHotNote*, redHotItem*: other shops' content), a hot item's title, ids, link and picture, the brand and picture of a listed
// opportunity (third parties'); --raw returns the rows as sent and marks the result sensitive.

import { XhsError } from '../errors.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isText = (v) => typeof v === 'string' && v.length > 0;

export const OPPORTUNITY_APP = 'itemark';
export const PATHS = Object.freeze({
    overview: '/api/edith/itemopportunity/seller_overview',
    hitgray: '/api/edith/itemopportunity/hitgray',
    newHitgray: '/api/edith/itemopportunity/newhitgray',
    relativeItem: '/api/edith/itemopportunity/checkrelativeitem',
    activityConfig: '/api/edith/itemopportunity/activity_basic_config',
    categories: '/api/edith/itemopportunity/category',
    productCategories: '/api/edith/category/cascader_find_category',
    trends: '/api/edith/itemopportunity/hottrendlist',
    hotItems: '/api/edith/itemopportunity/hotitemlist',
    list: '/api/edith/itemopportunity/list',
    registered: '/api/edith/itemopportunity/registered/listv2',
});

// ── the page's enums (itemark chunk 4152: modules 88710, 24472) ──

/**
 * The trend ranks the page offers (热门趋势 tab). `category` is which category tree the rank's filter uses: HOT_SEARCH takes a path of the product category tree and sends its LAST id
 * as categoryId1; the others take a path of the 机会类目 (at most two levels) and send categoryId1 / categoryId2. `orderedBy`: the field a market-wide answer was seen in
 * descending order of (live, 2026-10-13); null where no row field shows the order.
 */
export const TREND_RANKS = Object.freeze({
    'hot-search': Object.freeze({ sortType: 'HOT_SEARCH', label: '热门搜索榜', definition: '指该趋势词近7天的用户搜索热度，热度越高，说明搜索用户越多', tree: 'product', maxDepth: 5, orderedBy: 'demandHot' }),
    demand: Object.freeze({ sortType: 'DEMAND', label: '供需缺口榜', definition: '指该趋势在近期的用户求购热度跟在售库存的缺口，缺口越大，代表该趋势在平台越紧缺', tree: 'opportunity', maxDepth: 2, orderedBy: null }),
    'hot-score': Object.freeze({ sortType: 'HOT_SCORE', label: '热门求购榜', definition: '指该趋势近7天的社区搜索、评论求链接、点击加购的求购用户数', tree: 'opportunity', maxDepth: 2, orderedBy: 'demandHot' }),
});
/** The hot-item sorts the page offers (热门款 tab), with the page's tooltips. */
export const ITEM_SORTS = Object.freeze({
    recommend: Object.freeze({ sortType: 'RECOMMEND', label: '为你推荐', definition: '指该款结合您店铺在售商品相似度、同行热卖、粉丝热搜推荐的结果', orderedBy: null }),
    demand: Object.freeze({ sortType: 'DEMAND', label: '供需缺口', definition: '指该款在近期的用户求购热度跟在售库存的缺口，缺口越大，代表该款在平台越紧缺', orderedBy: null }),
    'hot-score': Object.freeze({ sortType: 'HOT_SCORE', label: '求购热度', definition: '指该款近7天的社区搜索、评论求链接、点击加购的求购用户数', orderedBy: 'demandHot' }),
    'growth-rate': Object.freeze({ sortType: 'GROWTH_RATE', label: '成交增速', definition: '指该款近期的成交增速', orderedBy: null }),
});
export const SUPPLY_GAPS = Object.freeze({ SUPER_SCARCE: '超级紧缺', SCARCE: '紧缺', SATURATION: '机会' });
export const TREND_PAGE_SIZES = Object.freeze([10, 20, 30, 40, 50]);
export const TREND_PAGE_DEFAULT = 10;
export const ITEM_MAX_DEPTH = 5;

/** The 商机列表 of the page's old version: type (机会类目 CAT 5, 潜力商品 HOT 2, 热门款式 KEYWORD 4), the sources and the sorts of its selector. */
export const LIST_TYPES = Object.freeze({
    category: Object.freeze({ code: 5, label: '机会类目', enumValue: 'CAT' }),
    item: Object.freeze({ code: 2, label: '潜力商品', enumValue: 'HOT' }),
    style: Object.freeze({ code: 4, label: '热门款式', enumValue: 'KEYWORD' }),
});
export const LIST_SOURCES = Object.freeze({ recommend: 5, all: 1, favorite: 3 });
export const LIST_SORTS = Object.freeze({
    'hot-score': Object.freeze({ field: 'community_hot_score', label: '社区热度最高', definition: '社区中笔记和搜索热度较高' }),
    'supply-demand': Object.freeze({ field: 'supply_demand_ratio', label: '货源最紧缺', definition: '社区热度/在线商品数' }),
    'growth-rate': Object.freeze({ field: 'gmv_growth_rate', label: '成交增速最快', definition: '社区热度周环比增长最快', typeOnly: 'category' }),
});
/** What the page sends for 为你推荐: the two fields in this order, sortOrder 1 each (the only sortOrder the page ever sends; 1 is descending on every field seen). */
export const RECOMMEND_SORT_FIELDS = Object.freeze(['community_hot_score', 'supply_demand_ratio']);
export const LIST_PAGE_SIZES = Object.freeze([15, 30, 45, 60]);
export const LIST_PAGE_DEFAULT = 15;
/** The only tag the page filters on: 只看 双倍流量 (the key category of the incentive). */
export const DOUBLE_FLOW_TAG = 'KEY_CATEGORY';
export const LIST_TAG_NAMES = Object.freeze({ SUPER_SHORT: '超级紧缺（货源情况）', SHORT: '紧缺（货源情况）', KEY_CATEGORY: '双倍流量', UNAVAILABLE: '商机已过期' });
/** The page's messages for a list `hint` (REC_*), shown above a recommended list. */
export const LIST_HINTS = Object.freeze({
    REC_HIT_DEFAULT: '未找到与您店铺在售商品相关内容，已默认为您推荐社区高热度商机。发布商品并发布商品笔记，最高享',
    REC_WITH_NO_PUB: '店铺暂未发品，无法为您推荐店铺相关机会类目，已默认为您推荐社区高热度商机。发布商品并发布商品笔记，最高享',
});

/** 我的报名 (registered/listv2): the status switch, the incentive states (EXPIRED and UNAVAILABLE are left out of the page's selector), the to-improve tasks. */
export const REGISTERED_STATUSES = Object.freeze({ all: 'ALL', 'to-improve': 'TO_IMPROVE', improved: 'IMPROVED' });
export const INCENTIVE_STATES = Object.freeze({ wait: 'WAIT', success: 'SUCCESS', 'out-of-limit': 'OUT_OF_LIMIT', fail: 'FAIL' });
export const INCENTIVE_LABELS = Object.freeze({ WAIT: '激励申请中', SUCCESS: '激励中', OUT_OF_LIMIT: '激励超额', FAIL: '激励失败', EXPIRED: '激励已过期', UNAVAILABLE: '激励未达标' });
export const IMPROVE_TASKS = Object.freeze({ all: 'ALL', 'item-status': 'ITEM_STATUS', stock: 'STOCK', 'category-match': 'CATEGORY_MATCH', note: 'NOTE', 'good-note': 'GOOD_NOTE' });
export const REGISTERED_PAGE_DEFAULT = 10;

// ── requests ──

function pageNumber(page) {
    if (!Number.isInteger(page) || page < 1) throw new XhsError('USAGE', `page must be a whole number from 1 (got ${page})`, { exitCode: 2 });
    return page;
}
function pageSizeOf(size, allowed, what) {
    if (!allowed.includes(size)) throw new XhsError('USAGE', `${what} page size ${size} is not one the page offers (${allowed.join(', ')})`, { exitCode: 2 });
    return size;
}
function pathOf(path, maxDepth, what) {
    if (!Array.isArray(path) || path.some((id) => !isText(id))) throw new XhsError('USAGE', `${what}: a category path is a list of ids`, { exitCode: 2 });
    if (path.length > maxDepth) throw new XhsError('USAGE', `${what}: a category path has at most ${maxDepth} level(s) (got ${path.length})`, { exitCode: 2 });
    return path;
}

/**
 * The 热门趋势 request, keys in the order the page builds them (undefined ones are not sent). The page never sends 为你推荐 together with a category (choosing a category switches it off
 * and switching it on clears the category), so the pair is refused here rather than sent in a form nobody has seen.
 */
export function trendsBody({ page = 1, size = TREND_PAGE_DEFAULT, rank = 'hot-score', recommend = false, relatedOnly = false, keyword, categoryPath = [] } = {}) {
    const spec = TREND_RANKS[rank];
    if (!spec) throw new XhsError('USAGE', `rank must be one of ${Object.keys(TREND_RANKS).join(', ')} (got "${rank}")`, { exitCode: 2 });
    pathOf(categoryPath, spec.maxDepth, `rank ${rank}`);
    if (recommend && categoryPath.length) throw new XhsError('USAGE', 'the page never sends 为你推荐 together with a category: give one of them', { exitCode: 2 });
    const body = { pageNo: pageNumber(page), pageSize: pageSizeOf(size, TREND_PAGE_SIZES, 'trend'), sortType: spec.sortType };
    if (keyword) body.keywords = keyword;
    if (recommend) body.isRecommend = true;
    body.onlyHasRelativeItem = Boolean(relatedOnly);
    body.categoryType = categoryPath.length;
    if (spec.tree === 'product') {
        if (categoryPath.length) body.categoryId1 = categoryPath.at(-1);
    } else {
        if (categoryPath.length > 0) body.categoryId1 = categoryPath[0];
        if (categoryPath.length > 1) body.categoryId2 = categoryPath[1];
    }
    return body;
}

/** The 热门款 request, in the page's key order: the path's ids as categoryId1..5 and its last as categoryId. */
export function hotItemsBody({ page = 1, size = TREND_PAGE_DEFAULT, sort = 'recommend', relatedOnly = false, keyword, categoryPath = [] } = {}) {
    const spec = ITEM_SORTS[sort];
    if (!spec) throw new XhsError('USAGE', `sort must be one of ${Object.keys(ITEM_SORTS).join(', ')} (got "${sort}")`, { exitCode: 2 });
    pathOf(categoryPath, ITEM_MAX_DEPTH, 'hot items');
    const body = { pageNo: pageNumber(page), pageSize: pageSizeOf(size, TREND_PAGE_SIZES, 'hot item'), sortType: spec.sortType, categoryType: categoryPath.length };
    categoryPath.forEach((id, i) => { body[`categoryId${i + 1}`] = id; });
    if (categoryPath.length) body.categoryId = categoryPath.at(-1);
    if (keyword) body.keywords = keyword;
    body.onlyHasRelativeItem = Boolean(relatedOnly);
    return body;
}

/**
 * The legacy 商机列表 request, snake_case as it goes on the wire (the page's camelCase object is converted by the client). Key order as the page's: source, type, keyword, category_ids,
 * tags / has_favorite, page_size, page_no, sort_orders. `categoryPath`'s last id is what the page sends, as a one-element list.
 */
export function listBody({ page = 1, size = LIST_PAGE_DEFAULT, type = 'category', source = 'recommend', sort = 'hot-score', keyword, categoryPath = [], doubleFlow = false, onlyCanRelate = false } = {}) {
    const t = LIST_TYPES[type];
    if (!t) throw new XhsError('USAGE', `type must be one of ${Object.keys(LIST_TYPES).join(', ')} (got "${type}")`, { exitCode: 2 });
    if (!Object.hasOwn(LIST_SOURCES, source)) throw new XhsError('USAGE', `source must be one of ${Object.keys(LIST_SOURCES).join(', ')} (got "${source}")`, { exitCode: 2 });
    pathOf(categoryPath, ITEM_MAX_DEPTH, 'list');
    let sortOrders;
    if (source === 'recommend') {
        sortOrders = RECOMMEND_SORT_FIELDS.map((field) => ({ field, sort_order: 1 }));
    } else {
        const s = LIST_SORTS[sort];
        if (!s) throw new XhsError('USAGE', `sort must be one of ${Object.keys(LIST_SORTS).join(', ')} (got "${sort}")`, { exitCode: 2 });
        if (s.typeOnly && s.typeOnly !== type) throw new XhsError('USAGE', `sort ${sort} is offered by the page for type ${s.typeOnly} only`, { exitCode: 2 });
        sortOrders = [{ field: s.field, sort_order: 1 }];
    }
    if (source === 'favorite' && doubleFlow) throw new XhsError('USAGE', 'the 我的收藏 tab has no 双倍流量 filter', { exitCode: 2 });
    if (onlyCanRelate && type !== 'category') throw new XhsError('USAGE', 'only-can-relate is the page\'s filter of the 机会类目 tab', { exitCode: 2 });
    if (onlyCanRelate && source === 'favorite') throw new XhsError('USAGE', 'the 我的收藏 tab has no only-can-relate filter', { exitCode: 2 });
    const body = { source: LIST_SOURCES[source], type: t.code };
    if (keyword) body.keyword = keyword;
    if (categoryPath.length) body.category_ids = [categoryPath.at(-1)];
    if (source === 'favorite') body.has_favorite = true;
    else {
        if (doubleFlow) body.tags = [DOUBLE_FLOW_TAG];
        if (onlyCanRelate) body.only_can_relate = true;
    }
    body.page_size = pageSizeOf(size, LIST_PAGE_SIZES, 'list');
    body.page_no = pageNumber(page);
    body.sort_orders = sortOrders;
    return body;
}

/**
 * The 我的报名 request, snake_case. The page's own conditions: the incentive state only with 已达标, the to-improve task and the expire-soon switch only with 待优化.
 */
export function registeredBody({ page = 1, size = REGISTERED_PAGE_DEFAULT, status = 'all', item, opportunity, categoryPath = [], incentive, toImprove, expireSoon = false } = {}) {
    if (!Object.hasOwn(REGISTERED_STATUSES, status)) throw new XhsError('USAGE', `status must be one of ${Object.keys(REGISTERED_STATUSES).join(', ')} (got "${status}")`, { exitCode: 2 });
    pathOf(categoryPath, ITEM_MAX_DEPTH, 'registered');
    if (incentive !== undefined && status !== 'improved') throw new XhsError('USAGE', 'the incentive state is a filter of the 已达标 status', { exitCode: 2 });
    if (incentive !== undefined && !Object.hasOwn(INCENTIVE_STATES, incentive)) throw new XhsError('USAGE', `incentive state must be one of ${Object.keys(INCENTIVE_STATES).join(', ')} (got "${incentive}")`, { exitCode: 2 });
    if ((toImprove !== undefined || expireSoon) && status !== 'to-improve') throw new XhsError('USAGE', 'the to-improve task and the expire-soon switch are filters of the 待优化 status', { exitCode: 2 });
    if (toImprove !== undefined && !Object.hasOwn(IMPROVE_TASKS, toImprove)) throw new XhsError('USAGE', `to-improve task must be one of ${Object.keys(IMPROVE_TASKS).join(', ')} (got "${toImprove}")`, { exitCode: 2 });
    if (size !== REGISTERED_PAGE_DEFAULT) throw new XhsError('USAGE', `the 我的报名 page size is ${REGISTERED_PAGE_DEFAULT} (the page offers no other; others were not tried)`, { exitCode: 2 });
    const body = { search_type: REGISTERED_STATUSES[status] };
    if (item) body.item_name = item;
    if (opportunity) body.opportunity_ids = [opportunity];
    if (categoryPath.length) body.category_ids = [categoryPath.at(-1)];
    if (incentive !== undefined) body.traffic_weighting_state = INCENTIVE_STATES[incentive];
    body.only_expire_soon = Boolean(expireSoon);
    body.page_size = size;
    body.page_no = pageNumber(page);
    if (toImprove !== undefined && IMPROVE_TASKS[toImprove] !== 'ALL') body.to_improve_task_type = IMPROVE_TASKS[toImprove];
    return body;
}

/**
 * The product category tree request (the page's `ZA`, itemark index module 24472): the roots, or the children of a node whose level is `parentLevel` (level + 1, with the parent).
 * Key order as the page's: level, parentCategoryId, categoryBizTypes (1 = the product tree).
 */
export function productCategoryBody({ parentId, parentLevel } = {}) {
    if (parentId === undefined) return { level: 1, categoryBizTypes: [1] };
    if (!isText(parentId) || !Number.isInteger(parentLevel) || parentLevel < 1) throw new XhsError('USAGE', 'a category parent is an id with its level', { exitCode: 2 });
    return { level: parentLevel + 1, parentCategoryId: parentId, categoryBizTypes: [1] };
}

// ── overview ──

/**
 * The seller_overview figures, each with the page's label, the unit and where the unit comes from. All of them are counts, flows or ratios the page prints without any
 * conversion: the money ones are shown with a ¥ and no division (元 by that one source — nothing reconciles them: an account with no registration answers 0).
 */
export const OVERVIEW_FIELDS = Object.freeze([
    { key: 'register_item_count', label: '已报名商品', unit: '商品数', unitSource: '页面 tooltip「已报名商机的商品数」', definition: '已报名商机的商品数', required: true },
    { key: 'to_improve_item_count', label: '待优化商品', unit: '商品数', unitSource: '页面 tooltip「待优化的报名商品数」', definition: '待优化的报名商品数', required: true },
    { key: 'to_improve_note_item_count', label: null, unit: null, unitSource: '页面代码不用这个字段；名字像待优化的笔记商品数，单位未证实', definition: null, required: false },
    { key: 'expire_soon_item_count', label: '即将无法激励的商品', unit: '商品数', unitSource: '页面文案「N 个商品即将无法激励」', definition: null, required: false },
    { key: 'favorite_count', label: '已收藏商机', unit: '商机数', unitSource: '页面 tooltip「已收藏的未过期商机数」', definition: '已收藏的未过期商机数', required: false },
    { key: 'diff_other_item_count', label: '已报名商品较同行商家', unit: '商品数', unitSource: '页面文案「较同行商家」（差值，带符号）', definition: null, required: false },
    { key: 'dgmv_total', label: '商机品180天支付金额', unit: '元', unitSource: '页面：「¥」前缀、不做分到元的换算（只有这一个来源）', definition: '近180天内支付订单的总金额，包括买家实付金额和平台优惠，未剔除成功退款金额。预售阶段，在付清尾款当日，将定金和尾款一同计入支付金额。T+1更新', required: true },
    { key: 'dgmv30d', label: '近30日支付', unit: '元', unitSource: '页面：「¥」前缀、不做换算（只有这一个来源）', definition: null, required: false },
    { key: 'ratio', label: '商机品平均转化', unit: '比率（1 = 100%）', unitSource: '页面：×100 后加 %', definition: '近30天，支付件数/商品浏览量*100%（某些场景下，用户可以不点击进入商品详情页即完成下单，因此该指标可能 > 100%），T+1更新', required: true },
    { key: 'diff_other_ratio', label: '普通品（平均转化）', unit: '比率（1 = 100%）', unitSource: '页面：×100 后加 %', definition: null, required: false },
    { key: 'all_ratio', label: '大盘商机品（平均转化）', unit: '比率（1 = 100%）', unitSource: '页面：×100 后加 %', definition: null, required: false },
    { key: 'rewarded_pv', label: '已获得流量激励', unit: '流量（PV）', unitSource: '页面显示数字、名字 rewardedPv；PV 是名字的读法', definition: '近180天实际投放的流量。如果笔记投放效率高，最多可额外获得10000激励，T+1更新', required: true },
    { key: 'improved_to_get_pv', label: '发布优质笔记最高享流量', unit: '流量（PV）', unitSource: '页面显示「+N」、名字 improvedToGetPv', definition: null, required: false },
    { key: 'to_shop_item_avg_ratio', label: '流量较普通品', unit: '比率（1 = 100%，≥ 10 时页面写 N 倍）', unitSource: '页面：+N% / N 倍', definition: null, required: false },
]);

/**
 * The overview: `data` is the platform's {data: {...}} (seller_overview carries a second `data`). A figure the page prints is required and must be a number; the others may be absent
 * (the page treats `improved_to_get_pv` as optional), and an absent one is null, not 0. Unknown fields are listed by name with their value when it is a number.
 */
export function readOverview(data) {
    if (!isObject(data) || !isObject(data.data)) throw changed('商机概览: the answer has no data.data object');
    const d = data.data;
    const known = new Set(OVERVIEW_FIELDS.map((f) => f.key));
    const cards = OVERVIEW_FIELDS.map((f) => {
        const v = d[f.key];
        if (v === undefined || v === null) {
            if (f.required) throw changed(`商机概览: the answer has no ${f.key}; a missing figure is not zero`);
            return { key: f.key, label: f.label, value: null, unit: f.unit, unitSource: f.unitSource, definition: f.definition, absent: true };
        }
        if (typeof v !== 'number' || !Number.isFinite(v)) throw changed(`商机概览: ${f.key} is not a number (${JSON.stringify(v)})`);
        return { key: f.key, label: f.label, value: v, unit: f.unit, unitSource: f.unitSource, definition: f.definition };
    });
    const extra = Object.keys(d).filter((k) => !known.has(k)).sort();
    return { cards, extraFields: extra.map((k) => ({ key: k, value: typeof d[k] === 'number' ? d[k] : null })) };
}

/** hitgray: the legacy page's gray flag. */
export function readHitGray(data) {
    if (!isObject(data) || typeof data.hit !== 'boolean') throw changed('商机灰度 hitgray: the answer has no boolean hit');
    return { hit: data.hit };
}

/**
 * newhitgray: which version of the page the account gets and which ranks it shows. The page's own derivation (itemark chunk 4152, `eM`, ignoring the version the operator picked in
 * the browser's localStorage): with fullOpenNewOpportunity the new version is on; with `hit` too no trend rank is hidden, without it the trend ranks are the visibleRankOrder.HOT_TREND
 * ones (none → the 热门趋势 tab is off); without fullOpenNewOpportunity the new version needs `hit` and a tab not in disabledOpportunityTypes.
 */
export function readNewGray(data) {
    if (!isObject(data)) throw changed('商机灰度 newhitgray: the answer\'s data is not an object');
    for (const f of ['hit', 'fullOpenNewOpportunity']) if (typeof data[f] !== 'boolean') throw changed(`商机灰度 newhitgray: ${f} is not a boolean`);
    if (!Array.isArray(data.rankOrder) || data.rankOrder.some((x) => !isText(x))) throw changed('商机灰度 newhitgray: rankOrder is not a list of names');
    if (typeof data.defaultRecommendEnabled !== 'boolean') throw changed('商机灰度 newhitgray: defaultRecommendEnabled is not a boolean');
    const visible = data.visibleRankOrder;
    if (visible !== undefined && visible !== null && (!isObject(visible) || (visible.HOT_TREND !== undefined && (!Array.isArray(visible.HOT_TREND) || visible.HOT_TREND.some((x) => !isText(x)))))) {
        throw changed('商机灰度 newhitgray: visibleRankOrder.HOT_TREND is not a list of names');
    }
    const disabled = data.disabledOpportunityTypes;
    if (disabled !== undefined && disabled !== null && (!Array.isArray(disabled) || disabled.some((x) => !isText(x)))) throw changed('商机灰度 newhitgray: disabledOpportunityTypes is not a list of names');
    const trendVisible = visible && Array.isArray(visible.HOT_TREND) ? visible.HOT_TREND : null;
    let version;
    let restrictTo = null;           // the page's visibleHotTrendTabs: only set when the new version is fully open, the shop is not in `hit` and the platform lists ranks
    let disabledTypes = [];
    if (data.fullOpenNewOpportunity) {
        version = 'new';
        if (!data.hit) {
            if (trendVisible && trendVisible.length) restrictTo = trendVisible;
            else disabledTypes = ['hotTrend'];
        }
    } else {
        disabledTypes = Array.isArray(disabled) ? disabled : [];
        version = data.hit && ['hotTrend', 'hotItem'].some((k) => !disabledTypes.includes(k)) ? 'new' : 'old';
    }
    let page;
    if (version === 'new') {
        // the ranks the page's 热门趋势 tab lists: its three, those the platform shows this shop, the platform's own order first (module 77418 `p`)
        const offered = Object.values(TREND_RANKS).map((r) => r.sortType).sort((a, b) => ['HOT_SCORE', 'DEMAND', 'HOT_SEARCH'].indexOf(a) - ['HOT_SCORE', 'DEMAND', 'HOT_SEARCH'].indexOf(b));
        const shown = offered.filter((r) => !restrictTo || restrictTo.includes(r));
        const ranks = [...data.rankOrder.filter((r) => shown.includes(r)), ...shown.filter((r) => !data.rankOrder.includes(r))];
        const trends = !disabledTypes.includes('hotTrend');
        page = {
            version, tabs: { trends, hotItems: !disabledTypes.includes('hotItem') }, trendRanks: trends ? ranks : null, defaultRank: trends && ranks.length ? ranks[0] : null,
            defaultRecommend: data.defaultRecommendEnabled,
            basis: 'the page\'s own derivation from these flags (itemark chunk 4152); the version the operator picked in the browser (localStorage) is not read',
        };
    } else {
        page = { version, tabs: null, trendRanks: null, defaultRank: null, defaultRecommend: null, basis: 'the page\'s own derivation from these flags (itemark chunk 4152); the version the operator picked in the browser (localStorage) is not read' };
    }
    return {
        fullOpenNewOpportunity: data.fullOpenNewOpportunity, hit: data.hit, defaultRecommendEnabled: data.defaultRecommendEnabled, rankOrder: data.rankOrder,
        visibleTrendRanks: trendVisible, disabledOpportunityTypes: Array.isArray(disabled) ? disabled : null, page,
    };
}

/** checkrelativeitem: whether the shop has an item like one of the trends / hot items (decides if the page shows 只看店铺有同款). */
export function readRelativeItem(data) {
    if (!isObject(data)) throw changed('同款检查 checkrelativeitem: the answer\'s data is not an object');
    for (const f of ['hasHotTrendRelativeItem', 'hasHotItemRelativeItem']) if (typeof data[f] !== 'boolean') throw changed(`同款检查 checkrelativeitem: ${f} is not a boolean`);
    return { trends: data.hasHotTrendRelativeItem, hotItems: data.hasHotItemRelativeItem };
}

/**
 * activity_basic_config: the 榜单竞赛 banner and its page's config. Names, windows, the themes and the reward calendar are returned; pictures, links and the long rule / reward
 * texts are not (named in `withheld` with their lengths). periodCountDown's unit is not stated anywhere: it is returned as is.
 */
export function readActivityConfig(data) {
    if (!isObject(data)) throw changed('榜单竞赛 activity_basic_config: the answer\'s data is not an object');
    const a = data.activity;
    if (!isObject(a)) throw changed('榜单竞赛 activity_basic_config: the answer has no activity object');
    for (const f of ['isEntryVisible', 'inProgress']) if (typeof a[f] !== 'boolean') throw changed(`榜单竞赛 activity_basic_config: activity.${f} is not a boolean`);
    if (!Array.isArray(data.themeList)) throw changed('榜单竞赛 activity_basic_config: the answer has no themeList');
    const themes = data.themeList.map((t, i) => {
        if (!isObject(t) || !isText(t.opportunityId) || !isText(t.opportunityName)) throw changed(`榜单竞赛 activity_basic_config: theme ${i} has no opportunityId / opportunityName`);
        return { opportunityId: t.opportunityId, name: t.opportunityName, tabName: t.opportunityTabName ?? null, itemInventory: typeof t.itemInventory === 'number' ? t.itemInventory : null };
    });
    const range = (r, what) => {
        if (r === undefined || r === null) return null;
        if (!isObject(r)) throw changed(`榜单竞赛 activity_basic_config: ${what} is not an object`);
        return { start: r.startTime ?? null, end: r.endTime ?? null };
    };
    const periods = data.rewardPeriodList === undefined || data.rewardPeriodList === null ? null : data.rewardPeriodList;
    if (periods !== null && !Array.isArray(periods)) throw changed('榜单竞赛 activity_basic_config: rewardPeriodList is not a list');
    const withheld = [];
    const len = (name, v) => { if (typeof v === 'string' && v) withheld.push({ field: name, chars: [...v].length }); else if (v !== undefined && v !== null) withheld.push({ field: name, kind: Array.isArray(v) ? `list(${v.length})` : typeof v }); };
    len('activity.themeBackground', a.themeBackground);
    len('activity.bannerImage', a.bannerImage);
    len('activity.noteGuideLink', a.noteGuideLink);
    len('rules', data.rules);
    len('reward', data.reward);
    return {
        theme: data.theme ?? null,
        activity: {
            name: a.activityName ?? null, type: a.activityType ?? null, entryVisible: a.isEntryVisible, inProgress: a.inProgress, window: range(a.activityRange, 'activity.activityRange'),
            periodCountDown: typeof a.periodCountDown === 'number' ? a.periodCountDown : null, inspire: Array.isArray(a.inspire) ? a.inspire.length : null,
        },
        themes,
        reward: {
            shown: typeof data.isShowReward === 'boolean' ? data.isShowReward : null, window: range(data.rewardRange, 'rewardRange'),
            periods: periods === null ? null : periods.map((p) => ({
                name: p?.periodName ?? null, period: p?.rewardPeriod ?? null, start: p?.periodStartTime ?? null, end: p?.periodEndTime ?? null,
                receiveStart: p?.receiveStartTime ?? null, receiveEnd: p?.receiveEndTime ?? null,
            })),
            tiers: Array.isArray(data.reward) ? data.reward.map((r) => ({ key: r?.key ?? null, rank: r?.rank ?? null, title: r?.title ?? null })) : null,
        },
        withheld,
    };
}

// ── categories ──

/** itemopportunity/category: the 机会类目 level-1 list, each with the level-2 ones the answer lists (absent = not stated, not "none"). */
export function readOpportunityCategories(data) {
    if (!isObject(data) || !Array.isArray(data.category)) throw changed('机会类目 category: the answer has no category list; a missing list is not an empty result');
    return data.category.map((c, i) => {
        const one = c?.category1;
        if (!isObject(c) || !isObject(one) || !isText(one.categoryId) || !isText(one.categoryName)) throw changed(`机会类目 ${i} has no category1 {categoryId, categoryName}`);
        let children = null;
        if (c.category2 !== undefined && c.category2 !== null) {
            if (!Array.isArray(c.category2)) throw changed(`机会类目 ${one.categoryId}: category2 is not a list`);
            children = c.category2.map((x, j) => {
                if (!isObject(x) || !isText(x.categoryId) || !isText(x.categoryName)) throw changed(`机会类目 ${one.categoryId}: category2 ${j} has no categoryId / categoryName`);
                return { id: x.categoryId, name: x.categoryName };
            });
        }
        return { id: one.categoryId, name: one.categoryName, level: 1, children };
    });
}

/** cascader_find_category: the children of the node asked (or the roots): each {id, name, level, parentId, isLeaf, categoryType}; the level must be the one asked. */
export function readProductCategories(data, { level }) {
    if (!isObject(data) || !Array.isArray(data.categories)) throw changed('商品类目 cascader_find_category: the answer has no categories list; a missing list is not an empty result');
    return data.categories.map((c, i) => {
        if (!isObject(c) || !isText(c.id) || !isText(c.name)) throw changed(`商品类目 ${i} has no id / name`);
        if (c.level !== level) throw changed(`商品类目 ${c.id}: level ${JSON.stringify(c.level)} for the level ${level} asked`);
        if (typeof c.isLeaf !== 'boolean') throw changed(`商品类目 ${c.id}: isLeaf is not a boolean`);
        return { id: c.id, name: c.name, level: c.level, parentId: typeof c.parentId === 'string' && c.parentId ? c.parentId : null, isLeaf: c.isLeaf, categoryType: c.categoryType ?? null };
    });
}

/**
 * One step of a category path: the id asked must be among the `options` read for that level, else NOT_FOUND (the platform answers an unknown category with an empty list, ok —
 * an empty answer would then read as "no opportunities").
 */
export function pickCategory(options, id, { level, tree }) {
    const hit = options.find((o) => o.id === id);
    if (!hit) {
        throw new XhsError('NOT_FOUND', `the category ${id} is not among the ${options.length} ${tree === 'opportunity' ? '机会类目' : '商品类目'} option(s) of level ${level}; nothing was asked of the list`,
            { hint: 'List the options with: xhs item-opportunity --view categories (add --tree product and --category <parent path> to go deeper).' });
    }
    return hit;
}

// ── rows ──

/** A row's opportunityType: JSON text of a list of names (as the trend and hot-item rows carry it) or a list already. */
export function opportunityTypes(v, what) {
    let list = v;
    if (typeof v === 'string') {
        try { list = JSON.parse(v); } catch { throw changed(`${what}: opportunityType ${JSON.stringify(v)} is not JSON`); }
    }
    if (!Array.isArray(list) || list.some((x) => !isText(x))) throw changed(`${what}: opportunityType is not a list of names (${JSON.stringify(v)})`);
    return list;
}
const ratioOf = (v, what, problems) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) { problems.push(`${what} ${JSON.stringify(v)} is not a number`); return null; }
    return v;
};

const TREND_WITHHELD = Object.freeze(['redHotNoteImage', 'redHotNoteTitle', 'redHotNoteUrl', 'redHotNoteLikeCount', 'redHotItemImage', 'redHotItemTitle', 'redHotItemUrl', 'redHotItemItemId', 'redHotItemSkuId', 'redHotItemSales']);
const TREND_FIELDS = Object.freeze(['opportunityId', 'opportunityName', 'opportunityType', 'supplyAndDemandGap', 'demandHot', 'demandHotRate', 'gmvGrowthRate', 'hasRelativeItem', 'relativeItemCount', 'relativeNoteCount', 'featureType', 'featureName']);

/** The envelope every 新版 list answers: total, pageNo, pageSize (echoed) and the rows. */
function listEnvelope(data, { what, page, size }) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    if (!isCount(data.total)) throw changed(`${what}: total ${JSON.stringify(data.total)} is not a row count`);
    if (!Array.isArray(data.dataList)) throw changed(`${what}: the answer has no dataList; a missing list is not an empty result`);
    if (data.pageNo !== page) throw changed(`${what}: answered page ${JSON.stringify(data.pageNo)} for page ${page}`);
    if (data.pageSize !== size) throw changed(`${what}: answered page size ${JSON.stringify(data.pageSize)} for ${size}`);
    return data.dataList;
}

/**
 * One page of 热门趋势. A row needs its id, its word, its gap tag, demandHot (a number) and hasRelativeItem; growth rate is read when it is there. The notes and items a row shows
 * as references (redHotNote*, redHotItem*) are other shops' content: withheld (named) unless raw.
 */
export function readTrends(data, { page, size, raw = false }) {
    const list = listEnvelope(data, { what: '热门趋势', page, size });
    const problems = [];
    const withheld = new Set();
    const rows = list.map((r, i) => {
        if (!isObject(r) || !isText(r.opportunityId) || !isText(r.opportunityName)) throw changed(`热门趋势 row ${i} has no opportunityId / opportunityName`);
        const id = r.opportunityId;
        if (!Object.hasOwn(SUPPLY_GAPS, r.supplyAndDemandGap)) problems.push(`${id}: supplyAndDemandGap ${JSON.stringify(r.supplyAndDemandGap)} is not one the page knows (${Object.keys(SUPPLY_GAPS).join(' / ')})`);
        if (typeof r.demandHot !== 'number' || !Number.isFinite(r.demandHot) || r.demandHot < 0) throw changed(`热门趋势 ${id}: demandHot ${JSON.stringify(r.demandHot)} is not a number`);
        if (typeof r.hasRelativeItem !== 'boolean') throw changed(`热门趋势 ${id}: hasRelativeItem is not a boolean`);
        const out = {
            opportunityId: id, name: r.opportunityName, types: opportunityTypes(r.opportunityType, `热门趋势 ${id}`),
            supplyAndDemandGap: r.supplyAndDemandGap ?? null, gapLabel: SUPPLY_GAPS[r.supplyAndDemandGap] ?? null,
            demandHot: r.demandHot, demandHotRate: ratioOf(r.demandHotRate, `${id}: demandHotRate`, problems), gmvGrowthRate: ratioOf(r.gmvGrowthRate, `${id}: gmvGrowthRate`, problems),
            hasRelativeItem: r.hasRelativeItem, relativeItemCount: isCount(r.relativeItemCount) ? r.relativeItemCount : null, relativeNoteCount: isCount(r.relativeNoteCount) ? r.relativeNoteCount : null,
            feature: isText(r.featureName) || isText(r.featureType) ? { type: r.featureType ?? null, name: r.featureName ?? null } : null,
        };
        if (r.gmvGrowthRate === undefined || r.gmvGrowthRate === null) problems.push(`${id}: gmvGrowthRate is absent (the page prints its own default there)`);
        for (const k of Object.keys(r)) if (!TREND_FIELDS.includes(k)) withheld.add(k);
        if (raw) out.raw = r;
        return out;
    });
    const unknown = [...withheld].filter((k) => !TREND_WITHHELD.includes(k)).sort();
    return { total: data.total, rows, withheld: raw ? [] : [...withheld].sort(), unknownFields: unknown, problems };
}

const ITEM_FIELDS = Object.freeze(['opportunityId', 'opportunityType', 'supplyAndDemandGap', 'demandHot', 'gmvGrowthRate', 'hasRelativeItem', 'recommendTag', 'demandHotRate']);

/**
 * One page of 热门款. The row's title, the reference item's name / ids / link and picture are another shop's product: withheld unless raw. The keyword filter is judged on opportunityName
 * (live: 10 of 10 rows contain the keyword in it, 3 of 10 in itemName), so `hidden[i]` keeps the withheld title of row i for the command's own check; it is never printed.
 */
export function readHotItems(data, { page, size, raw = false }) {
    const list = listEnvelope(data, { what: '热门款', page, size });
    const problems = [];
    const withheld = new Set();
    const hidden = [];
    const rows = list.map((r, i) => {
        if (!isObject(r) || !isText(r.opportunityId)) throw changed(`热门款 row ${i} has no opportunityId`);
        const id = r.opportunityId;
        if (!isText(r.opportunityName)) throw changed(`热门款 ${id}: opportunityName is not a text`);
        if (!Object.hasOwn(SUPPLY_GAPS, r.supplyAndDemandGap)) problems.push(`${id}: supplyAndDemandGap ${JSON.stringify(r.supplyAndDemandGap)} is not one the page knows (${Object.keys(SUPPLY_GAPS).join(' / ')})`);
        if (typeof r.demandHot !== 'number' || !Number.isFinite(r.demandHot) || r.demandHot < 0) throw changed(`热门款 ${id}: demandHot ${JSON.stringify(r.demandHot)} is not a number`);
        if (typeof r.hasRelativeItem !== 'boolean') throw changed(`热门款 ${id}: hasRelativeItem is not a boolean`);
        const out = {
            opportunityId: id, types: opportunityTypes(r.opportunityType, `热门款 ${id}`), supplyAndDemandGap: r.supplyAndDemandGap ?? null, gapLabel: SUPPLY_GAPS[r.supplyAndDemandGap] ?? null,
            demandHot: r.demandHot, demandHotRate: ratioOf(r.demandHotRate, `${id}: demandHotRate`, problems), gmvGrowthRate: ratioOf(r.gmvGrowthRate, `${id}: gmvGrowthRate`, problems),
            hasRelativeItem: r.hasRelativeItem, recommendTag: typeof r.recommendTag === 'number' ? r.recommendTag : null,
        };
        if (r.gmvGrowthRate === undefined || r.gmvGrowthRate === null) problems.push(`${id}: gmvGrowthRate is absent`);
        for (const k of Object.keys(r)) if (!ITEM_FIELDS.includes(k)) withheld.add(k);
        hidden.push({ name: r.opportunityName, key: [id, r.itemId ?? '', r.skuId ?? ''].join('-') });
        if (raw) out.raw = r;
        return out;
    });
    return { total: data.total, rows, hidden, withheld: raw ? [] : [...withheld].sort(), problems };
}

const LIST_ROW_FIELDS = Object.freeze(['opportunity_id', 'tags', 'is_favorite', 'community_hot_score', 'community_hot_score_growth_rate', 'supply_demand_ratio', 'supply_demand_ratio_growth_rate',
    'gmv_growth_rate', 'recommend_price_min', 'recommend_price_max', 'update_time', 'show_category_name', 'category', 'type', 'suitable_gender', 'suitable_age']);

/**
 * One page of the legacy 商机列表 (snake_case). `type` asked decides what `name` is: for the 机会类目 tab it is the category's own label (a platform dictionary entry, returned), for the
 * others it is a third party's product / style title (withheld, with the brand and the pictures; `hidden[i]` keeps row i's for the command's own filter check, never printed).
 * `is_show` and `hint` are the platform's.
 */
export function readList(data, { type, raw = false }) {
    if (!isObject(data)) throw changed('商机列表: the answer\'s data is not an object');
    if (!isCount(data.total)) throw changed(`商机列表: total ${JSON.stringify(data.total)} is not a row count`);
    if (!Array.isArray(data.item_opportunity_list)) throw changed('商机列表: the answer has no item_opportunity_list; a missing list is not an empty result');
    if (data.is_show !== undefined && typeof data.is_show !== 'boolean') throw changed('商机列表: is_show is not a boolean');
    if (data.hint !== undefined && data.hint !== null && typeof data.hint !== 'string') throw changed('商机列表: hint is not a text');
    const problems = [];
    const withheld = new Set();
    const hidden = [];
    const nameIsLabel = type === 'category';
    const rows = data.item_opportunity_list.map((r, i) => {
        if (!isObject(r) || !isText(r.opportunity_id)) throw changed(`商机列表 row ${i} has no opportunity_id`);
        const id = r.opportunity_id;
        if (!isText(r.name)) throw changed(`商机列表 ${id}: name is not a text`);
        if (typeof r.community_hot_score !== 'number' || !Number.isFinite(r.community_hot_score)) throw changed(`商机列表 ${id}: community_hot_score is not a number`);
        if (!Array.isArray(r.tags) || r.tags.some((t) => typeof t !== 'string')) throw changed(`商机列表 ${id}: tags is not a list of names`);
        if (typeof r.is_favorite !== 'boolean') throw changed(`商机列表 ${id}: is_favorite is not a boolean`);
        if (!Array.isArray(r.type) || r.type.some((t) => !Number.isInteger(t))) throw changed(`商机列表 ${id}: type is not a list of numbers`);
        const num = (k) => ratioOf(r[k], `${id}: ${k}`, problems);
        const cat = isObject(r.category) ? Object.fromEntries(Object.entries(r.category).filter(([, v]) => typeof v === 'string')) : null;
        const out = {
            opportunityId: id, ...(nameIsLabel ? { name: r.name } : {}), types: r.type, tags: r.tags, tagNames: r.tags.map((t) => LIST_TAG_NAMES[t] ?? null), favorite: r.is_favorite,
            communityHotScore: r.community_hot_score, communityHotScoreGrowthRate: num('community_hot_score_growth_rate'), supplyDemandRatio: num('supply_demand_ratio'),
            supplyDemandRatioGrowthRate: num('supply_demand_ratio_growth_rate'), gmvGrowthRate: num('gmv_growth_rate'),
            recommendPrice: { min: num('recommend_price_min'), max: num('recommend_price_max') }, updateTime: typeof r.update_time === 'string' ? r.update_time : null,
            categoryName: typeof r.show_category_name === 'string' ? r.show_category_name : null, category: cat, gender: typeof r.suitable_gender === 'string' ? r.suitable_gender : null,
            age: typeof r.suitable_age === 'string' && r.suitable_age ? r.suitable_age : null,
        };
        for (const k of Object.keys(r)) {
            if (LIST_ROW_FIELDS.includes(k) || (k === 'name' && nameIsLabel)) continue;
            withheld.add(k);
        }
        hidden.push({ name: r.name, brand: typeof r.brand_name === 'string' ? r.brand_name : null });
        if (raw) out.raw = r;
        return out;
    });
    return {
        total: data.total, show: typeof data.is_show === 'boolean' ? data.is_show : null, hint: data.hint ?? null, hintText: data.hint ? (LIST_HINTS[data.hint] ?? null) : null,
        rows, hidden, withheld: raw ? [] : [...withheld].sort(), problems,
    };
}

/** One page of 我的报名: no row of it has been seen (the account has registered nothing), so the rows are named, not read; `rows` (the rows as sent) only with raw, `list` is for paging. */
export function readRegistered(data, { raw = false }) {
    if (!isObject(data)) throw changed('我的报名: the answer\'s data is not an object');
    if (!isCount(data.total)) throw changed(`我的报名: total ${JSON.stringify(data.total)} is not a row count`);
    if (!Array.isArray(data.data_list)) throw changed('我的报名: the answer has no data_list; a missing list is not an empty result');
    const fields = new Set();
    for (const r of data.data_list) if (isObject(r)) for (const k of Object.keys(r)) fields.add(k);
    return { total: data.total, read: data.data_list.length, fieldNames: [...fields].sort(), list: data.data_list, rows: raw ? data.data_list : null };
}

// ── checks on the rows ──

/**
 * Is a column in descending order across the rows read (in the order the platform gave them, pages concatenated)? `null` when there is nothing to see: fewer than two numbers
 * show no order (an empty list or one row is not evidence that a sort was applied).
 */
export function descendingOrder(values) {
    const nums = values.filter((v) => typeof v === 'number');
    if (nums.length < 2) return { checked: nums.length, sorted: null, unverified: nums.length === 0 ? 'no row with a number in that column' : 'one row: no order to see' };
    for (let i = 1; i < nums.length; i += 1) {
        if (nums[i] > nums[i - 1]) return { checked: nums.length, sorted: false, firstBreak: i };
    }
    return { checked: nums.length, sorted: true };
}

/** The whole-number online-item count a row's supply-demand ratio implies: the page's definition is 社区热度 / 在线商品数 (货源最紧缺 tooltip). */
export function impliedOnlineItems(row) {
    const { communityHotScore: score, supplyDemandRatio: ratio } = row;
    if (typeof score !== 'number' || typeof ratio !== 'number' || ratio <= 0) return null;
    const n = score / ratio;
    return Math.abs(n - Math.round(n)) < 1e-6 * Math.max(1, n) && Math.round(n) >= 1 ? Math.round(n) : false;
}
