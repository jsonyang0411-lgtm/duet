// 售后 · 同意 (the 售后详情页's 「同意退款」 / 「已收到货同意退款」 / 「同意直接退款」 / 「同意退货」 / 「同意换货」): the four requests that AGREE to an after-sales order, the page's rule for which one an order
// gets, and what the order must look like afterwards. Pure — no browser, no network.
//
// Three of them move money out of the seller's account and cannot be taken back (the page: 「点击同意退款后将退款给用户，操作无法撤回」); the fourth gives the buyer the seller's return address.
// Page code (fulfillmentaftersaleark: the refund modal is chunk 194.f4d95bc7 module 21812, its rule at @28681; the detail page's openRefundModal / handleAgreeRefund are chunk 43.7955b3da
// module 74240 @182998 / @195243; the audit-return modal is chunk 194.f4d95bc7 module 41489; the request wrappers are index.bc91e31f module 92077, the API table module 22448). No request of
// these four was ever captured or sent — the account's 19 after-sales orders are all finished or cancelled, and a finished order carries no action buttons:
//
//   refund           POST after-sales/audit/<returnsId>                  page {auditResult: 200, returnsId, shipNeeded: 0, updateAt}   wire {audit_result, returns_id, ship_needed, update_at}
//                    the order waits for the seller's AUDIT (status 1), or is under platform intervention (14) that began from a pending (1) or a refused (9) audit;
//                    also 「拒绝后买家处理中仍同意退款」 (REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND → handleAgreeRefund, which always sends this one)
//   exchange-refund  POST after-sales/returns/transfer                   page {returnsId, goods: []}                                   wire {returns_id, goods: []}
//                    an EXCHANGE (type 2) that is neither waiting for the audit nor under an intervention that began there: 「同意直接退款」
//   receive-refund   POST after-sales/returns/<returnsId>/reception_v2   page {returnsId, goods: []}                                   wire {returns_id, goods: []}
//                    every other order the refund modal serves (a 退货退款 whose goods are back: 「已收到货同意退款」): this IS 「确认收货」 and the refund follows from it
//   return           POST after-sales/audit/<returnsId>                  page {returnsId, auditResult: 200, whCode, shipNeeded: 1, auditMessage, receiverName, receiverPhone, street, province,
//                                                                              city, district, town, address, sellerAddressRecordId, sellerAddressRecordVersion, updateAt}
//                    「同意退货」 / 「同意换货」: the buyer is given a return address of the seller's; the address list is GET after_sales/seller_address (camelCase, read live 2026-10-13)
//
// The decision between the first three is the modal's own (a function of the order's state, NOT of which button was drawn), and is reproduced here (decideRefund). `bizIdentity === 'crab'`
// (cross-border) goes to audit_with_dialog with a confirm dialog — not built; a freight-reimbursement window (`newReimbursementWindow && promiseShipFee`) diverts the page to a different
// flow (§G9) — not built; both are STATE_CONFLICT.
//
// The page sends no amount: the platform refunds what it has computed, and the page's own words say what that is (「退款金额 ¥X 元」: expectedRefundAmount || appliedAmount; an exchange:
// exchangeTransferReturnPrice). The read-back therefore holds the refund to that number. The amounts are 元 (the page prints them as ¥ with two decimals, and they equal the orders' — see
// src/ark/aftersales.mjs AFTERSALE_UNITS).

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_APP, assertReturnsId } from './aftersales.mjs';
import {
    STATUS, TYPE, assertBlockedFlags, cents, confirmOf, describeAction, digestOf, noButtonsConflict, reimbursementOf, shownRefundAmount, statusName, typeName, yuanText,
} from './aftersale-action-state.mjs';

export { AFTERSALE_APP };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });

/** The page's codes by what a click does (chunk 970.0bbe54c5 module 10825, the code → handler table; module 65109 the status → buttons table). */
export const REFUND_MODAL_CODES = Object.freeze([
    'REFUND_ONLY_OPERATION_REFUND', 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND', 'RETURN_PLATFORM_INVOLVED_CONFIRM_REFUND', 'RETURN_ONLY_PLATFORM_INVOLVED_CONFIRM_REFUND',
    'CANCEL_ORDER_PLATFORM_INVOLVED_CONFIRM_REFUND', 'CANCEL_ORDER_AUDIT_CONFIRM', 'EXCHANGE_WAIT_RECEIVE_CONFIRM_REFUND', 'EXCHANGE_PLATFORM_INVOLVED_CONFIRM_REFUND',
]);
/** handleAgreeRefund: the button after a refusal that the buyer is still handling; it sends the audit call whatever the order's status. */
export const AGREE_REFUND_CODE = 'REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND';
/** Every button whose click ends in one of the three refund requests. */
export const REFUND_FAMILY_CODES = Object.freeze([...REFUND_MODAL_CODES, AGREE_REFUND_CODE]);
/** openReturnModal: 同意退货 / 同意换货 (the audit with the seller's return address). */
export const RETURN_MODAL_CODES = Object.freeze(['RETURN_WAIT_AUDIT_CONFIRM_RETURN', 'RETURN_PLATFORM_INVOLVED_CONFIRM_RETURN', 'EXCHANGE_AUDIT_CONFIRM', 'EXCHANGE_PLATFORM_INVOLVED_CONFIRM_EXCHANGE']);
/** The buttons that look like "agree" and are a DIFFERENT request (handleRefundDirectly → return/direct_refund, §G6; confirmReceive → reception_v2 of an exchange, §G4 …): sent by another command, named (with it) so a refusal can say so. */
export const OTHER_AGREE_CODES = Object.freeze({
    RETURN_WAIT_AUDIT_REFUND: 'return/direct_refund (直接退款): xhs aftersale-auto --kind refund-direct', RETURN_WAIT_EXPRESS_REFUND: 'return/direct_refund (直接退款): xhs aftersale-auto --kind refund-direct',
    RETURN_PLATFORM_INVOLVED_DIRECT_REFUND: 'return/direct_refund (直接退款): xhs aftersale-auto --kind refund-direct',
    RETURN_MERCHANT_RECEIVE_REJECTED_REFUND: 'return/direct_refund (同意退款): xhs aftersale-auto --kind refund-direct', EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT: 'reception_v2 of an exchange (确认收货, no refund): xhs aftersale-exchange --kind receive',
    EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE: 'reception_v2 of an exchange (确认收货, no refund): xhs aftersale-exchange --kind receive', EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP: 'receive_and_ship (确认收货并发货): xhs aftersale-exchange --kind receive-and-ship',
    EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIPT_AND_SHIP: 'receive_and_ship (确认收货并发货): xhs aftersale-exchange --kind receive-and-ship', RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE: 'sign_auto_receive (物流签收自动退): xhs aftersale-auto --kind sign-receive',
    REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION: 'agree_auto_refund_after_logistics_back (省心拦截退): xhs aftersale-auto --kind refund-after-back', REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION: 'logistic_back_refund (拦拒自动退): xhs aftersale-auto --kind back-refund',
});

export const EXPECTED_STATUS = Object.freeze({ refund: STATUS.COMPLETED, 'exchange-refund': STATUS.COMPLETED, 'receive-refund': STATUS.COMPLETED, return: STATUS.RETURNED_PENDING });

/** The four forms. `money` marks the three that refund; `declared` is the page's own statement of what the click does; `codes` the buttons whose click may end in this request. */
export const AGREE_KINDS = Object.freeze({
    refund: Object.freeze({
        write: 'aftersale.audit.agree_refund', label: '同意退款', money: true, family: REFUND_FAMILY_CODES,
        buttons: 'REFUND_ONLY_OPERATION_REFUND, CANCEL_ORDER_AUDIT_CONFIRM, REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND (and the intervention buttons when the status before it was 1 or 9)',
        orders: '待商家审核（含平台介入中且介入前是待审核 / 已拒绝）的退款申请',
        declared: '页面：退款金额 ¥X 元，点击同意退款后将退款给用户，操作无法撤回（X = expected_refund_amount || applied_amount）',
    }),
    'exchange-refund': Object.freeze({
        write: 'aftersale.transfer.exchange_to_refund', label: '同意直接退款（换货转退款）', money: true, family: REFUND_FAMILY_CODES,
        buttons: 'EXCHANGE_WAIT_RECEIVE_CONFIRM_REFUND, EXCHANGE_PLATFORM_INVOLVED_CONFIRM_REFUND',
        orders: '换货，待商家收货 / 平台介入中',
        declared: '页面：请务必与用户协商一致，无需换货并直接退款。点击确定退款后将退还该商品全部余额 ¥X 元（X = exchange_transfer_return_price）',
    }),
    'receive-refund': Object.freeze({
        write: 'aftersale.reception.confirm_refund', label: '已收到货同意退款（确认收货并退款）', money: true, family: REFUND_FAMILY_CODES,
        buttons: 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND (and the intervention buttons when the status before it was not 1 or 9)',
        orders: '退货退款，待商家收货（货已退回）/ 平台介入中',
        declared: '页面：退款金额 ¥X 元，点击同意退款后将退款给用户，操作无法撤回；这一步等于确认收货并触发退款',
    }),
    return: Object.freeze({
        write: 'aftersale.audit.agree_return', label: '同意退货 / 同意换货（给出退回地址）', money: false, family: RETURN_MODAL_CODES,
        buttons: RETURN_MODAL_CODES.join(', '),
        orders: '退货退款 / 换货，待商家审核',
        declared: '页面：商品将被寄回以下地址，请确认；买家收到退回地址与通知，之后状态转 2（待用户寄回）',
    }),
});

export const AGREE_KIND_NAMES = Object.freeze(Object.keys(AGREE_KINDS));

/** The kind named by --kind; anything else is a usage error that says what each is for. */
export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!AGREE_KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${AGREE_KIND_NAMES.map((n) => `${n} (${AGREE_KINDS[n].label}: ${AGREE_KINDS[n].orders})`).join(' | ')}`,
            'The page decides which request an order gets from its status and type: "xhs aftersale --id <returns_id>" shows both and the action buttons the platform offers; a wrong --kind is refused after the order is read, nothing is sent.');
    }
    return k;
}

// ── requests ──

/** The path (on the page's origin, "edith:/…") of the request of this kind. The id is the platform's; anything else is refused before it reaches a path. */
export function agreePath(kind, returnsId) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    if (k === 'exchange-refund') return 'edith:/after-sales/returns/transfer';
    return k === 'receive-refund' ? `edith:/after-sales/returns/${id}/reception_v2` : `edith:/after-sales/audit/${id}`;
}

/**
 * The body as the wire carries it, in the order the page's object has its keys. `updateAt` is the order's own update time (null in a preview: it is read at --execute); `address` is
 * the chosen record of the seller's return addresses (see addressesOf), `message` the 留言给买家 (null in a preview: the chosen record's own text, read at --execute).
 */
export function agreeBody(kind, returnsId, { updateAt = null, address = null, message = null } = {}) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    if (k === 'exchange-refund' || k === 'receive-refund') return { returns_id: id, goods: [] };
    if (k === 'refund') return { audit_result: 200, returns_id: id, ship_needed: 0, update_at: updateAt };
    const a = address ?? {};
    return {
        returns_id: id, audit_result: 200, wh_code: a.whCode ?? null, ship_needed: 1, audit_message: message,
        receiver_name: a.receiverName ?? null, receiver_phone: a.receiverPhone ?? null, street: a.street ?? null, province: a.province ?? null, city: a.city ?? null,
        district: a.district ?? null, town: a.town ?? null, address: a.address ?? null,
        seller_address_record_id: a.recordId ?? null, seller_address_record_version: a.recordVersion ?? null, update_at: updateAt,
    };
}

// ── the page's rule ──

/**
 * Which request the refund modal sends for an order (chunk 194.f4d95bc7 module 21812 @28681), for the ordinary (non cross-border) order:
 *   status 1, or status 14 with the status before the intervention 1 or 9    → audit            ('refund')
 *   else an exchange (type 2)                                                → returns/transfer  ('exchange-refund')
 *   else                                                                     → reception_v2      ('receive-refund')
 * The status before an intervention is required for status 14: the page reads an absent one as "neither", which would send an order of unknown history to the receipt call.
 */
export function decideRefund(state) {
    if (state.status === STATUS.CHECK_PENDING) return 'refund';
    if (state.status === STATUS.PLATFORM_INVOLVED) {
        if (state.arbitrateBeforeStatus === null) {
            throw changed(`after-sales order ${state.returnsId}: the order is under platform intervention (14) and arbitrate_before_status is not stated; which request the page sends depends on it (1 or 9 → audit, otherwise the receipt call)`);
        }
        if (state.arbitrateBeforeStatus === STATUS.CHECK_PENDING || state.arbitrateBeforeStatus === STATUS.REFUSED) return 'refund';
    }
    return state.returnType === TYPE.EXCHANGE ? 'exchange-refund' : 'receive-refund';
}

/** The request a given button leads to: handleAgreeRefund always audits; the modal decides by the order's state. */
export const endpointOf = (code, state) => (code === AGREE_REFUND_CODE ? 'refund' : decideRefund(state));

const cut = (t, n) => (t.length > n ? `${t.slice(0, n)}…` : t);

/**
 * An order that already shows the end state of a refund: completed (4), refunded, and a refund fee equal to the amount the page would promise — what a first run of this command (a lost
 * answer, a retry) or the platform itself left. null when it does not, or when the amounts are not there to say so (that is the ordinary "no buttons" answer, not a schema error).
 */
export function alreadyRefunded(state) {
    if (state.status !== STATUS.COMPLETED || state.refunded !== true) return null;
    let amount;
    try { amount = shownRefundAmount(state); } catch (e) { if (e.code === 'SCHEMA_MISMATCH') return null; throw e; }
    const fee = observedRefundCents(state);
    return fee !== undefined && fee > 0 && fee === cents(amount.value) ? { amount, feeCents: fee } : null;
}

/**
 * Whether the agreement of `kind` can be sent for this order now, and what it must be read back as. One of
 *   { atDesired }  a refund form, and the order already shows the refund (alreadyRefunded): nothing is sent;
 *   { conflict }   the platform does not offer it for this order (or the order is one this tool does not build): nothing is sent;
 *   { action, … }  send it.
 * Throws SCHEMA_MISMATCH for what is not there at all (a button without a blocked flag, a time in seconds, an amount that is not stated, a status 14 of unknown history).
 */
export function judgeAgree({ state, kind }) {
    const wanted = checkKind(kind);
    const k = AGREE_KINDS[wanted];
    const id = state.returnsId;
    if (k.money) {
        const done = alreadyRefunded(state);
        if (done !== null) return { atDesired: true, kind: wanted, amount: done.amount, feeCents: done.feeCents };
    }
    if (state.actions === null) return { conflict: noButtonsConflict(state, k.label) };
    if (state.bizIdentity === 'crab') {
        return { conflict: 'the order is a cross-border (crab) one: the page sends its agreement through audit_with_dialog with a confirm dialog, which this tool does not build (agree it on the page)' };
    }
    if (state.bizIdentity !== null) throw changed(`after-sales order ${id}: biz_identity is "${state.bizIdentity}", which has not been seen (the page treats anything but "crab" as an ordinary order); nothing is judged`);
    const named = state.actions.filter((a) => a.code !== null && k.family.includes(a.code));
    if (named.length === 0) {
        const related = state.actions.filter((a) => a.code !== null && (REFUND_FAMILY_CODES.includes(a.code) || RETURN_MODAL_CODES.includes(a.code) || Object.hasOwn(OTHER_AGREE_CODES, a.code)));
        const seen = related.length ? `; it does carry ${related.map(describeAction).join(', ')}` : '';
        const unbuilt = related.filter((a) => Object.hasOwn(OTHER_AGREE_CODES, a.code));
        const hint = unbuilt.length ? `; ${[...new Set(unbuilt.map((a) => OTHER_AGREE_CODES[a.code]))].join(', ')} is a different request, not sent by this command` : '';
        const other = k.money ? RETURN_MODAL_CODES : REFUND_FAMILY_CODES;
        const via = related.some((a) => a.blocked === false && other.includes(a.code)) ? `; the platform offers a button of another form: --kind ${k.money ? 'return' : 'refund | exchange-refund | receive-refund'}` : '';
        return { conflict: `the platform does not offer 「${k.label}」 (${k.buttons}) for this order${seen}${hint}${via}` };
    }
    assertBlockedFlags(named, id);
    const enabled = named.filter((a) => a.blocked === false);
    if (enabled.length === 0) {
        const a = named[0];
        return { conflict: `the platform shows 「${a.text ?? k.label}」 (${a.code}) disabled (blocked)${a.hint ? `: ${cut(a.hint, 160)}` : ''}` };
    }
    if (!k.money) return judgeReturn({ state, kind: wanted, enabled, k });
    const reimbursement = reimbursementOf(state);
    if (reimbursement.open) {
        return { conflict: 'the order has a freight-reimbursement window open (new_reimbursement_window and promise_ship_fee): the page diverts this refund to the reimbursement flow (promiss/express/agree): xhs aftersale-freight-claim, not this command' };
    }
    // which request the page would send for each button that is enabled; the kind asked for must be one of them
    const routes = [...new Set(enabled.map((a) => endpointOf(a.code, state)))];
    if (!routes.includes(wanted)) {
        return {
            conflict: `the page would send this order (${statusName(state.status)}, ${typeName(state.returnType)}, status before an intervention ${state.arbitrateBeforeStatus ?? 'not stated'}) through --kind ${routes.join(' / ')}, `
                + `not --kind ${wanted}: that is another request (${routes.map((r) => AGREE_KINDS[r].write).join(' / ')})`,
        };
    }
    const action = enabled.find((a) => endpointOf(a.code, state) === wanted);
    const amount = shownRefundAmount(state);
    if (cents(amount.value) <= 0) {
        return { conflict: `the refund amount the page would show is ${yuanText(amount.value)} 元 (${amount.source.split(' ')[0]}): there is nothing to refund, and a refund could not be read back` };
    }
    if (wanted === 'refund' && state.updateAt === null) {
        throw changed(`after-sales order ${id}: the detail has no update_at; the audit call carries it back as its lock token and is not sent without it`);
    }
    return {
        action, amount, kind: wanted, confirm: confirmOf(action), alternatives: enabled.filter((a) => a !== action).map((a) => a.code),
        requested: requestedAfter({ kind: wanted, amount }, id),
        warnings: pageWarnings(state, wanted),
    };
}

/** 同意退货 / 同意换货: the audit with the seller's address. No amount; the address is chosen at --execute (src/commands/aftersale-agree.mjs). */
function judgeReturn({ state, kind, enabled, k }) {
    const id = state.returnsId;
    if (state.status !== STATUS.CHECK_PENDING && state.status !== STATUS.PLATFORM_INVOLVED) {
        throw changed(`after-sales order ${id}: the platform offers 「${k.label}」 for status ${state.status}, which has not been seen (the page's buttons for it are 待商家审核 and 平台介入中); nothing is judged`);
    }
    if (state.updateAt === null) throw changed(`after-sales order ${id}: the detail has no update_at; the audit call carries it back as its lock token and is not sent without it`);
    const action = enabled[0];
    return { action, kind, confirm: confirmOf(action), alternatives: enabled.slice(1).map((a) => a.code), requested: requestedAfter({ kind }, id), warnings: [] };
}

/** What the page's refund dialog says on top of the amount, for the cases whose fields were read (never blocking: the page lets the seller confirm). */
function pageWarnings(state, kind) {
    const w = [];
    if (state.status === STATUS.PLATFORM_INVOLVED) w.push('the order is under platform intervention (平台介入中): the platform may rule on it; the page offers the same refund button');
    if (kind === 'receive-refund') w.push('this call is 「确认收货」 for an order whose goods are expected back: the refund follows from the receipt — check the goods are in before agreeing');
    if (state.reimbursement.window === null && state.reimbursement.promise === null) w.push('new_reimbursement_window and promise_ship_fee are not stated (absent on every order read): read as "no freight-reimbursement window", as the page does');
    return w;
}

// ── after the send ──

/**
 * What a read-back must show. A refund: the order completed (4), refunded, and the refund fee equal to the amount the page promised (compared in 分). The return: waiting for the buyer
 * to send (2), and the order's return_recipient / return_phone / return_whcode equal to the record that was sent (read live on one finished return: they are the record's contactName /
 * phone / code; compared, never printed — the field says only "as sent" or "differs").
 */
export function requestedAfter({ kind, amount }, returnsId) {
    if (kind === 'return') return { returnsId, status: EXPECTED_STATUS.return, returnRecipient: 'as sent', returnPhone: 'as sent', returnWhCode: 'as sent' };
    return { returnsId, status: EXPECTED_STATUS[kind], refunded: true, refundFeeCents: cents(amount.value) };
}

/** The refund fee the order shows now, in 分: the detail's own refund_fee, else the refund_info's; a populated one wins over a zero. undefined when neither is stated. */
export function observedRefundCents(state) {
    const fees = [state.refundFee, state.refundInfoFee].filter((v) => typeof v === 'number');
    if (fees.length === 0) return undefined;
    const positive = fees.find((v) => v > 0);
    return cents(positive === undefined ? 0 : positive);
}

/** What the order shows now, in the fields the request was made of (a field the platform does not state is left out: the comparison reports it as not found, never as a match). */
export function observedAfter(state, judged) {
    const observed = { returnsId: state.returnsId, status: state.status };
    if (judged.kind === 'return') {
        const same = (seen, sent) => (seen === null || sent === undefined ? undefined : seen === digestOf(sent) ? 'as sent' : 'differs');
        const rec = judged.record;
        const parts = { returnRecipient: same(state.returnTo.recipient, rec?.receiverName), returnPhone: same(state.returnTo.phone, rec?.receiverPhone), returnWhCode: same(state.returnTo.whCode, rec?.whCode) };
        for (const [k, v] of Object.entries(parts)) if (v !== undefined) observed[k] = v;
    } else {
        if (state.refunded !== null) observed.refunded = state.refunded;
        const fee = observedRefundCents(state);
        if (fee !== undefined) observed.refundFeeCents = fee;
    }
    return observed;
}

/** What moved that nobody asked to move: the buyer's application amount, the order's type (an exchange turned refund may change it), and — for the return — a refund that happened. */
export function movedUnasked(before, after, kind) {
    const moved = [];
    if (before.appliedAmount !== after.appliedAmount) moved.push('applied_amount');
    if (kind !== 'exchange-refund' && before.returnType !== after.returnType) moved.push('return_type');
    if (kind === 'return') {
        if (before.refunded !== after.refunded) moved.push('refunded');
        if (before.expectedRefundAmount !== after.expectedRefundAmount) moved.push('expected_refund_amount');
    }
    return moved;
}

const codesOf = (state) => (state.actions === null ? null : state.actions.filter((a) => a.code !== null).map((a) => a.code));

/** What the order shows before and after, for the row: status, refund facts, amounts (元), the buttons. Nothing personal. */
export function describeAgree({ before, after, judged, kind }) {
    const k = AGREE_KINDS[checkKind(kind)];
    const row = {
        status: { before: before.status, beforeName: statusName(before.status), after: after.status, afterName: statusName(after.status) },
        returnType: { before: before.returnType, after: after.returnType },
        updateAt: { before: before.updateAt, after: after.updateAt },
        actions: { before: codesOf(before), after: codesOf(after) },
        button: { code: judged.action.code, text: judged.action.text, confirm: judged.confirm },
    };
    if (kind === 'return') {
        const rec = judged.record;
        const eq = (seen, sent) => (seen === null || sent === undefined ? null : seen === digestOf(sent));
        row.returnAddress = { recipientMatches: eq(after.returnTo.recipient, rec?.receiverName), phoneMatches: eq(after.returnTo.phone, rec?.receiverPhone), whCodeMatches: eq(after.returnTo.whCode, rec?.whCode) };
    }
    if (k.money) {
        const fee = observedRefundCents(after);
        row.refund = {
            shown: { value: judged.amount.value, text: yuanText(judged.amount.value), source: judged.amount.source },
            refunded: { before: before.refunded, after: after.refunded },
            refundStatus: { before: before.refundStatus, after: after.refundStatus },
            refundFee: { before: before.refundFee, after: after.refundFee, refundInfoAfter: after.refundInfoFee },
            appliedAmount: { before: before.appliedAmount, after: after.appliedAmount },
            expectedRefundAmount: { before: before.expectedRefundAmount, after: after.expectedRefundAmount },
            feeMatchesShown: fee === undefined ? null : fee === cents(judged.amount.value),
        };
    }
    return row;
}

/** The units of everything this module reports (the command puts them in its result). */
export const AGREE_UNITS = Object.freeze({
    money: '元 — the page prints these amounts as ¥ with two decimals; applied_amount, expected_refund_amount, exchange_transfer_return_price and refund_fee are the detail\'s own numbers (whole numbers come as integers)',
    refundFeeCents: '分 (元 × 100, rounded) — only for comparing the amount the page promised with the refund fee the order shows afterwards',
    time: 'epoch milliseconds (update_at is the order\'s last-change time, sent back as the audit calls\' lock token)',
});

// ── 同意退货 / 同意换货: the seller's return address ──

/** The page's address list request: camelCase (transform false), one page of 200 (the page's size), the order's id. */
export const ADDRESS_PATH = 'edith:/after_sales/seller_address';
export const ADDRESS_PAGE_SIZE = 200;
export const addressQuery = (returnsId) => ({ pageSize: ADDRESS_PAGE_SIZE, pageIndex: 1, returnsId: assertReturnsId(returnsId) });
/** The warehouse code of the platform's own return address: the only one whose address the seller may choose among (the page disables the select for any other: module 41489 `D`). */
export const PLATFORM_PARTNER_CODE = 'CPartner';
/** The typed 留言's box takes 60 characters; the text the page PREFILLS (the record's toUserDescription) is not cut by it and is sent as it is — bounded here, so a text of another kind is not sent to a buyer. */
export const MESSAGE_MAX = 60;
export const MESSAGE_PREFILL_MAX = 200;

const text = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * The address list's answer ({code, success, msg, data: [rows], total}; every key of a row camelCase — read live 2026-10-13, one row) → rows. `data` must be a list. The answer's
 * `total` is NOT a count here (it was 0 beside one row, read live): the page does not use it, it asks for the next page while a page is full — and so does this: one page of 200 is
 * all that is read, and a full page is refused (the list may go on). A row must carry what the page's body is made of; `townName` may be empty (the page sends it as it is). The
 * seller's id on the row (`sellerId`) is never carried.
 */
export function addressesOf(data, name = 'the seller\'s return-address list') {
    if (!Array.isArray(data)) throw changed(`${name} answer has no data list; a missing list is not "no addresses"`);
    if (data.length >= ADDRESS_PAGE_SIZE) throw changed(`${name}: a full page of ${ADDRESS_PAGE_SIZE} rows came back; the list may go on and only one page is read`);
    const seen = new Set();
    return data.map((r, i) => {
        if (r === null || typeof r !== 'object' || Array.isArray(r)) throw changed(`${name}: row ${i + 1} is not an object`);
        if (!Number.isSafeInteger(r.sellerAddressRecordId) || r.sellerAddressRecordId <= 0) throw changed(`${name}: row ${i + 1} has no whole-number sellerAddressRecordId`);
        if (!Number.isSafeInteger(r.version) || r.version < 0) throw changed(`${name}: record ${r.sellerAddressRecordId} has no whole-number version`);
        if (!text(r.code)) throw changed(`${name}: record ${r.sellerAddressRecordId} has no code (the warehouse code the audit call sends as wh_code)`);
        for (const k of ['contactName', 'phone', 'address', 'provinceName', 'cityName', 'countyName', 'fullAddress']) {
            if (!text(r[k])) throw changed(`${name}: record ${r.sellerAddressRecordId} has no ${k}; an address with a missing part is not sent to a buyer`);
        }
        if (typeof r.townName !== 'string') throw changed(`${name}: record ${r.sellerAddressRecordId} has no townName text (it may be empty, it may not be missing)`);
        if (r.toUserDescription !== undefined && r.toUserDescription !== null && typeof r.toUserDescription !== 'string') throw changed(`${name}: record ${r.sellerAddressRecordId}: toUserDescription is not text`);
        if (seen.has(r.sellerAddressRecordId)) throw changed(`${name}: record ${r.sellerAddressRecordId} is listed twice`);
        seen.add(r.sellerAddressRecordId);
        return {
            recordId: r.sellerAddressRecordId, recordVersion: r.version, whCode: r.code,
            receiverName: r.contactName, receiverPhone: r.phone, street: r.address, province: r.provinceName, city: r.cityName, district: r.countyName, town: r.townName, address: r.fullAddress,
            toUserDescription: typeof r.toUserDescription === 'string' ? r.toUserDescription : '',
        };
    });
}

/**
 * The record the page would send (module 41489): the list's FIRST record is selected and its `code` becomes whCode; the select is enabled only when that code is the platform's own
 * partner code. `recordId` asks for another record: refused when the page would not let the seller choose, or when the id is not in the list.
 * → { record } | { conflict }
 */
export function chooseAddress(rows, recordId) {
    if (rows.length === 0) return { conflict: 'the platform lists no return address for this order: the page asks for one (请选择售后地址) and has nothing to offer' };
    const first = rows[0];
    const locked = first.whCode !== PLATFORM_PARTNER_CODE;
    // whCode is the FIRST record's code whichever record is chosen (the page sets it once, when the list loads, and never again)
    if (recordId === undefined || recordId === null) return { record: first, locked };
    const wanted = rows.find((r) => r.recordId === recordId);
    if (wanted === undefined) return { conflict: `address ${recordId} is not among the ${rows.length} return address(es) the platform lists for this order (ids: ${rows.map((r) => r.recordId).join(', ')})` };
    if (locked && wanted !== first) {
        return { conflict: `the platform locks the return address of this order (the first record's warehouse code is not ${PLATFORM_PARTNER_CODE}; the page disables the select): only address ${first.recordId} is sent` };
    }
    return { record: { ...wanted, whCode: first.whCode }, locked };
}

/** The 留言给买家: what is typed takes at most 60 characters; with nothing typed the page prefills the chosen record's toUserDescription and sends it as it is. */
export function messageOf(given, record) {
    if (given === undefined) {
        const m = record.toUserDescription;
        if (m.length > MESSAGE_PREFILL_MAX) {
            throw changed(`the chosen return address's own 留言 (toUserDescription) is ${m.length} characters; it is sent as it is by the page, but a text this long is not one that was seen — give --message`);
        }
        return m;
    }
    const m = String(given);
    if (m.length > MESSAGE_MAX) throw usageError(`--message is ${m.length} characters; the page's box takes at most ${MESSAGE_MAX}`);
    return m;
}

/** A record without its personal parts (what the result may show: ids, the code, which parts are there). */
export const addressSummary = (r) => ({ recordId: r.recordId, recordVersion: r.recordVersion, whCode: r.whCode, parts: ['receiverName', 'receiverPhone', 'street', 'province', 'city', 'district', 'town', 'address'].filter((k) => r[k] !== '') });
