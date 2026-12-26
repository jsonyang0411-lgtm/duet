// 售后 · the order as a DECISION stands on it: what aftersale-agree and aftersale-reject read before they send anything, and how both of them compare what they read with the page's rules.
// Pure — no browser, no network.
//
// The page does not decide which button an order has: the SERVER sends the order's `actions[]` (code, text, blocked, hint, the texts of the confirm step in front of the click) and the page
// draws a button for a code it knows, disabled when `blocked` is true (the round-19 spec of the after-sales writes, §G0; fulfillmentaftersaleark chunk 970.0bbe54c5 module 10825 is the
// code → handler table, module 65109 the status → buttons table). So a write is sent only when the detail carries a code of its family with blocked false. What the page does AFTER the
// click is a function of the order's state (status, type, the status before a platform intervention, bizIdentity, a freight-reimbursement window): this module reads that state strictly —
// a number that is not a number, a time in seconds, a list that is not a list is SCHEMA_MISMATCH, never a guess — and `actionsOf` / `agreementProblems` give the two checks both writes share.
//
// What was read live (2026-10-13, the account's 19 after-sales orders, all finished or cancelled: status 4 ×18, status 5 ×1; types 1 ×13 and 5 ×6) and is relied on:
//   * the detail's after_sale carries status, return_type, update_at (13-digit milliseconds), applied_amount, expected_refund_amount, exchange_transfer_return_price, refund_fee, refunded,
//     refund_status and arbitrate_before_status on all 19; a finished type-1 return shows the seller's address record in return_recipient / return_phone / return_whcode (equal to the
//     record's contactName / phone / code on the one order compared; return_address is not equal to the record's address or fullAddress, so it is not used) — amounts are numbers in 元 (whole numbers come as integers), a completed (4) order is refunded: true with refund_status 2 (18 of 18);
//   * none of the 19 carries `actions` (a finished or cancelled order has none), `biz_identity`, `new_reimbursement_window`, `promise_ship_fee` or `warehouse_inspection_status`: the page reads an
//     absent one as off (`e.bizIdentity && …`, `l.newReimbursementWindow && l.promiseShipFee`), and so does this module — said in the result, because it is the page's reading and not the platform's
//     statement;
//   * extra_info.progress_nodes[] carries `extends_infos` (camelCase keys: autoAuditDeadline, expectedRefundAmount, finalRefundAmount …, never crossBorderExportApplyAmountRemark);
//   * the buttons' own shape (blocked, hint, beforeActionText …) has NOT been seen: no order of the account is in progress. It is the page code's.

import { createHash } from 'node:crypto';
import { XhsError } from '../errors.mjs';
import { AGREEMENT_FIELDS, RETURN_STATUS, RETURN_TYPE, afterSaleAnswer } from './aftersales.mjs';

export { RETURN_STATUS, RETURN_TYPE };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** The page's status constants (module 55476 D1) that the two writes stand on. */
export const STATUS = Object.freeze({ CHECK_PENDING: 1, RETURNED_PENDING: 2, RECEIVED_PENDING: 3, COMPLETED: 4, REFUSED: 9, PLATFORM_INVOLVED: 14, WAITING_RECEIVE_REJECTED: 9001 });
/** returnType (module 55476 Jz): the one the decisions stand on is the exchange (the page's other four are told apart only by name, src/ark/aftersales.mjs RETURN_TYPE). */
export const TYPE = Object.freeze({ EXCHANGE: 2 });

export const statusName = (s) => (Object.hasOwn(RETURN_STATUS, s) ? RETURN_STATUS[s] : `status ${s}`);
export const typeName = (t) => (Object.hasOwn(RETURN_TYPE, t) ? RETURN_TYPE[t] : `type ${t}`);

/** A short digest of a text: what the order shows of the seller's address is kept as one, so the state that is passed around carries none of it (it is compared, never printed). */
export const digestOf = (text) => createHash('sha256').update(String(text), 'utf8').digest('hex').slice(0, 16);

const cut = (text, n) => ([...text].length > n ? `${[...text].slice(0, n).join('')}…` : text);

/** An epoch-millisecond time (13 digits): a number in seconds is a unit error, not a time. null when it is not there. */
export function epochMs(value, name, id) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1e12 || value >= 1e14) {
        throw changed(`after-sales order ${id}: ${name} (${JSON.stringify(value)}) is not epoch milliseconds (13 digits); a time in the wrong unit would be sent to the platform as a lock token`);
    }
    return value;
}

const numberOrNull = (v, name, id) => {
    if (v === undefined || v === null) return null;
    if (!finite(v) || v < 0) throw changed(`after-sales order ${id}: ${name} (${JSON.stringify(v)}) is not a non-negative number (元)`);
    return v;
};

/**
 * The detail's actions → null when the platform sent none (a finished or cancelled order has none: 19 of 19 — not "no button offered" but not stated), else
 * [{code, text, blocked, hint, beforeAction: {title, text, warnInfo}|null, agreementRequired}]. An entry that is not an object, or a list that is not a list, is SCHEMA_MISMATCH.
 */
export function actionsOf(list, id) {
    if (list === undefined) return null;
    if (!Array.isArray(list)) throw changed(`after-sales order ${id}: actions is not a list; a missing list is not "no actions"`);
    return list.map((t, i) => {
        if (!isObject(t)) throw changed(`after-sales order ${id}: action ${i + 1} is not an object`);
        const str = (v) => (typeof v === 'string' && v !== '' ? v : null);
        const title = str(t.before_action_title);
        const text = str(t.before_action_text);
        const warn = str(t.before_action_warn_info);
        return {
            code: str(t.code),
            text: typeof t.text === 'string' ? t.text : null,
            blocked: typeof t.blocked === 'boolean' ? t.blocked : null,
            hint: str(t.hint),
            beforeAction: title || text || warn ? { title, text, warnInfo: warn } : null,
            agreementRequired: t.before_action_agreement !== undefined && t.before_action_agreement !== null,
        };
    });
}

/** The reading of a flag the page tests for truth (`l.newReimbursementWindow && l.promiseShipFee`): absent / null is off; a boolean or a number is read as JS does; any other type is not read. */
function pageFlag(v, name, id) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v;
    if (finite(v)) return v !== 0;
    throw changed(`after-sales order ${id}: ${name} (${typeof v}) is neither a boolean nor a number; the page's test of it (a freight-reimbursement window) is not reproduced for a shape that was not seen`);
}

/**
 * The detail's answer → the order's state, read strictly. `updateAt` is the optimistic-lock token the audit calls carry back (null when the detail has none: only a write that
 * sends it needs it). Everything personal in the answer (the buyer, the return address, the texts) is not carried.
 */
export function readOrderState(data, id) {
    const { afterSale: a, extra: x } = afterSaleAnswer(data, id, 'the after-sales detail');
    if (!Number.isInteger(a.status)) throw changed(`after-sales order ${id}: status is not a whole number; a missing status is not a state`);
    if (!Number.isInteger(a.return_type)) throw changed(`after-sales order ${id}: return_type is not a whole number`);
    if (a.arbitrate_before_status !== undefined && a.arbitrate_before_status !== null && !Number.isInteger(a.arbitrate_before_status)) {
        throw changed(`after-sales order ${id}: arbitrate_before_status is not a whole number`);
    }
    const biz = a.biz_identity;
    if (biz !== undefined && biz !== null && typeof biz !== 'string') throw changed(`after-sales order ${id}: biz_identity is not text`);
    if (a.refunded !== undefined && a.refunded !== null && typeof a.refunded !== 'boolean') throw changed(`after-sales order ${id}: refunded is not a boolean`);
    if (a.refund_status !== undefined && a.refund_status !== null && !Number.isInteger(a.refund_status)) throw changed(`after-sales order ${id}: refund_status is not a whole number`);
    if (x.refund_info !== undefined && x.refund_info !== null && !isObject(x.refund_info)) throw changed(`after-sales order ${id}: extra_info.refund_info is not an object`);
    if (x.audit_infos !== undefined && x.audit_infos !== null && !isObject(x.audit_infos)) throw changed(`after-sales order ${id}: extra_info.audit_infos is not an object`);
    if (x.progress_nodes !== undefined && x.progress_nodes !== null && !Array.isArray(x.progress_nodes)) throw changed(`after-sales order ${id}: extra_info.progress_nodes is not a list`);
    // the page reads the cross-border remark off the CURRENT progress node's extends_infos (module 91253 nodeData); the keys there are camelCase on the wire
    const node = Array.isArray(x.progress_nodes) ? x.progress_nodes.find((n) => isObject(n) && n.is_current_node === true) : undefined;
    const ext = isObject(node?.extends_infos) ? node.extends_infos : {};
    const remark = ext.crossBorderExportApplyAmountRemark ?? ext.cross_border_export_apply_amount_remark;
    if (remark !== undefined && remark !== null && typeof remark !== 'string') throw changed(`after-sales order ${id}: the current progress node's crossBorderExportApplyAmountRemark is not text`);
    for (const k of ['return_recipient', 'return_phone', 'return_whcode']) {
        if (a[k] !== undefined && a[k] !== null && typeof a[k] !== 'string') throw changed(`after-sales order ${id}: ${k} is not text`);
    }
    const audit = isObject(x.audit_infos) ? x.audit_infos : {};
    const refundInfo = isObject(x.refund_info) ? x.refund_info : {};
    return {
        returnsId: a.returns_id,
        status: a.status,
        returnType: a.return_type,
        updateAt: epochMs(a.update_at, 'update_at', id),
        arbitrateBeforeStatus: Number.isInteger(a.arbitrate_before_status) ? a.arbitrate_before_status : null,
        bizIdentity: typeof biz === 'string' && biz !== '' ? biz : null,
        reimbursement: { window: pageFlag(a.new_reimbursement_window, 'new_reimbursement_window', id), promise: pageFlag(a.promise_ship_fee, 'promise_ship_fee', id) },
        crossBorderRemark: typeof remark === 'string' && remark !== '' ? remark : null,
        refunded: typeof a.refunded === 'boolean' ? a.refunded : null,
        refundStatus: Number.isInteger(a.refund_status) ? a.refund_status : null,
        refundFee: numberOrNull(a.refund_fee, 'refund_fee', id),
        refundInfoFee: numberOrNull(refundInfo.refund_fee, 'extra_info.refund_info.refund_fee', id),
        appliedAmount: numberOrNull(a.applied_amount, 'applied_amount', id),
        expectedRefundAmount: numberOrNull(a.expected_refund_amount, 'expected_refund_amount', id),
        exchangeTransferReturnPrice: numberOrNull(a.exchange_transfer_return_price, 'exchange_transfer_return_price', id),
        actions: actionsOf(a.actions, id),
        // where the buyer is told to send the goods (the seller's own address record, as the order keeps it), as digests: compared with the chosen record after an agreement, never printed
        returnTo: {
            recipient: typeof a.return_recipient === 'string' && a.return_recipient !== '' ? digestOf(a.return_recipient) : null,
            phone: typeof a.return_phone === 'string' && a.return_phone !== '' ? digestOf(a.return_phone) : null,
            whCode: typeof a.return_whcode === 'string' && a.return_whcode !== '' ? digestOf(a.return_whcode) : null,
        },
        audit: {
            result: Number.isInteger(audit.audit_result) ? audit.audit_result : null,
            reason: Number.isInteger(audit.audit_reason) ? audit.audit_reason : null,
            description: typeof audit.audit_description === 'string' ? audit.audit_description : null,
        },
    };
}

/** The list row against the detail on the fields both are trusted for (src/ark/aftersales.mjs AGREEMENT_FIELDS): the names that differ, [] when they agree. */
export function agreementProblems(row, afterSale) {
    return AGREEMENT_FIELDS.filter((k) => JSON.stringify(row[k]) !== JSON.stringify(afterSale[k]));
}

/** The reading of a freight-reimbursement window (§G9): the page diverts the refund / receipt into it when both flags are on. → { open, note }. */
export function reimbursementOf(state) {
    const { window: w, promise: p } = state.reimbursement;
    if (w === true && p === null) {
        throw changed(`after-sales order ${state.returnsId}: new_reimbursement_window is on and promise_ship_fee is not stated; whether the page would divert this to the freight-reimbursement flow is not known`);
    }
    return { open: w === true && p === true };
}

/** The page's amount of a refund (module 74240 openRefundModal): exchange → exchangeTransferReturnPrice; a cross-border remark → appliedAmount; else expectedRefundAmount || appliedAmount. 元. */
export function shownRefundAmount(state) {
    const id = state.returnsId;
    let value;
    let source;
    if (state.returnType === TYPE.EXCHANGE) {
        value = state.exchangeTransferReturnPrice;
        source = 'exchange_transfer_return_price';
    } else if (state.crossBorderRemark !== null) {
        value = state.appliedAmount;
        source = 'applied_amount (the current progress node carries a cross-border remark)';
    } else {
        value = state.expectedRefundAmount || state.appliedAmount;
        source = state.expectedRefundAmount ? 'expected_refund_amount' : 'applied_amount (expected_refund_amount is 0 or not stated: the page falls back to it)';
    }
    if (!finite(value)) {
        throw changed(`after-sales order ${id}: the refund amount the page would show (${source.split(' ')[0]}) is not stated; a refund is not sent without its amount`);
    }
    return { value, source };
}

/** Whole 分 of a 元 amount, for comparing two 元 numbers that came from different fields (12.34 and 12.340000000000002 are the same amount). */
export const cents = (yuan) => Math.round(yuan * 100);
export const yuanText = (yuan) => Number(yuan).toFixed(2);

/**
 * A button's flag the decision stands on: the matched actions must each carry a boolean `blocked` (the page's own fallback for a missing one is "not disabled", which is a display
 * default, not the platform's statement) → SCHEMA_MISMATCH otherwise.
 */
export function assertBlockedFlags(named, id) {
    for (const a of named) {
        if (a.blocked === null) throw changed(`after-sales order ${id}: the action ${a.code} has no boolean blocked flag; whether the platform enables it is not known`);
    }
}

/** Short description of an action for a message: `CODE (enabled)` / `CODE (blocked: hint)`. */
export function describeAction(a) {
    const flag = a.blocked === true ? 'blocked' : a.blocked === false ? 'enabled' : 'no blocked flag';
    return `${a.code} (${flag}${a.blocked === true && a.hint ? `: ${cut(a.hint, 80)}` : ''})`;
}

export const noButtonsConflict = (state, label) => `the platform sent no action buttons for this order (${statusName(state.status)}, status ${state.status}; a finished or cancelled order has none): the 「${label}」 button is not offered`;

/** The words of an action's confirm step for the row: the platform's own text of what the click does (never the buyer's). */
export function confirmOf(action) {
    if (action === undefined || action === null) return null;
    const b = action.beforeAction;
    return { code: action.code, text: action.text, title: b?.title ? cut(b.title, 80) : null, message: b?.text ? cut(b.text, 300) : null, warning: b?.warnInfo ? cut(b.warnInfo, 300) : null, agreementRequired: action.agreementRequired };
}

/** The platform's "no" inside an ok answer, in the form the page reads (`success === false` and the words of the data it gets back): its words, or null. */
export function refusalOf(data) {
    if (!isObject(data)) return null;
    if (isObject(data.reject_dialog)) {
        const d = data.reject_dialog;
        const bits = [typeof d.title === 'string' ? d.title : null, typeof d.content === 'string' ? d.content : null].filter(Boolean);
        return `the platform asks for a second confirmation (reject_dialog${bits.length ? `: ${cut(bits.join(' — '), 300)}` : ''}); this tool never presses 继续`;
    }
    if (data.success !== false) return null;
    const words = [data.message, data.msg].find((w) => typeof w === 'string' && w !== '');
    return words === undefined ? '(no message)' : words;
}
