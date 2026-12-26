// 商品 · 库存调整 (the 库存管理 page's 编辑库存 drawer): the request and the judgement around it. Pure — no browser, no network.
//
// The page (itemark, chunk all/3502.*, component BaseStockEdit and the drawer that sends it) shows the SKU's 可售库存, an input 库存变动 and the
// result 改后可售库存 = 可售库存 + 库存变动 (the input can be edited from either side; "清空库存" sets the change to minus the stock). It refuses a result
// below 0 ("库存不可小于0") or above 100000 ("库存不可大于10万"). What it sends is the CHANGE, not the new stock:
//
//   POST /api/edith/product/adjust_sku_stock   {adjustStockInfo: [{skuId, whcode, stockChange, removeTag?}]}      (transform:false: camelCase on the wire)
//
// stockChange is a signed whole number counted from the stock the page had loaded. The platform applies a change to the stock it has now, so a sale between
// the page's read and its save is not overwritten — which is why this tool sends a change too, even for "set the stock to N" (the change is computed from a
// read just before; a sale in between shows up in the read-back as a different stock, said so, never hidden). removeTag (take the warehouse off the SKU) is
// not sent. Never sent here: batch clearing, the batch stock / price update, the channel SKUs' stock (the owner SKU's stock is shared).
//
// NOT verified on the real platform until docs/VALIDATION.md says so (the registry's `live`): the request comes from the page's code, not from a captured save.

import { usageError } from '../errors.mjs';

export const ADJUST_PATH = 'edith:/product/adjust_sku_stock';
export const ADJUST_APP = 'itemark';
/** The page's limits on the stock after a change. */
export const STOCK_MIN = 0;
export const STOCK_MAX = 100000;

const wholeNumber = (n) => Number.isInteger(n) && Number.isSafeInteger(n);

/** The request body, as the page builds it (removeTag is not sent: the page leaves it undefined unless a warehouse row was removed). */
export function adjustBody({ skuId, whcode, change }) {
    if (typeof skuId !== 'string' || skuId === '') throw usageError('--sku-id is required');
    if (typeof whcode !== 'string' || whcode === '') throw usageError('--warehouse is required (the warehouse code of the stock to change; "xhs stock --code <sku>" shows it)');
    if (!wholeNumber(change) || change === 0) throw usageError('the change must be a whole number other than 0');
    return { adjustStockInfo: [{ skuId, whcode, stockChange: change }] };
}

/** The numbers an option pair means: `--change n` (a signed change) or `--set n` (the stock to end at). Exactly one. */
export function readAmount({ change, set }) {
    const num = (name, v) => {
        if (v === undefined) return undefined;
        if (!/^[+-]?\d+$/.test(String(v).trim())) throw usageError(`--${name} must be a whole number (got "${v}")`);
        const n = Number(String(v).trim());
        if (!Number.isSafeInteger(n)) throw usageError(`--${name} is too large`);
        return n;
    };
    const c = num('change', change);
    const s = num('set', set);
    if ((c === undefined) === (s === undefined)) throw usageError('give exactly one of --change <±n> (a change to the stock) or --set <n> (the stock to end at)');
    if (s !== undefined && (s < STOCK_MIN || s > STOCK_MAX)) throw usageError(`--set must be from ${STOCK_MIN} to ${STOCK_MAX} (the page refuses a stock outside that)`);
    if (c !== undefined && c === 0) throw usageError('--change 0 changes nothing');
    return { change: c, set: s };
}

/**
 * What a stock list answer says about the SKU and warehouse asked for. `rows` are the list's rows (already checked by assertStockRows).
 * @returns {{ found: boolean, row: object|null, stock: number|null, warehouses: string[], stray: boolean }}
 */
export function adjustSubject(rows, skuId, whcode) {
    const mine = rows.filter((r) => r?.skuId === skuId);
    const row = mine[0] ?? null;
    const w = row ? (row.baseStockInfos ?? []).find((b) => b.whcode === whcode) : null;
    return {
        found: Boolean(row), row, stock: w ? w.stock : null,
        warehouses: row ? (row.baseStockInfos ?? []).map((b) => b.whcode) : [], stray: rows.length > mine.length,
    };
}

/**
 * The judgement before anything is sent. `want` is { change } or { set }. Returns { conflict } (a reason, nothing is sent), { atDesired } (already there) or
 * { change } — the change to send (for --set, computed from the stock just read).
 */
export function judgeAdjust(subject, want) {
    if (!subject.found) return { conflict: 'the SKU is not on the common stock list (a wrong id, or a channel SKU: its stock is the owner SKU\'s and is not adjusted here)' };
    const r = subject.row;
    if (r.isChannel === true) return { conflict: 'a channel SKU: its stock is shared with the owner SKU, which this command does not touch' };
    if (r.deleted === true) return { conflict: 'the SKU is deleted' };
    if (r.enableMultiWarehouse === true) return { conflict: 'a multi-warehouse SKU: the page edits those in a different form, which this command does not reproduce' };
    if (subject.stock === null) return { conflict: `the SKU has no stock record in warehouse "${want.whcode}" (it has: ${subject.warehouses.join(', ') || 'none'})` };
    const change = want.set !== undefined ? want.set - subject.stock : want.change;
    if (change === 0) return { atDesired: true };
    const after = subject.stock + change;
    if (after < STOCK_MIN) return { conflict: `the stock would be ${after}: the page refuses a stock below ${STOCK_MIN} (库存不可小于0); the stock now is ${subject.stock}` };
    if (after > STOCK_MAX) return { conflict: `the stock would be ${after}: the page refuses a stock above ${STOCK_MAX} (库存不可大于10万); the stock now is ${subject.stock}` };
    return { change, after };
}
