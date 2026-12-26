// 商品 · 规格视图 (the SKU view of the 商品管理 list): request builder, filter validation, strict row reading, row checks and the reconciliation with
// get_skus_by_item_ids. Pure — no browser, no network.
//
// SCOPE. The 商品管理 list has a radio "商品视图 / 规格视图". The 规格视图 lists SKUs, one row each, and its page code (itemark chunk 480, module 61747 goodTable →
// fetchList) sends POST product/search_sku. That is the item-centric SKU search (the coupon detail drawer asks the same path with searchFilter.itemIds); it is NOT the
// inventory-management list product/stock/search_sku (src/ark/stock.mjs), which is another endpoint with another body. The page's other reads of a SKU —
// get_skus_by_item_ids (the modals) — are `item`'s.
//
// WIRE. The call passes transform:false, so the body goes out exactly as the page writes it: camelCase — {pageNo, pageSize, searchOrder: {sortField, order}, searchFilter:
// {cardType, isChannel, …}, searchSkuDetailOption: {…}} — unlike the item view (search_item_v2, transform:true, snake_case). The answer is camelCase too:
// {code: 200, success: true, msg: "ok", data: {response: {success, code}, total, skus: […], skuIds: […]}} (seen 2026-10-13).
//
// What the page's request looks like in the SKU view (module 61747, 83486 GK / le, 5630 realSearchFilter):
//   * searchFilter = { cardType, isChannel } of the tab, then the filter form's own keys. The 已下架 tab sends cardType 9 (skuUnShelf) in this view, not 3; the 渠道商品 tab
//     sends no cardType at all (the page's tab table has no entry for it) and isChannel true.
//   * searchOrder = the sorted column or { sortField: "create_time", order: "desc" }.
//   * searchSkuDetailOption = eleven flags, withOrigSkuInfo being the tab's isChannel.
// What the platform does with them is read back off the rows (real reads of 2026-10-13, recorded in reference/feature-status.json): see checkSkuRows and the result's filtersChecked.
//
// UNITS. Prices are 分 (integers: basePriceInfo.price, originalPrice) — the page shows price / 100 (module VQ) and the same SKU's get_skus_by_item_ids price is equal
// (checked by --reconcile); stock is 件 per warehouse; times are epoch milliseconds (the page's time filters are seconds).

import { XhsError, usageError } from '../errors.mjs';
import { beijingDayEnd, beijingDayStart, checkDate } from '../dates.mjs';
import { checkFieldFilter, filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';

export const SKU_APP = 'itemark';

export const SKU_PATHS = Object.freeze({
    list: 'edith:/product/search_sku',
    byItems: 'edith:/product/get_skus_by_item_ids',
});

/**
 * The tabs that offer the 规格视图 (商品视图 / 规格视图 radio: all, shelf, unShelf, channel). `cardType` is what the page's GK(tab, isSku = true) sends:
 * H9[tab], except that the 已下架 tab becomes skuUnShelf (9) in the SKU view and the 渠道商品 tab has none.
 */
export const SKU_TABS = Object.freeze({
    all: Object.freeze({ label: '全部', cardType: 1, isChannel: false }),
    shelf: Object.freeze({ label: '售卖中', cardType: 2, isChannel: false }),
    unshelf: Object.freeze({ label: '已下架', cardType: 9, isChannel: false }),
    channel: Object.freeze({ label: '渠道商品', cardType: undefined, isChannel: true }),
});

/** The sortable columns of the SKU table (module 480: price, stock, create_time, update_time, sku_sale_qty_30, sku_acc_sale_qty), by the CLI's names. */
export const SORT_FIELDS = Object.freeze({
    price: 'price',
    stock: 'stock',
    created: 'create_time',
    updated: 'update_time',
    sales30: 'sku_sale_qty_30',
    'sales-total': 'sku_acc_sale_qty',
});
export const DEFAULT_SORT = Object.freeze({ sortField: 'create_time', order: 'desc' });

/** The page's page sizes start at 20; a larger page is accepted by the platform (checked up to the --page-size maximum). */
export const SKU_PAGE_DEFAULT = 20;
export const SKU_PAGE_MAX = 1000;
/** The deepest search the platform allows (pageNo × pageSize): the stock list refuses more with 「限制搜索：检索深度不能超过10000条数据」. */
export const SEARCH_DEPTH_MAX = 10000;
/** get_skus_by_item_ids asks for at most this many items per request when --reconcile runs. */
export const RECONCILE_CHUNK = 10;   // the platform takes ten item ids per get_skus_by_item_ids call (src/ark/items.mjs SKU_READ_CHUNK)

export function skuDetailOption(isChannel) {
    return {
        withSkuDetail: true, withSaleSkuDetail: true, withStockInfo: true, withPriceInfo: true, withBrandInfo: true, withLogisticsInfo: true, withCustomInfo: true,
        withOrigSkuInfo: isChannel, withCargoInfo: true, withDepositPreSaleInfo: true, withItemLockInfo: true,
    };
}

/** The detail options of the shelf modal's get_skus_by_item_ids (itemark chunk 2604 @71232): stock and the item's lock state, price comes with every SKU. */
export const RECONCILE_DETAIL_OPTION = Object.freeze({ withStockInfo: true, withDepositPreSaleInfo: true, withItemInfo: true, withItemLockInfo: true });

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** 元 text → 分 (integer), exact: at most two decimals. */
export function yuanToFen(name, text) {
    const s = String(text).trim();
    const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) throw usageError(`--${name} takes an amount in 元 with at most two decimals (got "${s.slice(0, 20)}")`);
    return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

function wholeNumber(name, text) {
    const s = String(text).trim();
    if (!/^\d{1,9}$/.test(s)) throw usageError(`--${name} takes a whole number of 件 (got "${s.slice(0, 20)}")`);
    return Number(s);
}

/** `--category 2:<id>` → { level: 2, id }. The page sends a selected category under lvl<level>CategoryIds (the level of the selected node, 1 = top). */
export function parseCategory(text) {
    const m = /^([1-5]):([A-Za-z0-9_-]{1,64})$/.exec(String(text).trim());
    if (!m) throw usageError('--category takes <level>:<category id>, level 1 to 5 (the level of the category in the tree; a leaf of a two-level tree is 2), e.g. 2:abc123');
    return { level: Number(m[1]), id: m[2] };
}

/** `--sort price:asc` → { sortField, order }. */
export function parseSort(text) {
    const m = /^([a-z0-9-]+):(asc|desc)$/.exec(String(text).trim());
    if (!m || !Object.hasOwn(SORT_FIELDS, m[1])) {
        throw usageError(`--sort takes <column>:asc | <column>:desc with a column of ${Object.keys(SORT_FIELDS).join(', ')} (the platform silently drops a direction it does not know)`);
    }
    return { sortField: SORT_FIELDS[m[1]], order: m[2], column: m[1] };
}

/**
 * The filters of one run, validated. Nothing is sent for a value the page would not send. Option names are the CLI's. The page offers 是否赠品 on the 全部 tab only, the
 * other filters on every tab of the SKU view.
 */
export function skuFilters(o = {}) {
    const tab = o.tab ?? 'all';
    if (!Object.hasOwn(SKU_TABS, tab)) throw usageError(`--tab must be one of ${Object.keys(SKU_TABS).join(', ')} (got "${tab}"): those are the tabs that have a 规格视图`);
    const f = {
        tab, itemIds: [], keyword: null, priceFrom: null, priceTo: null, stockFrom: null, stockTo: null, category: null, logisticsPlanIds: [],
        createdFrom: null, createdTo: null, createTimeFrom: null, createTimeTo: null, isGift: null, unionType: null, stockWay: null, sort: null,
    };
    if (o['item-id'] !== undefined) {
        const ids = [...new Set([].concat(o['item-id']).flatMap((v) => String(v).split(/[,，]/)).map((v) => v.trim()).filter(Boolean))];
        if (ids.length === 0 || ids.length > 100) throw usageError('--item-id takes 1 to 100 item ids, comma-separated or repeated');
        for (const id of ids) if (!ID.test(id)) throw usageError(`--item-id "${id.slice(0, 40)}" is not an item id`);
        f.itemIds = ids;
    }
    if (o.keyword !== undefined) {
        const v = String(one(o.keyword)).trim();
        if (v === '' || v.length > 100) throw usageError('--keyword takes a non-empty text of at most 100 characters (商品名称 / ID / 货号 / 编码; commas separate several)');
        f.keyword = v;
    }
    if (o['price-min'] !== undefined) f.priceFrom = yuanToFen('price-min', one(o['price-min']));
    if (o['price-max'] !== undefined) f.priceTo = yuanToFen('price-max', one(o['price-max']));
    if (f.priceFrom !== null && f.priceTo !== null && f.priceFrom > f.priceTo) throw usageError('--price-min is above --price-max');
    if (o['stock-min'] !== undefined) f.stockFrom = wholeNumber('stock-min', one(o['stock-min']));
    if (o['stock-max'] !== undefined) f.stockTo = wholeNumber('stock-max', one(o['stock-max']));
    if (f.stockFrom !== null && f.stockTo !== null && f.stockFrom > f.stockTo) throw usageError('--stock-min is above --stock-max');
    if (o.category !== undefined) f.category = parseCategory(one(o.category));
    if (o['logistics-plan'] !== undefined) {
        const ids = [...new Set([].concat(o['logistics-plan']).flatMap((v) => String(v).split(/[,，]/)).map((v) => v.trim()).filter(Boolean))];
        if (ids.length === 0 || ids.length > 20) throw usageError('--logistics-plan takes 1 to 20 plan ids ("xhs item-config" lists the shop\'s plans)');
        for (const id of ids) if (!ID.test(id)) throw usageError(`--logistics-plan "${id.slice(0, 40)}" is not a plan id`);
        f.logisticsPlanIds = ids;
    }
    if (o['created-from'] !== undefined) f.createdFrom = checkDate('created-from', String(one(o['created-from'])));
    if (o['created-to'] !== undefined) f.createdTo = checkDate('created-to', String(one(o['created-to'])));
    if (f.createdFrom && f.createdTo && f.createdFrom > f.createdTo) throw usageError('--created-from is after --created-to');
    // The page sends unix SECONDS: the start of the first day and the last second of the last day (dayjs(...).unix(), .endOf("d").unix()); Beijing days here.
    if (f.createdFrom) f.createTimeFrom = Math.floor(beijingDayStart(f.createdFrom) / 1000);
    if (f.createdTo) f.createTimeTo = Math.floor(beijingDayEnd(f.createdTo) / 1000);
    if (o.gift !== undefined) {
        if (tab !== 'all') throw usageError('--gift applies to the 全部 tab (--tab all): the page offers 是否赠品 only there');
        const v = String(one(o.gift));
        if (v !== 'true' && v !== 'false') throw usageError(`--gift takes true or false (got "${v}"); leave it out for 不限`);
        f.isGift = v === 'true';
    }
    if (o['union-type'] !== undefined) {
        const v = String(one(o['union-type']));
        if (v === 'single') f.unionType = 0;
        else if (v === 'combo') f.unionType = 1;
        else if (v === 'pkg') f.unionType = 'pkg';
        else throw usageError(`--union-type takes single, combo or pkg (多包组商品) (got "${v}")`);
    }
    if (o['stock-way'] !== undefined) {
        const v = String(one(o['stock-way']));
        if (v !== 'normal' && v !== 'multi') throw usageError(`--stock-way takes normal (普通库存) or multi (多仓区域库存) (got "${v}")`);
        f.stockWay = v;
    }
    if (o.sort !== undefined) f.sort = parseSort(one(o.sort));
    return f;
}

/** One request body of the list, as the page builds it (key order and all). */
export function skuListBody(f, { page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    if (page * pageSize > SEARCH_DEPTH_MAX) {
        throw usageError(`the platform refuses a search deeper than ${SEARCH_DEPTH_MAX} rows (pageNo × pageSize = ${page * pageSize}): narrow it with filters`);
    }
    const tab = SKU_TABS[f.tab];
    const flt = {};
    if (tab.cardType !== undefined) flt.cardType = tab.cardType;
    flt.isChannel = tab.isChannel;
    if (f.keyword) flt.wholeKeywords = f.keyword;
    if (f.unionType === 'pkg') flt.multiPackage = true;
    else if (f.unionType !== null) flt.unionType = f.unionType;
    if (f.category) flt[`lvl${f.category.level}CategoryIds`] = [f.category.id];
    if (f.logisticsPlanIds.length) flt.logisticsPlanIds = f.logisticsPlanIds;
    if (f.priceFrom !== null) flt.priceFrom = f.priceFrom;
    if (f.priceTo !== null) flt.priceTo = f.priceTo;
    if (f.stockFrom !== null) flt.stockFrom = f.stockFrom;
    if (f.stockTo !== null) flt.stockTo = f.stockTo;
    if (f.createTimeFrom !== null) flt.createTimeFrom = f.createTimeFrom;
    if (f.createTimeTo !== null) flt.createTimeTo = f.createTimeTo;
    if (f.stockWay !== null) flt.enableMultiWarehouse = f.stockWay === 'multi';
    if (f.isGift !== null) flt.isGift = f.isGift;
    if (f.itemIds.length) flt.itemIds = f.itemIds;
    const order = f.sort ? { sortField: f.sort.sortField, order: f.sort.order } : { ...DEFAULT_SORT };
    return { pageNo: page, pageSize, searchOrder: order, searchFilter: flt, searchSkuDetailOption: skuDetailOption(tab.isChannel) };
}

// ════════ the answer ════════

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page in its 规格视图 and compare. Nothing was returned.' });

/**
 * The page of search_sku from `data`: { total, skus }. The inner verdict (data.response.success) is checked when it is there; a list that is absent is an empty page only
 * when the total is 0 (the platform leaves an empty list's key out elsewhere; here, with a total of 0, the empty answer has not been seen without it — nothing is guessed).
 */
export function readSkuPage(data, name = 'the SKU list') {
    if (!isObject(data)) throw changed(`${name}: the answer's data is not an object`);
    const inner = data.response;
    if (inner !== undefined) {
        if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed(`${name}: data.response is not a {success, code} verdict`);
        if (inner.success !== true) {
            throw new XhsError('PLATFORM_ERROR', `${name} answered ok but its inner verdict says failure (code ${inner.code ?? '-'})`, { platformStated: true, responseReceived: true });
        }
    }
    if (typeof data.total !== 'number' || !Number.isSafeInteger(data.total) || data.total < 0) throw changed(`${name}: the answer has no usable "total"; a missing count is not zero`);
    let skus = data.skus;
    if (skus === undefined || skus === null) {
        if (data.total !== 0) throw changed(`${name}: the answer reports ${data.total} rows and has no "skus" list; a missing list is not an empty result`);
        skus = [];
    }
    if (!Array.isArray(skus)) throw changed(`${name}: "skus" is not a list`);
    if (data.skuIds !== undefined) {
        if (!Array.isArray(data.skuIds) || data.skuIds.length !== skus.length || data.skuIds.some((id, i) => id !== skus[i]?.skuId)) {
            throw changed(`${name}: skuIds is not the list of the rows' skuId in order`);
        }
    }
    return { total: data.total, skus };
}

const need = (row, key, type, label) => {
    const v = row?.[key];
    const good = type === 'integer' ? Number.isSafeInteger(v) : type === 'array' ? Array.isArray(v) : type === 'string' ? typeof v === 'string' && v !== '' : typeof v === type;   // eslint-disable-line valid-typeof
    if (!good) throw changed(`${label} has no usable "${key}" (${type})`);
    return v;
};

/**
 * Every row must name itself and carry what the checks and the stock arithmetic read: ids, the seller's switch and buyable state, price (分, an integer), stock per
 * warehouse (an array whose elements have a whcode and a numeric stock — an empty array is a SKU with no known stock, not 0), the category path, the times, the sale
 * quantities. A row that lacks one is a changed answer. Everything else is picked if present.
 */
export function assertSkuRows(rows, name = 'the SKU list', { unique = true } = {}) {
    const seen = new Set();
    rows.forEach((s, i) => {
        if (!isObject(s)) throw changed(`${name}: row ${i + 1} is not an object`);
        const label = `${name}: row ${i + 1}`;
        const skuId = need(s, 'skuId', 'string', label);
        // a page names a SKU once. Across pages a SKU can come twice (sorted paging is not stable: the read reports it in `problems`), so the checks of a whole read pass unique: false
        if (unique && seen.has(skuId)) throw changed(`${label}: SKU ${skuId} appears twice on one page`);
        seen.add(skuId);
        need(s, 'itemId', 'string', label);
        for (const k of ['available', 'buyable', 'deleted', 'isChannel']) need(s, k, 'boolean', `${label} (SKU ${skuId})`);
        const price = s.basePriceInfo;
        if (!isObject(price)) throw changed(`${label} (SKU ${skuId}) has no basePriceInfo`);
        need(price, 'price', 'integer', `${label} (SKU ${skuId}, basePriceInfo)`);
        const stock = need(s, 'baseStockInfos', 'array', `${label} (SKU ${skuId})`);
        for (const w of stock) {
            if (!isObject(w) || typeof w.whcode !== 'string' || typeof w.stock !== 'number' || !Number.isFinite(w.stock)) {
                throw changed(`${label} (SKU ${skuId}) has a stock record without a whcode and a numeric stock`);
            }
        }
        need(s, 'createTime', 'integer', `${label} (SKU ${skuId})`);
        need(s, 'updateTime', 'integer', `${label} (SKU ${skuId})`);
        if (!isObject(s.saleQtyInfo) || !Number.isFinite(s.saleQtyInfo.saleQty30) || !Number.isFinite(s.saleQtyInfo.accSaleQty)) {
            throw changed(`${label} (SKU ${skuId}) has no saleQtyInfo with numeric saleQty30 and accSaleQty`);
        }
        const cats = need(s, 'categories', 'array', `${label} (SKU ${skuId})`);
        for (const c of cats) if (!isObject(c) || !Number.isSafeInteger(c.level) || typeof c.id !== 'string') throw changed(`${label} (SKU ${skuId}) has a category without a level and an id`);
    });
    return rows;
}

/** The SKU's stock: the sum over its warehouses. null for `baseStockInfos: []` — no known stock, which is not 0. */
export const skuStock = (s) => (Array.isArray(s?.baseStockInfos) && s.baseStockInfos.length > 0 ? s.baseStockInfos.reduce((a, b) => a + b.stock, 0) : null);

const NO_STOCK_INFO = 'the SKU has no per-warehouse stock records (baseStockInfos is empty): the platform has not said that means none in stock, so its stock is unknown, not 0';

export function formatBeijing(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(ms)).reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

const pick = (row, keys) => {
    const out = {};
    for (const k of keys) if (row?.[k] !== undefined) out[k] = row[k];
    return out;
};

const ROW_FIELDS = [
    'skuId', 'itemId', 'itemName', 'itemNameWithBrandName', 'skuName', 'variantName', 'showVariantName', 'barcode', 'erpCode', 'scskuCode', 'categoryId', 'brandId',
    'available', 'buyable', 'freeze', 'itemFreeze', 'deleted', 'isChannel', 'isGift', 'isPresale', 'isBoutique', 'isNft', 'isFlashBuy', 'isAutoOffShelf',
    'unionType', 'ipq', 'enableMultiWarehouse', 'stepPresaleDeliveryType', 'stockType', 'whcode', 'whcodes', 'logisticsPlanId', 'shippingTemplateName',
    'checkStatus', 'itemAuditStatus', 'itemPunishResult', 'isItemAttendActivity', 'isItemAttendPromotion', 'lockFields', 'itemLockInfos', 'priceConfidential', 'includeTax', 'priceType',
    'autoOffShelfTime', 'firstBuyableTime', 'expectedPurchaseTime',
];
const WAREHOUSE_FIELDS = ['whcode', 'whcodeCN', 'stock', 'reservedStock', 'physicalStock', 'init'];

/**
 * One SKU for a caller, in the platform's own names. Computed fields are named for what they are: `stockTotal` (the sum over the warehouses, null when there are none),
 * `createTimeText` / `updateTimeText` (Beijing time of the millisecond fields). Left out on purpose — --raw returns the row whole: the seller id, the xsec_token, image links,
 * the spec attributes, the boutique and advance-info blocks.
 */
export function skuRow(s) {
    const price = s.basePriceInfo;
    return {
        ...pick(s, ROW_FIELDS),
        basePriceInfo: pick(price, ['price', 'originalPrice', 'includeTax', 'taxType']),
        baseStockInfos: s.baseStockInfos.map((w) => pick(w, WAREHOUSE_FIELDS)),
        stockTotal: skuStock(s),
        saleQtyInfo: pick(s.saleQtyInfo, ['saleQty30', 'accSaleQty', 'saleQtyUpdateTime']),
        categories: s.categories.map((c) => pick(c, ['level', 'id', 'name', 'isLeaf'])),
        ...(isObject(s.deliveryTime) ? { deliveryTime: pick(s.deliveryTime, ['type', 'time', 'isPresale']) } : {}),
        ...(isObject(s.logisticsInfo) ? { logisticsInfo: pick(s.logisticsInfo, ['planId', 'logisticsPlanName', 'logisticsName', 'logisticsMode', 'logistics', 'logisticsDeclarationMode']) } : {}),
        createTime: s.createTime,
        createTimeText: formatBeijing(s.createTime),
        updateTime: s.updateTime,
        updateTimeText: formatBeijing(s.updateTime),
    };
}

export const WITHHELD = Object.freeze(['sellerId', 'xsec_token', 'images / specImage / displayImage (links)', 'attributes', 'variants', 'skuDetails', 'boutiqueInfo', 'advanceInfo']);

export const SKU_UNITS = Object.freeze({
    price: '分 (integer, as the platform sends it): 元 = 分 / 100. The page divides by 100 for display (module VQ); the same SKU\'s get_skus_by_item_ids price is equal (--reconcile), and an order row\'s unit price is this ÷ 100 in 元 (VALIDATION, nine SKUs). originalPrice 0 is "no market price" (the page shows a market price only above 0).',
    stock: '件, per warehouse (baseStockInfos[].stock); stockTotal is their sum. A SKU with baseStockInfos [] has no known stock: stockTotal is null, never 0.',
    times: 'epoch milliseconds (createTime, updateTime, firstBuyableTime…); the *Text fields are the same instants in Beijing time. The page\'s own time filters are unix seconds.',
    saleQty30: '近30天支付成功订单数 (the page\'s column help: excludes 定金预售 orders and their channel-item orders, one day behind); accSaleQty is the SKU\'s count since creation, also one day behind.',
});

// ════════ checking the rows against the filters ════════

const bad = (what, row, why = 'the platform did not apply that filter') => new XhsError('SCHEMA_MISMATCH', `the SKU list returned a row that does not satisfy ${what}; ${why}`,
    { hint: `SKU ${row?.skuId ?? '?'}. Nothing was returned.` });

/** The value a sort column is judged on, per row (null when the row cannot say). */
const SORT_VALUE = {
    price: (s) => s.basePriceInfo.price,
    stock: (s) => skuStock(s),
    create_time: (s) => s.createTime,
    update_time: (s) => s.updateTime,
    sku_sale_qty_30: (s) => s.saleQtyInfo.saleQty30,
    sku_acc_sale_qty: (s) => s.saleQtyInfo.accSaleQty,
};

/**
 * The rows against the filters that were sent, and a report of what could and could not be checked (src/filter-report.mjs): the platform silently drops what it does not
 * understand, so a result is never "checked" because it has no error. A row that cannot satisfy a filter the platform is known to apply means it did not apply it — an
 * error, not a smaller list. What the rows cannot say (the multi-pack group, a keyword matched on a field the row does not show) is reported as such.
 */
export function checkSkuRows(rows, f) {
    assertSkuRows(rows, 'the SKU list', { unique: false });
    const entries = [];
    const push = (e) => { entries.push(e); return e; };
    const tab = SKU_TABS[f.tab];
    push(checkFieldFilter(rows, { filter: 'tab', asked: f.tab, rule: `isChannel is ${tab.isChannel} (the ${tab.label} tab)`, field: 'isChannel', holds: (v) => v === tab.isChannel, describe: `--tab ${f.tab}` }));
    if (f.tab === 'shelf' || f.tab === 'unshelf') {
        const want = f.tab === 'shelf';
        push(checkFieldFilter(rows, {
            filter: 'tab state', asked: f.tab, rule: `buyable is ${want} (the 规格视图's ${tab.label} tab lists the SKUs a buyer can ${want ? '' : 'not '}buy: the 已下架 tab held SKUs with available true and buyable false, seen 2026-10-13)`,
            field: 'buyable', holds: (v) => v === want, describe: `--tab ${f.tab}`,
        }));
    }
    if (f.itemIds.length) {
        const want = new Set(f.itemIds);
        push(checkFieldFilter(rows, { filter: 'item id', asked: f.itemIds, rule: 'itemId is one of the asked ids', field: 'itemId', holds: (v) => want.has(String(v)), describe: '--item-id' }));
    }
    if (f.keyword) {
        const e = filterEntry('keyword', f.keyword, 'the item name, SKU name, spec name, an id or a code of the row contains the keyword (case-insensitive; a comma separates several keywords, any of which may match)');
        const needles = f.keyword.split(/[,，]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
        for (const s of rows) {
            const texts = [s.itemName, s.itemNameWithBrandName, s.skuName, s.variantName, s.showVariantName, s.itemId, s.skuId, s.barcode, s.erpCode, s.scskuCode]
                .filter((x) => typeof x === 'string' && x !== '').map((x) => x.toLowerCase());
            if (texts.length === 0) unverifiedRow(e, 'field_missing', 'the row carries no name, id or code to match the keyword on');
            else if (needles.some((n) => texts.some((t) => t.includes(n)))) e.rows_checked += 1;
            else unverifiedRow(e, 'matched_on_unseen_field', 'the row does not contain the keyword in the fields it carries; the platform may have matched a field the row does not show (the item\'s article number) — or ignored the keyword');
        }
        push(settle(e, rows.length));
    }
    if (f.priceFrom !== null || f.priceTo !== null) {
        const lo = f.priceFrom ?? 0;
        const hi = f.priceTo ?? Infinity;
        push(checkFieldFilter(rows.map((s) => ({ ...s, _price: s.basePriceInfo.price })), {
            filter: 'price', asked: { from: f.priceFrom, to: f.priceTo }, rule: `basePriceInfo.price (分) is within [${f.priceFrom ?? '-'}, ${f.priceTo ?? '-'}], both ends inclusive`,
            field: '_price', holds: (v) => v >= lo && v <= hi, describe: '--price-min / --price-max',
        }));
    }
    if (f.stockFrom !== null || f.stockTo !== null) {
        const lo = f.stockFrom ?? 0;
        const hi = f.stockTo ?? Infinity;
        const e = filterEntry('stock', { from: f.stockFrom, to: f.stockTo }, `the SKU's stock (the sum over its warehouses) is within [${f.stockFrom ?? '-'}, ${f.stockTo ?? '-'}], both ends inclusive`);
        for (const s of rows) {
            const v = skuStock(s);
            if (v === null) { unverifiedRow(e, 'no_stock_info', NO_STOCK_INFO); continue; }
            if (v < lo || v > hi) throw bad('--stock-min / --stock-max', s, `the SKU's stock is ${v}`);
            e.rows_checked += 1;
        }
        push(settle(e, rows.length));
    }
    if (f.category) {
        const { level, id } = f.category;
        push(checkFieldFilter(rows, {
            filter: 'category', asked: `${level}:${id}`, rule: `the row's category path has ${id} at level ${level}`, field: 'categories',
            holds: (v) => Array.isArray(v) && v.some((c) => c.level === level && c.id === id), describe: `--category ${level}:${id}`,
        }));
    }
    if (f.logisticsPlanIds.length) {
        const want = new Set(f.logisticsPlanIds);
        push(checkFieldFilter(rows, { filter: 'logistics plan', asked: f.logisticsPlanIds, rule: 'logisticsPlanId is one of the asked plans', field: 'logisticsPlanId', holds: (v) => want.has(String(v)), describe: '--logistics-plan' }));
    }
    if (f.createTimeFrom !== null || f.createTimeTo !== null) {
        const lo = f.createTimeFrom === null ? -Infinity : f.createTimeFrom * 1000;
        const hi = f.createTimeTo === null ? Infinity : f.createTimeTo * 1000 + 999;
        push(checkFieldFilter(rows, {
            filter: 'created', asked: { from: f.createdFrom, to: f.createdTo }, rule: 'createTime (ms) is inside the Beijing days asked, both ends inclusive (the page sends seconds; the end is the last second of the day)',
            field: 'createTime', holds: (v) => v >= lo && v <= hi, describe: '--created-from / --created-to',
        }));
    }
    if (f.isGift !== null) push(checkFieldFilter(rows, { filter: 'gift', asked: f.isGift, rule: `isGift is ${f.isGift}`, field: 'isGift', holds: (v) => v === f.isGift, describe: `--gift ${f.isGift}` }));
    if (f.unionType === 0 || f.unionType === 1) {
        push(checkFieldFilter(rows, { filter: 'union type', asked: f.unionType, rule: `unionType is ${f.unionType}`, field: 'unionType', holds: (v) => v === f.unionType, describe: `--union-type ${f.unionType === 0 ? 'single' : 'combo'}` }));
    } else if (f.unionType === 'pkg') {
        push(unverifiedFilters([{ filter: 'union type', asked: 'pkg' }], rows.length,
            'the filter 多包组商品 sends multiPackage: true, which is an item-level notion (containsMultiPackage); a SKU row carries only ipq, and no multi-pack SKU has been seen on the checked account, so there is no row rule for it')[0]);
    }
    if (f.stockWay !== null) {
        const multi = f.stockWay === 'multi';
        push(checkFieldFilter(rows, { filter: 'stock way', asked: f.stockWay, rule: `enableMultiWarehouse is ${multi}`, field: 'enableMultiWarehouse', holds: (v) => v === multi, describe: `--stock-way ${f.stockWay}` }));
    }
    if (f.sort) {
        const asc = f.sort.order === 'asc';
        const value = SORT_VALUE[f.sort.sortField];
        const e = filterEntry('sort', `${f.sort.column}:${f.sort.order}`, `the rows are in ${asc ? 'non-decreasing' : 'non-increasing'} order of ${f.sort.sortField} (ties allowed), across the pages read`);
        let prev = null;
        const known = [];
        for (const s of rows) {
            const v = value(s);
            if (v === null || v === undefined) { unverifiedRow(e, 'no_stock_info', NO_STOCK_INFO); continue; }
            if (prev !== null && (asc ? v < prev : v > prev)) throw bad(`--sort ${f.sort.column}:${f.sort.order}`, s, 'the platform did not sort as asked (it drops a direction or a column it does not know without an error)');
            prev = v;
            known.push(v);
        }
        const distinct = new Set(known).size;
        if (known.length >= 2 && distinct >= 2) e.rows_checked = known.length;
        else if (known.length >= 1) e.unverifiable.push({ reason: 'no_variation', detail: known.length === 1 ? 'one row with a value has no order to check' : 'every row has the same value, so any order satisfies the sort', rows: known.length });
        push(settle(e, rows.length));
    } else {
        // the default order the page asks for: newest first. Reported, not an error — the platform's tie order is its own.
        const e = filterEntry('default order', 'create_time:desc', 'createTime is non-increasing across the pages read');
        let prev = null;
        let breaks = 0;
        for (const s of rows) {
            if (prev !== null && s.createTime > prev) breaks += 1;
            prev = s.createTime;
        }
        if (rows.length >= 2 && new Set(rows.map((s) => s.createTime)).size >= 2) e.rows_checked = rows.length;
        else if (rows.length >= 1) e.unverifiable.push({ reason: 'no_variation', detail: rows.length === 1 ? 'one row has no order to check' : 'every row has the same createTime, so any order satisfies the default order', rows: rows.length });
        // not an error: the platform's order of equal times is its own, and a list that shifted while it was read shows as rows out of place; the count is reported
        if (breaks > 0) e.unverifiable.push({ reason: 'out_of_order', detail: 'a row is newer than the one before it: the platform did not keep the default order newest-first across the rows read (equal times may come in any order)', rows: breaks });
        push(settle(e, rows.length));
        if (breaks > 0) e.verdict = e.rows_checked === 0 ? 'unverified' : 'partial';
    }
    return entries;
}

// ════════ the reconciliation with get_skus_by_item_ids ════════

/** The body of one get_skus_by_item_ids request of the reconciliation: itemIds and the shelf modal's detail options. */
export function reconcileBody(itemIds) {
    return { itemIds: [...itemIds], searchSkuDetailOption: { ...RECONCILE_DETAIL_OPTION } };
}

/**
 * get_skus_by_item_ids → { itemId: [sku] } (data.skusMap). A map that is absent, or an item whose list is not a list, is a changed answer; an asked item that the map
 * does not carry is reported by the comparison (`onlyInList`), not read as "no SKUs".
 */
export function readSkusMap(data, name = 'get_skus_by_item_ids') {
    if (!isObject(data) || !isObject(data.skusMap)) throw changed(`${name}: the answer has no "skusMap" object; missing SKUs are not an empty result`);
    for (const [id, list] of Object.entries(data.skusMap)) if (!Array.isArray(list)) throw changed(`${name}: skusMap[${id}] is not a list`);
    return data.skusMap;
}

const stockMap = (s) => {
    const m = {};
    for (const w of Array.isArray(s?.baseStockInfos) ? s.baseStockInfos : []) m[String(w?.whcode)] = w?.stock;
    return m;
};

/**
 * Each listed SKU against the same SKU of get_skus_by_item_ids: price and market price (分), stock per warehouse (件), the seller's switch, buyability, freeze and
 * deletion. Both come from the same product service, so equality is the expected outcome; a difference is reported with both values (the platform's lag between its list
 * index and its detail read is one cause — the page itself waits PRODUCT_LIST_REFRESH_DELAY after a write).
 * @returns {{ itemsAsked, skusCompared, skusEqual, differences, onlyInList, inDetailNotRead, fieldsCompared }} — onlyInList: listed SKUs the detail read does not carry (a discrepancy);
 * inDetailNotRead: SKUs of the same items that the rows read did not include (other pages, or filtered out by the tab and filters: not a discrepancy)
 */
export function compareWithDetail(listRows, skusMap) {
    const differences = [];
    const onlyInList = [];
    const inDetailNotRead = [];
    let compared = 0;
    let equal = 0;
    const byItem = new Map();
    for (const s of listRows) {
        if (!byItem.has(s.itemId)) byItem.set(s.itemId, []);
        byItem.get(s.itemId).push(s);
    }
    for (const [itemId, rows] of byItem) {
        const detail = skusMap[itemId];
        const detailById = new Map((Array.isArray(detail) ? detail : []).map((d) => [d?.skuId, d]));
        for (const s of rows) {
            const d = detailById.get(s.skuId);
            if (!d) { onlyInList.push(s.skuId); continue; }
            compared += 1;
            const diffs = [];
            const cmp = (field, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ field, list: a, detail: b }); };
            cmp('basePriceInfo.price', s.basePriceInfo.price, d.basePriceInfo?.price);
            cmp('basePriceInfo.originalPrice', s.basePriceInfo.originalPrice, d.basePriceInfo?.originalPrice);
            cmp('baseStockInfos (whcode → stock)', stockMap(s), stockMap(d));
            for (const k of ['available', 'buyable', 'freeze', 'deleted']) cmp(k, s[k], d[k]);
            if (diffs.length === 0) equal += 1;
            else differences.push({ skuId: s.skuId, itemId, differences: diffs });
        }
        const listed = new Set(rows.map((r) => r.skuId));
        for (const d of detailById.keys()) if (!listed.has(d)) inDetailNotRead.push(d);
    }
    return {
        itemsAsked: byItem.size, skusCompared: compared, skusEqual: equal, differences, onlyInList, inDetailNotRead,
        fieldsCompared: ['basePriceInfo.price', 'basePriceInfo.originalPrice', 'baseStockInfos (whcode → stock)', 'available', 'buyable', 'freeze', 'deleted'],
    };
}
