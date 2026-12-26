// 售后 · 运费报销 (the 售后详情页's refund / receipt dialog when the order has a freight-reimbursement window — `new_reimbursement_window` and `promise_ship_fee` — 「退款退运费」): the three
// requests that answer a buyer's claim for the freight of the return shipment, the page's rule for when it is the dialog that opens, and what the order and the reimbursement must show
// afterwards. Pure — no browser, no network.
//
// This is the flow src/ark/aftersale-agree.mjs refuses ("the page diverts this refund to the reimbursement flow (promiss/express/agree), which this tool does not build"): with the
// window open the page does not send the refund calls at all — its 确认退款 button IS the agree request below, so agreeing refunds the order AND pays the buyer's return freight.
// It moves money out of the seller's account and cannot be taken back: the dialog's own words are 「同意即由商家承担买家退货运费」 and the amounts below are 分.
//
// Page code (fulfillmentaftersaleark): the dialog `RefundWithFreightModal` (chunk 194.f4d95bc7 module 88388: the agree / modify / reject bodies, the checks, the money), the opener
// `openRefundWithFreightModal` (chunk 43.7955b3da module 74240 @183376: type "refund" from openRefundModal, "exchange" from handleReceiveAndShip, "confirmReceive" from confirmReceive),
// the wrappers (index.bc91e31f module 92077: httpPost, transform true: snake_case, showError false). No request was ever captured or sent: the account's one reimbursed return is finished.
//
//   agree   POST promiss/express/agree   {returns_id, approve_amount}                                           page: approveAmount = Big(feeDetailInfo.compensateBuyerReturnExpressFee).times(100)  (分)
//   modify  POST promiss/express/modify  {returns_id, modified_amount, modify_reason, modified_proof_photos}    page: modifiedAmount = Big(typed 元).times(100).round()  (分); min = minChangeAmountFen; max 1000 元
//   reject  POST promiss/express/reject  {returns_id, reject_reason, reject_proof_photos}
//
// What is built and what is not (each a decision, said in the result):
//   * `agree` for the refund dialog (type "refund"): the order is refunded and the freight is paid, the amount being the platform's own computed freight;
//   * `modify` and `reject` need at least one proof photo on the page (「请上传修改凭证」 / 「请上传拒绝凭证」, validator: proofFiles non-empty, whatever the other fields) — an upload is another
//     write, so both are built as requests (the lists are []) and refused with 「需要上传凭证，本命令不支持」 after the order is read, nothing sent;
//   * the exchange dialogs ("exchange": 收货并发货, "confirmReceive": 确认收货) carry the exchange waybill (express_no, express_company_code) and move the goods too — not built, STATE_CONFLICT;
//   * `ignore_warning` is the page's 继续发货 flag (after the platform's 402 / 12): never sent, and the guard refuses it;
//   * an agreement already done — the order completed and refunded, its refund equal to the dialog's order refund and the card's amount (分) equal to the dialog's freight — is
//     NO_CHANGE_NEEDED and is never sent again (read live 2026-10-13 on the account's one reimbursed return, whose order has no button and no window any more).

import { usageError } from '../errors.mjs';
import { toWire } from './wire-case.mjs';
import { FREIGHT_MAX_FEN, PROOF_CONFLICT, changed, fenText, wordsOf, yuanToFen } from './aftersale-forms-write.mjs';
import { REFUND_MODAL_CODES, observedRefundCents } from './aftersale-agree.mjs';
import { STATUS, assertBlockedFlags, cents, confirmOf, describeAction, noButtonsConflict, reimbursementOf } from './aftersale-action-state.mjs';

export { AFTERSALE_APP } from './aftersales.mjs';

/** The three answers; `path` is on the page's origin. */
export const FREIGHT_KINDS = Object.freeze({
    agree: Object.freeze({ write: 'aftersale.freight_claim.agree', path: 'edith:/promiss/express/agree', label: '同意（退款并承担退货运费）', money: true }),
    modify: Object.freeze({ write: 'aftersale.freight_claim.modify', path: 'edith:/promiss/express/modify', label: '协商修改运费', money: true, proofRequired: true }),
    reject: Object.freeze({ write: 'aftersale.freight_claim.reject', path: 'edith:/promiss/express/reject', label: '拒绝报销', money: true, proofRequired: true }),
});
export const FREIGHT_KIND_NAMES = Object.freeze(Object.keys(FREIGHT_KINDS));

/** The buttons whose click opens the dialog as type "refund" (openRefundModal's eight, and RETURN_MERCHANT_RECEIVE_REJECTED_REFUND through handleServiceAction @152491). */
export const FREIGHT_REFUND_CODES = Object.freeze([...REFUND_MODAL_CODES, 'RETURN_MERCHANT_RECEIVE_REJECTED_REFUND']);
/** The buttons that open it as the exchange dialogs (not built). */
export const FREIGHT_EXCHANGE_CODES = Object.freeze([
    'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP', 'EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIPT_AND_SHIP', 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', 'EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE',
]);
/** The dialog's own limits: the freight a seller may change it to is 0 to 1000 元 (`eI = ref(1000)`), the reasons' boxes 100 (modify) and 200 (reject) characters. */
export const MODIFY_REASON_MAX = 100;
export const REJECT_REASON_MAX = 200;
export const MODIFY_MAX_YUAN = 1000;

export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!FREIGHT_KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${FREIGHT_KIND_NAMES.map((n) => `${n} (${FREIGHT_KINDS[n].label})`).join(' | ')}`,
            'The page opens this dialog only when the order has a freight-reimbursement window; "xhs aftersale-arbitration --id <returns_id> --view reimbursement,reimbursement-detail" shows the claim and its amounts.');
    }
    return k;
}

/** The operator's inputs → { kind, amountFen, reason }. The amount is 元 typed (modify); the reasons are the dialog's boxes. */
export function freightOptions(opts = {}) {
    const kind = checkKind(opts.kind);
    const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
    let amountFen = null;
    let reason = null;
    if (opts.amount !== undefined) {
        if (kind !== 'modify') throw usageError('--amount belongs to --kind modify (the freight the seller proposes instead); agree pays the platform\'s own computed freight and reject pays none');
        amountFen = yuanToFen(one(opts.amount), '--amount');
        if (amountFen > MODIFY_MAX_YUAN * 100) throw usageError(`--amount is above ${MODIFY_MAX_YUAN} 元: the page's input takes at most ${MODIFY_MAX_YUAN} (运费金额不能大于${MODIFY_MAX_YUAN}元)`);
    } else if (kind === 'modify') {
        throw usageError('--amount <元> is required for --kind modify: 请输入修改后的运费金额');
    }
    if (kind === 'modify') reason = wordsOf(opts.reason === undefined ? undefined : String(one(opts.reason)), { name: '修改说明', option: '--reason', max: MODIFY_REASON_MAX });
    else if (kind === 'reject') reason = wordsOf(opts.reason === undefined ? undefined : String(one(opts.reason)), { name: '拒绝原因', option: '--reason', max: REJECT_REASON_MAX });
    else if (opts.reason !== undefined) throw usageError('--reason belongs to --kind modify and --kind reject; agree has no words');
    return { kind, amountFen, reason };
}

/** The wire body of a kind (the page's order). `approveFen` is the agree's amount in 分. */
export function freightBody(kind, returnsId, { approveFen = null, amountFen = null, reason = null } = {}) {
    const k = checkKind(kind);
    if (k === 'agree') return toWire({ returnsId, approveAmount: approveFen });
    if (k === 'modify') return toWire({ returnsId, modifiedAmount: amountFen, modifyReason: reason, modifiedProofPhotos: [] });
    return toWire({ returnsId, rejectReason: reason, rejectProofPhotos: [] });
}

/**
 * The page's gate, from the detail alone (so it is asked before the reimbursement order is): the freight-reimbursement window is open (the page then opens this dialog instead of
 * the plain refund) and the platform's refund button of the dialog is there with blocked false (the SERVER decides). → { conflict } | { action, alternatives }.
 */
export function freightGate({ kind, state }) {
    const k = FREIGHT_KINDS[checkKind(kind)];
    const id = state.returnsId;
    if (state.actions === null) return { conflict: noButtonsConflict(state, k.label) };
    const window = reimbursementOf(state);
    if (!window.open) {
        return {
            conflict: 'the order has no open freight-reimbursement window (new_reimbursement_window and promise_ship_fee are not both on): the page does not open this dialog — the refund is the plain one '
                + `(xhs aftersale-agree), and the buyer's freight claim is not this order's${state.reimbursement.window === null && state.reimbursement.promise === null ? ' (both flags are absent on the detail, which the page reads as off)' : ''}`,
        };
    }
    const refundButtons = state.actions.filter((a) => a.code !== null && FREIGHT_REFUND_CODES.includes(a.code));
    if (refundButtons.length === 0) {
        const exchange = state.actions.filter((a) => a.code !== null && FREIGHT_EXCHANGE_CODES.includes(a.code));
        const seen = state.actions.filter((a) => a.code !== null).map(describeAction);
        if (exchange.length) {
            return { conflict: `the dialog the page opens for this order is the exchange one (${exchange.map((a) => a.code).join(', ')}): it carries the exchange waybill and moves the goods, which this tool does not build` };
        }
        return { conflict: `the platform offers no refund button of the freight dialog (${FREIGHT_REFUND_CODES.join(' / ')}) for this order${seen.length ? `; it carries ${seen.join(', ')}` : ''}` };
    }
    assertBlockedFlags(refundButtons, id);
    const enabled = refundButtons.filter((a) => a.blocked === false);
    if (enabled.length === 0) {
        const a = refundButtons[0];
        return { conflict: `the platform shows 「${a.text ?? '同意退款'}」 (${a.code}) disabled (blocked)${a.hint ? `: ${a.hint.slice(0, 160)}` : ''}` };
    }
    return { action: enabled[0], alternatives: enabled.slice(1).map((a) => a.code) };
}

/**
 * An agreement that is already done: the order is completed and refunded (the state the platform leaves after the dialog's 确认退款). Such an order has no buttons and no window any
 * more, so the gate says no — but it is looked at once more before that "no" is the answer: the reimbursement card may already show this freight paid.
 */
export const maybeDone = (kind, state) => kind === 'agree' && state.status === STATUS.COMPLETED && state.refunded === true;

/**
 * The state "refunded and the freight paid" as the platform shows it, for an order that is already `maybeDone` (completed and refunded — the caller has said so): the order's refund
 * equals the dialog's order refund (when the order states one: a refund the order does not state cannot be compared and is not taken as equal) and the card's reimbursement amount
 * (分) equals the freight the dialog computes. → { approveFen, orderFen } | null.
 */
function alreadyPaid({ state, fee, existing }) {
    if (typeof fee.compensateBuyerReturnExpressFee !== 'number' || typeof fee.orderRefundAmount !== 'number') return null;
    const approveFen = cents(fee.compensateBuyerReturnExpressFee);
    const orderFen = cents(fee.orderRefundAmount);
    if (approveFen <= 0 || existing?.reimbursement?.amount?.fen !== approveFen) return null;
    const seen = observedRefundCents(state);
    if (seen === undefined || seen !== orderFen) return null;
    return { approveFen, orderFen };
}

/**
 * Whether the freight dialog is the page's answer for this order now, and the request. → { conflict } | { atDesired, … } | { action, body, requested, … }.
 * @param {object} p
 * @param {string} p.kind
 * @param {object} p.state    readFormsState's
 * @param {object|null} p.detail   reimbursementDetailOf's (POST promiss/express/detail, "exists: true"); null when the platform said there is no reimbursement order
 * @param {object|null} p.existing reimbursementOf's of GET after-sales/reimbursement (the card): { present, reimbursement }
 * @param {object} p.inputs   freightOptions'
 */
export function judgeFreight({ kind, state, detail, existing, inputs }) {
    const k = FREIGHT_KINDS[checkKind(kind)];
    const id = state.returnsId;
    const gate = freightGate({ kind, state });
    // a completed, refunded order has no button and no window: the gate's "no" stands unless the card already shows this agreement done (below)
    const done = maybeDone(kind, state);
    if (gate.conflict && !done) return gate;
    if (detail === null) return { conflict: gate.conflict ?? 'the platform has no reimbursement order for this return (报销单不存在): the dialog has no amounts to answer' };
    const fee = detail.feeDetail?.yuan ?? {};
    if (done) {
        // never sent again while the order and its card already say it is done — even when the platform still shows a button
        const paid = alreadyPaid({ state, fee, existing });
        if (paid !== null) {
            return {
                atDesired: true, ...paid,
                info: {
                    kind, orderRefund: { yuan: fee.orderRefundAmount, fen: paid.orderFen }, freight: { yuan: fee.compensateBuyerReturnExpressFee, fen: paid.approveFen },
                    note: 'the order is completed and refunded and the reimbursement card shows this freight paid: nothing to do',
                },
            };
        }
        if (gate.conflict) return gate;
    }
    if (k.proofRequired) {
        return {
            conflict: `${PROOF_CONFLICT}: ${k.label} 的页面表单要求至少一张凭证图片（${kind === 'modify' ? '请上传修改凭证' : '请上传拒绝凭证'}，校验与金额、原因无关），上传凭证是另一个写（upload/web/permit 与图床），本命令不做；请在页面上操作`,
            info: { kind },
        };
    }
    if (typeof fee.compensateBuyerReturnExpressFee !== 'number') {
        throw changed(`after-sales order ${id}: the reimbursement detail has no fee_detail_info.compensate_buyer_return_express_fee; the agree request carries it as approve_amount and is not sent without it`);
    }
    if (typeof fee.orderRefundAmount !== 'number') throw changed(`after-sales order ${id}: the reimbursement detail has no fee_detail_info.order_refund_amount; the refund the dialog promises is not stated`);
    const approveFen = cents(fee.compensateBuyerReturnExpressFee);
    const orderFen = cents(fee.orderRefundAmount);
    const totalFen = typeof fee.totalRefundAmount === 'number' ? cents(fee.totalRefundAmount) : null;
    if (approveFen <= 0) return { conflict: `the freight the platform computed is ${fenText(approveFen)} 元: there is nothing to approve, and an approval could not be read back` };
    if (approveFen > FREIGHT_MAX_FEN) throw changed(`after-sales order ${id}: the computed freight (${fenText(approveFen)} 元) is above ${FREIGHT_MAX_FEN / 100} 元, the page's own bound for a freight amount; not sent`);
    if (orderFen <= 0) return { conflict: `the order refund the dialog promises is ${fenText(orderFen)} 元: there is nothing to refund, and a refund could not be read back` };
    if (totalFen !== null && totalFen !== orderFen + approveFen) {
        throw changed(`after-sales order ${id}: the dialog's total (${fenText(totalFen)} 元) is not the order refund (${fenText(orderFen)}) plus the freight (${fenText(approveFen)}); the platform's amounts do not add up, so nothing is sent`);
    }
    const action = gate.action;
    return {
        action, approveFen, orderFen, totalFen, body: freightBody('agree', id, { approveFen }), alternatives: gate.alternatives, confirm: confirmOf(action),
        requested: { returnsId: id, status: STATUS.COMPLETED, refunded: true, refundFeeCents: orderFen, reimbursementAmountFen: approveFen },
        info: {
            kind, orderRefund: { yuan: fee.orderRefundAmount, fen: orderFen }, freight: { yuan: fee.compensateBuyerReturnExpressFee, fen: approveFen },
            total: { yuan: typeof fee.totalRefundAmount === 'number' ? fee.totalRefundAmount : null, fen: totalFen }, button: { code: action.code, text: action.text },
        },
    };
}

/** What the order and its reimbursement card show now, in the fields the request was made of. */
export function observedAfter({ state, reimbursement, orderRefundCents }) {
    const observed = { returnsId: state.returnsId, status: state.status };
    if (state.refunded !== null) observed.refunded = state.refunded;
    if (orderRefundCents !== undefined) observed.refundFeeCents = orderRefundCents;
    if (reimbursement?.present === true && reimbursement.reimbursement?.amount) observed.reimbursementAmountFen = reimbursement.reimbursement.amount.fen;
    return observed;
}

/** What moved that nobody asked to move: the order's type and the buyer's applied amount. */
export function movedUnasked(before, after) {
    const moved = [];
    if (before.returnType !== after.returnType) moved.push('return_type');
    if (before.appliedAmount !== after.appliedAmount) moved.push('applied_amount');
    return moved;
}

export const FREIGHT_UNITS = Object.freeze({
    money: '分 for approve_amount, modified_amount and the reimbursement read\'s reimbursement_amount (the dialog: Big(元).times(100)); 元 TEXT in the dialog\'s fee_detail_info (compensate_buyer_return_express_fee, order_refund_amount, total_refund_amount), '
        + 'the order\'s refund_fee in 元; the read-back compares whole 分',
    bounds: 'a freight change is 0 to 1000 元 (the page\'s input), not below fee_detail_info.min_change_amount_fen when that is above 0',
    proof: 'modify and reject need at least one proof photo on the page: refused here, nothing sent',
});
