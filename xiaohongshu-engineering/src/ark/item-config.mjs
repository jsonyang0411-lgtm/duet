// 商品 · 商品管理页的店铺级配置 (what /app-item/list reads about the SHOP when it loads): request builders and strict readers for each read. Pure — no browser, no network.
//
// The page's list-wide state (itemark chunk 9403, module 83371 "listCommon") and its route component (chunk 2604) read, besides the list itself (`items`, `item-skus`):
//   POST product/seller_item_count       {}                      → data.total              (the shop has items at all: sellerHasItem)
//   POST product/check_freeze            {}                      → data.sellerFreeze       (the whole shop frozen: every edit is refused)
//   POST product/get_common_config       {configName: [25]}      → data.configInfo         (SYNC_BATCH_THRESHOLD, NOTE_MATERIAL, …: the platform's per-shop switches)
//   POST product/get_logistics_info      (no body)               → data.logisticsInfos[]   (the shop's 物流方案: the 物流模板 drop-down)
//   POST product/get_delivery_time_rule  {paramList: [{}]}       → data.data[0].specialDeliveryRuleConfig (special-date delay window of 发货时效)
//   GET  product/seller_property_hosting_status                  → data.seller_property_hosting_status (属性托管: the popup's switch)
//   GET  product/stock/getout_of_inventory_item?channel=<bool>   → data.total              (the banner 「N 个商品存在规格缺货」)
//   POST product/get_item_list_resource_card {source: 1}         → data.itemListResourceCards[] (the cards above the list)
// All of them only fill a drop-down, a banner or a switch; none changes anything. The writes next to them (update_seller_property_hosting_status, set_*) are not here.
//
// Two answers carry their verdict in places `readPlatform` does not look at by default and are read with care: get_logistics_info keeps its inner verdict in `baseResponse`
// (not `response`), and getout_of_inventory_item answers {data: {response: {success, code}, total}} with NO outer code or success flag (seen 2026-10-13) — the caller says
// so with readPlatform's `verdictInData`, which is the platform.mjs change this command needs (see the command).

import { XhsError } from '../errors.mjs';

export const CONFIG_APP = 'itemark';

export const CONFIG_PATHS = Object.freeze({
    count: 'edith:/product/seller_item_count',
    freeze: 'edith:/product/check_freeze',
    config: 'edith:/product/get_common_config',
    logistics: 'edith:/product/get_logistics_info',
    delivery: 'edith:/product/get_delivery_time_rule',
    hosting: 'edith:/product/seller_property_hosting_status',
    stockout: 'edith:/product/stock/getout_of_inventory_item',
    cards: 'edith:/product/get_item_list_resource_card',
});

export const COUNT_BODY = Object.freeze({});
export const FREEZE_BODY = Object.freeze({});
export const DELIVERY_BODY = Object.freeze({ paramList: Object.freeze([Object.freeze({})]) });
export const CARDS_BODY = Object.freeze({ source: 1 });
/** The page asks the banner with the channel tab's flag: false on the other tabs. */
export const stockoutQuery = (channel) => ({ channel: Boolean(channel) });

export const VIEWS = Object.freeze(['shop', 'config', 'logistics', 'delivery', 'hosting', 'stockout', 'cards']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page and compare. Nothing was returned.' });

function innerVerdict(data, key, label) {
    const inner = data?.[key];
    if (inner === undefined) return;   // an answer that carries none is read by its outer verdict alone
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed(`${label}: data.${key} is not a {success, code} verdict`);
    if (inner.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `${label} answered ok but its inner verdict says failure (code ${inner.code ?? '-'}): ${inner.msg || inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
}

const dataObject = (data, label) => {
    if (!isObject(data)) throw changed(`${label}: the answer's data is not an object`);
    return data;
};

/** A count of the answer: a non-negative integer, never defaulted — a missing count is not zero. */
function numberField(d, key, label) {
    const v = d[key];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw changed(`${label}: the answer has no usable "${key}" count; a missing count is not zero`);
    return v;
}

// ════════ shop ════════

/** seller_item_count → the number of items the shop has (channel items included: it counts both the item view and the 渠道商品 tab). */
export function readItemCount(data) {
    const d = dataObject(data, 'seller_item_count');
    innerVerdict(d, 'response', 'seller_item_count');
    return numberField(d, 'total', 'seller_item_count');
}

// ════════ config ════════

/** What the page reads of get_common_config {configName: [25]} and what it does with each (module 83371) — the page's reading, not a statement of the platform. */
export const PAGE_CONFIG_KEYS = Object.freeze({
    SYNC_BATCH_THRESHOLD: '批量操作超过这么多个单位（规格 1、商品 = 其规格数）时页面发异步形式、拿任务号；页面缺省按 50',
    PRODUCT_LIST_REFRESH_DELAY: '同步上下架后页面等这么多毫秒再刷新列表（列表是有延迟的索引）',
    NOTE_MATERIAL: '"true"：页面提供「设置精选笔记」，否则「设置讲解笔记」',
    NOTE_MATERIAL_NORMAL: '"true"：精选笔记抽屉提供第三类（普通笔记）素材',
    STANDARD_SIZE_TABLE: '"true"：尺码表灰度（标准尺码表）',
    DELIVERY_TIME_VARIANT: '现货 + 预售规格的变体 id（JSON 文本），页面缺省用写死的三个 id',
    AUTO_SYNC_CHANNEL_ITEM: '"true"：渠道商品自动同步的灰度',
    PRODUCT_QUALITY_SCORE_SHOW: '"true"：列表显示商品质量分',
    SUPPLY_SELLER: '"true"：供货商家（页面隐藏一部分批量操作）',
    MERCHANT_RANKING_CONTEST_POPUP: '"true"：商家榜单竞赛弹窗',
});

/**
 * get_common_config → { values: {key: text|null}, otherKeys: [names] }. `values` has the keys the page reads, as the platform sent them (a text; null when the answer has
 * none — which the page then reads with its own default, a display fallback and not the platform's statement); `otherKeys` are the names of the other switches (values not
 * printed: they are the platform's switches for other pages).
 */
export function readConfigInfo(data) {
    const d = dataObject(data, 'get_common_config');
    innerVerdict(d, 'response', 'get_common_config');
    const info = d.configInfo;
    if (!isObject(info)) throw changed('get_common_config: the answer has no configInfo object');
    const values = {};
    for (const k of Object.keys(PAGE_CONFIG_KEYS)) {
        const v = info[k];
        if (v === undefined || v === null) values[k] = null;
        else if (typeof v === 'string') values[k] = v;
        else throw changed(`get_common_config: ${k} is not a text (got ${typeof v}); the page reads each switch as a text`);
    }
    const otherKeys = Object.keys(info).filter((k) => !Object.hasOwn(PAGE_CONFIG_KEYS, k)).sort();
    return { values, otherKeys };
}

// ════════ logistics ════════

const PLAN_TEXT = ['planInfoName', 'logisticsName', 'logisticsProductDisplayName', 'customsCodeDisplayName', 'logistics', 'logisticsDeclarationMode', 'planType', 'logisticsMode',
    'whcode', 'whcodeDisplayName', 'countryId', 'name'];
const PLAN_FLAGS = ['legal', 'buyAgent', 'isDefault', 'setStock'];

/**
 * get_logistics_info → the shop's logistics plans. Each needs a planId; the flags the page reads (legal: the plan fits the shop's type, buyAgent: 直邮小包) are booleans.
 * The inner verdict is `baseResponse` here.
 */
export function readLogisticsPlans(data) {
    const d = dataObject(data, 'get_logistics_info');
    innerVerdict(d, 'baseResponse', 'get_logistics_info');
    const list = d.logisticsInfos;
    if (!Array.isArray(list)) throw changed('get_logistics_info: the answer has no "logisticsInfos" list; a missing list is not "no plans"');
    const seen = new Set();
    return list.map((p, i) => {
        if (!isObject(p) || typeof p.planId !== 'string' || p.planId === '') throw changed(`get_logistics_info: plan ${i + 1} has no planId`);
        if (seen.has(p.planId)) throw changed(`get_logistics_info: plan ${p.planId} appears twice`);
        seen.add(p.planId);
        for (const k of ['legal', 'buyAgent']) if (typeof p[k] !== 'boolean') throw changed(`get_logistics_info: plan ${p.planId} has no boolean "${k}" (the page reads it)`);
        const out = { planId: p.planId };
        for (const k of PLAN_TEXT) if (typeof p[k] === 'string') out[k] = p[k];
        for (const k of PLAN_FLAGS) if (typeof p[k] === 'boolean') out[k] = p[k];
        return out;
    });
}

// ════════ delivery rule ════════

const toMs = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
        const t = Date.parse(v);
        return Number.isFinite(t) ? t : null;
    }
    return null;
};

/**
 * get_delivery_time_rule {paramList: [{}]} → what the page uses of it (specialDeliveryRuleConfig of the first record) and the record's other fields.
 * `withinWindow` is the page's own computation (inDelayConfigTime): the special-date delay switch is shown AND the start and end are given AND now is between them;
 * null when the answer's start or end cannot be read as a time. An empty parameter list item asks for the shop level: the record says so itself in `comment`
 * (「请检查是否传入类目ID」) and its support flags are not the answer for any category.
 */
export function readDeliveryRule(data, now = new Date()) {
    const d = dataObject(data, 'get_delivery_time_rule');
    const list = d.data;
    if (!Array.isArray(list) || list.length === 0) throw changed('get_delivery_time_rule: the answer has no "data" list with a record');
    const rec = list[0];
    if (!isObject(rec)) throw changed('get_delivery_time_rule: the first record is not an object');
    const cfg = rec.specialDeliveryRuleConfig;
    if (!isObject(cfg)) throw changed('get_delivery_time_rule: the record has no specialDeliveryRuleConfig object');
    const show = cfg.showSpecialDateDelayDelivery;
    if (typeof show !== 'boolean') throw changed('get_delivery_time_rule: specialDeliveryRuleConfig.showSpecialDateDelayDelivery is not a boolean');
    const start = cfg.canSetSpecialDateDelayDeliveryStartTime;
    const end = cfg.canSetSpecialDateDelayDeliveryEndTime;
    let withinWindow = false;
    if (show && start !== undefined && start !== null && start !== '' && end !== undefined && end !== null && end !== '') {
        const a = toMs(start);
        const b = toMs(end);
        withinWindow = a === null || b === null ? null : now.getTime() >= a && now.getTime() <= b;
    }
    const flags = {};
    for (const k of ['supportPreSale', 'supportStepPreSale', 'supportFestivalDelay']) if (typeof rec[k] === 'boolean') flags[k] = rec[k];
    for (const k of ['notSupportPreSaleCode', 'notSupportStepPreSaleCode', 'logisticsMode']) if (Number.isFinite(rec[k])) flags[k] = rec[k];
    return {
        records: list.length,
        specialDeliveryRuleConfig: { ...cfg },
        withinWindow,
        ...flags,
        ...(typeof rec.comment === 'string' && rec.comment !== '' ? { comment: rec.comment } : {}),
    };
}

// ════════ property hosting ════════

export const HOSTING_STATUS = Object.freeze({ 1: 'INIT (未设置)', 2: 'UNENABLE (未开启)', 3: 'ENABLED (已开启)' });

/**
 * seller_property_hosting_status → { status, statusName, enable, gray, showPopup }. On the wire the key is snake_case (`seller_property_hosting_status`); the page reads
 * it camelCased by its request layer (`sellerPropertyHostingStatus`) — both are taken, exactly one of them must be there.
 */
export function readHostingStatus(data) {
    const d = dataObject(data, 'seller_property_hosting_status');
    const wire = d.seller_property_hosting_status;
    const camel = d.sellerPropertyHostingStatus;
    if ((wire === undefined) === (camel === undefined)) throw changed('seller_property_hosting_status: the answer must carry the status under exactly one of seller_property_hosting_status / sellerPropertyHostingStatus');
    const s = wire ?? camel;
    if (!isObject(s)) throw changed('seller_property_hosting_status: the status is not an object');
    if (!Number.isSafeInteger(s.status)) throw changed('seller_property_hosting_status: the status has no integer "status"');
    for (const k of ['enable', 'gray', 'showPopup']) if (typeof s[k] !== 'boolean') throw changed(`seller_property_hosting_status: the status has no boolean "${k}"`);
    return { status: s.status, statusName: HOSTING_STATUS[s.status] ?? null, enable: s.enable, gray: s.gray, showPopup: s.showPopup };
}

// ════════ out-of-stock banner ════════

/** getout_of_inventory_item → the number the banner prints: items with a SKU out of stock (the page's click filters the list to outOfStockDimensionList [2]). */
export function readStockoutBanner(data) {
    const d = dataObject(data, 'getout_of_inventory_item');
    const inner = d.response;
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed('getout_of_inventory_item: the answer has no data.response verdict (this endpoint has no outer code, so the inner one is the only verdict)');
    innerVerdict(d, 'response', 'getout_of_inventory_item');
    return numberField(d, 'total', 'getout_of_inventory_item');
}

/**
 * The list filter the banner's 「查看缺货商品」 button sets on the 售卖中 tab (itemark chunk 6394, ListBanner → onClick: outOfStockDimensionList [2], inventoryStatusList
 * [[outOfStockSku]], which the filter form turns into outOfStockDimensionList [2] again): card_type 2 (售卖中) with out_of_stock_dimension_list [2] (the SKU dimension), in
 * the item view's snake_case. Only the non-channel banner is reconciled this way; the channel tab's click also sets saleStatus, and that path was not read.
 */
export const BANNER_DIMENSION_SKU = 2;
export const bannerListFilter = () => ({ out_of_stock_dimension_list: [BANNER_DIMENSION_SKU] });

// ════════ resource cards ════════

const urlParts = (text) => {
    if (typeof text !== 'string' || text === '') return null;
    try {
        const u = new URL(text, 'https://ark.xiaohongshu.com');
        return { host: u.host, path: u.pathname, queryKeys: [...u.searchParams.keys()].sort() };
    } catch {
        return { host: null, path: null, queryKeys: [] };
    }
};

const stripTags = (html) => String(html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();

/**
 * get_item_list_resource_card → the cards the page shows above the list (the page drops a card with neither a title nor content). A card's text is the platform's own
 * (campaign and optimisation prompts); its content is HTML, returned both as sent and with the tags removed. A link is reported as host, path and the NAMES of its
 * query keys — the values are the platform's campaign and seller parameters.
 */
export function readResourceCards(data) {
    const d = dataObject(data, 'get_item_list_resource_card');
    innerVerdict(d, 'response', 'get_item_list_resource_card');
    const list = d.itemListResourceCards;
    if (!Array.isArray(list)) throw changed('get_item_list_resource_card: the answer has no "itemListResourceCards" list; a missing list is not "no cards"');
    return list.map((c, i) => {
        if (!isObject(c)) throw changed(`get_item_list_resource_card: card ${i + 1} is not an object`);
        const out = {};
        for (const k of ['card', 'tagText', 'cardTitle', 'cardDesc', 'jumpText']) if (typeof c[k] === 'string') out[k] = c[k];
        for (const k of ['type', 'tagType']) if (Number.isFinite(c[k])) out[k] = c[k];
        if (typeof c.cardContent === 'string') { out.cardContentHtml = c.cardContent; out.cardContent = stripTags(c.cardContent); }
        const link = urlParts(c.jumpLink);
        if (link) out.jump = link;
        out.shownByPage = Boolean((typeof c.cardTitle === 'string' && c.cardTitle !== '') || (typeof c.cardContent === 'string' && c.cardContent !== ''));
        return out;
    });
}

export const CONFIG_NOTES = Object.freeze({
    page: 'These are what /app-item/list reads about the shop when it opens. Each only fills a drop-down, a banner or a switch; the page\'s defaults for a missing value are display fallbacks, not statements of the platform.',
    config: PAGE_CONFIG_KEYS,
});
