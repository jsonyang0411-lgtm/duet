// 商品 · 上架 / 下架 (the 商品管理 list: the toolbar's 批量操作, the row link, and the 规格视图's rows): the request and the judgement around it. Pure — no browser, no network.
//
// The page (itemark chunk 832, module 48723 `ep`) sends the selected rows in ONE request and re-reads the list:
//
//   POST /api/edith/product/batch_update_availability_v3   {available, itemIds, skuIds, asyncExec, byModifyTool}      (transform:false: camelCase on the wire)
//
// `available` true is 上架 and false is 下架; `itemIds` holds the item rows of the selection, `skuIds` the SKU rows (the 规格视图), the unused one is []; `asyncExec` is true when
// the selection is bigger than the platform's SYNC_BATCH_THRESHOLD units (an item row counts its SKUs) and the answer is then a task id; `byModifyTool` is always true. The page's
// other shelf form, the 规格上下架 modal ({updateAvailabilityParam: {offShelfSkuIds, onShelfSkuIds}}), is not built.
//
// What the request changes is the SELLER'S switch, the SKU's `available`; whether a buyer can then buy it is the derived `buyable` (audit, freeze, stock, a scheduled sale) and
// stays false after 上架 when something else holds the item back. So the result is judged on `available`, and `buyable` is reported next to it, not judged.
//
// Never sent here: 放入仓库 (the page has no such call — the warehouse is the 已下架 tab, entered by 下架), the async form, the 规格上下架 form, deleting.

import { usageError } from '../errors.mjs';
import { CHECK_STATUS, PUNISH, lockOf, sharedGuards } from './item-write.mjs';

export const SHELF_PATH = 'edith:/product/batch_update_availability_v3';
export const SHELF_APP = 'itemark';

/**
 * `--item-id`, `--shelf on|off`, `--sku-id` → { available, itemId, skuIds }. With --sku-id the request names those SKUs (the 规格视图 form); without it, the item (all its SKUs).
 */
export function readShelfWant(opts, skuIds) {
    const itemId = String(opts['item-id'] ?? '').trim();
    if (!/^[A-Za-z0-9_-]+$/.test(itemId)) throw usageError('--item-id is required (one item id; "xhs items" lists them)');
    const shelf = String(opts.shelf ?? '').trim();
    if (shelf !== 'on' && shelf !== 'off') throw usageError('--shelf must be on (上架) or off (下架)');
    const ids = skuIds.map((x) => String(x).trim());
    if (ids.some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) throw usageError('--sku-id must be SKU ids');
    if (new Set(ids).size !== ids.length) throw usageError('the same SKU is given twice');
    return { available: shelf === 'on', itemId, skuIds: ids };
}

/** The request body, as the page builds it (the unused id list is []). */
export function shelfBody({ available, itemIds = [], skuIds = [] }) {
    if (typeof available !== 'boolean') throw usageError('available must be true (上架) or false (下架)');
    if ((itemIds.length > 0) === (skuIds.length > 0)) throw usageError('the request names items or SKUs, not both and not neither');
    return { available, itemIds, skuIds, asyncExec: false, byModifyTool: true };
}

/** The page's refusals (R for 上架, V for 下架), in its words. `skuIds` is the SKU rows' ids for the 规格视图 form, [] for the item form (an item row is only held by an ITEM-dimension lock). */
export function shelfGuards(available, { sellerFreeze, item, skuIds = [] }) {
    const out = sharedGuards({ sellerFreeze, itemFrozen: item.frozen });
    const lockField = available ? 'ON_SHELF' : 'OFF_SHELF';
    if (available) {
        if (item.checkStatus === CHECK_STATUS.reject || item.punish === PUNISH.offShelf || item.punish === PUNISH.freeze) out.push({ type: 'auditFailOrPunish', message: '商品存在违规，不可上架' });
    } else if (item.promotion) {
        out.push({ type: 'promotion', message: '商品正在参加定金预售活动，定金期结束后可以下架' });
    }
    const holders = skuIds.length ? skuIds.map((id) => lockOf(item.locks, lockField, id)) : [lockOf(item.locks, lockField)];
    const lock = holders.find(Boolean);
    if (lock) out.push({ type: available ? 'onShelfLock' : 'offShelfLock', message: `${lock.desc}，${available ? '不可上架' : '不可下架'}` });
    return out;
}

/**
 * The judgement before anything is sent. `item` is the list row, `skus` the item's SKU rows, `threshold` the platform's SYNC_BATCH_THRESHOLD.
 * Returns { conflict } (a reason, nothing is sent), { atDesired } (every SKU it would touch already has this switch) or { affected, units } — the SKUs the request changes.
 */
export function judgeShelf({ sellerFreeze, item, skus, want, threshold }) {
    if (item.deleted) return { conflict: 'the item is deleted' };
    const bySku = new Map(skus.map((s) => [s.skuId, s]));
    let affected;
    if (want.skuIds.length) {
        const unknown = want.skuIds.filter((id) => !bySku.has(id));
        if (unknown.length) return { conflict: `not SKUs of item ${item.itemId}: ${unknown.join(', ')} (its SKUs: ${skus.map((s) => s.skuId).join(', ') || 'none'})` };
        const deleted = want.skuIds.filter((id) => bySku.get(id).deleted);
        if (deleted.length) return { conflict: `deleted SKUs: ${deleted.join(', ')}` };
        affected = want.skuIds.map((id) => bySku.get(id));
    } else {
        affected = skus.filter((s) => !s.deleted);
    }
    if (affected.length === 0) return { conflict: 'the item has no SKU this request could change' };
    if (affected.every((s) => s.available === want.available)) return { atDesired: true, affected };
    const units = want.skuIds.length ? want.skuIds.length : item.skuCount;
    if (units > threshold) {
        return { conflict: `${units} units: the page sends more than ${threshold} (the platform's SYNC_BATCH_THRESHOLD) asynchronously and gets a task id, which this command does not; give fewer SKUs per run` };
    }
    const refusals = shelfGuards(want.available, { sellerFreeze, item, skuIds: want.skuIds });
    if (refusals.length) return { conflict: refusals.map((r) => r.message).join('；') };
    return { affected, units };
}

/** The SKU ids (sorted) among `ids` whose switch is `available` in these rows. */
export function skusWithSwitch(skus, ids, available) {
    return ids.filter((id) => skus.find((s) => s.skuId === id)?.available === available).sort();
}

/** The SKUs outside the request whose switch moved. */
export function shelfSideEffects({ beforeSkus, afterSkus, affectedIds }) {
    const moved = [];
    for (const b of beforeSkus) {
        if (affectedIds.includes(b.skuId)) continue;
        const a = afterSkus.find((x) => x.skuId === b.skuId);
        if (!a) moved.push(`SKU ${b.skuId} is gone from the item`);
        else if (a.available !== b.available) moved.push(`SKU ${b.skuId}: available ${b.available} → ${a.available}`);
    }
    for (const a of afterSkus) if (!beforeSkus.some((b) => b.skuId === a.skuId)) moved.push(`SKU ${a.skuId} appeared on the item`);
    return moved;
}
