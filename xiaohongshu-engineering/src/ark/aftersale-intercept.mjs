// 售后 · 快递拦截 (the 售后详情页's 「快递拦截」 button of a shipped refund-only order): the request, the page's rule for when the button is there, and what the order must look like
// afterwards. Pure — no browser, no network.
//
// The page (fulfillmentaftersaleark, chunk 194.f4d95bc7 module 39320 @148302; the button's handler is chunk 43.7955b3da @194149, the code → handler table is chunk 970.0bbe54c5
// module 10825) does this when the seller clicks 「快递拦截」 (REFUND_ONLY_LOGISTIC_INTERCEPT, or _COMPLETED on a finished refund-only order):
//
//   1. POST after-sales/logistic_intercept/validate {returnsId, requestHeader: {}}   (showError false)   → data {title, type, text, button_info: [{code, text}]}
//      a dialog description. With a title the page shows the dialog; without one it only refreshes and sends nothing more. A refused validation is an error answer whose `data.data`
//      carries the same description;
//   2. the dialog's buttons are [cancel, confirm] (the confirm button is the LAST): INTERCEPT and CONFIRM send
//      POST after-sales/logistic_intercept/create {returnsId, requestHeader: {}}  and then refresh; SUBSCRIBE_SERVICE and CONFIG_INTERCEPT_EXPRESS open /app-order/express/intercept
//      (open or configure the service); CREATE_LOGISTIC_INTERCEPT_ASSISTANT opens the after-sales assistant; CANCEL and GET_IT close it.
//
// THIS TOOL SENDS STEP 2 ONLY, and only on the seller's explicit --intercept. Step 1 is not asked: its server semantics were never seen (no order of the account is a shipped
// refund-only order in progress, so it was never asked live), the page code only shows that it answers a dialog description before the confirm button sends the create, and the
// read guard does not register it — test/aftersale-negotiation.test.mjs holds it to "not a read" (the earlier audit's decision; "an endpoint whose purpose cannot be confirmed is not
// called"). What stands in for its dialog is the SERVER's own statement that the interception is offered — the detail's `actions[]` carries 「快递拦截」 enabled — plus the old
// detail page's own conditions for the button (the parcel is recorded in transit, refund_only_delivery_status 1; the list row does not hide the interception tool), plus the
// seller's --intercept. The platform answers a create it cannot do with its words (FAILED), and its prompts are never answered.
//
// The interception is real: the platform asks the carrier to stop or return the parcel. The page's guide says the carrier's fee is settled OFFLINE with the carrier
// (「需要线下与快递商进行费用结算哦」, chunk 194.f4d95bc7 @1139). Nothing here can undo it.

import { confirmOf } from './aftersale-action-state.mjs';
import { ARBITRATION_PATHS, INTERCEPT_REFUSAL, interceptLogOf, interceptLogQuery, noInterceptLog } from './aftersale-arbitration.mjs';
import { PATHS, chooseButton, codesOf, movedUnasked, statusPair } from './aftersale-logistics-write.mjs';
import { XhsError } from '../errors.mjs';

export { ARBITRATION_PATHS, INTERCEPT_REFUSAL, interceptLogOf, interceptLogQuery, noInterceptLog, PATHS };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });

export const INTERCEPT_WRITE = 'aftersale.intercept.create';
export const INTERCEPT_BUTTON_CODES = Object.freeze(['REFUND_ONLY_LOGISTIC_INTERCEPT', 'REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED']);
/** The old detail's own reading of "the parcel is in transit" (`1 === refundOnlyDeliveryStatus`, chunk 194.f4d95bc7 @161800: a condition of its 快递拦截 button, both variants). */
export const IN_TRANSIT = 1;

/** The body of the create, as the page builds it (the object it sends is {returnsId, requestHeader: {}}; wire snake_case). */
export const interceptBody = (returnsId) => ({ returns_id: returnsId, request_header: {} });

/**
 * Whether the page would offer 「快递拦截」 for this order. One of
 *   { atDesired }       the detail already shows an interception order: a second one is not made;
 *   { conflict }        the platform offers no such button (or it is blocked), or the old page's own conditions for it do not hold: nothing is sent;
 *   { action, … }       the button is there and enabled.
 * Throws SCHEMA_MISMATCH when the order's own state does not say whether the parcel is in transit — the validation that would have said is not asked, so what the page's rule needs
 * must be there.
 */
export function judgeIntercept({ state }) {
    if (state.interceptOrderPresent === true) return { atDesired: true };
    const picked = chooseButton({ state, codes: INTERCEPT_BUTTON_CODES, label: '快递拦截' });
    if (picked.conflict !== undefined) return picked;
    if (state.list.hideLogisticsIntercept === true) {
        return { conflict: 'the list row hides the interception tool for this order (hide_logistics_intercept): the page does not show 「快递拦截」 in the list for it' };
    }
    if (state.refundOnlyDeliveryStatus === null) {
        throw changed(`after-sales order ${state.returnsId}: the detail does not state refund_only_delivery_status; whether the parcel is in transit is not known, and the validation that would say is not asked by this tool`);
    }
    if (state.refundOnlyDeliveryStatus !== IN_TRANSIT) {
        return { conflict: `the order's refund_only_delivery_status is ${state.refundOnlyDeliveryStatus}, not ${IN_TRANSIT} (in transit): the old detail page shows 「快递拦截」 only for a parcel in transit` };
    }
    return { action: picked.action, confirm: confirmOf(picked.action), alternatives: picked.alternatives };
}

// ── after the send ──

/** What a read-back must show: the interception is recorded (an interception order on the detail, or entries in the interception log). */
export const requestedAfter = (returnsId) => ({ returnsId, interceptionRecorded: true });

/** `log` is { logged, entries } of the log read (or null when it was not read); the detail's presence flag is the other source. */
export function observedAfter(state, log) {
    const observed = { returnsId: state.returnsId };
    const fromLog = log !== null && log.logged === true && log.entries > 0;
    observed.interceptionRecorded = state.interceptOrderPresent === true || fromLog;
    return observed;
}

/** What moved that nobody asked to move: the order's amount and type; and a refund (an interception is not one — a platform that refunds on it says so here). */
export const sideEffectsOf = (before, after) => movedUnasked(before, after, { refund: true });

export function describeIntercept({ before, after, judged, log }) {
    return {
        status: statusPair(before, after),
        actions: { before: codesOf(before), after: codesOf(after) },
        button: { code: judged.action.code, text: judged.action.text, confirm: judged.confirm },
        interceptOrderPresent: { before: before.interceptOrderPresent, after: after.interceptOrderPresent },
        refundOnlyDeliveryStatus: { before: before.refundOnlyDeliveryStatus, after: after.refundOnlyDeliveryStatus },
        log: log === null ? null : { logged: log.logged, entries: log.entries ?? 0 },
        refunded: { before: before.refunded, after: after.refunded },
    };
}

export const INTERCEPT_UNITS = Object.freeze({
    money: 'none is sent; the page says the carrier\'s fee is settled offline with the carrier (需要线下与快递商进行费用结算)',
    evidence: 'the detail\'s rems_logistic_intercept_order and refund_only_delivery_status, the list row\'s hide_logistics_intercept and the interception log are the page code\'s names: no order of the account is a shipped refund-only order in progress',
    validation: 'the page\'s first step (POST logistic_intercept/validate: the dialog with the fee text and the confirm button) is NOT asked by this tool: its server semantics were never seen and it is not a registered read',
});
