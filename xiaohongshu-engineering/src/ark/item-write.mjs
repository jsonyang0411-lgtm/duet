// 商品 · 写入共用 (改价, 上架 / 下架): the reads around a product write and the page's own refusals. Pure — no browser, no network.
//
// The 商品管理 page checks an item before it sends an edit (itemark chunk 832, module 48723: M K R V, and the state helpers of module 69717): a shop freeze, an item freeze, a promotion,
// the platform's locks (itemLockInfos: ON_SHELF OFF_SHELF PRICE PRICE_INCREASE PRICE_DECREASE …), an audit rejection or punishment, a union item. This module reproduces those
// checks on the rows the same page reads: the list row (search_item_v2, snake_case on the wire) for what is true of the ITEM, the SKU rows (get_skus_by_item_ids, camelCase) for what
// is true of the SKU. A field that is not there, or a lock in a shape nobody has seen, is SCHEMA_MISMATCH — the write is not judged on a guess.
//
// Two page reads that are not in the item commands are used here, both sent by the page when /app-item/list loads (capture 2026-09-28, item-shelf.capture.json):
//   POST product/check_freeze {}                      → data {response: {success, code}, sellerFreeze}
//   POST product/get_common_config {"configName":[25]} → data {response: {success, msg, code}, configInfo: {SYNC_BATCH_THRESHOLD: "15", …}}
// A selection of more than SYNC_BATCH_THRESHOLD units is sent by the page with an async flag and answered with a task id; this tool only sends the synchronous form, so a bigger
// selection is refused before anything is sent.

import { XhsError, usageError } from '../errors.mjs';

export const SHOP_PATHS = Object.freeze({ freeze: 'edith:/product/check_freeze', config: 'edith:/product/get_common_config' });
export const CONFIG_BODY = Object.freeze({ configName: [25] });
/** The detail options the price modal reads the SKUs with (adds isItemAttendActivity, isItemAttendPromotion, itemLockInfos, lockFields; probe 2026-10-09). */
export const PRICE_SKU_OPTION = Object.freeze({ withDepositPreSaleInfo: true, withLockInfo: true, withItemLockInfo: true });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function need(row, key, type, label) {
    const v = row?.[key];
    const good = type === 'integer' ? Number.isSafeInteger(v) : type === 'array' ? Array.isArray(v) : typeof v === type;   // eslint-disable-line valid-typeof
    if (!good) throw changed(`${label} has no usable "${key}" (${type})`);
    return v;
}

function innerVerdict(data, label) {
    const inner = data?.response;
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed(`${label}: the answer has no response.success verdict`);
    if (inner.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `${label} answered ok but its inner response says failure (code ${inner.code ?? '-'}): ${inner.msg || inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
}

/** check_freeze → whether the whole shop is frozen (the page then refuses every edit). */
export function readSellerFreeze(data) {
    if (!isObject(data)) throw changed('check_freeze: the answer\'s data is not an object');
    innerVerdict(data, 'check_freeze');
    return need(data, 'sellerFreeze', 'boolean', 'check_freeze');
}

/** get_common_config → the number of units from which the page sends an edit asynchronously. */
export function readSyncThreshold(data) {
    if (!isObject(data)) throw changed('get_common_config: the answer\'s data is not an object');
    innerVerdict(data, 'get_common_config');
    const info = data.configInfo;
    if (!isObject(info)) throw changed('get_common_config: the answer has no configInfo object');
    const raw = info.SYNC_BATCH_THRESHOLD;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim()) || Number(raw.trim()) < 1) throw changed(`get_common_config: SYNC_BATCH_THRESHOLD is not a whole number of 1 or more (got ${JSON.stringify(raw)}); the synchronous limit cannot be known`);
    return Number(raw.trim());
}

/** A lock entry as either casing of the platform writes it; an entry that is neither is a shape nobody has seen. */
export function normalizeLocks(list, label) {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) throw changed(`${label}: the lock list is not a list`);
    return list.map((x, i) => {
        const field = x?.lockField ?? x?.lock_field;
        const dimension = x?.lockDimension ?? x?.lock_dimension;
        const skuIds = x?.lockSkuIds ?? x?.lock_sku_ids ?? [];
        const desc = x?.lockDesc ?? x?.lock_desc ?? '';
        if (typeof field !== 'string' || !['ITEM', 'SKU'].includes(dimension) || !Array.isArray(skuIds)) throw changed(`${label}: lock ${i + 1} has a shape not seen before; the write is not judged on a guess`);
        return { field, dimension, skuIds: skuIds.map(String), desc: typeof desc === 'string' ? desc : '' };
    });
}

/**
 * The page's O(): the lock of this kind that applies — an ITEM-dimension lock first, else (for a SKU) a SKU-dimension lock that names it. An item row (no skuId) is only held by
 * an ITEM-dimension lock.
 */
export function lockOf(locks, field, skuId) {
    const item = locks.find((l) => l.field === field && l.dimension === 'ITEM');
    if (item) return item;
    return skuId ? locks.find((l) => l.field === field && l.dimension === 'SKU' && l.skuIds.includes(String(skuId))) ?? null : null;
}

/**
 * The list row of ONE item (search_item_v2 filtered by item_ids) in the fields the page's guards read. Rows that were not asked for mean the filter was ignored (the platform ignores
 * a misspelt filter silently): nothing is judged then.
 */
export function readItemRow(rows, itemId) {
    const asked = String(itemId);
    if (!Array.isArray(rows)) throw changed('the item list is not a list');
    if (rows.some((r) => String(r?.item_id) !== asked)) throw changed(`the list answered an item that was not asked for; the item_ids filter was not applied`);
    const row = rows[0];
    if (!row) return null;
    const label = `item ${asked}`;
    // a channel item's row names its main item (a main item's row has no such key). Kept for the report of a delete: a deleted channel item is gone from every read, and this is the only
    // record of what it was made from.
    const orig = row.orig_item_id;
    if (orig !== undefined && orig !== null && typeof orig !== 'string') throw changed(`${label}: orig_item_id is not a text`);
    return {
        itemId: asked,
        ...(typeof orig === 'string' && orig !== '' ? { origItemId: orig } : {}),
        frozen: need(row, 'item_freeze', 'boolean', label),
        deleted: need(row, 'deleted', 'boolean', label),
        channel: need(row, 'is_channel', 'boolean', label),
        unionType: need(row, 'union_type', 'integer', label),
        multiPack: need(row, 'contains_multi_package', 'boolean', label),
        promotion: need(row, 'is_item_attend_promotion', 'boolean', label),
        checkStatus: need(row, 'check_status', 'integer', label),
        punish: need(row, 'item_punish_result', 'integer', label),
        skuCount: need(row, 'sku_count', 'integer', label),
        buyable: need(row, 'buyable', 'boolean', label),
        onShelfSkuCount: need(row, 'on_shelf_sku_count', 'integer', label),
        membership: { min: need(row, 'min_membership_price', 'integer', label), max: need(row, 'max_membership_price', 'integer', label) },
        locks: normalizeLocks(row.item_lock_infos, `${label} (item_lock_infos)`),
    };
}

/**
 * The SKU rows of ONE item (get_skus_by_item_ids → skusMap[itemId]) in the fields the writes read. `withLocks` is for the rows read with PRICE_SKU_OPTION, which also carry
 * lockFields, itemLockInfos and the promotion / activity flags.
 */
export function readSkuRows(data, itemId, { withLocks = false } = {}) {
    const map = data?.skusMap;
    if (!isObject(map)) throw changed('the SKU answer has no "skusMap" object; missing SKUs are not an empty result');
    const list = map[String(itemId)];
    if (!Array.isArray(list)) throw changed(`the SKU answer has no list for item ${itemId}`);
    const seen = new Set();
    return list.map((s, i) => {
        const label = `SKU ${i + 1} of item ${itemId}`;
        const skuId = need(s, 'skuId', 'string', label);
        if (seen.has(skuId)) throw changed(`${label}: SKU ${skuId} appears twice`);
        seen.add(skuId);
        const price = s.basePriceInfo;
        if (!isObject(price)) throw changed(`${label} has no basePriceInfo`);
        const out = {
            skuId,
            available: need(s, 'available', 'boolean', label),
            buyable: need(s, 'buyable', 'boolean', label),
            deleted: need(s, 'deleted', 'boolean', label),
            isPresale: need(s, 'isPresale', 'boolean', label),
            ipq: need(s, 'ipq', 'integer', label),
            price: need(price, 'price', 'integer', `${label} (basePriceInfo)`),
            originalPrice: need(price, 'originalPrice', 'integer', `${label} (basePriceInfo)`),
            includeTax: need(price, 'includeTax', 'boolean', `${label} (basePriceInfo)`),
            taxType: need(price, 'taxType', 'integer', `${label} (basePriceInfo)`),
        };
        if (withLocks) {
            out.lockFields = need(s, 'lockFields', 'array', label).map(String);
            out.promotion = need(s, 'isItemAttendPromotion', 'boolean', label);
            out.activity = need(s, 'isItemAttendActivity', 'boolean', label);
            out.locks = normalizeLocks(need(s, 'itemLockInfos', 'array', label), label);
        }
        return out;
    });
}

/** What the page refuses for every edit (M): the shop and the item. */
export function sharedGuards({ sellerFreeze, itemFrozen }) {
    const out = [];
    if (sellerFreeze) out.push({ type: 'sellerFreeze', message: '您的店铺被冻结，解冻后可发布、编辑商品' });
    if (itemFrozen) out.push({ type: 'itemFreeze', message: '商品被禁售，不允许编辑，请先解除禁售状态' });
    return out;
}

/** The page's wording for the platform's audit and punishment codes (module 5667): checkStatus 1 通过 2 审核中 3 驳回; itemPunishResult 1 无 2 下架处罚 3 限期整改 4 冻结 5 整改到期. */
export const CHECK_STATUS = Object.freeze({ resolve: 1, auditing: 2, reject: 3 });
/** The page's words for the list row's check_status: 1 通过, 2 审核中, 3 驳回. */
export const AUDIT_LABEL = Object.freeze({ [CHECK_STATUS.resolve]: '通过', [CHECK_STATUS.auditing]: '审核中', [CHECK_STATUS.reject]: '驳回' });
export const PUNISH = Object.freeze({ none: 1, offShelf: 2, rectify: 3, freeze: 4, deadlineEnd: 5 });
export const UNION = 1;

/** "12.3" yuan → 1230 分: at most two decimals, no sign, no exponent. */
export function parseYuan(text, name) {
    const s = String(text ?? '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s)) throw usageError(`--${name} must be an amount in 元 with at most 2 decimals, like 19.9 (got "${text}")`);
    const [whole, frac = ''] = s.split('.');
    const fen = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    if (!Number.isSafeInteger(fen)) throw usageError(`--${name} is too large`);
    return fen;
}

/** 1230 分 → "12.30" (for a command line that puts the old value back). */
export const formatYuan = (fen) => `${Math.trunc(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;

/** The failure rows of a synchronous answer (`data.failData`, [{id, name, message, extendAttrs?}]): ids and the platform's words only — the names are the seller's product text. */
export function failureText(data) {
    const f = data?.failData;
    if (f === undefined || f === null) return null;
    if (!Array.isArray(f)) return 'failData has a shape nobody has seen';
    if (f.length === 0) return null;
    return f.map((r) => `${r?.id ?? '?'}: ${r?.message || '(no message)'}${r?.extendAttrs?.errCode ? ` [${r.extendAttrs.errCode}]` : ''}`).join('；');
}
