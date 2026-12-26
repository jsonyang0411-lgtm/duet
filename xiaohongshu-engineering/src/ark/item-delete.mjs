// 商品 · 删除 (the 商品管理 list's toolbar 批量操作 → 删除 and the row's 删除): the request and the judgement around it. Pure — no browser, no network.
//
// The page (itemark chunk 832, module 48723 `ev` → onBatchDel @26350) sends the selected rows in ONE request and re-reads the list:
//
//   POST /api/edith/product/batch_delete_sku   {itemIds, skuIds, options: {asyncExec}}      (transform:false: camelCase on the wire)
//
// `itemIds` are the item rows of the selection (an item row counts its SKUs), `skuIds` the SKU rows of the 规格视图, the unused list is []; `asyncExec` is true when the units
// of the selection are more than the platform's SYNC_BATCH_THRESHOLD, and the answer is then a task id. THERE IS NO UNDO: the bundle has no restore call, "delete item" is "delete
// all its SKUs", the ids are not given out again, and the list drops the item — the only way back is to publish a new item.
//
// The page's own refusals (validator `q`, @10079, run for the row's 删除; the toolbar passes validate = false and lets the platform answer):
//   * isItemAttendPromotion          → 商品正在参加定金预售活动，定金期结束后可以删除
//   * a DELETE_SKU lock              → <lockDesc>，不可删除        (an item row: the first itemLockInfos entry of that lockField, whatever its dimension; a SKU row: O(), the ITEM-dimension
//                                      lock first, else the SKU-dimension lock that names the SKU)
// It does NOT look at the shop's or the item's freeze, nor at whether the item is on sale: the platform decides (failData). So those are reported as warnings here, not refusals.
//
// Never sent here: the asynchronous form, several items in one request, the item and SKU lists together, any "continue" flag (the body has none).

import { usageError } from '../errors.mjs';
import { MAINTAIN_PATHS, MAX_OBJECTS, UNION_TYPE, checkId, checkSkuIds, itemDeleteLock } from './item-maintain.mjs';
import { lockOf } from './item-write.mjs';

export const DELETE_PATH = MAINTAIN_PATHS.deleteSku;

/**
 * `--item-id` and `--sku-id` → { itemId, skuIds, form, channel }: with SKU ids the request names those SKUs (the 规格视图 form), without them the item (all its SKUs). `--channel` is the
 * 渠道商品 view of the list (a channel item is deleted as a whole: no real request names some SKUs of one, so that form is refused).
 */
export function readDeleteWant(opts, skuIds) {
    const channel = opts.channel === true;
    const itemId = checkId(opts['item-id'], '--item-id', channel ? '"xhs channel-items" lists them' : '"xhs items" lists them');
    const ids = checkSkuIds(skuIds);
    if (channel && ids.length) throw usageError('--channel deletes a channel item as a whole: --sku-id is not offered for one (no page request names some SKUs of a channel item)');
    return { itemId, skuIds: ids, form: ids.length ? 'sku' : 'item', channel };
}

/** The request body in the page's key order: itemIds, skuIds, options — the unused id list is []. */
export function deleteBody({ itemIds = [], skuIds = [] }) {
    if ((itemIds.length > 0) === (skuIds.length > 0)) throw usageError('the request names one item or some SKUs, not both and not neither');
    if (itemIds.length > 1) throw usageError('one item per request');
    if (skuIds.length > MAX_OBJECTS) throw usageError(`at most ${MAX_OBJECTS} SKUs per request`);
    return { itemIds, skuIds, options: { asyncExec: false } };
}

/** The page's refusals for ONE row, in its words: [{ id, type, message }]. `row` is the item (item form) or one SKU (SKU form). */
export function deleteRefusals({ item, sku }) {
    const out = [];
    if (sku) {
        if (sku.promotion) out.push({ id: sku.skuId, type: 'promotion', message: '商品正在参加定金预售活动，定金期结束后可以删除' });
        const lock = lockOf(sku.locks, 'DELETE_SKU', sku.skuId);
        if (lock) out.push({ id: sku.skuId, type: 'deleteSkuLock', message: `${lock.desc}，不可删除` });
    } else {
        if (item.promotion) out.push({ id: item.itemId, type: 'promotion', message: '商品正在参加定金预售活动，定金期结束后可以删除' });
        const lock = itemDeleteLock(item.locks);
        if (lock) out.push({ id: item.itemId, type: 'deleteSkuLock', message: `${lock.desc}，不可删除` });
    }
    return out;
}

/**
 * The judgement before anything is sent. `item` is the list row, `skus` the item's SKU rows (read with the lock options), `threshold` the platform's SYNC_BATCH_THRESHOLD.
 * Returns { conflict } (a reason, nothing is sent), { atDesired } (what it would delete is already gone) or { affected, units, warnings } — the SKUs the request deletes. `warnings`
 * are what the page does not check and the caller should know: they never stop the request (the caller owns the business decision).
 */
export function judgeDelete({ sellerFreeze, item, skus, want, threshold }) {
    if (item.deleted) return { atDesired: true, affected: [], why: 'the list row says deleted: true' };
    const bySku = new Map(skus.map((s) => [s.skuId, s]));
    const live = skus.filter((s) => !s.deleted);
    let affected;
    if (want.skuIds.length) {
        const unknown = want.skuIds.filter((id) => !bySku.has(id));
        if (unknown.length) return { conflict: `not SKUs of item ${item.itemId}: ${unknown.join(', ')} (its SKUs: ${skus.map((s) => s.skuId).join(', ') || 'none'})` };
        const gone = want.skuIds.filter((id) => bySku.get(id).deleted);
        if (gone.length === want.skuIds.length) return { atDesired: true, affected: [], why: 'every SKU named is already deleted' };
        if (gone.length) return { conflict: `SKUs already deleted: ${gone.join(', ')}; name only the SKUs that are still there` };
        affected = want.skuIds.map((id) => bySku.get(id));
    } else {
        if (live.length === 0) return { conflict: 'the item has no SKU that is not deleted: there is nothing for this request to delete' };
        affected = live;
    }
    const problems = [];
    const refusals = want.skuIds.length ? affected.flatMap((sku) => deleteRefusals({ item, sku })) : deleteRefusals({ item });
    for (const r of refusals) problems.push(`${r.id}: ${r.message}`);
    const units = want.skuIds.length ? want.skuIds.length : item.skuCount;
    if (units > threshold) {
        problems.push(`${units} units: the page sends more than ${threshold} (the platform's SYNC_BATCH_THRESHOLD) asynchronously and gets a task id, which this command does not; name fewer SKUs per run`);
    }
    if (problems.length) return { conflict: problems.join('；') };

    const warnings = [];
    if (item.buyable || item.onShelfSkuCount > 0) {
        warnings.push(`the item is on sale now (buyable ${item.buyable}, ${item.onShelfSkuCount} of ${item.skuCount} SKUs on shelf): buyers lose it at once and nothing brings it back`);
    }
    if (sellerFreeze) warnings.push('the shop is frozen: the page does not check this for a delete, the platform may refuse it (failData)');
    if (item.frozen) warnings.push('the item is frozen (item_freeze): the page does not check this for a delete, the platform may refuse it (failData)');
    if (want.skuIds.length && affected.length === live.length) warnings.push('every SKU the item still has is named: the item goes with them');
    if (item.unionType === UNION_TYPE) warnings.push('a union item (组合品): the delete validator of the page has no union check, so it is let through');
    if (live.length !== item.skuCount) warnings.push(`the list row counts ${item.skuCount} SKUs and the SKU read has ${live.length} that are not deleted`);
    return { affected, units, warnings };
}

const sorted = (list) => [...list].sort();

/**
 * What the reads after the write say, as the fields the read-back is held to. `list` is readListAfter's answer, `skus` readSkusAfter's (null when that read was refused: the field is
 * then absent and stays unverified). A SKU is gone when it is not in the answer or says deleted.
 */
export function observedAfterDelete({ list, skus, want, affectedIds }) {
    const out = {};
    const stays = (id) => Boolean(skus?.rows.some((r) => r.skuId === id && r.deleted === false));
    if (want.form === 'item') {
        out.itemGone = !list.listed || list.deleted === true;
        if (skus) out.skusGone = affectedIds.every((id) => !stays(id)) && skus.rows.every((r) => r.deleted === true);
    } else if (skus) {
        out.skusGone = sorted(affectedIds.filter((id) => !stays(id)));
    }
    return out;
}

/** The fields the read-back must show (the request is judged on these). */
export function requestedAfterDelete({ want, affectedIds }) {
    return want.form === 'item' ? { itemGone: true, skusGone: true } : { skusGone: sorted(affectedIds) };
}

/** SKUs the request did not name that are gone from the item or say deleted afterwards (the SKU form), or an item that has no SKU left although some were not named. */
export function deleteSideEffects({ beforeSkus, afterSkus, affectedIds, form }) {
    if (!afterSkus || form === 'item') return [];
    const moved = [];
    for (const b of beforeSkus) {
        if (b.deleted || affectedIds.includes(b.skuId)) continue;
        const stays = afterSkus.rows.some((r) => r.skuId === b.skuId && r.deleted === false);
        if (!stays) moved.push(`SKU ${b.skuId} was not named and is gone from the item or deleted`);
    }
    return moved;
}
