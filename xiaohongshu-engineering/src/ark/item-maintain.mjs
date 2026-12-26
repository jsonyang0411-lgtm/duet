// 商品 · 维护类写入共用 (删除 / 会员价 / 物流模板与发货时间 / 运费模板): the ids, the page's row facts these writes read beyond src/ark/item-write.mjs, and the strict readers of
// the answers they read. Pure — no browser, no network.
//
// The four writes come from the 商品管理 page (itemark: chunk 832 module 48723 for the composables and the page's refusals, chunk 2604 module 64534 for the modals, chunk 480 for the
// row cells, chunk 4306 for the toolbar). All of them go out with transform:false, so the wire is camelCase and the answer is {taskId?, failData?[]} where failData rows are the
// platform's "no" for an id and are NOT proof that nothing changed (src/commands/write-run.mjs). What each one reads before it sends is the page's own state: the list row of the item
// (search_item_v2, snake_case), the SKU rows (get_skus_by_item_ids, camelCase), the shop's freeze (check_freeze) and the platform's synchronous limit (get_common_config).
//
// Real reads of 2026-10-13 (one account, the shape only — see test/fixtures/item-maintain-shapes.json): the list row carries is_item_attend_activity, shipping_template_id (a 24-character
// id) and shipping_gross_weight (g); the SKU rows asked with {withLogisticsInfo, withDepositPreSaleInfo, withLockInfo, withItemLockInfo, withItemInfo} carry logisticsPlanId,
// deliveryTime {type, time, isPresale}, isChannel, isItemAttendActivity, isItemAttendPromotion, itemLockInfos, lockFields; a SKU without a member price has no membershipPrice key.

import { XhsError, usageError } from '../errors.mjs';
import { readItemRow, readSkuRows } from './item-write.mjs';

export const MAINTAIN_APP = 'itemark';

export const MAINTAIN_PATHS = Object.freeze({
    deleteSku: 'edith:/product/batch_delete_sku',
    memberSet: 'edith:/product/create_sku_price',
    memberCancel: 'edith:/product/delete_sku_price',
    memberRead: 'edith:/product/get_sku_price',
    logistics: 'edith:/product/batch_update_logistic_and_delivery_v3',
    shipping: 'edith:/product/batch_update_shipping_template_v3',
    rules: 'edith:/product/get_delivery_time_rules',
    templates: 'edith:/seller/list_carriage_template',
    plans: 'edith:/product/get_logistics_info',
});

/** At most this many objects (SKUs) in one run, whatever the platform's synchronous limit says (TASK: 一次运行的对象数上限 10). */
export const MAX_OBJECTS = 10;

/**
 * The detail options the maintenance writes read the SKUs with. The page's own modals ask get_skus_by_item_ids with other sets; this one is the union that carries every field read
 * here (probe 2026-10-13: logisticsPlanId, logisticsInfo, deliveryTime, isChannel and — with the lock options — isItemAttendActivity, isItemAttendPromotion, itemLockInfos, lockFields).
 */
export const MAINTAIN_SKU_OPTION = Object.freeze({
    withLogisticsInfo: true, withDepositPreSaleInfo: true, withLockInfo: true, withItemLockInfo: true, withItemInfo: true,
});

/** The list row's unionType 1 is a 组合品 (the page's `lP`). */
export const UNION_TYPE = 1;

const ID = /^[A-Za-z0-9_-]+$/;
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function need(row, key, type, label) {
    const v = row?.[key];
    const good = type === 'integer' ? Number.isSafeInteger(v) : type === 'array' ? Array.isArray(v) : typeof v === type;   // eslint-disable-line valid-typeof
    if (!good) throw changed(`${label} has no usable "${key}" (${type})`);
    return v;
}

// ════════ the options ════════

/** One id option: required, texts of letters, digits, `_` and `-` only (nothing that could carry a second value or a path). */
export function checkId(value, flag, hint = '') {
    const v = String(value ?? '').trim();
    if (!ID.test(v)) throw usageError(`${flag} is required and must be an id (letters, digits, "_" and "-")${hint ? `; ${hint}` : ''}`);
    return v;
}

/** The SKU ids of `--sku-id`: 1 to MAX_OBJECTS distinct ids (an empty list is "no SKU option": the caller decides what that means). */
export function checkSkuIds(list) {
    const ids = list.map((x) => String(x).trim());
    if (ids.some((x) => !ID.test(x))) throw usageError('--sku-id must be SKU ids (letters, digits, "_" and "-")');
    if (new Set(ids).size !== ids.length) throw usageError('the same SKU is given twice');
    if (ids.length > MAX_OBJECTS) throw usageError(`at most ${MAX_OBJECTS} --sku-id per run`);
    return ids;
}

/** "12.34" 元 → 1234 分: digits, at most two decimals (used for the amounts of a message only). */
export const fenOfYuan = (fen) => `${Math.trunc(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;

// ════════ rows ════════

/**
 * The list row of ONE item in the fields the writes here read. `activity` (is_item_attend_activity) is the 设置物流模板 modal's filter; `shipping` (shipping_template_id and
 * shipping_gross_weight, in grams) is what the 运费模板 write reads back — both are asked for only by the write that needs them, so a row without one does not stop another write.
 * Returns null when the list did not carry the item.
 */
export function readMaintainItem(rows, itemId, { activity = false, shipping = false } = {}) {
    const item = readItemRow(rows, itemId);
    if (!item) return null;
    const row = rows[0];
    const label = `item ${itemId}`;
    if (activity) item.activity = need(row, 'is_item_attend_activity', 'boolean', label);
    if (shipping) {
        item.shippingTemplateId = need(row, 'shipping_template_id', 'string', label);
        item.shippingGrossWeight = need(row, 'shipping_gross_weight', 'integer', label);
    }
    return item;
}

/** deliveryTime of a SKU row: {type, time, isPresale} — type a whole number; time a text or absent (the platform leaves it out for some types); isPresale a boolean or absent. */
export function readDeliveryTime(value, label) {
    if (!isObject(value)) throw changed(`${label} has no deliveryTime object`);
    const type = need(value, 'type', 'integer', `${label} (deliveryTime)`);
    const t = value.time;
    if (t !== undefined && t !== null && typeof t !== 'string') throw changed(`${label}: deliveryTime.time is neither a text nor absent`);
    const p = value.isPresale;
    if (p !== undefined && p !== null && typeof p !== 'boolean') throw changed(`${label}: deliveryTime.isPresale is not a boolean`);
    return { type, time: typeof t === 'string' ? t : null, isPresale: typeof p === 'boolean' ? p : null };
}

/**
 * The SKU rows of ONE item with the page's lock fields (readSkuRows) and, on request, what the maintenance writes add: `logistics` (logisticsPlanId, deliveryTime, isChannel) and
 * `member` (basePriceInfo.membershipPrice, 分 — null for a SKU that has none: the platform leaves the key out, and the page reads only a number above 0 as a member price).
 */
export function readMaintainSkus(data, itemId, { logistics = false, member = false } = {}) {
    const base = readSkuRows(data, itemId, { withLocks: true });
    const raw = data.skusMap[String(itemId)];
    return base.map((s, i) => {
        const r = raw[i];
        const label = `SKU ${i + 1} of item ${itemId}`;
        const out = { ...s };
        if (logistics) {
            out.channel = need(r, 'isChannel', 'boolean', label);
            out.logisticsPlanId = need(r, 'logisticsPlanId', 'string', label);
            out.deliveryTime = readDeliveryTime(r.deliveryTime, label);
        }
        if (member) {
            const m = r.basePriceInfo.membershipPrice;
            if (m === undefined || m === null || m === 0) out.membershipPrice = null;
            else if (Number.isSafeInteger(m) && m > 0) out.membershipPrice = m;
            else throw changed(`${label}: basePriceInfo.membershipPrice is neither absent nor a whole number of 分 above 0`);
        }
        return out;
    });
}

/**
 * The item's list answer after a delete: the item may be gone from it, so an empty list is a real answer — an `items` array that is there (empty or not), or no `items` key with a
 * `total` of 0 (the platform leaves an empty list's key out). Anything else is a changed answer.
 */
export function readListAfter(data, itemId) {
    if (!isObject(data)) throw changed('the item list answer has no data object');
    let rows;
    if (Array.isArray(data.items)) rows = data.items;
    else if (data.items === undefined && data.total === 0) rows = [];
    else throw changed('the item list answer has no "items" list and no total of 0; a missing list is not an empty result');
    if (rows.some((r) => String(r?.item_id) !== String(itemId))) throw changed('the list answered an item that was not asked for; the item_ids filter was not applied');
    if (rows.length > 1) throw changed(`the list answered ${rows.length} rows for one item id`);
    if (rows.length === 0) return { listed: false, deleted: null };
    return { listed: true, deleted: need(rows[0], 'deleted', 'boolean', `item ${itemId}`) };
}

/**
 * The SKUs of the item after a delete, from get_skus_by_item_ids: a map that does not carry the item (or carries []) has no SKUs; rows say `deleted`. The map itself must be there:
 * an answer without skusMap is a changed answer, not "no SKUs".
 */
export function readSkusAfter(data, itemId) {
    const map = data?.skusMap;
    if (!isObject(map)) throw changed('the SKU answer has no "skusMap" object; missing SKUs are not an empty result');
    const list = map[String(itemId)];
    if (list === undefined || list === null) return { present: false, rows: [] };
    if (!Array.isArray(list)) throw changed(`the SKU answer's list for item ${itemId} is not a list`);
    return {
        present: true,
        rows: list.map((s, i) => ({ skuId: need(s, 'skuId', 'string', `SKU ${i + 1} of item ${itemId}`), deleted: need(s, 'deleted', 'boolean', `SKU ${i + 1} of item ${itemId}`) })),
    };
}

// ════════ the page's refusals ════════

/** The page's lock lookup for a DELETE_SKU lock on an ITEM row: `find(lockField === DELETE_SKU)` — any dimension, as the page's validator `q` does (module 48723 @10079). */
export const itemDeleteLock = (locks) => locks.find((l) => l.field === 'DELETE_SKU') ?? null;

// ════════ get_sku_price ════════

/**
 * POST get_sku_price {skuId} → data {baseResponse: {success, code}, taxType, price?}. `price` ({preTax, postTax, tax, taxRate}, 分 and the rate as sent) is there only for a SKU
 * that has a member price — seen 2026-10-13 for a SKU without one: {baseResponse, taxType} and no `price` at all. The page then reads an empty object and 0 for every field;
 * this reader says `present: false` instead and leaves the decision to the caller.
 */
export function readSkuPriceDetail(data) {
    if (!isObject(data)) throw changed('get_sku_price: the answer\'s data is not an object');
    const inner = data.baseResponse;
    if (inner !== undefined) {
        if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed('get_sku_price: data.baseResponse is not a {success, code} verdict');
        if (inner.success !== true) {
            throw new XhsError('PLATFORM_ERROR', `get_sku_price answered ok but its inner response says failure (code ${inner.code ?? '-'}): ${inner.msg || inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
        }
    }
    if (data.taxType !== undefined && !Number.isSafeInteger(data.taxType)) throw changed('get_sku_price: taxType is not a whole number');
    const price = data.price;
    if (price === undefined || price === null) return { present: false, taxType: data.taxType ?? null };
    if (!isObject(price)) throw changed('get_sku_price: price is not an object');
    const money = (k) => {
        const v = price[k];
        if (v === undefined || v === null) return null;
        if (!Number.isSafeInteger(v) || v < 0) throw changed(`get_sku_price: price.${k} is not a whole number of 分, 0 or more`);
        return v;
    };
    let taxRate = null;
    if (price.taxRate !== undefined && price.taxRate !== null) {
        if (typeof price.taxRate !== 'number' || !Number.isFinite(price.taxRate) || price.taxRate < 0) throw changed('get_sku_price: price.taxRate is not a number, 0 or more');
        taxRate = price.taxRate;
    }
    return { present: true, taxType: data.taxType ?? null, preTax: money('preTax'), postTax: money('postTax'), tax: money('tax'), taxRate };
}

// ════════ get_delivery_time_rules ════════

/**
 * POST get_delivery_time_rules {logisticsPlanId, itemIds, skuIds} → data {rules: [{existing[], presale[]}], skuReason[], itemReason[]}. The page reads rules[0] (module 64534
 * @84773): `existing` rows {timeType 3 (当日发货, value is the cut-off hour, not a number of hours) | 4 (value hours), isDefault}, `presale` rows {timeType 4 (relative) | 5 (fixed),
 * min, max in hours}; days are ceil(min / 24) .. floor(max / 24), raised to min when max came out lower. A reason row is an id the platform does not let be switched to 预售
 * (code 2 with notSupportPreSaleMsg). When the page cannot read the rules it falls back to a 48-hour list and no presale — a display default, not copied: an unreadable answer stops here.
 */
export function readDeliveryRules(data) {
    if (!isObject(data)) throw changed('get_delivery_time_rules: the answer\'s data is not an object');
    const rules = data.rules;
    if (!Array.isArray(rules) || rules.length === 0) throw changed('get_delivery_time_rules: the answer has no "rules" list with a rule; the page reads the first');
    const rule = rules[0];
    if (!isObject(rule)) throw changed('get_delivery_time_rules: the first rule is not an object');
    const existing = need(rule, 'existing', 'array', 'get_delivery_time_rules rule').map((e, i) => {
        const label = `get_delivery_time_rules existing ${i + 1}`;
        const timeType = need(e, 'timeType', 'integer', label);
        if (timeType !== 3 && timeType !== 4) throw changed(`${label} has timeType ${timeType}: the page knows 3 (当日发货) and 4 (hours) only`);
        return { timeType, value: need(e, 'value', 'integer', label), isDefault: need(e, 'isDefault', 'boolean', label) };
    });
    const presale = need(rule, 'presale', 'array', 'get_delivery_time_rules rule').map((e, i) => {
        const label = `get_delivery_time_rules presale ${i + 1}`;
        const timeType = need(e, 'timeType', 'integer', label);
        if (timeType !== 4 && timeType !== 5) throw changed(`${label} has timeType ${timeType}: the page knows 4 (relative) and 5 (fixed) only`);
        const min = need(e, 'min', 'number', label);
        const max = need(e, 'max', 'number', label);
        if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < 0) throw changed(`${label}: min and max are not hours, 0 or more`);
        const minDays = Math.ceil(min / 24);
        let maxDays = Math.floor(max / 24);
        if (minDays > maxDays) maxDays = minDays;
        return { kind: timeType === 4 ? 'relative' : 'fixed', minDays, maxDays };
    });
    const reasons = [];
    for (const key of ['skuReason', 'itemReason']) {
        for (const r of need(data, key, 'array', 'get_delivery_time_rules')) {
            if (!isObject(r)) throw changed(`get_delivery_time_rules: a ${key} row is not an object`);
            reasons.push({
                source: key,
                id: typeof r.productId === 'string' ? r.productId : null,
                code: Number.isSafeInteger(r.code) ? r.code : null,
                message: typeof r.notSupportPreSaleMsg === 'string' ? r.notSupportPreSaleMsg : null,
            });
        }
    }
    return { existing, presale, supportPreSale: reasons.length === 0, reasons };
}

// ════════ list_carriage_template ════════

/**
 * GET seller/list_carriage_template?pageNo=1&pageSize=1000 → data {success, templates[], totalCount}. The page maps each to {templateId, costType} (costType 1 by piece, 2 by weight —
 * the page asks a weight only for 2). Rows also carry the seller's id and name, which are not read.
 */
export function readCarriageTemplates(data) {
    if (!isObject(data)) throw changed('list_carriage_template: the answer\'s data is not an object');
    if (data.success !== undefined && data.success !== true) {
        throw new XhsError('PLATFORM_ERROR', 'list_carriage_template answered ok but its data says success: false', { platformStated: true, responseReceived: true });
    }
    const list = data.templates;
    if (!Array.isArray(list)) throw changed('list_carriage_template: the answer has no "templates" list; a missing list is not "no templates"');
    const seen = new Set();
    return list.map((t, i) => {
        const label = `list_carriage_template ${i + 1}`;
        const templateId = need(t, 'templateId', 'string', label);
        if (templateId === '') throw changed(`${label} has an empty templateId`);
        if (seen.has(templateId)) throw changed(`${label}: template ${templateId} appears twice`);
        seen.add(templateId);
        return { templateId, costType: need(t, 'costType', 'integer', label) };
    });
}

// ════════ the write answers ════════

/** The synchronous answer's `data`: a task id means the platform took the request as the asynchronous form, which none of these writes asks for. */
export function taskIdOf(data) {
    const t = data?.taskId;
    return typeof t === 'string' && t !== '' ? t : null;
}
