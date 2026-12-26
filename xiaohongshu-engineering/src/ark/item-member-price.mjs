// 商品 · 会员价 (the 价格 pencil of the 商品管理 list on a 会员价 → the 设置会员价 modal): the requests and the judgement around them. Pure — no browser, no network.
//
// The page (itemark chunk 2604, module 64534 `EditMembershipPriceModal` @140748; the cell is chunk 480 `PriceCell` @19301) opens the modal for ONE SKU, reads its price detail and sends
//
//   POST /api/edith/product/get_sku_price      {skuId}                          → data {baseResponse, taxType, price?: {preTax, postTax, tax, taxRate}}   (read; 分, the rate as sent)
//   POST /api/edith/product/create_sku_price   {taxType, price: {preTax, postTax, taxRate, tax}, skuId}                                                    (transform:false: camelCase)
//   POST /api/edith/product/delete_sku_price   {skuId}                          (the modal's 取消会员价, after a confirm)
//
// The page edits a 会员价 only where one already is: the pencil is shown when the account's memberPriceEnable is on (the shell's user info, which this tool does not read) and the SKU
// row has a membershipPrice (basePriceInfo.membershipPrice above 0). The body is built from the get_sku_price answer: every field of `price` is carried back unchanged except the
// ONE the member price lives in — postTax for a domestic SKU (and for a cross-border SKU that includes the tax), preTax otherwise — and a field the answer lacks is sent as 0.
// Built here: the domestic form (taxType 0, no included tax). The cross-border form asks the tax calculator (get_tax_detail) and refuses a price "in the vacuum interval"; it is not built.
//
// The page's own rules for the entered value (元, module 64534 @141490 – @143719):
//   不能小于0.1元 · 小数点位数不能超过1位 · 会员价小数部分只允许出现5，8，9 · 会员价需要小于原价（只在 SKU 有市场价时）· 会员价需要小于商品现价
// and a confirm "您设置的会员价格为 x ，已低于当前价 y 的30%，是否确认？" below 30% of the current member price — reported here as a warning, not asked (the caller owns the decision).
// The page's U validator (module 48723 @9114) refuses the whole modal for a frozen shop, a frozen item and a union item.

import { XhsError, usageError } from '../errors.mjs';
import { MAINTAIN_PATHS, UNION_TYPE, checkId } from './item-maintain.mjs';
import { sharedGuards } from './item-write.mjs';

export const MEMBER_PATHS = Object.freeze({ set: MAINTAIN_PATHS.memberSet, cancel: MAINTAIN_PATHS.memberCancel, read: MAINTAIN_PATHS.memberRead });
/** The page's bounds in 分: at least 0.1 元; the page's price ceiling (the member price must also stay under the current price). */
export const MEMBER_MIN_FEN = 10;
export const MEMBER_MAX_FEN = 10_000_000;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page and compare. Nothing was sent.' });

/**
 * "15.9" 元 → 1590 分, by the page's value rules: digits with at most one decimal, not under 0.1, and the decimal (when it is not 0) one of 5, 8 or 9. Usage errors in the page's words.
 */
export function parseMemberYuan(text) {
    const s = String(text ?? '').trim();
    const m = /^(\d{1,6})(?:\.(\d+))?$/.exec(s);
    if (!m) throw usageError(`--set must be an amount in 元 like 15.9 (got "${s.slice(0, 20)}")`);
    const decimals = m[2] ?? '';
    // the page: String(Number(t)).split('.')[1] — "15.0" is 15, which has no decimal part
    const frac = decimals.replace(/0+$/, '');
    const fen = Number(m[1]) * 100 + (frac === '' ? 0 : Number(frac.padEnd(2, '0').slice(0, 2)));
    if (fen < MEMBER_MIN_FEN) throw usageError('--set: 不能小于0.1元 (the page\'s lowest member price)');
    if (frac.length > 1) throw usageError('--set: 小数点位数不能超过1位 (the page allows one decimal)');
    if (frac !== '' && !['5', '8', '9'].includes(frac)) throw usageError('--set: 会员价小数部分只允许出现5，8，9 (the page\'s rule for the decimal)');
    if (fen > MEMBER_MAX_FEN) throw usageError('--set is above the page\'s price ceiling (10万元)');
    return fen;
}

/** A member price in 分 as the text --set takes, or null when the page's value rules do not allow it (a value that was set some other way). */
export function memberYuanText(fen) {
    if (!Number.isSafeInteger(fen) || fen < MEMBER_MIN_FEN || fen > MEMBER_MAX_FEN) return null;
    const whole = Math.trunc(fen / 100);
    const rest = fen % 100;
    if (rest === 0) return String(whole);
    return [50, 80, 90].includes(rest) ? `${whole}.${rest / 10}` : null;
}

/** `--item-id`, `--sku-id`, `--set <元>` | `--cancel` → { itemId, skuId, action, fen? }. */
export function readMemberWant(opts) {
    const itemId = checkId(opts['item-id'], '--item-id', '"xhs items" lists them');
    const skuId = checkId(opts['sku-id'], '--sku-id', '"xhs item --item-id <id>" lists the SKUs; one SKU per run');
    const set = opts.set !== undefined;
    const cancel = opts.cancel === true;
    if (set === cancel) throw usageError('give exactly one of --set <元> (设置会员价) and --cancel (取消会员价)');
    return set ? { itemId, skuId, action: 'set', fen: parseMemberYuan(opts.set) } : { itemId, skuId, action: 'cancel' };
}

/**
 * The create_sku_price body as the page builds it: taxType, then price {preTax, postTax, taxRate, tax}, then skuId. `current` is what get_sku_price said of the SKU (a field it
 * lacks is sent as 0, as the page does); `postTax` is the member price in 分 — the field a domestic SKU's member price lives in.
 */
export function memberSetBody({ skuId, postTax, current }) {
    if (typeof skuId !== 'string' || skuId === '') throw usageError('--sku-id is required');
    if (!Number.isSafeInteger(postTax)) throw usageError('the member price must be a whole number of 分');
    return { taxType: 0, price: { preTax: current.preTax ?? 0, postTax, taxRate: current.taxRate ?? 0, tax: current.tax ?? 0 }, skuId };
}

/** The delete_sku_price body. */
export const memberCancelBody = (skuId) => ({ skuId });

/**
 * The judgement before anything is sent. `item` is the list row, `skus` the item's SKU rows (read with `member: true`), `detail` readSkuPriceDetail's answer (only a set needs it).
 * Returns { conflict }, { atDesired } or { change, before, warnings }: `change` is { postTax, current } for a set and { cancel: true } for a cancel.
 */
export function judgeMember({ sellerFreeze, item, skus, want, detail = null }) {
    const sku = skus.find((s) => s.skuId === want.skuId);
    if (!sku) return { conflict: `SKU ${want.skuId} is not a SKU of item ${item.itemId} (its SKUs: ${skus.map((s) => s.skuId).join(', ') || 'none'})` };
    if (item.deleted || sku.deleted) return { conflict: 'the item or the SKU is deleted' };
    if (want.action === 'set' && (sku.taxType !== 0 || sku.includeTax)) {
        return { conflict: 'a cross-border or tax-included SKU: the page prices its member price with the tax calculator (get_tax_detail), which this command does not reproduce' };
    }
    const have = sku.membershipPrice;
    if (want.action === 'cancel' && have === null) return { atDesired: true, why: 'the SKU has no member price (basePriceInfo.membershipPrice is absent or 0)' };
    if (want.action === 'set' && have === want.fen) return { atDesired: true, why: 'the SKU already has this member price' };

    const refusals = sharedGuards({ sellerFreeze, itemFrozen: item.frozen }).map((r) => r.message);
    if (item.unionType === UNION_TYPE) refusals.push('组合品暂不支持在列表页修改会员价');
    if (refusals.length) return { conflict: refusals.join('；') };

    if (want.action === 'cancel') return { change: { cancel: true }, before: { membershipPrice: have }, warnings: [] };

    if (have === null) {
        return { conflict: 'the SKU has no member price yet: the page offers 设置会员价 only on a SKU that already has one (basePriceInfo.membershipPrice above 0), so creating the first one is a form it never sends — not tried' };
    }
    const problems = [];
    if (sku.originalPrice > 0 && want.fen > sku.originalPrice) problems.push(`注意，会员价需要小于原价，请重新调整价格 (会员价 ${want.fen}, 原价 ${sku.originalPrice}, 分)`);
    if (want.fen > sku.price) problems.push(`注意，会员价需要小于商品现价，请重新调整价格 (会员价 ${want.fen}, 现价 ${sku.price}, 分)`);
    if (problems.length) return { conflict: problems.join('；') };

    if (!detail?.present) {
        throw changed('get_sku_price answered no price for a SKU whose row has a member price: the body\'s other fields are not read from nothing, and are not guessed');
    }
    const warnings = [];
    if (want.fen < 0.3 * have) warnings.push(`the new member price ${want.fen} is below 30% of the current ${have} (分): the page asks "已低于当前价 的30%，是否确认？" here — reported, not asked`);
    if (detail.postTax !== have) warnings.push(`get_sku_price's postTax (${detail.postTax ?? 'absent'}) is not the SKU row's membershipPrice (${have}) (分)`);
    return { change: { postTax: want.fen, current: { preTax: detail.preTax, tax: detail.tax, taxRate: detail.taxRate } }, before: { membershipPrice: have }, warnings };
}

/** What the reads after the write say, as the fields the read-back is held to (a field of a refused read is left out: it stays unverified). */
export function observedAfterMember({ sku, detail }) {
    const out = {};
    if (sku) out.membershipPrice = sku.membershipPrice;
    if (detail) {
        out.memberPostTax = detail.present && detail.postTax !== null && detail.postTax > 0 ? detail.postTax : null;
        out.memberPreTax = detail.present ? detail.preTax ?? 0 : null;
        out.memberTax = detail.present ? detail.tax ?? 0 : null;
        out.memberTaxRate = detail.present ? detail.taxRate ?? 0 : null;
    }
    return out;
}

/** The fields the read-back must show: the member price (SKU row and price detail) and, for a set, the other three fields as they were sent. */
export function requestedAfterMember({ want, body }) {
    if (want.action === 'cancel') return { membershipPrice: null, memberPostTax: null };
    return { membershipPrice: want.fen, memberPostTax: want.fen, memberPreTax: body.price.preTax, memberTax: body.price.tax, memberTaxRate: body.price.taxRate };
}

/** What moved that a member price must not move: the SKU's own 售卖价 and 市场价, and the other SKUs' prices and member prices. */
export function memberSideEffects({ beforeSkus, afterSkus, skuId }) {
    const moved = [];
    for (const b of beforeSkus) {
        const a = afterSkus.find((x) => x.skuId === b.skuId);
        if (!a) { moved.push(`SKU ${b.skuId} is gone from the item`); continue; }
        if (a.price !== b.price || a.originalPrice !== b.originalPrice) moved.push(`SKU ${b.skuId}: price ${b.price} → ${a.price}, market price ${b.originalPrice} → ${a.originalPrice} (分)`);
        if (b.skuId !== skuId && a.membershipPrice !== b.membershipPrice) moved.push(`SKU ${b.skuId}: member price ${b.membershipPrice ?? 'none'} → ${a.membershipPrice ?? 'none'} (分)`);
    }
    for (const a of afterSkus) if (!beforeSkus.some((b) => b.skuId === a.skuId)) moved.push(`SKU ${a.skuId} appeared on the item`);
    return moved;
}
