// 店铺装修 (ark-app-barley, /app-barley/store-decoration): request builders and strict readers for what the page reads. Pure — no browser, no network.
//
// READ ONLY. Not built here, and not in the read guard's registry — every one of these changes the shop or starts work on the platform:
//   POST pc/classification/ai/button {enable}         starts (or stops) the AI generation of the whole shop's classification
//   POST pc/classification/ai/close/generate          ends an AI generation
//   POST pc/classfication/init_draft, commit_draft    creates the draft the editor works on / publishes it (the platform's spelling: classfication)
//   POST pc/classification/modify, classification_info/add | del | move, classification_items/clear   the editor's changes
//   POST seller/series/add | update | append | delete | order, POST seller/topic_goods (create) | copy | enable | disable | priority | swap_order, DELETE seller/topic_goods,
//   PUT seller/custom_category/v2, POST ark/api/v1/long_task/task/submit (transfer_seller_category_data)   the legacy pages' writes
//
// What the page is (ark-app-barley chunk 5538, module 54898, the menu entry 店铺装修): two tabs — 「配置店铺新人券」 and 「设置商品分类」 — and one request of its own on load:
//   POST /edith/api/seller/pc/seller_tab_infos/get (no body) → {store_new_user_coupon_status, product_category_status, result: {success}}      (captured 2026-10-13)
// The coupon tab is two REMOTE components of promotionark (mf_promotionark/coupon): the list (Manage, specific-type NEW_CUSTOMER_FOR_SHOP, channel 48 — what `xhs coupons --tool
// shop_new_customer_coupon` reads) and the create form (Create), which on load reads
//   GET /api/edith/marketing/coupon/templates/renewal_enable → {renewal_enable, success[, conflict_template_name]}
//   GET /api/edith/coupon/newcomer/min_discount              → {min_discount}       (the page divides it by 100 and says 「立减面额需高于 N 元」: 分)
// The category tab (Index → Detail) reads, in the page's order:
//   POST /edith/api/seller/pc/on_shelf_item_info/get {}                                               → {on_shelf_item_cnt}   (the page shows 6 - it: items still needed for the AI generation)
//   POST /edith/api/seller/pc/classification_info/tips {need_series_data_migration_info, need_seller_buyable_info, need_show2c_limit_goods_count_info, edit_status}
//        → {has_classification, ai_status, seller_buyable_info, series_data_migration_info, goods_can_show_info, has_virtual_node}
//   POST /edith/api/seller/pc/classification_infos/get {edit_status, item_page_param: {page_no, page_size}} → {ai_status, classification_infos?, preview_link?}
// with edit_status 1 when product_category_status is "unfinished" (the draft) and 0 otherwise — the page's own rule (its `l` / `c` computed).
//
// AND THE PAGE STARTS WORK ON ITS OWN: when the category tab opens on a shop with no classification (has_classification false), no AI run in progress, ai_generate_type 0 and 6 or more
// buyable items, the Index component sends POST classification/ai/button {enable: true} itself. So this tool never "opens the tab" — it asks the three reads above and reports whether the
// page WOULD start the AI (`pageWouldStartAiOnOpen`, from the page code), which is a reason for an operator not to click the tab.
//
// The legacy routes of the same app (not in this account's menu; GET reads, display only):
//   GET /api/edith/seller/custom_category/v2 → {category_tree, new_version}    GET /api/edith/seller/series/list → data null | [series]
//   GET /edith/api/seller/topic_goods/list {page, limit, status: -1, version: "V2"} → {total, topic_goods_list}
// 商品合集 (series) was upgraded into 商品分类 (the page says so: 「原商品合集下的内容，已作为一级分类迁移至商品分类」), series_data_migration_info says whether that finished.
//
// What the real platform did (probed 2026-10-13): page and HTTP answer the same (md5, signed locally); the lists the platform has nothing for are left out of the answer
// (classification_infos, topic lists are present-and-empty or absent: see the readers), so an absent list is read as empty only where the platform's own flag says there is nothing.
// The account read has no classification, no series, no topic goods: the rows of those lists have never been seen.

import { XhsError, usageError } from '../errors.mjs';

export const DECORATION_APP = 'ark-app-barley';

export const DECORATION_PATHS = Object.freeze({
    tabs: '/edith/api/seller/pc/seller_tab_infos/get',
    onShelf: '/edith/api/seller/pc/on_shelf_item_info/get',
    tips: '/edith/api/seller/pc/classification_info/tips',
    infos: '/edith/api/seller/pc/classification_infos/get',
    renewal: 'edith:/marketing/coupon/templates/renewal_enable',
    minDiscount: 'edith:/coupon/newcomer/min_discount',
    customCategory: 'edith:/seller/custom_category/v2',
    series: 'edith:/seller/series/list',
    topics: '/edith/api/seller/topic_goods/list',
});

/** The page's own status tables (module 54898 `l`): the label of each status value; any other value the page shows as the first label. */
export const TAB_STATUS = Object.freeze({
    coupon: Object.freeze({ unfinished: '未完成', pendingEffect: '待生效', inEffect: '生效中' }),
    category: Object.freeze({ pendingUnlock: '待解锁', unfinished: '未完成', completed: '已完成' }),
});

/** What the page asks of the classification: items a shop needs on shelf before the AI can generate (the page's 6), and the page size it reads the tree with. */
export const AI_MIN_ITEMS = 6;
export const TREE_PAGE_SIZE = 200;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

// ── requests ──

/** The category tab's edit_status: 1 (the draft) while the classification is "unfinished", else 0 — the page's rule. */
export function editStatusOf(categoryStatus) {
    return categoryStatus === 'unfinished' ? 1 : 0;
}

/** The tips request, as the page's first call sends it (all three need_* flags on). */
export function tipsBody(editStatus) {
    if (editStatus !== 0 && editStatus !== 1) throw usageError(`edit_status is 0 or 1 (got ${JSON.stringify(editStatus)})`);
    return { need_series_data_migration_info: true, need_seller_buyable_info: true, need_show2c_limit_goods_count_info: true, edit_status: editStatus };
}

/** The classification tree's request: the first page of 200 items per classification, as the page reads it. */
export function infosBody(editStatus) {
    if (editStatus !== 0 && editStatus !== 1) throw usageError(`edit_status is 0 or 1 (got ${JSON.stringify(editStatus)})`);
    return { edit_status: editStatus, item_page_param: { page_no: 1, page_size: TREE_PAGE_SIZE } };
}

/** The legacy topic goods list's query, as the 装修管理 page asks it for the whole list. */
export const topicsQuery = ({ page = 1, limit = 10 } = {}) => ({ page, limit, status: -1, version: 'V2' });

// ── readers ──

/** The inner verdict of an answer that carries `data.result = {success, message?}`: a false one is the platform saying no behind an ok envelope. */
function resultOk(data, name) {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const r = data.result;
    if (!isObject(r) || typeof r.success !== 'boolean') throw changed(`${name} answer has no data.result verdict (success); the outer ok is not enough for this call`);
    if (r.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `${name} answered ok but its inner result says failure${typeof r.message === 'string' && r.message ? `: ${r.message}` : ''}`, { platformStated: true, responseReceived: true });
    }
}

/**
 * seller_tab_infos/get → the two tab states and what the page does with them. A status the page does not name is kept as sent (the page would show the first label)
 * and listed in `unknown`; the page's default tab and what the coupon tab shows follow its own code (query without a tab: category once the coupon is not "unfinished").
 */
export function readTabs(data) {
    resultOk(data, 'seller_tab_infos/get');
    const out = {};
    const unknown = [];
    for (const [tab, key] of [['coupon', 'store_new_user_coupon_status'], ['category', 'product_category_status']]) {
        const v = data[key];
        if (typeof v !== 'string' || v === '') throw changed(`seller_tab_infos/get answer has no ${key}; a missing status is not "unfinished"`);
        const label = Object.hasOwn(TAB_STATUS[tab], v) ? TAB_STATUS[tab][v] : null;
        if (label === null) unknown.push(`${key} ${JSON.stringify(v)}`);
        out[tab] = { status: v, label, known: label !== null };
    }
    return {
        ...out,
        defaultTab: out.coupon.status !== 'unfinished' ? 'category' : 'coupon',
        couponTabShows: out.coupon.status === 'unfinished' ? 'the create form (新建店铺新人券)' : 'the list (店铺新人券列表)',
        categoryEditStatus: editStatusOf(out.category.status),
        unknown,
    };
}

/** on_shelf_item_info/get → { onShelfItems }. */
export function readOnShelf(data) {
    resultOk(data, 'on_shelf_item_info/get');
    if (!count(data.on_shelf_item_cnt)) throw changed('on_shelf_item_info/get answer has no whole-number on_shelf_item_cnt; a missing count is not 0');
    return { onShelfItems: data.on_shelf_item_cnt };
}

function aiStatus(data, name) {
    const a = data.ai_status;
    if (!isObject(a)) throw changed(`${name} answer has no ai_status object`);
    for (const k of ['ai_button_enabled', 'ai_processing']) {
        if (typeof a[k] !== 'boolean') throw changed(`${name} ai_status has no boolean ${k}`);
    }
    if (!count(a.ai_generate_type)) throw changed(`${name} ai_status has no whole-number ai_generate_type`);
    return { buttonEnabled: a.ai_button_enabled, processing: a.ai_processing, generateType: a.ai_generate_type };
}

/**
 * classification_info/tips → the page's pre-checks. Every block the three need_* flags ask for is required (the page reads a missing one as "no / 0"). `pageWouldStartAiOnOpen`
 * is the page's own condition for sending ai/button {enable: true} when the tab opens: no classification yet, no AI run in progress, ai_generate_type 0, and
 * `AI_MIN_ITEMS` or more buyable items. It is derived from the page code and from this answer; nothing was started to learn it.
 */
export function readTips(data) {
    resultOk(data, 'classification_info/tips');
    if (typeof data.has_classification !== 'boolean') throw changed('classification_info/tips answer has no boolean has_classification; a missing flag is not "no classification"');
    const ai = aiStatus(data, 'classification_info/tips');
    const buyable = data.seller_buyable_info;
    if (!isObject(buyable) || !count(buyable.seller_buyable_item_count)) throw changed('classification_info/tips answer has no seller_buyable_info.seller_buyable_item_count');
    const series = data.series_data_migration_info;
    if (!isObject(series) || typeof series.is_series_data_migration_completed !== 'boolean') throw changed('classification_info/tips answer has no series_data_migration_info.is_series_data_migration_completed');
    const show = data.goods_can_show_info;
    if (!isObject(show) || typeof show.show2c !== 'boolean') throw changed('classification_info/tips answer has no goods_can_show_info.show2c');
    if (show.goods_can_show_limit_count_tips !== undefined && typeof show.goods_can_show_limit_count_tips !== 'string') throw changed('classification_info/tips goods_can_show_info.goods_can_show_limit_count_tips is not a text');
    if (data.has_virtual_node !== undefined && typeof data.has_virtual_node !== 'boolean') throw changed('classification_info/tips has_virtual_node is not a boolean');
    const items = buyable.seller_buyable_item_count;
    return {
        hasClassification: data.has_classification,
        hasVirtualNode: typeof data.has_virtual_node === 'boolean' ? data.has_virtual_node : null,
        ai,
        sellerBuyableItems: items,
        seriesMigrationCompleted: series.is_series_data_migration_completed,
        goodsCanShow: { show2c: show.show2c, tips: typeof show.goods_can_show_limit_count_tips === 'string' ? show.goods_can_show_limit_count_tips : null },
        pageWouldStartAiOnOpen: !data.has_classification && !ai.processing && ai.generateType === 0 && items >= AI_MIN_ITEMS,
    };
}

/**
 * classification_infos/get → the tree as counts. The platform leaves `classification_infos` out when there is none, so a missing list is read as empty only when the tips said
 * `has_classification: false`; with a classification it is a changed answer. The entries have never been seen (the account has none): the page reads `classification_id` and
 * `child_infos` from them, a name and an item list too — they are counted, their field names listed, and returned as sent only with --raw.
 */
export function readInfos(data, { hasClassification }) {
    resultOk(data, 'classification_infos/get');
    const ai = aiStatus(data, 'classification_infos/get');
    const list = data.classification_infos;
    let rows;
    if (list === undefined || list === null) {
        if (hasClassification !== false) throw changed('classification_infos/get answer has no classification_infos while the tips say the shop has a classification; a missing list is not an empty tree');
        rows = [];
    } else if (Array.isArray(list)) {
        rows = list;
    } else {
        throw changed('classification_infos/get "classification_infos" is not a list');
    }
    rows.forEach((r, i) => { if (!isObject(r)) throw changed(`classification_infos/get entry ${i + 1} is not an object`); });
    if (data.preview_link !== undefined && typeof data.preview_link !== 'string') throw changed('classification_infos/get preview_link is not a text');
    let children = 0;
    for (const r of rows) if (Array.isArray(r.child_infos)) children += r.child_infos.length;
    return { ai, count: rows.length, childCount: children, listPresent: list !== undefined && list !== null, previewLinkPresent: typeof data.preview_link === 'string' && data.preview_link !== '', rows };
}

/** renewal_enable → { renewalEnable }, and whether a conflicting coupon template is named (its name is a shop text: not returned). */
export function readRenewal(data) {
    if (!isObject(data)) throw changed('renewal_enable answered without a data object; nothing was returned');
    if (typeof data.renewal_enable !== 'boolean') throw changed('renewal_enable answer has no boolean renewal_enable; a missing switch is not "off"');
    if (data.success !== undefined && typeof data.success !== 'boolean') throw changed('renewal_enable success is not a boolean');
    if (data.conflict_template_name !== undefined && typeof data.conflict_template_name !== 'string') throw changed('renewal_enable conflict_template_name is not a text');
    return { renewalEnable: data.renewal_enable, conflictTemplatePresent: typeof data.conflict_template_name === 'string' && data.conflict_template_name !== '', conflictTemplateName: data.conflict_template_name ?? null };
}

/** newcomer/min_discount → { minDiscount } in 分 (the page divides it by 100 and writes 「立减面额需高于 N 元」). */
export function readMinDiscount(data) {
    if (!isObject(data)) throw changed('min_discount answered without a data object; nothing was returned');
    if (typeof data.min_discount !== 'number' || !Number.isFinite(data.min_discount) || data.min_discount < 0) throw changed('min_discount answer has no non-negative number min_discount; a missing value is not 0');
    return { minDiscount: data.min_discount, yuan: Number((data.min_discount / 100).toFixed(2)) };
}

/** custom_category/v2 → { new_version, count, … }: the legacy 店铺分类 tree; names are shop texts and are not returned. */
export function readCustomCategories(data) {
    if (!isObject(data)) throw changed('custom_category/v2 answered without a data object; nothing was returned');
    if (!Array.isArray(data.category_tree)) throw changed('custom_category/v2 answer has no category_tree list; a missing tree is not an empty one');
    if (typeof data.new_version !== 'boolean') throw changed('custom_category/v2 answer has no boolean new_version');
    let children = 0;
    for (const c of data.category_tree) if (isObject(c) && Array.isArray(c.children)) children += c.children.length;
    return { newVersion: data.new_version, count: data.category_tree.length, childCount: children, rows: data.category_tree };
}

/** series/list → { count, rows }. The platform answers `data: null` when there is no series (the page reads `t || []`); a list is the series. */
export function readSeries(data) {
    if (data === null) return { count: 0, rows: [], answeredNull: true };
    if (!Array.isArray(data)) throw changed('series/list answered neither null nor a list; nothing was returned');
    return { count: data.length, rows: data, answeredNull: false };
}

/** topic_goods/list → { total, count, rows }. */
export function readTopicGoods(data) {
    if (!isObject(data)) throw changed('topic_goods/list answered without a data object; nothing was returned');
    if (!count(data.total)) throw changed('topic_goods/list answer has no whole-number total; a missing total is not 0');
    if (!Array.isArray(data.topic_goods_list)) throw changed('topic_goods/list answer has no topic_goods_list; a missing list is not an empty one');
    return { total: data.total, count: data.topic_goods_list.length, rows: data.topic_goods_list };
}

/** Field names of a list of entries (union, sorted): what is said about rows nobody has seen the values of. */
export function fieldNames(rows) {
    const names = new Set();
    for (const r of rows) if (isObject(r)) for (const k of Object.keys(r)) names.add(k);
    return [...names].sort();
}
