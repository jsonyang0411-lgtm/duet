// 营销 · 优惠风险管理的设置 (the 红线价管理 drawer, a row's 修改红线价 modal, 设为无风险 / 恢复预警): the requests and the judgements around them. Pure — no browser, no network.
//
// What these three writes are: the seller's own RISK WARNINGS. The 优惠风险管理 page (promotionark, /app-promotion/pricing/risk) predicts the lowest price a buyer can reach for a SKU and
// warns when it is under a threshold; these writes set the threshold (a shop-wide 折, or one SKU's red-line price) or switch one SKU's warning off and on. None changes a price, a stock,
// a shelf or an activity, none spends money, nothing a buyer sees moves — and each is put back by writing the old value (a setting that had no value is put back by clearing it).
// The priority the page states: 商家手动设置的红线价 > 全店最低折扣 > 商品近30天实付最低价 > 平台算法推荐值.
//
// Page code (promotionark chunk 3213 modules 3476 / 12151 / 37708 / 53527 / 95244, chunk 4946 module 59001, chunk 3732 module 50591; the spec read from it is in docs/REVERSE-ENGINEERING.md
// §第十九轮). All three calls pass `transform:false`: the keys go out exactly as the page writes them (camelCase), like the page's GET query keys.
//
//   POST /api/edith/pricing/risk/seller/lowest/discount/save   {lowestDiscount}                                   折 × 10, a whole number: 5.5 折 → 55; an emptied input is saved as 0
//   POST /api/edith/pricing/risk/redline/price/batch/update    {updateRedLinePriceParams: [{skuId, redLinePrice}]}  redLinePrice in 分; an entry without it is the emptied input (clear)
//   POST /api/edith/pricing/risk/remind                        {riskIds: [skuId], remind}                         remind 0 = 设为无风险 (免预警), 1 = 恢复预警
//
// Each answers {code, success, data} and puts a SECOND verdict inside data ({success, msg, updateSkuRedLinePriceResults?}): the page throws unless data.success is truthy. The envelope
// reader (src/envelope.mjs) does not take that shape for an inner verdict (it has no code and no data of its own), so `innerFailure` below reads it.
//
// Reads (GET, transform:false, camelCase query keys; answered to this tool 2026-10-13, the account having no discount and no red line):
//   GET pricing/risk/seller/lowest/discount/get                                     → {data: {success: true}} with NO outer code or success flag; the key lowestDiscount is absent when
//                                                                                     nothing is set (折 × 10 when it is; the page shows 0 and missing as 未设置)
//   GET pricing/risk/redline/price/query?pageNo&pageSize&keyword                    → {data: {success, totalCount, redLinePrices: [{skuInfo: {itemId, skuName, imgUrl, originalPrice,
//                                                                                     isChannel, skuId}, redLinePrice?}]}} — again no outer verdict; EVERY SKU is a row (10 of the page
//                                                                                     size), redLinePrice absent where none is set
//   so both are read with readPlatform's `verdictInData` (data.success is the verdict).
//   GET pricing/risk/list/v2?riskScene&pageNo&pageSize&keywordType&keyword&remindType → {code 0, success, data {totalCount, riskItems: [{skuInfo: {skuId, …}, …}]}} (both lists answered empty)
//         remindType 1 is the risk list (the page's default), remindType 0 the list of the 免预警管理 drawer (riskScene 1 = 资损风险, keywordType 1 = SKU)
//
// Not built: a red-line batch (the drawer sends every loaded row; the Excel import is a long task), a batch of riskIds, 退出优惠 (pricing/risk/sku/activity/exit: it takes a SKU out of a
// live promotion), the refresh / re-check calls.

import { XhsError, usageError } from '../errors.mjs';
import { PROMOTION_APP, PROMOTION_PATHS } from './marketing.mjs';
import { formatYuan, parseYuan } from './item-write.mjs';

export const RISK_APP = PROMOTION_APP;
export const RISK_PATHS = Object.freeze({
    discountGet: 'edith:/pricing/risk/seller/lowest/discount/get',
    discountSave: 'edith:/pricing/risk/seller/lowest/discount/save',
    redLineQuery: 'edith:/pricing/risk/redline/price/query',
    redLineUpdate: 'edith:/pricing/risk/redline/price/batch/update',
    riskList: PROMOTION_PATHS.riskList,
    remind: 'edith:/pricing/risk/remind',
});

/** The API's riskScene of 资损风险 (the page's own constant); the 免预警管理 drawer asks the same scene with remindType 0. */
export const SCENE_ASSET_LOSS = 1;
export const REMIND_TYPE = Object.freeze({ muted: 0, active: 1 });
export const KEYWORD_TYPE_SKU = 1;
/** The page's page size for these lists (every one of them is read whole, a page at a time). */
export const PAGE_SIZE = 10;
export const MAX_PAGES = 20;
/**
 * The page waits 1 s (red lines) or 2 s (退出优惠) before it asks the lists again — they lag a write — and the settings are read from caches that lagged live on 2026-10-09 (the
 * low-inventory alarm). So the read-back waits and reads again, reads only, never the write, while it is not at the requested state.
 */
export const RISK_SETTLE = Object.freeze({ attempts: 4, delayMs: 2000 });

/** The page's bounds of the shop-wide discount, in tenths of 折: 0.1 to 9.9. 0 is "not set" (an emptied input). */
export const DISCOUNT_MIN_TENTHS = 1;
export const DISCOUNT_MAX_TENTHS = 99;

/** `--warning off|on` → the wire's `remind`. */
export const WARNING_REMIND = Object.freeze({ off: 0, on: 1 });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 优惠风险管理 page and compare. Nothing was changed on this answer.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;

export function checkSkuId(id) {
    const s = typeof id === 'string' ? id.trim() : '';
    if (!idText.test(s)) throw usageError('--sku-id is required (one SKU id, as "xhs item" or the risk list shows it)');
    return s;
}

// ── 全店最低折扣 ────────────────────────────────────────────────────────────────────────────

/** `5.5` → 55 (tenths of 折). The page's input and validator: 0.1 to 9.9, at most one decimal. Exact: the text is split, not multiplied as a float. */
export function parseDiscount(text) {
    const s = String(text ?? '').trim();
    if (!/^\d+(\.\d)?$/.test(s)) throw usageError(`--lowest-discount must be a number of 折 with at most one decimal, like 5.5 (or none to clear it) — got "${text}"`);
    const [whole, frac = '0'] = s.split('.');
    const tenths = Number(whole) * 10 + Number(frac);
    if (tenths < DISCOUNT_MIN_TENTHS || tenths > DISCOUNT_MAX_TENTHS) throw usageError(`--lowest-discount must be from 0.1 to 9.9 折 (the page: 全店风险折扣需在0.1至9.9之间) — got "${text}"`);
    return tenths;
}

/** `--lowest-discount 5.5` → { tenths: 55 }; `none` → { tenths: 0 } (the page saves 0 for an emptied input). */
export function readDiscountOption(value) {
    const s = String(value ?? '').trim();
    if (s.toLowerCase() === 'none') return { tenths: 0 };
    return { tenths: parseDiscount(s) };
}

export const formatDiscount = (tenths) => `${Math.trunc(tenths / 10)}.${tenths % 10}`;

/** The request body: {lowestDiscount} in tenths of 折, 0 = not set. */
export function discountBody(tenths) {
    const inRange = tenths >= DISCOUNT_MIN_TENTHS && tenths <= DISCOUNT_MAX_TENTHS;
    if (!Number.isSafeInteger(tenths) || (tenths !== 0 && !inRange)) {
        throw usageError(`lowestDiscount must be 0 (not set) or a whole number of tenths of 折 from ${DISCOUNT_MIN_TENTHS} to ${DISCOUNT_MAX_TENTHS} (got ${JSON.stringify(tenths)})`);
    }
    return { lowestDiscount: tenths };
}

/**
 * The GET answer → { tenths }. Strict: `lowestDiscount` is a whole number (or a text of digits) of tenths of 折, and 0 is "not set". The key is ABSENT when nothing is set — the
 * answer seen on the real platform (2026-10-13) is {data: {success: true}} — so a missing key beside data.success true is "not set"; a missing key with no success flag is not (a
 * changed shape and an unset setting must not look alike).
 */
export function readDiscount(data) {
    if (!isObject(data)) throw changed('全店最低折扣: the answer has no data object');
    const raw = data.lowestDiscount;
    if (raw === undefined && data.success === true) return { tenths: 0 };
    let tenths = null;
    if (typeof raw === 'number') tenths = raw;
    else if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) tenths = Number(raw.trim());
    if (!Number.isSafeInteger(tenths) || tenths < 0) {
        throw changed(`全店最低折扣: lowestDiscount is ${raw === undefined ? 'missing (and the answer carries no data.success: true, which is how an unset discount is answered)' : JSON.stringify(raw)}, not a whole number of 折 × 10`);
    }
    return { tenths };
}

/** Before anything is sent: the discount it already is → at desired (0 and 0 is "not set" either way). */
export function judgeDiscount({ current, want }) {
    if (current.tenths === want.tenths) return { atDesired: true };
    return { change: { tenths: want.tenths }, before: { tenths: current.tenths } };
}

export const requestedDiscount = (tenths) => ({ lowestDiscount: tenths });
export const observedDiscount = (current) => ({ lowestDiscount: current.tenths });

/** The command that puts the discount back; null when the value cannot be given to the command (outside the page's 0.1 – 9.9). */
export function discountUndo(tenths) {
    if (tenths === 0) return 'xhs pricing-risk-set --lowest-discount none --execute';
    if (tenths < DISCOUNT_MIN_TENTHS || tenths > DISCOUNT_MAX_TENTHS) return null;
    return `xhs pricing-risk-set --lowest-discount ${formatDiscount(tenths)} --execute`;
}

// ── 商品红线价 ──────────────────────────────────────────────────────────────────────────────

/** `--red-line 12.3` → { fen: 1230 }; `none` → { fen: null } (the page sends an entry without redLinePrice for an emptied input, and for 0). */
export function readRedLineOption(value) {
    const s = String(value ?? '').trim();
    if (s.toLowerCase() === 'none') return { fen: null };
    const fen = parseYuan(s, 'red-line');
    if (fen === 0) throw usageError('--red-line 0 is how the page stores an emptied input: use --red-line none to clear the red line');
    return { fen };
}

/** The request body for ONE SKU, as the row's modal builds it: {skuId, redLinePrice} — and {skuId} alone to clear. `fen` is a whole number of 分 (元 × 100) or null. */
export function redLineBody({ skuId, fen }) {
    if (typeof skuId !== 'string' || !idText.test(skuId)) throw usageError('--sku-id is required (one SKU id)');
    if (fen === null) return { updateRedLinePriceParams: [{ skuId }] };
    if (!Number.isSafeInteger(fen) || fen < 1) throw usageError(`the red line must be a whole number of 分, 1 or more (got ${JSON.stringify(fen)}); to clear it send none`);
    return { updateRedLinePriceParams: [{ skuId, redLinePrice: fen }] };
}

/** The list query as the drawer sends it: {pageNo, pageSize, keyword}; no keyword key when there is none (the page's `undefined` is not sent). */
export const redLineListQuery = ({ page, pageSize = PAGE_SIZE, keyword }) => ({ pageNo: page, pageSize, ...(keyword ? { keyword } : {}) });

/** The risk list / 免预警 list query in the page's key order. `muted: true` is the 免预警管理 list (remindType 0). */
export const riskItemsQuery = ({ page, pageSize = PAGE_SIZE, keyword, muted = false }) => ({
    riskScene: SCENE_ASSET_LOSS,
    pageNo: page,
    pageSize,
    keywordType: KEYWORD_TYPE_SKU,
    ...(keyword ? { keyword } : {}),
    remindType: muted ? REMIND_TYPE.muted : REMIND_TYPE.active,
});

/** The row total and the list of an answer. A missing list is an empty list only when the answer's own totalCount says 0; a missing count is never zero. */
function pageOf(data, { name, listKey }) {
    if (!isObject(data)) throw changed(`${name}: the answer has no data object`);
    const total = data.totalCount;
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw changed(`${name}: the answer has no usable totalCount (a missing count is not zero)`);
    let list = data[listKey];
    if (list === undefined || list === null) {
        if (total !== 0) throw changed(`${name}: the answer has no ${listKey} list although its totalCount is ${total}`);
        list = [];
    }
    if (!Array.isArray(list)) throw changed(`${name}: ${listKey} is not a list`);
    return { total, list };
}

function skuIdOf(row, where) {
    if (!isObject(row) || !isObject(row.skuInfo)) throw changed(`${where} has no skuInfo object`);
    const id = row.skuInfo.skuId;
    if (typeof id !== 'string' || id === '') throw changed(`${where} has no skuInfo.skuId text`);
    return id;
}

/** A 分 amount the page reads as a number; anything else is "not readable" (the page then skips its bound), not zero. */
const fenOrNull = (v) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** The row's manual red line in 分, or null for none. The page reads a falsy value as no red line (`redLinePrice ? Number(redLinePrice) : undefined`); a text of digits is a number. */
function redLineFen(raw, where) {
    if (raw === undefined || raw === null || raw === '' || raw === 0 || raw === '0') return null;
    let n = NaN;
    if (typeof raw === 'number') n = raw;
    else if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) n = Number(raw.trim());
    if (!Number.isSafeInteger(n) || n < 1) throw changed(`${where}: redLinePrice ${JSON.stringify(raw)} is not a whole number of 分`);
    return n;
}

/**
 * One page of the 红线价管理 list → { total, rows: [{ skuId, originalPrice (分 | null), redLinePrice (分 | null) }] }. Only these three are carried: the name, the picture and the other
 * fields of the SKU are the seller's own text and are not kept.
 */
export function readRedLinePage(data) {
    const { total, list } = pageOf(data, { name: '红线价管理', listKey: 'redLinePrices' });
    const rows = list.map((row, i) => {
        const where = `红线价管理 row ${i + 1}`;
        return { skuId: skuIdOf(row, where), originalPrice: fenOrNull(row.skuInfo.originalPrice), redLinePrice: redLineFen(row.redLinePrice, where) };
    });
    return { total, rows };
}

/** One page of the risk list or the 免预警 list → { total, rows: [{ skuId }] } (the prices of the rows are not needed and not kept). */
export function readRiskPage(data, name = '风险商品') {
    const { total, list } = pageOf(data, { name, listKey: 'riskItems' });
    return { total, rows: list.map((row, i) => ({ skuId: skuIdOf(row, `${name} row ${i + 1}`) })) };
}

export function findSku(rows, skuId) {
    for (const r of rows) if (r.skuId === skuId) return r;
    return null;
}

/**
 * Before anything is sent. `rows` are the rows read for the SKU's id (`complete`: the read was whole, `total`: the rows the platform reported). Returns { conflict } (a reason),
 * { atDesired } (already so) or { change, before, row }. The page's own refusal: 红线价格不可>售价 (the bound is the row's own 售价, which is why a row without a readable one is
 * refused — the page then skips the check, this does not); 0 and fractions of a 分 cannot get here (the option parser).
 */
export function judgeRedLine({ rows, complete, total, skuId, want }) {
    const row = findSku(rows, skuId);
    if (!row) {
        return {
            conflict: complete
                ? `SKU ${skuId} is not in the 红线价管理 list (${total} row${total === 1 ? '' : 's'} for this search${total > 0 ? ', none with this skuId: --sku-id takes a SKU id, not an item id or a name' : ''})`
                : `SKU ${skuId} is not among the 红线价管理 rows read, and the list was not read whole (${rows.length} of ${total}): it cannot be said whether it is there`,
        };
    }
    if (want.fen !== null) {
        if (row.originalPrice === null) return { conflict: `the SKU's 售价 is not readable in its 红线价管理 row, so the page's rule 红线价格不可>售价 cannot be checked (nothing is sent on a guess)` };
        if (want.fen > row.originalPrice) return { conflict: `红线价格不可>售价: ${formatYuan(want.fen)} 元 is above the SKU's 售价 ${formatYuan(row.originalPrice)} 元` };
    }
    if (row.redLinePrice === want.fen) return { atDesired: true, row };
    return { change: { fen: want.fen }, before: { fen: row.redLinePrice, originalPrice: row.originalPrice }, row };
}

export const requestedRedLine = (fen) => ({ redLinePrice: fen });
/** What the list says about the SKU after: its manual red line (null = none), or nothing when the SKU is not in the rows (unverified, not "none"). */
export const observedRedLine = (row) => (row ? { redLinePrice: row.redLinePrice } : {});

/** The command that puts the red line back (`fen` null: it had none, so clearing is the way back). */
export function redLineUndo(skuId, fen) {
    return `xhs pricing-risk-set --sku-id ${skuId} --red-line ${fen === null ? 'none' : formatYuan(fen)} --execute`;
}

// ── 免预警 / 恢复预警 ───────────────────────────────────────────────────────────────────────

/** `--warning off|on` → 'off' | 'on'. */
export function checkWarning(value) {
    const s = String(value ?? '').trim().toLowerCase();
    if (!Object.hasOwn(WARNING_REMIND, s)) throw usageError('--warning must be off (设为无风险: no more warnings for this SKU) or on (恢复预警)');
    return s;
}

/** The request body for ONE SKU: {riskIds: [skuId], remind}. The id goes exactly as the list returned it. */
export function remindBody({ skuId, remind }) {
    if (typeof skuId !== 'string' || !idText.test(skuId)) throw usageError('--sku-id is required (one SKU id)');
    if (remind !== 0 && remind !== 1) throw usageError(`remind must be 0 (设为无风险) or 1 (恢复预警) (got ${JSON.stringify(remind)})`);
    return { riskIds: [skuId], remind };
}

/**
 * Before anything is sent, from the two lists read for the SKU's id: `muted` (the 免预警管理 list, remindType 0) and `active` (the risk list, remindType 1), each
 * { found, complete }. 设为无风险 is offered by the page on a row of the risk list, 恢复预警 on a row of the 免预警 list — a SKU in neither has nothing to switch.
 */
export function judgeWarning({ want, muted, active }) {
    if (muted.found && active.found) return { conflict: 'the SKU is in both the risk list and the 免预警 list: the platform\'s own lists disagree, so nothing is sent' };
    if (want === 'off') {
        if (muted.found) return { atDesired: true };
        if (active.found) return { change: { remind: WARNING_REMIND.off }, before: { warning: 'on' } };
        return { conflict: `the SKU is not in the risk list (${active.complete ? 'read whole' : 'not read whole'}): the page offers 设为无风险 on a row of that list only, and a SKU without a risk item has no row` };
    }
    if (muted.found) return { change: { remind: WARNING_REMIND.on }, before: { warning: 'off' } };
    if (active.found) {
        return muted.complete
            ? { atDesired: true }
            : { conflict: 'the SKU is in the risk list, but the 免预警 list could not be read whole, so it cannot be said that its warning is on' };
    }
    return { conflict: `the SKU is in neither the 免预警 list (${muted.complete ? 'read whole' : 'not read whole'}) nor the risk list: there is no switched-off warning to restore` };
}

export const requestedWarning = (state) => ({ muted: state === 'off' });
/** What the 免预警 list after the write says: the SKU is in it (muted), is not in it and the read was whole (not muted), or the read cannot say. */
export function observedWarning({ muted }) {
    if (muted.found) return { muted: true };
    return muted.complete ? { muted: false } : {};
}

export const warningUndo = (skuId, state) => `xhs pricing-risk-set --sku-id ${skuId} --warning ${state === 'off' ? 'on' : 'off'} --execute`;

// ── the answer's own verdict ───────────────────────────────────────────────────────────────

/**
 * The inner verdict of a write's answer: null when data.success is true, else the platform's words (or what is missing). The page throws unless data.success is truthy, and builds the
 * red-line message from updateSkuRedLinePriceResults[].{skuId, reason}: the same ids and words are kept. The object is read back all the same (a failure row is not proof that
 * nothing changed — src/write-plan.mjs).
 */
export function innerFailure(data) {
    if (!isObject(data)) return 'the answer has no data object, so no success flag (the page throws unless data.success is true)';
    if (data.success === true) return null;
    const lead = data.success === false ? 'the pricing service says it did not apply the request' : 'the answer has no data.success flag (the page treats that as a failure)';
    const words = typeof data.msg === 'string' ? data.msg.trim() : '';
    const rows = Array.isArray(data.updateSkuRedLinePriceResults) ? data.updateSkuRedLinePriceResults.filter(isObject) : [];
    const reasons = rows.map((r) => `${typeof r.skuId === 'string' && r.skuId !== '' ? r.skuId : '?'}: ${typeof r.reason === 'string' && r.reason.trim() !== '' ? r.reason.trim() : '(no reason)'}`);
    return [lead, words, ...reasons].filter(Boolean).join('；');
}
