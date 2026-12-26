// 商品 · 库存管理 (普通库存 / 渠道库存 / 活动库存): request builders, filter validation, row shapes and row checks. Pure — no browser, no network.
//
// SCOPE. This is the inventory-management list of the three tabs of /app-item/stock: POST product/stock/search_sku, the request
// those pages send (captured 2026-09-29; docs/VALIDATION.md §二十四). It is NOT product/search_sku, the item-centric SKU detail
// search that the coupon detail, the product list and the purchase-limit pages call (`searchFilter.itemIds`, detail options for
// price / logistics / brand): reading the SKUs of the items a coupon covers is that endpoint's job, not inventory management,
// and the two are not mixed here. Nothing in this module changes a stock: adjust_sku_stock, batch_clear_sku_stock and the other
// writes of the page are not built, and are not in the read guard's registry.
//
// What the platform does that a caller must not be fooled by (each probed with guarded reads on the real platform):
//   * a SORT it does not understand is dropped without a word: searchOrder.order "ascend", "descend" and "ASC" answer in the
//     default order — only "asc" and "desc" sort (by sku_stock_qty, the one sortable column). An unknown sortField is a server error;
//   * paging under a sort is not stable: many SKUs tie on stock, and reading pages of a sorted list repeated hundreds of rows and
//     skipped as many others (compared by sku id). Unsorted paging was exact. A sorted read is safest as ONE page;
//   * "buyable": -1 is a server error (the page leaves the field out for "all"); a stockType other than 1 / 3 is IGNORED (answers as
//     no filter); `whcode` (singular) is ignored, `whcodes` (a list) applies;
//   * on the common tab `total` counted ONE MORE than the rows the list returned (the channel tab's total equals its rows). Checked
//     against the item list: its sku_count sums to the ROWS, not to the total, for every item, and each item's total_stock equals the
//     sum of its rows' stock — so no SKU is missing, one counted hit was dropped by the platform (probably a deleted SKU);
//   * searches deeper than 10000 rows (pageNo × pageSize) are refused: "限制搜索：检索深度不能超过10000条数据";
//   * stock is in 件 (units); reservedStock is the part of it that is reserved.

import { XhsError, usageError } from '../errors.mjs';
import { checkFieldFilter, filterEntry, settle, uncheckedCondition, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';

export const STOCK_APP = 'itemark';

export const STOCK_PATHS = Object.freeze({
    list: 'edith:/product/stock/search_sku',
    warehouses: 'edith:/product/query_warehouse',
});

export const STOCK_TABS = Object.freeze(['common', 'channel', 'activity']);
/** The platform refuses a search deeper than this many rows (pageNo × pageSize). */
export const SEARCH_DEPTH_MAX = 10000;
/** The largest page this tool asks for (the platform answered 2000 in one page, and up to the depth limit). */
export const STOCK_PAGE_MAX = 2000;
/** The one sortable column of the page ("在仓库存"). */
export const SORT_FIELD = 'sku_stock_qty';
export const ACTIVITY_TYPES = Object.freeze({ 1: '直播间秒杀', 2: '限时购', 3: 'Draw潮流抽签', 4: '平台限时特价', 5: '新人价' });

const COMMON_ONLY = ['low', 'out-of-stock', 'on-shelf', 'union-type', 'warehouse', 'stock-way', 'sort'];
const ACTIVITY_ONLY = ['activity-status', 'activity-type', 'activity-keyword'];

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);

/**
 * The filters of one run, validated. Nothing is sent for a value the platform would silently ignore or answer with a server error
 * (a sort direction it does not know, a stock mode other than 1 / 3, buyable -1): those are refused here, before a request.
 * Option names are the CLI's (`out-of-stock`, `on-shelf`, …). The rules follow the page's own form (which filters each tab shows).
 */
export function stockFilters(o = {}) {
    const tab = o.tab ?? 'common';
    if (!STOCK_TABS.includes(tab)) throw usageError(`--tab must be one of ${STOCK_TABS.join(', ')} (got "${tab}")`);
    const has = (k) => o[k] !== undefined && o[k] !== false;
    for (const k of COMMON_ONLY) if (has(k) && tab === 'activity') throw usageError(`--${k} applies to the common and channel tabs, not the activity tab`);
    for (const k of ACTIVITY_ONLY) if (has(k) && tab !== 'activity') throw usageError(`--${k} applies to the activity tab (--tab activity)`);
    if (has('stock-mode') && tab !== 'channel') throw usageError('--stock-mode applies to the channel tab (--tab channel)');
    if (o.low && o['out-of-stock']) throw usageError('give --low or --out-of-stock, not both (the page unchecks one when the other is checked)');

    const f = {
        tab, low: Boolean(o.low), outOfStock: Boolean(o['out-of-stock']), onShelf: null, unionType: null, warehouse: null, stockWay: null, stockMode: null,
        keyword: '', codes: [], sort: null, activityStatus: null, activityType: null, activityKeyword: '',
    };
    if (o['on-shelf'] !== undefined) {
        const v = String(one(o['on-shelf']));
        if (v !== 'true' && v !== 'false') throw usageError(`--on-shelf takes true or false (got "${v}"); "all" is no option: leave it out (the platform answers buyable -1 with a server error)`);
        f.onShelf = v === 'true';
    }
    if (o['union-type'] !== undefined) {
        const v = String(one(o['union-type']));
        if (v === 'single' || v === '0') f.unionType = 0;
        else if (v === 'combo' || v === '1') f.unionType = 1;
        else throw usageError(`--union-type takes single or combo (got "${v}")`);
    }
    if (o.warehouse !== undefined) {
        const v = String(one(o.warehouse)).trim();
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(v)) throw usageError(`--warehouse takes a warehouse code such as CPartner (got "${v.slice(0, 40)}"); "xhs stock --warehouses" lists them`);
        f.warehouse = v;
    }
    if (o['stock-way'] !== undefined) {
        const v = String(one(o['stock-way']));
        if (!['normal', 'multi', 'step'].includes(v)) throw usageError(`--stock-way takes normal, multi or step (got "${v}")`);
        f.stockWay = v;
    }
    if (o['stock-mode'] !== undefined) {
        const v = String(one(o['stock-mode']));
        if (v === 'shared' || v === '1') f.stockMode = 1;
        else if (v === 'independent' || v === '3') f.stockMode = 3;
        else throw usageError(`--stock-mode takes shared or independent (got "${v}"); the platform ignores any other stock mode`);
    }
    if (o.keyword !== undefined) {
        const v = String(one(o.keyword)).trim();
        if (v === '' || v.length > 60) throw usageError('--keyword takes a non-empty text of at most 60 characters');
        f.keyword = v;
    }
    if (o.code !== undefined) {
        const codes = [...new Set([].concat(o.code).flatMap((c) => String(c).split(/[,，]/)).map((c) => c.trim()).filter(Boolean))];
        if (codes.length === 0 || codes.length > 50) throw usageError('--code takes 1 to 50 codes (barcode, item id, sku id, article or merchant number), comma-separated or repeated');
        for (const c of codes) if (!/^\S{1,64}$/.test(c)) throw usageError(`--code "${c.slice(0, 40)}" is not a code (no spaces, at most 64 characters)`);
        f.codes = codes;
    }
    if (o.sort !== undefined) {
        const v = String(one(o.sort));
        if (v !== 'stock:asc' && v !== 'stock:desc') throw usageError(`--sort takes stock:asc or stock:desc (got "${v}"): stock is the one sortable column, and the platform silently ignores any direction but asc / desc`);
        f.sort = { sortField: SORT_FIELD, order: v === 'stock:asc' ? 'asc' : 'desc' };
    }
    if (o['activity-status'] !== undefined) {
        const v = String(one(o['activity-status']));
        if (v === 'not-started' || v === '0') f.activityStatus = 0;
        else if (v === 'running' || v === '1') f.activityStatus = 1;
        else throw usageError(`--activity-status takes not-started or running (got "${v}")`);
    }
    if (o['activity-type'] !== undefined) {
        const v = String(one(o['activity-type']));
        if (!/^[1-5]$/.test(v)) throw usageError(`--activity-type takes ${Object.entries(ACTIVITY_TYPES).map(([k, n]) => `${k} (${n})`).join(', ')} (got "${v}")`);
        f.activityType = Number(v);
    }
    if (o['activity-keyword'] !== undefined) {
        const v = String(one(o['activity-keyword'])).trim();
        if (v === '' || v.length > 60) throw usageError('--activity-keyword takes a non-empty text of at most 60 characters');
        f.activityKeyword = v;
    }
    return f;
}

/**
 * The body of one page of the list, as the page sends it (key order and all): searchOrder (only when sorting), searchFilter,
 * searchSkuDetailOption, pageNo, pageSize. The common and channel tabs send isChannel and lowInventory every time
 * (lowInventory false by default); the activity tab sends onlyActivitySkus and asks for the activity info too.
 */
export function stockListBody(f, { page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    if (page * pageSize > SEARCH_DEPTH_MAX) throw usageError(`the platform refuses a search deeper than ${SEARCH_DEPTH_MAX} rows (pageNo × pageSize = ${page * pageSize}): narrow it with filters`);
    if (f.tab === 'activity') {
        const flt = { onlyActivitySkus: true };
        if (f.keyword) flt.keyword = f.keyword;
        if (f.codes.length) flt.keywords = f.codes.join('，');
        if (f.activityStatus !== null) flt.activityStatus = f.activityStatus;
        if (f.activityType !== null) flt.activityType = f.activityType;
        if (f.activityKeyword) flt.activityKeyword = f.activityKeyword;
        return { searchFilter: flt, searchSkuDetailOption: { withActivityInfo: true, withSkuDetail: true, withItemInfo: true }, pageNo: page, pageSize };
    }
    const flt = { isChannel: f.tab === 'channel' };
    if (f.warehouse) flt.whcodes = [f.warehouse];
    if (f.stockWay === 'normal') { flt.enableMultiWarehouse = false; flt.enableStepPresaleDelivery = false; }
    else if (f.stockWay === 'multi') flt.enableMultiWarehouse = true;
    else if (f.stockWay === 'step') flt.enableStepPresaleDelivery = true;
    if (f.keyword) flt.keyword = f.keyword;
    if (f.codes.length) flt.keywords = f.codes.join('，');
    if (f.onShelf !== null) flt.buyable = f.onShelf;
    if (f.unionType !== null) flt.unionType = f.unionType;
    flt.lowInventory = f.low;
    if (f.tab === 'channel' && f.stockMode !== null) flt.stockType = f.stockMode;
    if (f.outOfStock) flt.outOfInventory = true;
    return { ...(f.sort ? { searchOrder: f.sort } : {}), searchFilter: flt, searchSkuDetailOption: { withSkuDetail: true, withItemInfo: true }, pageNo: page, pageSize };
}

/** query_warehouse's body as the page sends it: every warehouse, one page of up to 1000. */
export const warehouseBody = () => ({ pageNo: 1, pageSize: 1000 });

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

const STOCK_FIELDS = [
    'skuId', 'itemId', 'itemName', 'skuName', 'variantName', 'barcode', 'erpCode', 'scskuCode',
    'buyable', 'available', 'freeze', 'itemFreeze', 'deleted', 'isChannel', 'unionType',
    'stockType', 'stockHavingType', 'enableMultiWarehouse', 'stepPresaleDeliveryType', 'whcode', 'whcodes',
];
const WAREHOUSE_FIELDS = ['whcode', 'whcodeCN', 'stock', 'reservedStock', 'mainStock', 'init'];

/**
 * One SKU for a caller: who it is, what state it is in, and its stock per warehouse (件). Names are the platform's (camelCase, like
 * `item`'s SKUs). Left out on purpose: images, attributes, prices, logistics, brand, the seller id — --raw returns the row whole.
 */
export function stockRow(s) {
    return {
        ...pick(s, STOCK_FIELDS),
        baseStockInfos: (Array.isArray(s?.baseStockInfos) ? s.baseStockInfos : []).map((b) => pick(b, WAREHOUSE_FIELDS)),
        ...(Array.isArray(s?.activityInfos) ? { activityInfos: s.activityInfos } : {}),
    };
}

/**
 * The stock of a SKU: the sum of its per-warehouse stock (verified against the item list's total_stock, item by item). A SKU with no
 * per-warehouse records (`baseStockInfos: []`) has NO KNOWN stock — null, not 0: the platform has never said that an empty list means
 * "none in stock" (the account read has no such SKU; the page's own cell shows 0 for it, which is a display fallback, not an answer), so
 * a check that needs the stock does not count such a row as out of stock, low, or in a sort order.
 */
export const skuStock = (s) => (Array.isArray(s?.baseStockInfos) && s.baseStockInfos.length > 0 ? s.baseStockInfos.reduce((a, b) => a + b.stock, 0) : null);

const NO_STOCK_INFO = 'the SKU has no per-warehouse stock records (baseStockInfos is empty): the platform has not said that means none in stock, so its stock is unknown, not 0';
/** What the alarm setting does NOT establish about the 低库存 filter — every low-stock verdict is at most `partial` while these are open. */
const lowRuleUnconfirmed = ({ enabled, threshold }) => `the rows are held to "stock ≤ ${threshold}", the page's wording for the custom alarm (当销售中任一商品库存小于等于 N 时), not a rule the platform states for this filter. `
    + 'Not established: whether it is < or ≤; whether only on-sale SKUs count; whether the platform\'s own smart alarm also feeds the filter. '
    + (enabled ? 'The behaviour with the alarm on has not been observed (the account it was verified on has it off).'
        : 'The alarm is off, and the page then greys the filter out, so this answer is behaviour outside what the page offers (observed: the SKUs at stock 0).');
const STEP_CONDITION_UNCHECKED = 'the "normal" way sends two conditions (enableMultiWarehouse false and enableStepPresaleDelivery false) and only the first is held to the rows: the row field stepPresaleDeliveryType (0 or, on the page, 1 现货 / 2 预售) has not been shown to be the row form of the second, and no step-presale SKU has been seen on the checked account, so a row that ignored that condition would not stand out';

/**
 * Every row must name itself, and (on the common and channel tabs) carry its stock per warehouse as numbers: a stock list without
 * stock is a changed answer, not a row to skip. The activity tab's rows have never been seen, so only their id is required there.
 */
export function assertStockRows(rows, tab, name = 'the stock list') {
    rows.forEach((s, i) => {
        if (s === null || typeof s !== 'object' || typeof s.skuId !== 'string' || s.skuId === '') {
            throw new XhsError('SCHEMA_MISMATCH', `${name}: row ${i + 1} has no skuId; a row that does not name itself cannot be listed or checked`, { hint: 'The response shape may have changed. Nothing was returned.' });
        }
        if (tab === 'activity') return;
        const b = s.baseStockInfos;
        if (!Array.isArray(b) || b.some((w) => w === null || typeof w !== 'object' || typeof w.stock !== 'number' || !Number.isFinite(w.stock) || typeof w.whcode !== 'string')) {
            throw new XhsError('SCHEMA_MISMATCH', `${name}: SKU ${s.skuId} has no per-warehouse stock (baseStockInfos with numeric stock); a stock list without stock is a changed answer`,
                { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
        }
    });
    return rows;
}

const bad = (what, row, why = 'the platform did not apply that filter') => new XhsError('SCHEMA_MISMATCH', `the stock list returned a row that does not satisfy ${what}; ${why}`,
    { hint: `SKU ${row?.skuId ?? '?'}. Nothing was returned.` });

/**
 * Check the rows read against the filters that were sent, and REPORT what could and could not be checked (src/filter-report.mjs).
 * A row that cannot satisfy a filter the platform is known to apply means it did not apply it: an error, not a smaller list.
 * What cannot be judged from the rows — a low-stock rule that depends on the account's alarm setting, the activity tab (no row of it
 * has been seen), a keyword matched on a field the row does not carry — is reported as such, with the reason.
 */
export function checkStockRows(rows, f, { alarm = null } = {}) {
    assertStockRows(rows, f.tab);
    const entries = [];
    const push = (e) => { entries.push(e); return e; };
    if (f.tab === 'activity') {
        const asked = [{ filter: 'activity tab (onlyActivitySkus)', asked: true }];
        if (f.keyword) asked.push({ filter: 'keyword', asked: f.keyword });
        if (f.codes.length) asked.push({ filter: 'code', asked: f.codes });
        if (f.activityStatus !== null) asked.push({ filter: 'activity status', asked: f.activityStatus });
        if (f.activityType !== null) asked.push({ filter: 'activity type', asked: f.activityType });
        if (f.activityKeyword) asked.push({ filter: 'activity keyword', asked: f.activityKeyword });
        return unverifiedFilters(asked, rows.length, 'no activity SKU has ever been seen on the checked account (the tab answers an empty list), so the rows of this tab have no known rule to be held to this filter');
    }
    const isChannel = f.tab === 'channel';
    push(checkFieldFilter(rows, { filter: 'tab', asked: f.tab, rule: `isChannel is ${isChannel} (the ${f.tab} tab)`, field: 'isChannel', holds: (v) => v === isChannel, describe: `the ${f.tab} tab` }));
    if (f.outOfStock) {
        const e = filterEntry('out of stock', true, 'the SKU\'s stock (the sum over its warehouses) is 0 or less');
        for (const s of rows) {
            const stock = skuStock(s);
            if (stock === null) { unverifiedRow(e, 'no_stock_info', NO_STOCK_INFO); continue; }
            if (stock > 0) throw bad('--out-of-stock', s);
            e.rows_checked += 1;
        }
        push(settle(e, rows.length));
    }
    if (f.low) {
        if (!alarm || alarm.available !== true) {
            push(unverifiedFilters([{ filter: 'low stock', asked: true }], rows.length,
                `the rule is "stock at or below the account's low-inventory alarm threshold" and ${alarm ? alarm.reason : 'the alarm setting was not read'}, so the rows have nothing to be held to`)[0]);
        } else {
            const { enabled, threshold } = alarm;
            const e = filterEntry('low stock', true, `the SKU's stock (the sum over its warehouses) is at or below the alarm threshold ${threshold} (the alarm is ${enabled ? 'on' : 'off'})`);
            for (const s of rows) {
                const v = skuStock(s);
                if (v === null) unverifiedRow(e, 'no_stock_info', NO_STOCK_INFO);
                else if (v <= threshold) e.rows_checked += 1;
                else unverifiedRow(e, 'above_threshold', `a row's stock is above the alarm threshold ${threshold}: either the platform applies a rule this command does not know, or it did not apply the filter`);
            }
            settle(e, rows.length);
            push(uncheckedCondition(e, rows.length, lowRuleUnconfirmed(alarm)));
        }
    }
    if (f.onShelf !== null) push(checkFieldFilter(rows, { filter: 'on shelf', asked: f.onShelf, rule: `buyable is ${f.onShelf}`, field: 'buyable', holds: (v) => v === f.onShelf, describe: `--on-shelf ${f.onShelf}` }));
    if (f.unionType !== null) push(checkFieldFilter(rows, { filter: 'union type', asked: f.unionType, rule: `unionType is ${f.unionType}`, field: 'unionType', holds: (v) => v === f.unionType, describe: `--union-type ${f.unionType}` }));
    if (f.warehouse) {
        push(checkFieldFilter(rows, {
            filter: 'warehouse', asked: f.warehouse, rule: 'one of the SKU\'s warehouses (baseStockInfos[].whcode) is the asked one', field: 'baseStockInfos',
            holds: (v) => Array.isArray(v) && v.some((w) => w?.whcode === f.warehouse), describe: `--warehouse ${f.warehouse}`,
        }));
    }
    if (f.stockWay === 'normal' || f.stockWay === 'multi') {
        const multi = f.stockWay === 'multi';
        const e = checkFieldFilter(rows, { filter: 'stock way', asked: f.stockWay, rule: `enableMultiWarehouse is ${multi}`, field: 'enableMultiWarehouse', holds: (v) => v === multi, describe: `--stock-way ${f.stockWay}` });
        push(multi ? e : uncheckedCondition(e, rows.length, STEP_CONDITION_UNCHECKED));
    } else if (f.stockWay === 'step') {
        push(unverifiedFilters([{ filter: 'stock way', asked: 'step' }], rows.length, 'no step-presale SKU has ever been seen on the checked account, so there is no row rule for it')[0]);
    }
    if (f.stockMode !== null) push(checkFieldFilter(rows, { filter: 'stock mode', asked: f.stockMode, rule: `stockType is ${f.stockMode}`, field: 'stockType', holds: (v) => v === f.stockMode, describe: `--stock-mode ${f.stockMode}` }));
    if (f.keyword) {
        const e = filterEntry('keyword', f.keyword, 'the item name, SKU name or variant name contains the keyword (case-insensitive)');
        const needle = f.keyword.toLowerCase();
        for (const s of rows) {
            const names = [s.itemName, s.skuName, s.variantName].filter((x) => typeof x === 'string');
            if (names.length === 0) unverifiedRow(e, 'field_missing', 'itemName, skuName and variantName are all absent');
            else if (names.some((n) => n.toLowerCase().includes(needle))) e.rows_checked += 1;
            else unverifiedRow(e, 'matched_on_unseen_field', 'the row does not contain the keyword in the fields it carries; the platform may have matched a field the row does not show — or ignored the keyword');
        }
        push(settle(e, rows.length));
    }
    if (f.codes.length) {
        const e = filterEntry('code', f.codes, 'the barcode, item id, sku id, article or merchant number equals one of the codes');
        const want = new Set(f.codes.map((c) => c.toLowerCase()));
        for (const s of rows) {
            const have = [s.skuId, s.itemId, s.barcode, s.erpCode, s.scskuCode].filter((x) => typeof x === 'string' && x !== '').map((x) => x.toLowerCase());
            if (have.some((x) => want.has(x))) e.rows_checked += 1;
            else unverifiedRow(e, 'matched_on_unseen_field', 'none of the codes the row carries (skuId, itemId, barcode, erpCode, scskuCode) equals an asked code; the platform may have matched a code the row does not show — or ignored the filter');
        }
        push(settle(e, rows.length));
    }
    if (f.sort) {
        const asc = f.sort.order === 'asc';
        const e = filterEntry('sort', `stock:${f.sort.order}`, `the SKU stock (the sum over its warehouses) is ${asc ? 'non-decreasing' : 'non-increasing'} in the order returned`);
        let prev = null;
        let known = 0;
        for (const s of rows) {
            const v = skuStock(s);
            if (v === null) { unverifiedRow(e, 'no_stock_info', NO_STOCK_INFO); continue; }
            if (prev !== null && (asc ? v < prev : v > prev)) throw bad(`--sort stock:${f.sort.order}`, s, 'the platform did not sort as asked (it drops a direction it does not know without an error)');
            prev = v;
            known += 1;
        }
        e.rows_checked = known >= 2 ? known : 0;
        if (known === 1) e.unverifiable.push({ reason: 'too_few_rows', detail: 'one row with a known stock has no order to check', rows: 1 });
        push(settle(e, rows.length));
    }
    return entries;
}

/** query_warehouse → { warehouses: rows as sent, count }. The inner envelope is { success, code, data: [rows], count }. */
export function warehouseList(data, name = 'the warehouse list') {
    const inner = data;
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner) || inner.success !== true || !Array.isArray(inner.data)) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no successful inner list (success, data: [], count); nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    if (typeof inner.count !== 'number' || !Number.isFinite(inner.count)) throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no numeric count; a missing count is not zero`);
    return { warehouses: inner.data, count: inner.count, complete: inner.count === inner.data.length };
}

export const STOCK_UNITS = Object.freeze({
    stock: '件 (units) per warehouse; a SKU\'s stock is the sum over its warehouses, and an item\'s total_stock (the `items` list) is the sum over its SKUs — checked equal for every item. A SKU with no warehouse records (baseStockInfos: []) has no known stock: it is not counted as 0',
    reservedStock: '件, the reserved part',
});
