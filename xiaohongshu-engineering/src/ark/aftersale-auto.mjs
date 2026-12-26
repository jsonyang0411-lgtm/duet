// 售后 · 自动类动作 (the 售后详情页's 「物流签收自动退」, 「直接退款」, 「省心拦截退」, 「拦拒自动退」 and — in the refuse dialog — 「开启自动拒绝」): the five requests, the page's rule for when
// each button is there, and what the order must look like afterwards. Pure — no browser, no network.
//
// Four of the five MOVE MONEY, now or later, and none has a page that takes it back; the fifth tells the buyer, later, that the application is refused. Page code (fulfillmentaftersaleark:
// the handlers are methods of the detail page's modal class, chunk 43.7955b3da module 74240 @190694–196400 and @201110; the request wrappers are index.bc91e31f module 92077 and
// module 28512 @16157; the code → handler table is chunk 970.0bbe54c5 module 10825). No request of these was ever captured or sent — the account's 19 after-sales orders are all
// finished or cancelled and carry no buttons:
//
//   sign-receive       POST after-sales/sign_auto_receive                              page {returnsId}                   wire {returns_id}
//                      「物流签收自动退」 (RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE; a return-and-refund order waiting for the seller's receipt): once the logistics shows the
//                      parcel signed the platform confirms the receipt AND refunds — set now, paid later. The handler has no dialog of its own (the platform's own confirm text, when the
//                      action has one, comes first). The LIST row's sign_auto_receive_type is 1 or 2 once it is set (the list page blocks its own button on exactly that, @52848)
//   refund-direct      POST after-sales/return/direct_refund                           page {afterSaleId, userId}          wire {after_sale_id, user_id}
//                      「直接退款」 / 「同意退款」 (RETURN_WAIT_AUDIT_REFUND, RETURN_WAIT_EXPRESS_REFUND, RETURN_PLATFORM_INVOLVED_DIRECT_REFUND, RETURN_MERCHANT_RECEIVE_REJECTED_REFUND):
//                      a return-and-refund order is refunded without the goods being received. `user_id` is the BUYER's account id, read off the detail (afterSaleInfo.userId) and put
//                      in the body and nowhere else — it is never in a result, a log or a test
//   refund-after-back  POST after-sales/agree_auto_refund_after_logistics_back         page {returnsId, …the refuse form}  wire {returns_id}
//                      「省心拦截退」 (REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION): the platform extends the handling time to seven days, intercepts the parcel when
//                      the seller has the interception tool, and refunds once it is back (a signed one becomes a return-and-refund negotiation). When the gray switch
//                      after_sale_ark_negotiate is 1 the page merges the refuse form's fields into this body (the confirm dialog shows the form) — that form is not built: STATE_CONFLICT
//   back-refund        POST after-sales/logistic_back_refund                           page {returnsId}                   wire {returns_id}
//                      「拦拒自动退」 (REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION): the platform watches the logistics (韵达、顺丰、德邦、申通) and refunds the buyer on its own once the
//                      parcel is intercepted or refused and a new track appears
//   reject             POST after-sales/agree_auto_reject_audit                        page {afterSaleId, auditResult: 500, reason, auditDescription, shipNeeded: -1, rejectProofPhotos, updateAt, ignoreWarning}
//                      「开启自动拒绝」: an operation that the refuse dialog offers next to 「拒绝」 for a reject reason whose linked_operation_list carries AGREE_AUTO_REJECT (or in the
//                      platform's second confirmation). The list row's agree_auto_reject_audit shows it ("超时未审核将自动拒绝", 903.a08f89b7 @109285). The page sends ignoreWarning false
//                      here on its first call and true after a second confirmation; this tool sends neither, and the guard refuses the key
//
// Every request is `transform: true`, no `bill-type`, and carries no continue flag. What each kind is read back against is in `requestedAfter`; the two subscriptions that have no
// field to read (省心拦截退, 拦拒自动退) are listed as not verifiable and end ACCEPTED_UNVERIFIED with the order's buttons before and after.

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_APP, assertReturnsId } from './aftersales.mjs';
import { alreadyRefunded, observedRefundCents } from './aftersale-agree.mjs';
import { cents, confirmOf, shownRefundAmount, statusName, yuanText } from './aftersale-action-state.mjs';
import { REJECT_CODES, checkDescription, checkReason, judgeReason, stageOf } from './aftersale-reject.mjs';
import { PATHS, RT, ST, chooseButton, codesOf, movedUnasked, offered, reimbursementConflict, statusPair } from './aftersale-logistics-write.mjs';

export { AFTERSALE_APP, checkDescription, checkReason };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });

/** The linked operation of a reject reason that the refuse dialog shows as 「开启自动拒绝」 (module 57940 @363791). */
export const AUTO_REJECT_OPERATION = 'AGREE_AUTO_REJECT';
/** The gray switch that makes the page merge the refuse form into 省心拦截退's body. */
export const NEGOTIATE_GRAY_KEY = 'after_sale_ark_negotiate';

export const AUTO_KINDS = Object.freeze({
    'sign-receive': Object.freeze({
        write: 'aftersale.auto.sign_receive', label: '物流签收自动退', money: true,
        codes: Object.freeze(['RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE']),
        orders: '退货退款，待商家收货（status 3）',
        declared: '页面动作名「物流签收自动退」：物流显示签收即自动确认收货并退款（页面代码，页面自己没有别的说明）',
        moves: 'MONEY, later: once the logistics shows the parcel signed the platform confirms the receipt and refunds the buyer from the seller\'s account on its own; the page has no switch to turn it off',
    }),
    'refund-direct': Object.freeze({
        write: 'aftersale.auto.refund_direct', label: '直接退款', money: true,
        codes: Object.freeze(['RETURN_WAIT_AUDIT_REFUND', 'RETURN_WAIT_EXPRESS_REFUND', 'RETURN_PLATFORM_INVOLVED_DIRECT_REFUND', 'RETURN_MERCHANT_RECEIVE_REJECTED_REFUND']),
        orders: '退货退款：待商家审核 / 待用户寄回 / 平台介入中 / 卖家拒收后买家处理中',
        declared: '页面：无前置确认框（按钮自带确认文案时先显示平台的话）；成功提示「退款成功」',
        moves: 'MONEY, at once: the buyer is refunded from the seller\'s account without the goods being received; no page can take that back',
    }),
    'refund-after-back': Object.freeze({
        write: 'aftersale.auto.refund_after_logistics_back', label: '省心拦截退', money: true, gray: true,
        codes: Object.freeze(['REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION']),
        orders: '已发货仅退款，待商家审核',
        declared: '页面：平台自动延长处理时效至七天（特殊情况不支持）；已开通快递拦截工具且符合条件时平台帮商家发起拦截；使用期间监控物流，物流退回后再退款；物流签收则自动发起仅退款转退货退款的协商',
        moves: 'MONEY, later: the platform watches the logistics and refunds the buyer once the parcel is back (it also intercepts when the 快递拦截 tool is open and conditions are met); no page switches it off',
    }),
    'back-refund': Object.freeze({
        write: 'aftersale.auto.logistic_back_refund', label: '拦拒自动退', money: true,
        codes: Object.freeze(['REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION']),
        orders: '已发货仅退款，待商家审核（物流在途）',
        declared: '页面：买家在发货物流在途时申请仅退款，使用「拦拒自动退」可以监控物流状态，如果物流被拦截或者拒收且产生新轨迹，将自动为用户退款；目前监控快递范围：韵达、顺丰、德邦、申通',
        moves: 'MONEY, later: the platform watches the logistics (韵达、顺丰、德邦、申通) and refunds the buyer on its own once the parcel is intercepted or refused and a new track appears; no page switches it off',
    }),
    reject: Object.freeze({
        write: 'aftersale.auto.reject', label: '开启自动拒绝', money: false,
        codes: Object.freeze(Object.keys(REJECT_CODES)),
        orders: '待商家审核或待商家收货的退货退款 / 仅退款（不含换货），所选拒绝原因带 AGREE_AUTO_REJECT 操作',
        declared: '页面：拒绝弹窗里与「拒绝」并列的操作（原因的 linked_operation_list），成功提示「已开启自动拒绝」；列表行显示「超时未审核将自动拒绝」',
        moves: 'reaches the buyer, later: the platform refuses the application with this reason and these words when its time runs out without your decision; the page has no switch to turn it off',
    }),
});
export const AUTO_KIND_NAMES = Object.freeze(Object.keys(AUTO_KINDS));

/** The kind named by --kind; anything else is a usage error that says what each is for. */
export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!AUTO_KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${AUTO_KIND_NAMES.map((n) => `${n} (${AUTO_KINDS[n].label}: ${AUTO_KINDS[n].orders})`).join(' | ')}`,
            'The platform decides which button an order has: "xhs aftersale --id <returns_id>" shows the status, the type and the action buttons; a wrong --kind is refused after the order is read, nothing is sent.');
    }
    return k;
}

// ── requests ──

export function autoPath(kind, returnsId) {
    const k = checkKind(kind);
    assertReturnsId(returnsId);
    return { 'sign-receive': PATHS.signReceive, 'refund-direct': PATHS.directRefund, 'refund-after-back': PATHS.refundAfterBack, 'back-refund': PATHS.backRefund, reject: PATHS.autoReject }[k];
}

/**
 * The body as the wire carries it, in the order the page's object has its keys. `userId` is the buyer's account id (refund-direct; read at --execute: null in a preview), `reason`
 * and `description` the refusal's (reject), `updateAt` the order's own update time (reject; read at --execute).
 */
export function autoBody(kind, returnsId, { userId = null, reason = null, description = null, updateAt = null } = {}) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    if (k === 'refund-direct') return { after_sale_id: id, user_id: userId };
    if (k === 'reject') return { after_sale_id: id, audit_result: 500, reason, audit_description: description, ship_needed: -1, reject_proof_photos: [], update_at: updateAt };
    return { returns_id: id };
}

// ── the page's rule ──

/**
 * Whether `kind` (not reject) can be sent for this order now. One of
 *   { atDesired }  the order already shows it (a refund that is completed with the amount the page would promise; the list row's sign_auto_receive_type 1 / 2): nothing is sent;
 *   { conflict }   the platform does not offer it for this order (or it is the page's other flow — the negotiate form behind a gray switch): nothing is sent;
 *   { action, … }  send it.
 * `gray` is the after_sale_ark_negotiate switch for refund-after-back: undefined while it has not been read (the answer is then { needGray: true } once the button is offered —
 * the caller reads it and asks again), 1 / 0 when named, null when the platform's answer does not name it. Throws SCHEMA_MISMATCH for what is not there at all.
 */
export function judgeAuto({ state, kind, gray = undefined }) {
    const wanted = checkKind(kind);
    if (wanted === 'reject') throw new Error('judgeAuto: the reject kind is judged by judgeAutoReject');
    const k = AUTO_KINDS[wanted];
    const id = state.returnsId;
    if (wanted === 'sign-receive' && state.list.signAutoReceiveSet === true) return { atDesired: true, kind: wanted };
    if (wanted === 'refund-direct') {
        const done = alreadyRefunded(state);
        if (done !== null) return { atDesired: true, kind: wanted, amount: done.amount, feeCents: done.feeCents };
    }
    const picked = chooseButton({ state, codes: k.codes, label: k.label });
    if (picked.conflict !== undefined) return picked;
    const { action } = picked;
    if (wanted === 'refund-after-back') {
        if (gray === undefined) return { needGray: true, kind: wanted };
        if (gray === null) throw changed(`after-sales order ${id}: the gray switch ${NEGOTIATE_GRAY_KEY} is not named by the platform's answer; whether the page merges the refuse form into this request is not known`);
        if (gray === 1) {
            return { conflict: `the gray switch ${NEGOTIATE_GRAY_KEY} is on for this account: the page then merges the refuse form (reason, words, photos) into 「省心拦截退」, a form this tool does not build (do it on the page)` };
        }
    }
    const warnings = [];
    if (wanted === 'refund-direct') {
        // the page diverts only this code into the freight-reimbursement flow (handleServiceAction: RETURN_MERCHANT_RECEIVE_REJECTED_REFUND)
        if (action.code === 'RETURN_MERCHANT_RECEIVE_REJECTED_REFUND') {
            const diverted = reimbursementConflict(state, k.label);
            if (diverted !== null) return { conflict: diverted };
        }
        if (state.userId === null) throw changed(`after-sales order ${id}: the detail has no user_id; the direct refund's body carries it and is not sent without it`);
        const amount = shownRefundAmount(state);
        if (cents(amount.value) <= 0) {
            return { conflict: `the refund amount the page would show is ${yuanText(amount.value)} 元 (${amount.source.split(' ')[0]}): there is nothing to refund, and a refund could not be read back` };
        }
        if (state.status === ST.PLATFORM_INVOLVED) warnings.push('the order is under platform intervention (平台介入中): the platform may rule on it; the page offers the same button');
        return {
            action, kind: wanted, amount, confirm: confirmOf(action), alternatives: picked.alternatives, warnings,
            requested: { returnsId: id, status: ST.COMPLETED, refunded: true, refundFeeCents: cents(amount.value) },
        };
    }
    if (wanted === 'sign-receive') {
        return { action, kind: wanted, confirm: confirmOf(action), alternatives: picked.alternatives, warnings, requested: { returnsId: id, status: state.status, signAutoReceiveSet: true } };
    }
    return { action, kind: wanted, confirm: confirmOf(action), alternatives: picked.alternatives, warnings, requested: { returnsId: id } };
}

/**
 * 开启自动拒绝, before the reasons are read. One of { atDesired } (the list row already shows it), { conflict } or { action } — the refuse dialog's own button (a *_REJECT code,
 * enabled) is what makes the dialog, and the operation sits inside it. The order must be one the row text of the list page names (status 1 or 3, not an exchange).
 */
export function judgeAutoReject({ state }) {
    const id = state.returnsId;
    if (state.list.agreeAutoRejectAudit === true) return { atDesired: true, kind: 'reject' };
    const o = offered(state, AUTO_KINDS.reject.codes, '拒绝');
    if (o.conflict !== undefined) return o;
    if (state.returnType === RT.EXCHANGE) {
        throw changed(`after-sales order ${id}: the order is an exchange, for which the list page shows no 「超时未审核将自动拒绝」 (903.a08f89b7 @109285 excludes type 2); nothing is judged`);
    }
    if (![ST.CHECK_PENDING, ST.RECEIVED_PENDING].includes(state.status)) {
        throw changed(`after-sales order ${id}: the platform offers 「拒绝」 for status ${state.status}, where the page's own text for an automatic refusal (待商家审核 / 待商家收货) does not stand; nothing is judged`);
    }
    // the dialog the operation sits in is the stage's own (the audit refusal at 待商家审核, the receipt refusal at 待商家收货): a refuse button of the other stage is not it
    const stage = stageOf(state.status);
    const consistent = o.enabled.filter((a) => REJECT_CODES[a.code] === stage);
    if (consistent.length === 0) {
        return { conflict: `the platform's enabled refuse button (${o.enabled.map((a) => a.code).join(', ')}) is drawn for the ${REJECT_CODES[o.enabled[0].code]} stage and the order is in ${statusName(state.status)} (status ${state.status}): they disagree, so nothing is sent` };
    }
    if (state.updateAt === null) throw changed(`after-sales order ${id}: the detail has no update_at; the call carries it back as its lock token and is not sent without it`);
    return { action: consistent[0], kind: 'reject', confirm: confirmOf(consistent[0]), alternatives: consistent.slice(1).map((a) => a.code), warnings: [] };
}

/**
 * The chosen reason against the platform's list for this order (`rejectReasonsOf` of src/ark/aftersale-negotiation.mjs): it must be there, need no proof photos, and carry the
 * operation 「开启自动拒绝」 enabled. → { conflict } | { reason }
 */
export function judgeAutoRejectReason({ reasons, reasonId }) {
    const picked = judgeReason({ reasons, reasonId });
    if (picked.conflict !== undefined) return picked;
    const { reason } = picked;
    const linked = reason.linkedOperations ?? [];
    const op = linked.find((o) => o.code === AUTO_REJECT_OPERATION);
    if (op === undefined) {
        return {
            conflict: `the platform does not offer 「开启自动拒绝」 (${AUTO_REJECT_OPERATION}) for reason ${reasonId} (${reason.rejectReasonName}): its linked operations are `
                + `${linked.length ? linked.map((o) => o.code).join(', ') : 'none'} (the page shows the operation inside the refuse dialog only for a reason that lists it)`,
        };
    }
    if (op.blocked === null) throw changed(`the reject reason ${reasonId}'s operation ${AUTO_REJECT_OPERATION} has no boolean blocked flag; whether the platform enables it is not known`);
    if (op.blocked === true) return { conflict: `the platform shows 「${op.text ?? '开启自动拒绝'}」 (${AUTO_REJECT_OPERATION}) of reason ${reasonId} disabled (blocked)` };
    return { reason };
}

// ── after the send ──

/** The subscription writes that have no field to read back: sent, and listed as such (never VERIFIED). */
export const UNVERIFIABLE_SUBSCRIPTION = Object.freeze([{
    field: 'subscription',
    reason: 'no field of the detail or of the list row is known to say whether this automatic refund is set (the page only refreshes and shows a toast); the order\'s buttons before and after are reported, not judged',
}]);

/** What the row of this kind cannot read back. */
export const unverifiableOf = (kind) => (['refund-after-back', 'back-refund'].includes(checkKind(kind)) ? UNVERIFIABLE_SUBSCRIPTION : []);

/**
 * What the order shows now, in the fields the request was made of (a field the platform does not state is left out: the comparison reports it as not found, never a match).
 * `state` is readLogisticsState's; `list` its list row's flags (the same state carries them).
 */
export function observedAfter(state, { kind }) {
    const observed = { returnsId: state.returnsId };
    if (kind === 'refund-direct') {
        observed.status = state.status;
        if (state.refunded !== null) observed.refunded = state.refunded;
        const fee = observedRefundCents(state);
        if (fee !== undefined) observed.refundFeeCents = fee;
    } else if (kind === 'sign-receive') {
        observed.status = state.status;
        if (state.list.signAutoReceiveSet !== null) observed.signAutoReceiveSet = state.list.signAutoReceiveSet;
    } else if (kind === 'reject') {
        observed.status = state.status;
        if (state.list.agreeAutoRejectAudit !== null) observed.agreeAutoRejectAudit = state.list.agreeAutoRejectAudit;
    }
    return observed;
}

/** What a read-back of 开启自动拒绝 must show: the flag set, and the order still where it was (an automatic refusal is later; a refusal now would be another thing). */
export const requestedReject = (state) => ({ returnsId: state.returnsId, status: state.status, agreeAutoRejectAudit: true });

/** What moved that nobody asked to move. A refund is the point of the first four; a refusal must not refund. */
export function sideEffectsOf(before, after, kind) {
    return movedUnasked(before, after, { refund: kind === 'reject' });
}

/** What the order shows before and after, for the row: the status, the buttons, the refund facts. Nothing personal. */
export function describeAuto({ before, after, judged, kind }) {
    const k = AUTO_KINDS[checkKind(kind)];
    const row = {
        status: statusPair(before, after),
        returnType: { before: before.returnType, after: after.returnType },
        actions: { before: codesOf(before), after: codesOf(after) },
        button: { code: judged.action.code, text: judged.action.text, confirm: judged.confirm },
        refunded: { before: before.refunded, after: after.refunded },
    };
    if (kind === 'sign-receive') row.signAutoReceiveType = { before: before.list.signAutoReceiveType, after: after.list.signAutoReceiveType };
    if (kind === 'reject') row.agreeAutoRejectAudit = { before: before.list.agreeAutoRejectAudit, after: after.list.agreeAutoRejectAudit };
    if (k.money && kind === 'refund-direct') {
        const fee = observedRefundCents(after);
        row.refund = {
            shown: { value: judged.amount.value, text: yuanText(judged.amount.value), source: judged.amount.source },
            refundFee: { before: before.refundFee, after: after.refundFee, refundInfoAfter: after.refundInfoFee },
            feeMatchesShown: fee === undefined ? null : fee === cents(judged.amount.value),
        };
    }
    return row;
}

export const AUTO_UNITS = Object.freeze({
    money: '元 — the page prints these amounts as ¥ with two decimals; applied_amount, expected_refund_amount and refund_fee are the detail\'s own numbers (whole numbers come as integers)',
    refundFeeCents: '分 (元 × 100, rounded) — only for comparing the amount the page promised with the refund fee the order shows afterwards',
    time: 'epoch milliseconds (update_at is the order\'s last-change time, sent back as the automatic refusal\'s lock token)',
    listFlags: 'sign_auto_receive_type (a number: 0 not set, 1 / 2 set) and agree_auto_reject_audit (a flag) are read off the order\'s LIST row — the detail has neither',
});
