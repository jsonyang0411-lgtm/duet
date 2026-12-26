// 买贵必赔 / 价优 (hubble; activityark /app-promotion/goodPrice/*): the requests of the five things a seller does there, the page's rules for when each is offered, the reads that
// decide them and the reads that show their effect. Pure — no browser, no network.
//
// Page code (the public bundles, activityark; offsets are raw characters of the named chunk). Every hubble call is `transform:false`: the keys are the page's camelCase on the wire.
//
//   报名 (enrol SKUs)       POST hubble/batch_submit_sku_activity {skuIds[, submitSource: 2]}                      chunk 9209 module 34949 + 874 `TD`; the page lets a SKU be picked only
//                           when the pre-activity list says qualificationState 1 (ALLOW): chunk 3469 module 41363 @5507 (items: search_mgbp_pre_activity_items {pageNo, pageSize,
//                           searchFilter: {keywords}, scene}; a row's SKUs: search_mgbp_pre_activity_skus {searchFilter: {itemId}, scene}, scene "1" 可报名 / "2" 不可报名);
//                           the answer: data.submitResult {total, sucNums, failNums, failSkuIds[]}. submitSource 2 is the 平台特邀 modal's one-click (chunk 5292 module 79671 @3946),
//                           whose SKUs come from query_special_invitated_item_list after can_special_invitated says result true.
//   自动报名开关             POST hubble/mgbp/change_auto_submit_status {changeType: 1 开 | 2 关}                   chunk 9209 module 44722 @1276-3929; success iff data.response.success;
//                           its state: POST hubble/mgbp/query_auto_submit_status {} → data {response, hasAutoSubmitted}.
//   退出 (exit SKUs)        POST hubble/mgbp/activity/sku/cancel {skuIds: [id]} (a SKU row) | {itemIds: [id]} (an item row)    chunk 106 module 19682 @9500 — NO confirm dialog; the row's
//                           button is offered for state 1 Pending, 2 Approved, 6 Rectification (m(row, "cancel"), @4245); its list: POST hubble/mgbp/activity/sku/search
//                           {pageNo, pageSize, searchFilter: {onlyRectification, [itemName | itemId | skuName | skuId]: v, states?, reasons?}} → data {data: [item {skus: [sku]}], total}.
//   改价到价优达标价          POST hubble/price_compete/batch_change_price {changePriceSkus: [{skuId, currentPriceCent, currentDiscountPriceCent, baseTargetDiscountPriceCent,
//                           finalTargetDiscountPriceCent}]}                                                       chunk 886 module 38372 @13434: the seller types NOTHING — the five fields are
//                           picked unchanged from the row of POST hubble/search_price_compete_sku {scenarioType: 1, pageNo, pageSize, priceCompetitiveType: 3 差 | 2 中等, keyword}; every
//                           *Cent is 分. The answer: data {failedSkus: [{…, errorDesc}], response: {success, msg}}. The row's `displayChangePrice` false disables the page's checkbox.
//
// Seller states (module 3238 `Tq`): 1 Pending, 2 Approved, 3 Rejected, 4 Exited, 5 Disqualified, 6 Rectification. Qualification (module 68105 `ud`): 1 ALLOW, 2 NOT_ALLOW, 3 NO_STOCK,
// 4 NOT_ON_SHELF. Submit source (`ms`): 1 SELLER_APPLY, 2 SPECIAL_INVITATION, 3 AUTO_SUBMIT. Price level (module 93658 `bF`): 1 Good, 2 Medium, 3 Poor.
//
// What the real platform answered, read only, 2026-10-13 (app activityark, the page's bodies): every hubble POST answers {code: 200, success: true, msg: "success", data: {response:
// {success, code, msg}, …}}; query_auto_submit_status → hasAutoSubmitted (boolean); mgbp/activity/sku/search → data [] and total 0 (nothing registered: the row shape is the page's);
// search_price_compete_sku → rows with skuId, itemId, itemName, imageUrl, variantTexts, currentPriceCent, currentDiscountPriceCent, baseTargetDiscountPriceCent,
// finalTargetDiscountPriceCent, displayChangePrice (a boolean), and data.pageInfo {pageNo, pageSize, total} + priceTimestamp — both absent when the list is empty; its keyword
// filters by SKU id (a hit answers the row, a miss an empty list); search_mgbp_pre_activity_items → rows {itemId, itemName, itemImage, quantity, minSkuPrice, maxSkuPrice,
// qualificationState, qualificationDesc} and total; search_mgbp_pre_activity_skus → HTTP 500 «规格校验异常，请稍后重试» (code 6000005 inside a thrift error) for TWO items, one
// registrable and one in the price list, in both scenes — no good answer of it was ever seen, so the SKU-level qualification read can fail: then nothing is sent;
// can_special_invitated → data.result false; query_special_invitated_item_list → data [], totalItems 0, totalSkus 0.

import { XhsError, usageError } from '../errors.mjs';
import { ACTIVITIES_APP, assertId } from './marketing.mjs';

/** The front end of /app-promotion/goodPrice/* (md5, X-S-Common x3 = activityark). The paths have no PATH_PROFILES line: commands name the app. */
export const HUBBLE_APP = ACTIVITIES_APP;

export const HUBBLE_PATHS = Object.freeze({
    enroll: 'edith:/hubble/batch_submit_sku_activity',
    autoSet: 'edith:/hubble/mgbp/change_auto_submit_status',
    cancel: 'edith:/hubble/mgbp/activity/sku/cancel',
    changePrice: 'edith:/hubble/price_compete/batch_change_price',
    autoStatus: 'edith:/hubble/mgbp/query_auto_submit_status',
    registered: 'edith:/hubble/mgbp/activity/sku/search',
    priceCompete: 'edith:/hubble/search_price_compete_sku',
    preSkus: 'edith:/hubble/search_mgbp_pre_activity_skus',
    canInvited: 'edith:/hubble/mgbp/can_special_invitated',
    invitedList: 'edith:/hubble/mgbp/query_special_invitated_item_list',
});

export const STATE = Object.freeze({ PENDING: 1, APPROVED: 2, REJECTED: 3, EXITED: 4, DISQUALIFIED: 5, RECTIFICATION: 6 });
export const STATE_NAMES = Object.freeze({ 1: 'Pending', 2: 'Approved', 3: 'Rejected', 4: 'Exited', 5: 'Disqualified', 6: 'Rectification' });
export const QUALIFICATION = Object.freeze({ ALLOW: 1, NOT_ALLOW: 2, NO_STOCK: 3, NOT_ON_SHELF: 4 });
export const SUBMIT_SOURCE = Object.freeze({ SELLER_APPLY: 1, SPECIAL_INVITATION: 2, AUTO_SUBMIT: 3 });
export const PRICE_LEVEL = Object.freeze({ GOOD: 1, MEDIUM: 2, POOR: 3 });
export const SCENE = Object.freeze({ REGISTRABLE: '1', NOT_REGISTRABLE: '2' });
/** One run takes at most this many SKUs (enrol / exit): each is its own request and its own read-back. */
export const MAX_SKUS = 10;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The answer has a shape the page code (activityark, 买贵必赔) does not describe — capture the page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' && v !== '' ? v : null);
const cut = (s, n = 120) => ([...String(s)].length > n ? `${[...String(s)].slice(0, n).join('')}…` : String(s));

// ── the command line ──

/** `--sku-id a,b` → distinct SKU ids, 1 to MAX_SKUS. */
export function checkSkuIds(list, { max = MAX_SKUS } = {}) {
    const ids = (list ?? []).flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean).map((v) => assertId(v, 'sku-id'));
    if (ids.length === 0) throw usageError('--sku-id is required: the SKU id(s) to act on, comma-separated');
    if (new Set(ids).size !== ids.length) throw usageError('--sku-id lists a SKU twice');
    if (ids.length > max) throw usageError(`--sku-id lists ${ids.length} SKUs; one run takes at most ${max} (each is its own request, and a 买贵必赔 duty is not a thing to batch)`);
    return ids;
}

export const ACTIONS = Object.freeze(['enroll', 'auto-on', 'auto-off', 'cancel', 'change-price', 'status']);
export function checkAction(value) {
    const a = String(value ?? '').trim();
    if (!ACTIONS.includes(a)) throw usageError(`--action is required: ${ACTIONS.join(' | ')}`);
    return a;
}

const FEN_RE = /^\d+(\.\d{1,2})?$/;
/** `--price` 元 → 分 as a whole number (no floating point: the digits are split). */
export function yuanToFen(textValue) {
    const t = String(textValue ?? '').trim();
    if (!FEN_RE.test(t)) throw usageError(`--price must be a price in 元 with at most 2 decimals (got "${t.slice(0, 40)}")`);
    const [whole, frac = ''] = t.split('.');
    const fen = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    if (!Number.isSafeInteger(fen) || fen <= 0) throw usageError('--price must be a positive price');
    return fen;
}
export const fenToYuan = (fen) => `${Math.floor(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;

// ── request bodies (the page's key order; camelCase on the wire) ──

export const enrollBody = ({ skuIds, specialInvitation = false }) => (specialInvitation ? { skuIds, submitSource: SUBMIT_SOURCE.SPECIAL_INVITATION } : { skuIds });
export const cancelBody = (skuIds) => ({ skuIds });
export const autoSetBody = (open) => ({ changeType: open ? 1 : 2 });
export const CHANGE_PRICE_FIELDS = Object.freeze(['skuId', 'currentPriceCent', 'currentDiscountPriceCent', 'baseTargetDiscountPriceCent', 'finalTargetDiscountPriceCent']);
export function changePriceBody(row) {
    const entry = {};
    for (const k of CHANGE_PRICE_FIELDS) entry[k] = row[k];
    return { changePriceSkus: [entry] };
}

export const autoStatusBody = () => ({});
export const canInvitedBody = () => ({});
export const invitedListBody = () => ({});
export function registeredBody({ skuId, itemId, page = 1, pageSize = 20 } = {}) {
    const filter = { onlyRectification: false };
    if (skuId !== undefined) filter.skuId = assertId(skuId, 'sku-id');
    else if (itemId !== undefined) filter.itemId = assertId(itemId, 'item-id');
    return { pageNo: page, pageSize, searchFilter: filter };
}
export const priceCompeteBody = ({ level, keyword = '', page = 1, pageSize = 20 }) => ({ scenarioType: 1, pageNo: page, pageSize, priceCompetitiveType: level, keyword });
export const preSkusBody = ({ itemId, scene }) => ({ searchFilter: { itemId: assertId(itemId, 'item-id') }, scene });

// ── the answers' data (readPlatform has judged the envelope; these read what the page reads) ──

function dataObject(data, name) {
    if (!isObject(data)) throw changed(`${name} answered without a data object`);
    return data;
}
function listAt(data, name) {
    if (!Array.isArray(data.data)) throw changed(`${name}: the answer has no "data" list; a missing list is not an empty one`);
    return data.data;
}
const cent = (v, name, id) => {
    if (!Number.isSafeInteger(v) || v < 0) throw changed(`price row ${id}: ${name} is not a whole number of 分`);
    return v;
};

/** query_auto_submit_status → { hasAutoSubmitted }. */
export function parseAutoStatus(data) {
    const d = dataObject(data, 'query_auto_submit_status');
    if (typeof d.hasAutoSubmitted !== 'boolean') throw changed('query_auto_submit_status: no boolean hasAutoSubmitted; a missing flag is not "off"');
    return { hasAutoSubmitted: d.hasAutoSubmitted };
}

/** mgbp/activity/sku/search → { total (items), itemCount, skus: [{ itemId, skuId, state, stateName, submitSource, isAuditFree }] }. */
export function parseRegistered(data) {
    const d = dataObject(data, 'the registered list');
    const items = listAt(d, 'the registered list');
    if (!Number.isSafeInteger(d.total) || d.total < 0) throw changed('the registered list: no usable total');
    const skus = [];
    for (const item of items) {
        if (!isObject(item) || typeof item.itemId !== 'string' || item.itemId === '') throw changed('the registered list: a row has no itemId');
        if (!Array.isArray(item.skus)) throw changed(`the registered list: item ${item.itemId} has no "skus" list`);
        for (const s of item.skus) {
            if (!isObject(s) || typeof s.skuId !== 'string' || s.skuId === '') throw changed(`the registered list: a SKU of item ${item.itemId} has no skuId`);
            if (!Number.isInteger(s.state) || STATE_NAMES[s.state] === undefined) throw changed(`the registered list: SKU ${s.skuId} has state ${JSON.stringify(s.state)}, not one of 1–6 the page knows`);
            skus.push({
                itemId: item.itemId, skuId: s.skuId, state: s.state, stateName: text(s.stateName),
                submitSource: Number.isInteger(s.submitSource) ? s.submitSource : null, isAuditFree: typeof s.isAuditFree === 'boolean' ? s.isAuditFree : null,
            });
        }
    }
    return { total: d.total, itemCount: items.length, skus };
}

/** search_price_compete_sku → { total (null for an empty list: the platform leaves pageInfo out), rows }. */
export function parsePriceCompete(data) {
    const d = dataObject(data, 'the price list');
    const list = listAt(d, 'the price list');
    const rows = list.map((r) => {
        if (!isObject(r) || typeof r.skuId !== 'string' || r.skuId === '') throw changed('the price list: a row has no skuId');
        if (typeof r.itemId !== 'string' || r.itemId === '') throw changed(`the price list: SKU ${r.skuId} has no itemId`);
        if (typeof r.displayChangePrice !== 'boolean') throw changed(`the price list: SKU ${r.skuId} has no boolean displayChangePrice; the page's button is decided by it and a missing flag is not "offered"`);
        return {
            skuId: r.skuId, itemId: r.itemId,
            currentPriceCent: cent(r.currentPriceCent, 'currentPriceCent', r.skuId),
            currentDiscountPriceCent: cent(r.currentDiscountPriceCent, 'currentDiscountPriceCent', r.skuId),
            baseTargetDiscountPriceCent: cent(r.baseTargetDiscountPriceCent, 'baseTargetDiscountPriceCent', r.skuId),
            finalTargetDiscountPriceCent: cent(r.finalTargetDiscountPriceCent, 'finalTargetDiscountPriceCent', r.skuId),
            displayChangePrice: r.displayChangePrice,
        };
    });
    let total = null;
    if (d.pageInfo !== undefined) {
        if (!isObject(d.pageInfo) || !Number.isSafeInteger(d.pageInfo.total) || d.pageInfo.total < 0) throw changed('the price list: pageInfo has no usable total');
        total = d.pageInfo.total;
    } else if (rows.length > 0) {
        throw changed('the price list has rows but no pageInfo.total; the list\'s size is not known');
    }
    return { total, rows };
}

/** search_mgbp_pre_activity_skus → [{ skuId, qualificationState, qualificationDesc }]. (No good answer of it has been seen: this is the page's shape.) */
export function parsePreSkus(data) {
    const d = dataObject(data, 'the pre-activity SKU list');
    return listAt(d, 'the pre-activity SKU list').map((r) => {
        if (!isObject(r) || typeof r.skuId !== 'string' || r.skuId === '') throw changed('the pre-activity SKU list: a row has no skuId');
        if (!Number.isInteger(r.qualificationState) || r.qualificationState < 1 || r.qualificationState > 4) {
            throw changed(`the pre-activity SKU list: SKU ${r.skuId} has qualificationState ${JSON.stringify(r.qualificationState)}, not one of 1–4 the page knows`);
        }
        return { skuId: r.skuId, qualificationState: r.qualificationState, qualificationDesc: text(r.qualificationDesc) };
    });
}

/** can_special_invitated → boolean `result`. */
export function parseCanInvited(data) {
    const d = dataObject(data, 'can_special_invitated');
    if (typeof d.result !== 'boolean') throw changed('can_special_invitated: no boolean result');
    return d.result;
}

/** query_special_invitated_item_list → { totalItems, totalSkus, skuIds }. */
export function parseInvitedList(data) {
    const d = dataObject(data, 'the invited list');
    const items = listAt(d, 'the invited list');
    for (const k of ['totalItems', 'totalSkus']) if (!Number.isSafeInteger(d[k]) || d[k] < 0) throw changed(`the invited list: no usable ${k}`);
    const skuIds = [];
    for (const item of items) {
        if (!isObject(item) || !Array.isArray(item.skus)) throw changed('the invited list: a row has no "skus" list');
        for (const s of item.skus) {
            if (!isObject(s) || typeof s.skuId !== 'string' || s.skuId === '') throw changed('the invited list: a SKU has no skuId');
            skuIds.push(s.skuId);
        }
    }
    return { totalItems: d.totalItems, totalSkus: d.totalSkus, skuIds };
}

/** batch_submit_sku_activity's answer → { total, sucNums, failNums, failSkuIds } or null when the answer has no submitResult (the page then reads {}). */
export function parseSubmitResult(data) {
    if (!isObject(data) || !isObject(data.submitResult)) return null;
    const r = data.submitResult;
    for (const k of ['total', 'sucNums', 'failNums']) if (r[k] !== undefined && !Number.isSafeInteger(r[k])) throw changed(`submitResult.${k} is not a whole number`);
    if (r.failSkuIds !== undefined && (!Array.isArray(r.failSkuIds) || r.failSkuIds.some((x) => typeof x !== 'string'))) throw changed('submitResult.failSkuIds is not a list of SKU ids');
    return { total: r.total ?? null, sucNums: r.sucNums ?? null, failNums: r.failNums ?? null, failSkuIds: r.failSkuIds ?? [] };
}

/** batch_change_price's answer → the failure rows ({skuId, errorDesc}); the SKU names the platform may put beside them are not carried. */
export function parseChangeFailures(data) {
    if (!isObject(data)) return [];
    const list = data.failedSkus;
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) throw changed('batch_change_price: failedSkus is not a list');
    return list.map((f) => ({ skuId: isObject(f) && typeof f.skuId === 'string' ? f.skuId : null, errorDesc: isObject(f) && typeof f.errorDesc === 'string' && f.errorDesc !== '' ? cut(f.errorDesc) : null }));
}

// ── what each action is judged on ──

const ACTIVE_STATES = Object.freeze([STATE.PENDING, STATE.APPROVED, STATE.RECTIFICATION]);
const stateText = (s) => `${s.state} ${STATE_NAMES[s.state]}${s.stateName ? ` (${s.stateName})` : ''}`;

/**
 * 报名 of one SKU: the registered row (null when the SKU is not in the list) and how it qualifies. `qualification` is { scene1: row | null, scene2: row | null } read for the item (the
 * page's sub-request), or null when the SKU is enrolled by the 平台特邀 modal, whose own list is `invited` (the SKU ids it offers). Returns { atDesired } | { conflict } | { ready }.
 */
export function judgeEnroll({ skuId, registered, qualification, invited }) {
    const already = alreadyEnrolled(registered);
    if (already) return already;
    if (invited !== undefined && invited !== null) {
        if (!invited.skuIds.includes(skuId)) return { conflict: 'the SKU is not in the platform\'s special-invitation list (query_special_invitated_item_list): the 平台特邀 modal offers only those' };
        return { ready: true, via: 'special-invitation' };
    }
    if (qualification === undefined || qualification === null) throw new Error('judgeEnroll needs the qualification of the SKU or the invitation list');
    const first = qualification.scene1;
    if (first !== null && first.qualificationState === QUALIFICATION.ALLOW) return { ready: true, via: 'qualified' };
    if (first !== null) return { conflict: `the page does not let this SKU be picked: qualificationState ${first.qualificationState}${first.qualificationDesc ? ` (${first.qualificationDesc})` : ''}` };
    const second = qualification.scene2;
    if (second !== null) return { conflict: `the SKU is listed under 不可报名商品: qualificationState ${second.qualificationState}${second.qualificationDesc ? ` (${second.qualificationDesc})` : ''}` };
    return { conflict: 'the SKU is not among the SKUs the page lists for this item (neither under 可报名商品 nor under 不可报名商品)' };
}

/** The SKU is in 买贵必赔 already (state 1 / 2 / 6): the requested state. null when it is not (or has exited / been rejected: the page lets it be registered again). */
export function alreadyEnrolled(registered) {
    if (registered !== null && ACTIVE_STATES.includes(registered.state)) return { atDesired: true, why: `the SKU is already in 买贵必赔: state ${stateText(registered)}` };
    return null;
}

/** What the registered list must show after an enrolment: the SKU in state 1 / 2 / 6. */
export const enrollRequested = () => ({ registered: true });
export const enrollObserved = (row) => ({ registered: row !== null && ACTIVE_STATES.includes(row.state) });

/** 退出 of one SKU. Returns { atDesired } | { conflict } | { ready }. */
export function judgeCancel({ registered }) {
    if (registered === null) return { conflict: 'the SKU is not in the 买贵必赔 registered list: there is nothing to exit' };
    if (registered.state === STATE.EXITED) return { atDesired: true, why: `the SKU has already exited: state ${stateText(registered)}` };
    if (!ACTIVE_STATES.includes(registered.state)) return { conflict: `the page offers 退出活动报名 for state 1 Pending, 2 Approved and 6 Rectification only; this SKU is ${stateText(registered)}` };
    return { ready: true };
}
export const cancelRequested = () => ({ exited: true });
export const cancelObserved = (row) => ({ exited: row !== null && row.state === STATE.EXITED });

/** The auto-enrol switch. */
export function judgeAuto({ open, status }) {
    if (status.hasAutoSubmitted === open) return { atDesired: true, why: `自动报名 is already ${open ? 'on' : 'off'}` };
    return { ready: true };
}
export const autoRequested = (open) => ({ hasAutoSubmitted: open });
export const autoObserved = (status) => ({ hasAutoSubmitted: status.hasAutoSubmitted });

/**
 * 改价 of one SKU: `lists` is { poor: rows, medium: rows } (the keyword-filtered lists), `priceFen` the operator's expected 价优达标价 in 分. The row is the platform's; the body
 * takes its values unchanged. Returns { conflict } | { ready, row, level }.
 */
export function judgeChangePrice({ skuId, lists, priceFen }) {
    const hit = (rows) => rows.filter((r) => r.skuId === skuId);
    const poor = hit(lists.poor);
    const medium = hit(lists.medium);
    if (poor.length + medium.length > 1) throw changed(`the price lists name SKU ${skuId} ${poor.length + medium.length} times; one row is what the page lists`);
    const row = poor[0] ?? medium[0];
    if (row === undefined) return { conflict: 'the SKU is in neither of the page\'s price lists (价格竞争力差 / 中等): there is no 价优达标价 to change it to' };
    if (row.displayChangePrice === false) return { conflict: 'the platform says this SKU\'s change is not offered (displayChangePrice false: the page disables the row)' };
    if (row.finalTargetDiscountPriceCent !== priceFen) {
        return { conflict: `--price ${fenToYuan(priceFen)} is not the platform's 价优达标价 for this SKU now (${fenToYuan(row.finalTargetDiscountPriceCent)} 元): it moves; nothing was sent` };
    }
    if (row.finalTargetDiscountPriceCent >= row.currentDiscountPriceCent) {
        return { conflict: `the 价优达标价 (${fenToYuan(row.finalTargetDiscountPriceCent)} 元) is not below the current 券后价 (${fenToYuan(row.currentDiscountPriceCent)} 元): there is no 优惠力度 to give` };
    }
    return { ready: true, row, level: poor[0] !== undefined ? 'poor' : 'medium' };
}
export const changePriceRequested = () => ({ listed: false });
export const changePriceObserved = (lists, skuId) => ({ listed: [...lists.poor, ...lists.medium].some((r) => r.skuId === skuId) });

// ── the answers' own "no" ──

/** batch_submit_sku_activity: the platform's submitResult names this SKU in failSkuIds → its words (the answer gives no reason). */
export function enrollRefusal(data, skuId) {
    const r = parseSubmitResult(data);
    if (r === null) return null;
    if (r.failSkuIds.includes(skuId)) return 'submitResult.failSkuIds names this SKU (the answer gives no reason)';
    return null;
}
/** batch_change_price: a failure row for this SKU, or any failure row when it names none. */
export function changePriceRefusal(data, skuId) {
    const failures = parseChangeFailures(data);
    if (failures.length === 0) return null;
    const mine = failures.find((f) => f.skuId === skuId) ?? failures[0];
    return mine.errorDesc ?? '(no reason given)';
}

export const PRICE_GUARANTEE_UNITS = Object.freeze({
    priceCent: '分 (every *Cent field of the price list and of batch_change_price; 12.34 元 is 1234)',
    price: '元 on the command line (--price), converted to 分 by splitting the digits',
    state: 'seller state 1 Pending, 2 Approved, 3 Rejected, 4 Exited, 5 Disqualified, 6 Rectification (the page\'s enum)',
});
