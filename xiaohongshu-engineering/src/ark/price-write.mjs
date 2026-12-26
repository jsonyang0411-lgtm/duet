// 商品 · 改价 (the 价格 pencil of the 商品管理 list → the 编辑价格 modal): the request and the judgement around it. Pure — no browser, no network.
//
// The page (itemark chunk 832, module 48723 `es`, and the modal in chunk 2604) shows a SKU's 售卖价 and 市场价 in 元 with two decimals, checks them, and sends the SKUs it changed in
// ONE request (the modal's model is 元, the wire is 分: JI(x) = x × 100):
//
//   POST /api/edith/product/batch_update_stock_and_price   {changeRequest: [{skuId, price, isMembershipPrice, priceType, originalPrice | cancelOriginalPrice}], isAsync}   (transform:false)
//
// an entry always carries skuId, price (分), isMembershipPrice (false: this is the ordinary price; the member price is another call), priceType (0: 内贸; 1 would be a tax-included
// cross-border price) and, only when the 市场价 was changed, originalPrice (分) or cancelOriginalPrice: true (cleared). The same endpoint carries the page's stock edit
// ({skuId, updateStock, stockAdd}); that is a different write, not built here (库存管理 has `stock-adjust`).
//
// Built here: ONE SKU per request, domestic SKUs, synchronous. Refused, because the page prices them in forms this command does not reproduce: a cross-border or tax-included SKU
// (the page asks get_sku_price_tax), a multi-pack SKU (ipq > 1: the page compares it with the single pack), an item that sells 现货 and 预售 side by side (the page copies the price
// to the presale twin), a union item. The category's own price range (get_product_publish_rule) is not read: the page's default 0.1 – 100000 元 applies, and the platform answers
// for the rest. The page's own refusals (freezes, promotion, locks) are reproduced from the rows it reads (src/ark/item-write.mjs).

import { usageError } from '../errors.mjs';
import { UNION, formatYuan, lockOf, parseYuan, sharedGuards } from './item-write.mjs';

export const PRICE_PATH = 'edith:/product/batch_update_stock_and_price';
export const PRICE_APP = 'itemark';
/** The page's default bounds (分): 售价 0.1 – 100000 元, 市场价 0.1 – 500000 元 and between 1 and 5 times the 售价. */
export const PRICE_MIN = 10;
export const PRICE_MAX = 10_000_000;
export const ORIGINAL_MAX = 50_000_000;

/**
 * `--price`, `--original-price`, `--clear-original-price` → { price?, originalPrice?, clearOriginal } in 分. At least one; the two market-price options exclude each other.
 * `--try-zero-market-price` is the one experiment the page never makes: originalPrice 0 in place of cancelOriginalPrice (its own registered write, docs/VALIDATION.md §三十四).
 */
export function readPriceWant(opts) {
    const price = opts.price === undefined ? undefined : parseYuan(opts.price, 'price');
    const originalPrice = opts['original-price'] === undefined ? undefined : parseYuan(opts['original-price'], 'original-price');
    const clearOriginal = opts['clear-original-price'] === true;
    const zeroOriginal = opts['try-zero-market-price'] === true;
    if (zeroOriginal && (price !== undefined || originalPrice !== undefined || clearOriginal)) {
        throw usageError('--try-zero-market-price is a request of its own (the SKU keeps its 售卖价): do not combine it with --price, --original-price or --clear-original-price');
    }
    if (price === undefined && originalPrice === undefined && !clearOriginal && !zeroOriginal) throw usageError('give --price <元>, --original-price <元> or --clear-original-price (at least one)');
    if (originalPrice !== undefined && clearOriginal) throw usageError('--original-price and --clear-original-price exclude each other');
    return { price, originalPrice, clearOriginal, ...(zeroOriginal ? { zeroOriginal: true } : {}) };
}

/**
 * The request body, as the page builds it. `price` is always sent (the page sends it for an edited SKU); the market price only when it changes: `original` is { set: 分 } or
 * { clear: true } or undefined — or { zero: true }, originalPrice: 0, which the page never sends (the experiment above).
 */
export function priceBody({ skuId, price, original }) {
    if (typeof skuId !== 'string' || skuId === '') throw usageError('--sku-id is required');
    if (!Number.isSafeInteger(price)) throw usageError('the price must be a whole number of 分');
    const entry = { skuId, price, isMembershipPrice: false, priceType: 0 };
    if (original?.clear) entry.cancelOriginalPrice = true;
    else if (original?.zero) entry.originalPrice = 0;
    else if (original?.set !== undefined) entry.originalPrice = original.set;
    return { changeRequest: [entry], isAsync: false };
}

const yuan = (fen) => `￥${formatYuan(fen)}`;

/** The page's refusals for a price edit (K), in its words, from the rows it reads. */
export function priceGuards({ sellerFreeze, item, sku }) {
    const out = sharedGuards({ sellerFreeze, itemFrozen: item.frozen });
    if (sku.promotion || item.promotion) out.push({ type: 'promotion', message: '商品正在参加定金预售活动，定金期结束后可以修改售价' });
    if (sku.lockFields.includes('price')) out.push({ type: 'lockFields', message: '商品参加营销活动，活动期间不可修改售价' });
    const lock = lockOf([...sku.locks, ...item.locks], 'PRICE', sku.skuId);
    if (lock) out.push({ type: 'itemLockPrice', message: `${lock.desc}，不可修改售价` });
    if (item.unionType === UNION) out.push({ type: 'union', message: '组合品暂不支持在列表页修改售价' });
    return out;
}

/**
 * The judgement before anything is sent. `skus` are the item's SKU rows (read with the price modal's options), `item` its list row.
 * Returns { conflict } (a reason, nothing is sent), { atDesired } (the SKU already has these prices) or { change } — { price, originalPrice, original } the prices to end at (分) and
 * the market-price part of the request.
 */
export function judgePrice({ sellerFreeze, item, skus, skuId, want }) {
    const sku = skus.find((s) => s.skuId === skuId);
    if (!sku) return { conflict: `SKU ${skuId} is not a SKU of item ${item.itemId} (its SKUs: ${skus.map((s) => s.skuId).join(', ') || 'none'})` };
    if (item.deleted || sku.deleted) return { conflict: 'the item or the SKU is deleted' };
    const price = want.price ?? sku.price;
    const originalPrice = want.clearOriginal || want.zeroOriginal ? 0 : (want.originalPrice ?? sku.originalPrice);
    const priceChanged = price !== sku.price;
    const originalChanged = originalPrice !== sku.originalPrice;
    if (!priceChanged && !originalChanged) return { atDesired: true };

    if (sku.taxType !== 0 || sku.includeTax) return { conflict: 'a cross-border or tax-included SKU: the page prices it with the tax calculation (get_sku_price_tax), which this command does not reproduce' };
    if (sku.ipq > 1 || item.multiPack) return { conflict: 'a multi-pack SKU: the page compares its price with the single pack\'s, which this command does not reproduce' };
    if (skus.some((s) => s.isPresale)) return { conflict: 'an item with 预售 SKUs: the page copies the 现货 price to the presale twin in the same request, which this command does not reproduce' };

    const refusals = priceChanged ? priceGuards({ sellerFreeze, item, sku }) : sharedGuards({ sellerFreeze, itemFrozen: item.frozen });
    if (refusals.length) return { conflict: refusals.map((r) => r.message).join('；') };

    if (priceChanged) {
        if (price < PRICE_MIN) return { conflict: `售价不能小于￥0.1元 (the page's default bound; ${yuan(price)} asked)` };
        if (price > PRICE_MAX) return { conflict: `售价不能大于￥${PRICE_MAX / 1e6}万元 (the page's default bound; ${yuan(price)} asked)` };
        const locks = [...sku.locks, ...item.locks];
        const up = lockOf(locks, 'PRICE_INCREASE', skuId);
        if (price > sku.price && up) return { conflict: `${up.desc}，不能调高售价` };
        const down = lockOf(locks, 'PRICE_DECREASE', skuId);
        if (price < sku.price && down) return { conflict: `${down.desc}，不能调低售价` };
    }
    if (originalPrice > 0) {
        if (originalPrice < PRICE_MIN) return { conflict: '市场价不能小于￥0.1元' };
        if (originalPrice > ORIGINAL_MAX) return { conflict: `市场价不能大于￥${ORIGINAL_MAX / 1e6}万元` };
        if (originalPrice > price * 5) return { conflict: `市场价不能高于售价 ${yuan(price)} 的五倍 (市场价 ${yuan(originalPrice)})` };
        if (originalPrice < price) return { conflict: `市场价不能小于售价价格 ${yuan(price)} (市场价 ${yuan(originalPrice)})` };
    }
    const original = originalChanged ? (originalPrice === 0 ? (want.zeroOriginal ? { zero: true } : { clear: true }) : { set: originalPrice }) : undefined;
    return { change: { price, originalPrice, original }, before: { price: sku.price, originalPrice: sku.originalPrice } };
}

/** What the SKU rows after the write say about the SKU (分). */
export function observedPrice(skus, skuId) {
    const s = skus.find((x) => x.skuId === skuId);
    return s ? { price: s.price, originalPrice: s.originalPrice, includeTax: s.includeTax } : { price: undefined, originalPrice: undefined, includeTax: undefined };
}

/** The other SKUs and the member price range must not move with this write (the page's isMembershipPrice:false says it is the ordinary price). */
export function priceSideEffects({ beforeSkus, afterSkus, beforeItem, afterItem, skuId }) {
    const moved = [];
    for (const b of beforeSkus) {
        if (b.skuId === skuId) continue;
        const a = afterSkus.find((x) => x.skuId === b.skuId);
        if (!a) moved.push(`SKU ${b.skuId} is gone from the item`);
        else if (a.price !== b.price || a.originalPrice !== b.originalPrice) moved.push(`SKU ${b.skuId}: price ${b.price} → ${a.price}, market price ${b.originalPrice} → ${a.originalPrice} (分)`);
    }
    for (const a of afterSkus) if (!beforeSkus.some((b) => b.skuId === a.skuId)) moved.push(`SKU ${a.skuId} appeared on the item`);
    if (beforeItem.membership.min !== afterItem.membership.min || beforeItem.membership.max !== afterItem.membership.max) {
        moved.push(`the member price range ${beforeItem.membership.min}–${beforeItem.membership.max} → ${afterItem.membership.min}–${afterItem.membership.max} (分)`);
    }
    return moved;
}
