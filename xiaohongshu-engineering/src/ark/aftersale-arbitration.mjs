// 售后 (fulfillmentaftersaleark), the detail page's DISPUTE and FREIGHT-COMPENSATION panels of one return — what loads when /app-order/aftersale/detail opens: the ARBITRATION
// records (纠纷记录), the buyer's PROOF PHOTOS, the freight REIMBURSEMENT (运费报销) with its detail dialog's read, the carriage INSURANCE (运费险), the express-interception LOG, and
// the supply-proof CONFIG a platform-involved return asks for. Request builders, answer parsers. Pure — no browser, no network. Read only: submitting proof or a message
// (POST after-sale/arbitrate/supply_proof), agreeing / modifying / rejecting a reimbursement (POST promiss/express/agree | modify | reject), creating an interception
// (logistic_intercept/create, validate), decrypting the buyer (decrypt_user_info) and every other action of the page are writes or buyer data, and are neither built nor registered.
//
// Requests as captured 2026-09-29 on /app-order/aftersale/detail (the first four, every detail load; X-S-Common x3 fulfillmentaftersaleark) and as the page code sends them:
//
//   GET  after-sale/arbitrate/<id>/list?returns_id                                       → (no data for a return that was never disputed: code 0, success true, "ok")
//                                                                                           with data: {currentArbitrateOrder, historyArbitrateOrderList}  (page code; never seen)
//   GET  after-sales/returns/<id>/proof-photos/v1?returns_id                             → data [{icon, image}]   (the buyer's application photos: two links per photo)
//   GET  after-sales/reimbursement?returns_id&user_id                                    → data null  (no reimbursement); or {seller_express_fee_reimbursement_d_t_o: {reimbursement_status,
//                                                                                           apply_express_amount, reimbursement_amount (分), reimbursement_time (ms), reimbursement_text,
//                                                                                           reimbursement_status_text}}   (the wire's spelling of …DTO; seen on 1 of 19 returns)
//   GET  fulfillment-data/carraige_insurance?package_id&need_seller_carriage_insurance_enabled=true   → data {seller_carriage_insurance_enabled: false}  (+ insurance when enabled)
//   POST promiss/express/detail {include_operation_logs: false, include_proof_photos: true, returns_id}   (the reimbursement dialog, on open)
//                                                                                         → code -1, success false, "报销单不存在" when the return has no reimbursement order; with one:
//                                                                                           data {success, code, message, detail_info: {support_negotiation, negotiation_tip, top_notice,
//                                                                                           negotiation_config: {negotiation_type, new_post_fee}, fee_detail_info: {…amounts as 元 TEXT…}}}
//   GET  after-sales/logistic-status-logs?returns_id&return_log=true                      (the interception log tab) → code 0, success FALSE, msg "成功", data {success: false,
//                                                                                           message: "组装物流拦截异常日志失败", express_no, package_id, skus} for a return never intercepted
//   GET  after-sale/arbitrate/supply_proof/config?ticket_no&after_sale_id&supply_proof_type=1   (the supply-proof drawer; needs the ticket of a platform-involved return)
//
// What the platform does that a caller must know (read live on 2026-10-13 on 19 finished or cancelled returns of one account — none is disputed; one has a paid reimbursement):
//   * an arbitration list with NO record is an answer with no `data` key at all (not `data: null`, not `[]`): "no record" is read from that form, and the return's own dispute_status
//     (0 on every return of the account) is reported beside it. The record rows have never been seen: the page code's key names are what is read;
//   * the photos: the row is {icon, image}, both links; the count equals the list row's own `proof_photos` (3 of 3 compared: 0, 1, 1) — the links are the buyer's and are not returned;
//   * a reimbursement is `data: null` for a return that has none (18 of 19); the one that has it: status 401, the state words "审核通过, 打款成功", an amount that is 分 —
//     the detail dialog's fee_detail_info gives the same amount in 元 as TEXT ("12.34" style) for that return, and its total is the order refund (= the list row's refund_fee) plus it;
//     the dialog's detail answers a business "no" (HTTP 200, code -1, success false, 报销单不存在) for the returns without one — taken as "no reimbursement order" only in that form;
//   * the insurance of a shop that has not enabled it is `{seller_carriage_insurance_enabled: false}` with no `insurance` key; its status words (1 待生效 … 7 生效异常) are the page's;
//   * the interception log of a return that was never intercepted is HTTP 200, code 0, success FALSE, msg "成功" — an outer "success false" that is a real answer, taken as "no log"
//     only when the INNER success is false, its message is the one seen and its package is this return's;
//   * none of the answers except the interception log names the return it was asked about: `ownerChecked` says which.
//
// Personal data. The photos' links, a record's description / photos / messages and the buyer's id sent to the reimbursement read are the buyer's: not in the output (counts and
// lengths only); --raw returns the answers, marked sensitive. The buyer's user id is read from the list row in memory, sent as the page sends it, and never returned. The
// reimbursement's own wording (state, explanation, notices) is the platform's text about the seller's return and is shown.

import { XhsError, usageError } from '../errors.mjs';
import { DISPUTE_STATUS } from './aftersales.mjs';

export const ARBITRATION_PATHS = Object.freeze({
    config: 'edith:/after-sale/arbitrate/supply_proof/config',
    reimbursement: 'edith:/after-sales/reimbursement',
    reimbursementDetail: 'edith:/promiss/express/detail',
    insurance: 'edith:/fulfillment-data/carraige_insurance',
    interceptLog: 'edith:/after-sales/logistic-status-logs',
});
export const recordsPath = (id) => `edith:/after-sale/arbitrate/${id}/list`;
export const photosPath = (id) => `edith:/after-sales/returns/${id}/proof-photos/v1`;

export const VIEWS = Object.freeze(['records', 'photos', 'config', 'reimbursement', 'reimbursement-detail', 'insurance', 'intercept-log', 'gates']);
export const DEFAULT_VIEWS = Object.freeze(['records', 'photos']);
export const isAccountLevel = (v) => v === 'gates';

/** The words of the two business "no" answers, pinned as observed (see the header): the reimbursement dialog's and the interception log's. */
export const NO_REIMBURSEMENT = Object.freeze({ message: '报销单不存在', code: -1, httpStatus: 200 });
export const NO_INTERCEPT_LOG = Object.freeze({ outerMessage: '成功', outerCode: 0, innerMessage: '组装物流拦截异常日志失败', httpStatus: 200 });
/** The refusals readPlatform may take (it matches the outer message, the code and the HTTP status; the inner words are checked here, by the parsers below). */
export const REIMBURSEMENT_REFUSAL = Object.freeze({ message: NO_REIMBURSEMENT.message, code: NO_REIMBURSEMENT.code, httpStatus: NO_REIMBURSEMENT.httpStatus });
export const INTERCEPT_REFUSAL = Object.freeze({ message: NO_INTERCEPT_LOG.outerMessage, code: NO_INTERCEPT_LOG.outerCode, httpStatus: NO_INTERCEPT_LOG.httpStatus });

/** The page's insurance status words (its constant table in the freight domain). */
export const INSURANCE_STATUS = Object.freeze({ 1: '待生效', 2: '生效中', 3: '已赔付', 4: '赔付异常', 5: '已取消', 6: '已终止', 7: '生效异常' });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const camel = (k) => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const either = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : o && Object.hasOwn(o, snake(k)) ? o[snake(k)] : undefined);

// ═══════════ options and requests ═══════════

export function viewsOf(opts = {}) {
    if (opts.view === undefined) return [...DEFAULT_VIEWS];
    const names = [].concat(opts.view).flatMap((v) => String(v).split(/[,\s]+/)).filter(Boolean);
    if (names.length === 0) throw usageError(`--view takes ${VIEWS.join(', ')} or all`);
    if (names.includes('all')) return [...VIEWS];
    for (const n of names) if (!VIEWS.includes(n)) throw usageError(`--view ${n} is not one of ${VIEWS.join(', ')} or all`);
    return VIEWS.filter((v) => names.includes(v));
}

/** --ticket: a ticket number of a platform-involved return (letters, digits, "_", "-"), for the supply-proof config. */
export function ticketOf(opts = {}) {
    if (opts.ticket === undefined) return null;
    const s = String(Array.isArray(opts.ticket) ? opts.ticket.at(-1) : opts.ticket).trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(s)) throw usageError('--ticket takes a ticket number (letters, digits, "_" or "-", 4 to 64 characters), as the arbitration record shows it');
    return s;
}

export const recordsQuery = (id) => ({ returns_id: id });
export const photosQuery = (id) => ({ returns_id: id });
export const configQuery = (ticketNo, id) => ({ ticket_no: ticketNo, after_sale_id: id, supply_proof_type: 1 });
/** The buyer's id is the list row's own `user_id`, sent the way the page sends it; a row without one cannot be asked (the platform may answer an id-less read as "none"). */
export function reimbursementQuery(row) {
    if (typeof row.user_id !== 'string' || row.user_id === '') {
        throw changed(`the list row of ${row.returns_id} has no user_id: the reimbursement read the page sends needs it, and without it the answer would not be this return's`);
    }
    return { returns_id: row.returns_id, user_id: row.user_id };
}
export const reimbursementDetailBody = (row) => ({ include_operation_logs: false, include_proof_photos: true, returns_id: row.returns_id });
export const insuranceQuery = (row) => ({ package_id: row.package_id, need_seller_carriage_insurance_enabled: true });
export const interceptLogQuery = (id) => ({ returns_id: id, return_log: true });

// ═══════════ answers ═══════════

const countOf = (v, what) => { if (v === undefined || v === null) return 0; if (!Array.isArray(v)) throw changed(`${what} is not a list`); return v.length; };
const textLen = (v, what) => { if (v === undefined || v === null) return null; if (typeof v !== 'string') throw changed(`${what} is not text`); return v.length; };

/** One arbitration record (the page's fields, either spelling): the ticket and its state; the buyer's words, photos and messages as counts and lengths, the platform's wording as lengths. */
function recordOf(raw, where) {
    if (!isObject(raw)) throw changed(`${where} is not an object`);
    const ticketNo = either(raw, 'ticketNo');
    if (typeof ticketNo !== 'string' || ticketNo === '') throw changed(`${where} has no ticketNo`);
    const status = either(raw, 'ticketStatusName');
    if (status !== undefined && typeof status !== 'string') throw changed(`${where}: ticketStatusName is not text`);
    const created = either(raw, 'createTime');
    if (created !== undefined && typeof created !== 'string' && !finite(created)) throw changed(`${where}: createTime is neither text nor a number`);
    const proof = either(raw, 'merchantSupplyProof');
    if (proof !== undefined && proof !== null && !isObject(proof)) throw changed(`${where}: merchantSupplyProof is not an object`);
    const known = new Set(['ticketNo', 'ticketStatusName', 'createTime', 'guideTip', 'arbitrateDesc', 'arbitrateProofPhotos', 'merchantSupplyProof', 'merchantMessages', 'userMessages', 'platformActionDesc', 'platformActionReasonDesc']);
    return {
        ticketNo, ticketStatusName: status ?? null, createTime: created ?? null,
        arbitrateDescChars: textLen(either(raw, 'arbitrateDesc'), `${where}: arbitrateDesc`),
        buyerProofPhotos: countOf(either(raw, 'arbitrateProofPhotos'), `${where}: arbitrateProofPhotos`),
        merchantSupplyProof: Boolean(proof),
        merchantMessages: countOf(either(raw, 'merchantMessages'), `${where}: merchantMessages`),
        userMessages: countOf(either(raw, 'userMessages'), `${where}: userMessages`),
        platformActionDescChars: textLen(either(raw, 'platformActionDesc'), `${where}: platformActionDesc`),
        platformActionReasonDescChars: textLen(either(raw, 'platformActionReasonDesc'), `${where}: platformActionReasonDesc`),
        guideTipChars: textLen(either(raw, 'guideTip'), `${where}: guideTip`),
        otherKeys: Object.keys(raw).map(camel).filter((k) => !known.has(k)).sort(),
    };
}

/**
 * The arbitration list's answer → { dataForm, records, current, history }. `data` absent is "no record" (the form seen on all 19 returns); `data: null` is read the same and said;
 * an object carries the page's `currentArbitrateOrder` (and, with it, `historyArbitrateOrderList`): the records are the current one then the history, as the page lists them.
 */
export function recordsOf(data, name = 'the arbitration records') {
    if (data === undefined) return { dataForm: 'absent', records: 0, current: null, history: [] };
    if (data === null) return { dataForm: 'null', records: 0, current: null, history: [] };
    if (!isObject(data)) throw changed(`${name}: data is neither absent nor an object`);
    const cur = either(data, 'currentArbitrateOrder');
    const hist = either(data, 'historyArbitrateOrderList');
    if (hist !== undefined && hist !== null && !Array.isArray(hist)) throw changed(`${name}: historyArbitrateOrderList is not a list`);
    if (cur === undefined || cur === null) {
        if (Array.isArray(hist) && hist.length) throw changed(`${name}: a history of ${hist.length} records with no current record is not a shape the page reads`);
        return { dataForm: 'object-without-record', records: 0, current: null, history: [], otherKeys: Object.keys(data).sort() };
    }
    const current = recordOf(cur, `${name}: the current record`);
    const history = (hist ?? []).map((r, i) => recordOf(r, `${name}: history record ${i + 1}`));
    return { dataForm: 'object', records: 1 + history.length, current, history };
}

/** The proof photos → { count, items: [{hasImage, hasIcon}], keys }: a list of {icon, image} rows (seen); the links are not returned. */
export function photosOf(data, name = 'the proof photos') {
    if (!Array.isArray(data)) throw changed(`${name} answer is not a list (data: ${data === undefined ? 'absent' : data === null ? 'null' : typeof data}); a missing list is not "no photos"`);
    const keys = new Set();
    const items = data.map((p, i) => {
        if (!isObject(p)) throw changed(`${name}: photo ${i + 1} is not an object`);
        for (const k of Object.keys(p)) keys.add(k);
        if (typeof p.image !== 'string' || p.image === '') throw changed(`${name}: photo ${i + 1} has no image link`);
        if (p.icon !== undefined && typeof p.icon !== 'string') throw changed(`${name}: photo ${i + 1}: icon is not a link`);
        return { hasImage: true, hasIcon: typeof p.icon === 'string' && p.icon !== '' };
    });
    return { count: items.length, items, keys: [...keys].sort() };
}

const beijingText = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
const yuanText = (v, what) => {
    if (typeof v !== 'string' || !/^-?\d+(\.\d{1,2})?$/.test(v)) throw changed(`${what} is not an amount text (${JSON.stringify(v)})`);
    return Number(v);
};

/**
 * The reimbursement read → { present, dataForm, reimbursement }. `data: null` is "none" (seen on 18 of the 19 returns); an object carries the DTO under
 * `seller_express_fee_reimbursement_d_t_o` (the wire's spelling of sellerExpressFeeReimbursementDTO — seen on the 19th): status, state words, the amount in 分 (checked against the
 * detail's own 元 text on that return: amount/100 = the text), the time in epoch ms and the platform's explanation. proof_photos is the page code's (not in the one answer seen).
 */
export function reimbursementOf(data, name = 'the freight reimbursement') {
    if (data === null) return { present: false, dataForm: 'null', reimbursement: null };
    if (!isObject(data)) throw changed(`${name}: data is ${data === undefined ? 'absent' : typeof data}, not null and not an object`);
    const dto = either(data, 'sellerExpressFeeReimbursementDTO') ?? either(data, 'sellerExpressFeeReimbursementDto');
    const otherKeys = Object.keys(data).sort();
    if (dto === undefined || dto === null) return { present: false, dataForm: 'object-without-dto', reimbursement: null, otherKeys };
    if (!isObject(dto)) throw changed(`${name}: the reimbursement DTO is not an object`);
    const o = Object.fromEntries(Object.entries(dto).map(([k, v]) => [camel(k), v]));
    for (const k of ['reimbursementStatus', 'applyExpressAmount', 'reimbursementAmount']) if (o[k] !== undefined && o[k] !== null && !finite(o[k])) throw changed(`${name}: ${snake(k)} is not a number`);
    for (const k of ['reimbursementStatusText', 'reimbursementText']) if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'string') throw changed(`${name}: ${snake(k)} is not text`);
    if (o.reimbursementTime !== undefined && o.reimbursementTime !== null && !finite(o.reimbursementTime)) throw changed(`${name}: reimbursement_time is not a number (epoch ms)`);
    const known = new Set(['reimbursementStatus', 'applyExpressAmount', 'reimbursementAmount', 'reimbursementStatusText', 'reimbursementText', 'reimbursementTime', 'proofPhotos']);
    return {
        present: true, dataForm: 'object',
        reimbursement: {
            status: o.reimbursementStatus ?? null, statusText: o.reimbursementStatusText ?? null, text: o.reimbursementText ?? null,
            amount: finite(o.reimbursementAmount) ? { fen: o.reimbursementAmount, yuan: Number((o.reimbursementAmount / 100).toFixed(2)) } : null,
            applyExpressAmount: o.applyExpressAmount ?? null,
            time: finite(o.reimbursementTime) ? { ms: o.reimbursementTime, beijing: beijingText(o.reimbursementTime) } : null,
            proofPhotos: countOf(o.proofPhotos, `${name}: proof_photos`), otherKeys: Object.keys(o).filter((k) => !known.has(k)).sort(),
        },
    };
}

/**
 * The reimbursement dialog's detail when the platform said "报销单不存在": the INNER answer must say the same (success false, code -1, the same words). → { exists: false, platformSaid }.
 */
export function noReimbursementOrder(data, name = 'the reimbursement detail') {
    if (!isObject(data) || data.success !== false || data.code !== NO_REIMBURSEMENT.code || data.message !== NO_REIMBURSEMENT.message) {
        throw changed(`${name}: the outer answer said "${NO_REIMBURSEMENT.message}" but the inner answer is not {success: false, code: ${NO_REIMBURSEMENT.code}, message: the same}; it is not taken as "no order"`);
    }
    return { exists: false, platformSaid: data.message };
}

/**
 * The reimbursement detail of a return that has an order → { exists: true, … }: inner success true and code 0 (seen), `detail_info` an object with the page's fields — the two
 * notices, whether negotiating is supported, the negotiation config (type; new_post_fee in 分) and the fee detail, whose amounts are TEXT in 元 ("12.34" style) except
 * min_change_amount_fen. Seen on one return; every field is typed when present, unknown keys are named.
 */
export function reimbursementDetailOf(data, name = 'the reimbursement detail') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const info = either(data, 'detailInfo');
    if (data.success !== true || !isObject(info)) throw changed(`${name}: neither "no order" nor {success: true, detail_info: {…}} — not a shape the page reads`);
    if (data.code !== undefined && data.code !== 0) throw changed(`${name}: the inner code is ${JSON.stringify(data.code)}, not 0`);
    for (const k of ['negotiationTip', 'topNotice']) if (either(info, k) !== undefined && typeof either(info, k) !== 'string') throw changed(`${name}: ${snake(k)} is not text`);
    const sn = either(info, 'supportNegotiation');
    if (sn !== undefined && typeof sn !== 'boolean') throw changed(`${name}: support_negotiation is not true / false`);
    const nego = either(info, 'negotiationConfig');
    if (nego !== undefined && nego !== null && !isObject(nego)) throw changed(`${name}: negotiation_config is not an object`);
    for (const k of ['negotiationType', 'newPostFee']) if (nego && either(nego, k) !== undefined && !finite(either(nego, k))) throw changed(`${name}: negotiation_config.${snake(k)} is not a number`);
    const fee = either(info, 'feeDetailInfo');
    let feeDetail = null;
    if (fee !== undefined && fee !== null) {
        if (!isObject(fee)) throw changed(`${name}: fee_detail_info is not an object`);
        const amounts = {};
        for (const k of ['totalRefundAmount', 'orderRefundAmount', 'compensateBuyerReturnExpressFee', 'promiseReimburseExpressFee', 'originalCompensationAmount']) {
            const v = either(fee, k);
            if (v !== undefined) amounts[k] = yuanText(v, `${name}: fee_detail_info.${snake(k)}`);
        }
        const supp = either(fee, 'compensationAmountSupplement');
        if (supp !== undefined && typeof supp !== 'string') throw changed(`${name}: compensation_amount_supplement is not text`);
        const minFen = either(fee, 'minChangeAmountFen');
        if (minFen !== undefined && !finite(minFen)) throw changed(`${name}: min_change_amount_fen is not a number`);
        const combine = either(fee, 'isCombinePost');
        if (combine !== undefined && typeof combine !== 'boolean') throw changed(`${name}: is_combine_post is not true / false`);
        const known = new Set(['totalRefundAmount', 'orderRefundAmount', 'compensateBuyerReturnExpressFee', 'promiseReimburseExpressFee', 'originalCompensationAmount', 'compensationAmountSupplement', 'minChangeAmountFen', 'isCombinePost']);
        feeDetail = { yuan: amounts, compensationAmountSupplement: supp ?? null, minChangeAmountFen: minFen ?? null, isCombinePost: combine ?? null, otherKeys: Object.keys(fee).map(camel).filter((k) => !known.has(k)).sort() };
    }
    return {
        exists: true, supportNegotiation: sn ?? null, negotiationTip: either(info, 'negotiationTip') ?? null, topNotice: either(info, 'topNotice') ?? null,
        negotiationConfig: nego ? { negotiationType: either(nego, 'negotiationType') ?? null, newPostFee: either(nego, 'newPostFee') === undefined ? null : { fen: either(nego, 'newPostFee'), yuan: Number((either(nego, 'newPostFee') / 100).toFixed(2)) } } : null,
        feeDetail, otherKeys: Object.keys(info).map(camel).filter((k) => !['supportNegotiation', 'negotiationTip', 'topNotice', 'negotiationConfig', 'feeDetailInfo'].includes(k)).sort(),
    };
}

/**
 * What the two reimbursement reads of one return say to each other — reported, never a rule (it was checked on the one return that has a reimbursement, where all three hold):
 * the amount in 分 against the detail's 元 text, the total against the order refund plus the reimbursed freight, the order refund against the list row's refund_fee.
 */
export function reimbursementAgreement(reimbursement, detail, row) {
    const out = {};
    const fen = reimbursement?.amount?.fen;
    const y = detail?.feeDetail?.yuan;
    if (fen !== undefined && y?.compensateBuyerReturnExpressFee !== undefined) out.amountFenVsFeeDetailYuan = Math.round(y.compensateBuyerReturnExpressFee * 100) === fen;
    if (y?.totalRefundAmount !== undefined && y.orderRefundAmount !== undefined && y.compensateBuyerReturnExpressFee !== undefined) {
        out.totalVsOrderRefundPlusFreight = Math.round(y.totalRefundAmount * 100) === Math.round((y.orderRefundAmount + y.compensateBuyerReturnExpressFee) * 100);
    }
    if (y?.orderRefundAmount !== undefined && finite(row?.refund_fee)) out.orderRefundVsListRowRefundFee = Math.round(y.orderRefundAmount * 100) === Math.round(row.refund_fee * 100);
    return out;
}

/**
 * The carriage insurance → { sellerEnabled, insurance }. `seller_carriage_insurance_enabled` boolean (seen false; absent is null — unknown, not "off"); `insurance` only when the shop has
 * it (page code): policy number, state (the page's words), dates, premium and indemnity in 分 with 元 beside them.
 */
export function insuranceOf(data, name = 'the carriage insurance') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const enabled = either(data, 'sellerCarriageInsuranceEnabled');
    if (enabled !== undefined && typeof enabled !== 'boolean') throw changed(`${name}: seller_carriage_insurance_enabled is not true / false`);
    const ins = either(data, 'insurance');
    if (ins !== undefined && ins !== null && !isObject(ins)) throw changed(`${name}: insurance is not an object`);
    let insurance = null;
    if (ins) {
        const o = Object.fromEntries(Object.entries(ins).map(([k, v]) => [camel(k), v]));
        for (const k of ['policyNo', 'statusName', 'userIndemnityText']) if (o[k] !== undefined && typeof o[k] !== 'string') throw changed(`${name}: ${snake(k)} is not text`);
        for (const k of ['status', 'insuranceType', 'redPremium', 'userIndemnity', 'userPlatformIndemnity']) if (o[k] !== undefined && !finite(o[k])) throw changed(`${name}: ${snake(k)} is not a number`);
        const fen = (v) => (v === undefined ? null : { fen: v, yuan: Number((v / 100).toFixed(2)) });
        const known = new Set(['policyNo', 'statusName', 'status', 'insuranceType', 'redPremium', 'userIndemnity', 'userIndemnityText', 'userPlatformIndemnity', 'effectiveDate', 'giveMoneyAt']);
        insurance = {
            policyNo: o.policyNo ?? null, status: o.status ?? null, statusName: o.statusName ?? INSURANCE_STATUS[o.status] ?? null, insuranceType: o.insuranceType ?? null,
            effectiveDate: o.effectiveDate ?? null, giveMoneyAt: o.giveMoneyAt ?? null, redPremium: fen(o.redPremium), userIndemnity: fen(o.userIndemnity), userPlatformIndemnity: fen(o.userPlatformIndemnity),
            userIndemnityText: o.userIndemnityText ?? null, otherKeys: Object.keys(o).filter((k) => !known.has(k)).sort(),
        };
    }
    return { sellerEnabled: enabled ?? null, insurance, otherKeys: Object.keys(data).map(camel).filter((k) => !['sellerCarriageInsuranceEnabled', 'insurance'].includes(k)).sort() };
}

/**
 * The interception log when the platform said code 0 / success false / "成功": the inner answer must be {success: false, message: <the words seen>} and name THIS return's package
 * (it carries `package_id`). → { logged: false, platformSaid }. Any other form is a changed answer, not "no log".
 */
export function noInterceptLog(data, packageId, name = 'the interception log') {
    if (!isObject(data) || data.success !== false || data.message !== NO_INTERCEPT_LOG.innerMessage) {
        throw changed(`${name}: the outer answer is code 0 / success false / "${NO_INTERCEPT_LOG.outerMessage}" but the inner answer is not {success: false, message: "${NO_INTERCEPT_LOG.innerMessage}"}; it is not taken as "no log"`);
    }
    if (typeof data.package_id !== 'string' || data.package_id !== packageId) {
        throw changed(`${name} is for ${typeof data.package_id === 'string' ? 'another package' : 'no package'}, not this return's; the platform did not answer the return that was asked`);
    }
    return { logged: false, platformSaid: data.message, ownerChecked: true };
}

/** The interception log with entries (page code: `logisticInterceptStatusLogs` plus the shipment): counted, not shown. Never seen. */
export function interceptLogOf(data, packageId, name = 'the interception log') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (data.success === false) throw changed(`${name}: the inner answer is success false with a message other than the one seen`);
    const logs = either(data, 'logisticInterceptStatusLogs');
    if (!Array.isArray(logs)) throw changed(`${name} answer has no logisticInterceptStatusLogs list; a missing list is not "no log"`);
    const pkg = either(data, 'packageId');
    if (pkg !== undefined && pkg !== packageId) throw changed(`${name} is for another package than the return's`);
    return { logged: true, entries: logs.length, ownerChecked: pkg !== undefined, keys: Object.keys(data).sort() };
}

/** The supply-proof config (the drawer's form description; page code, never seen): the lists counted and named, the text not shown. */
export function supplyConfigOf(data, name = 'the supply-proof config') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const list = (k) => { const v = either(data, k); if (v === undefined || v === null) return null; if (!Array.isArray(v)) throw changed(`${name}: ${snake(k)} is not a list`); return v.length; };
    const req = either(data, 'requireProofDesc');
    if (req !== undefined && typeof req !== 'boolean') throw changed(`${name}: require_proof_desc is not true / false`);
    return {
        proofExamples: list('proofExamples'), rejectReasons: list('arbitrateSupplyProofRejectReasons'), concatUserTypes: list('arbitrateConcatUserTypes'),
        requireProofDesc: req ?? null, keys: Object.keys(data).sort(),
    };
}

/** The return's own dispute fields (from the list row, in memory): reported beside the arbitration answer so the two can be read together; no rule is asserted between them. */
export function disputeOfRow(row) {
    return {
        disputeStatus: row.dispute_status ?? null, disputeStatusName: DISPUTE_STATUS[row.dispute_status] ?? (row.dispute_status === 0 ? '无纠纷' : null), arbitrable: row.arbitrable ?? null,
        listRowProofPhotos: Array.isArray(row.proof_photos) ? row.proof_photos.length : null,
    };
}

export const ARBITRATION_UNITS = Object.freeze({
    money: '分 for the reimbursement amount (reimbursement_amount), the detail\'s new_post_fee and min_change_amount_fen and the insurance premium and indemnities; the detail\'s fee_detail_info amounts are TEXT in 元. Checked on the one return that has a reimbursement: reimbursement_amount / 100 = the fee_detail_info text (two answers, two units); the insurance figures are the page\'s /100 only (no insurance to compare). 元 is shown beside each',
    owner: 'only the interception log names the package it answers for (ownerChecked true there); no other answer carries the return\'s id, so `ownerChecked` is false for them and only the list lookup says the id exists',
    records: 'an arbitration list with no record is an answer with no data key (seen on all returns read); the record rows were never seen — the page code\'s key names are what is read, the buyer\'s words, photos and messages are counts and lengths',
    photos: 'the buyer\'s application photos: {icon, image} per photo, the links not returned; the count equals the list row\'s proof_photos on every return compared',
    hidden: 'the buyer\'s user id (sent to the reimbursement read, as the page sends it) and the photo links are never returned; --raw returns the answers whole, marked sensitive',
});
