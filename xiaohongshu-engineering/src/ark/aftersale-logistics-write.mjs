// 售后 · what the logistics-type and automatic after-sales writes (aftersale-exchange, aftersale-auto, aftersale-intercept) have in common: which order they are about, what the
// order's detail and its list row say, which button the SERVER offers for it, the carrier lists the page's express dialogs draw their select from, and what a result may show of a
// waybill number or of the buyer's account id. Pure — no browser, no network.
//
// Page code (fulfillmentaftersaleark; offsets are into the snapshot in ~/Desktop/xiaohongshu-engineering-evidence/bundles/fulfillmentaftersaleark/all):
//   * the buttons are the server's: the detail's `actions[]` (code, text, blocked, hint, the texts of the confirm step) and the page draws the button for a code it knows (the code →
//     handler table is chunk 970.0bbe54c5 module 10825 @344644; handleServiceAction in chunk 43.7955b3da @152236 shows the platform's own confirm text first when the action has
//     one and calls the handler only on its CONFIRM). Each handler below is a method of the detail page's modal class (chunk 43.7955b3da module 74240 @185752–196400);
//   * the express dialog is module 33659 of chunk 194.f4d95bc7 (@20280): the carrier select is `POST package/logistics/companies {packageId, packageIdList: [packageId]}` when it is
//     given a packageId, and `GET after-sales/returns/companies/v1` plus its own 「其他快递」 (code `other`) when it is not; the payload it hands its postFn is
//     {returnsId, expressCompanyCode, expressCompany (the selected option's NAME), expressNo} — and {confirmDelivery: true, ignoreWarning: true} added only after the platform
//     answered 402 or 12 and the seller pressed 继续发货;
//   * what the page's table (module 10825 comments, the old `btnAuth` of chunk 194.f4d95bc7 @161800) says about the order each button is drawn for is in BUTTONS.
//
// What was read live (2026-10-13, the account's 19 after-sales orders, all finished or cancelled: status 4 ×17, status 5 ×1; types 1 ×13 and 5 ×6): the list row carries
// sign_auto_receive_type (0 on all 19), need_receive_and_ship, auto_refund_available, return_express_company / _code / _no, user_id (a 24-hex text), package_id (19 letters and
// digits) and no agree_auto_reject_audit; the detail's after_sale carries user_id, package_id, return_express_*, need_receive_and_ship, exchange_package_status and the exchange
// times — and none of exchange_package_id / exchange_express_no / exchange_express_company* (no exchange on the account), no sign_auto_receive_type, no agree_auto_reject_audit, no
// rems_logistic_intercept_order; no order has `actions`. So the exchange and interception fields are the page code's names, and a field the page names but the platform has not been
// seen to send is read as "not stated", never as a value.

import { XhsError } from '../errors.mjs';
import { assertAfterSaleRows } from './aftersales.mjs';
import {
    agreementProblems, assertBlockedFlags, cents, describeAction, digestOf, noButtonsConflict, readOrderState, statusName, typeName,
} from './aftersale-action-state.mjs';
import { REFUND_FAMILY_CODES, RETURN_MODAL_CODES } from './aftersale-agree.mjs';
import { REJECT_CODES, dialogOf } from './aftersale-reject.mjs';
import { DELAY_KINDS } from './aftersale-delay-write.mjs';
import { NEGOTIATION_PATHS } from './aftersale-negotiation.mjs';
import { expressNoTail, numberDigest, shellWord, unknownCompany } from './express-write.mjs';

export { agreementProblems, cents, digestOf, expressNoTail, numberDigest, shellWord, statusName, typeName };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cut = (t, n) => ([...t].length > n ? `${[...t].slice(0, n).join('')}…` : t);

/** The after-sales status codes the writes of this package stand on (the page's enum: chunk 194.f4d95bc7 @132241). */
export const ST = Object.freeze({ CHECK_PENDING: 1, RETURNED_PENDING: 2, RECEIVED_PENDING: 3, COMPLETED: 4, REFUSED: 9, WAITING_MERCHANT_EXPRESS: 12, WAITING_USER_RECEIVE: 13, PLATFORM_INVOLVED: 14, WAITING_RECEIVE_REJECTED: 9001 });
/** returnType (the page's Jz): 1 退货退款, 2 换货, 3 退款（已发货，未收到货）, 4 退款（已发货仅退款）, 5 未发货仅退款. */
export const RT = Object.freeze({ RETURN: 1, EXCHANGE: 2, REFUND_UNRECEIVED: 3, REFUND: 4, UNDELIVERED: 5 });

export const PATHS = Object.freeze({
    receipt: (id) => `edith:/after-sales/returns/${id}/reception_v2`,
    receiveAndShip: 'edith:/after-sales/receive_and_ship',
    ship: 'edith:/after-sales/exchange/express',
    expressEdit: 'edith:/save_multi_express_v2',
    fillExpress: (id) => `edith:/after-sales/returns/${id}/express`,
    signReceive: 'edith:/after-sales/sign_auto_receive',
    directRefund: 'edith:/after-sales/return/direct_refund',
    refundAfterBack: 'edith:/after-sales/agree_auto_refund_after_logistics_back',
    backRefund: 'edith:/after-sales/logistic_back_refund',
    autoReject: 'edith:/after-sales/agree_auto_reject_audit',
    interceptCreate: 'edith:/after-sales/logistic_intercept/create',
    packageCompanies: 'edith:/package/logistics/companies',
    returnCompanies: NEGOTIATION_PATHS.companies,
});

/**
 * What the page's table says about the order each button is drawn for: the returnType(s) and status(es). From module 10825's comments (换货-待商家收货, 退货退款, 已发货仅退款-待商家审核 …)
 * and the old detail's `btnAuth` (chunk 194.f4d95bc7 @161800: comfirmReceive / needReciveAndShip at 待商家收货 or — for a receipt the seller refused (arbitrateBeforeStatus 9001) —
 * 平台介入中; delivery at 待商家发货 (12); express at 待用户寄回 (2) for a return or an exchange; editExchangeExpress at 待用户收货 (13); signedAutoReceive at 待商家收货 for a return;
 * expressIntercept at 待商家审核 for a shipped refund-only order). A button offered for an order outside its row is not judged: SCHEMA_MISMATCH (the table was read from the code,
 * not seen on a live order — the account has none in progress).
 */
export const BUTTONS = Object.freeze({
    EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT: { types: [RT.EXCHANGE], statuses: [ST.RECEIVED_PENDING] },
    EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE: { types: [RT.EXCHANGE], statuses: [ST.PLATFORM_INVOLVED] },
    EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP: { types: [RT.EXCHANGE], statuses: [ST.RECEIVED_PENDING] },
    EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIPT_AND_SHIP: { types: [RT.EXCHANGE], statuses: [ST.PLATFORM_INVOLVED] },
    EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP: { types: [RT.EXCHANGE], statuses: [ST.WAITING_MERCHANT_EXPRESS] },
    EXCHANGE_WAIT_USER_RECEIVE_MODIFY_EXPRESS_NO: { types: [RT.EXCHANGE], statuses: [ST.WAITING_USER_RECEIVE] },
    RETURN_WAIT_EXPRESS_FILL_EXPRESS_NO: { types: [RT.RETURN], statuses: [ST.RETURNED_PENDING] },
    EXCHANGE_WAIT_EXPRESS_FILL_EXPRESS_NO: { types: [RT.EXCHANGE], statuses: [ST.RETURNED_PENDING] },
    RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE: { types: [RT.RETURN], statuses: [ST.RECEIVED_PENDING] },
    RETURN_WAIT_AUDIT_REFUND: { types: [RT.RETURN], statuses: [ST.CHECK_PENDING] },
    RETURN_WAIT_EXPRESS_REFUND: { types: [RT.RETURN], statuses: [ST.RETURNED_PENDING] },
    RETURN_PLATFORM_INVOLVED_DIRECT_REFUND: { types: [RT.RETURN], statuses: [ST.PLATFORM_INVOLVED] },
    RETURN_MERCHANT_RECEIVE_REJECTED_REFUND: { types: [RT.RETURN], statuses: [ST.WAITING_RECEIVE_REJECTED] },
    REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION: { types: [RT.REFUND_UNRECEIVED, RT.REFUND], statuses: [ST.CHECK_PENDING] },
    REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION: { types: [RT.REFUND_UNRECEIVED, RT.REFUND], statuses: [ST.CHECK_PENDING] },
    REFUND_ONLY_LOGISTIC_INTERCEPT: { types: [RT.REFUND_UNRECEIVED, RT.REFUND], statuses: [ST.CHECK_PENDING] },
    REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED: { types: [RT.REFUND_UNRECEIVED, RT.REFUND], statuses: [ST.COMPLETED] },
});

/** Which command of this tool does what a button leads to (a refusal says where to go instead of leaving the operator to guess). */
export const CODE_HOME = Object.freeze({
    EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT: 'xhs aftersale-exchange --kind receive',
    EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE: 'xhs aftersale-exchange --kind receive',
    EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP: 'xhs aftersale-exchange --kind receive-and-ship',
    EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIPT_AND_SHIP: 'xhs aftersale-exchange --kind receive-and-ship',
    EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP: 'xhs aftersale-exchange --kind ship',
    EXCHANGE_WAIT_USER_RECEIVE_MODIFY_EXPRESS_NO: 'xhs aftersale-exchange --kind express-edit',
    RETURN_WAIT_EXPRESS_FILL_EXPRESS_NO: 'xhs aftersale-exchange --kind fill-express',
    EXCHANGE_WAIT_EXPRESS_FILL_EXPRESS_NO: 'xhs aftersale-exchange --kind fill-express',
    RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE: 'xhs aftersale-auto --kind sign-receive',
    RETURN_WAIT_AUDIT_REFUND: 'xhs aftersale-auto --kind refund-direct',
    RETURN_WAIT_EXPRESS_REFUND: 'xhs aftersale-auto --kind refund-direct',
    RETURN_PLATFORM_INVOLVED_DIRECT_REFUND: 'xhs aftersale-auto --kind refund-direct',
    RETURN_MERCHANT_RECEIVE_REJECTED_REFUND: 'xhs aftersale-auto --kind refund-direct',
    REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION: 'xhs aftersale-auto --kind refund-after-back',
    REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION: 'xhs aftersale-auto --kind back-refund',
    REFUND_ONLY_LOGISTIC_INTERCEPT: 'xhs aftersale-intercept',
    REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED: 'xhs aftersale-intercept',
    ...Object.fromEntries(REFUND_FAMILY_CODES.map((c) => [c, 'xhs aftersale-agree --kind refund | exchange-refund | receive-refund'])),
    ...Object.fromEntries(RETURN_MODAL_CODES.map((c) => [c, 'xhs aftersale-agree --kind return'])),
    ...Object.fromEntries(Object.keys(REJECT_CODES).map((c) => [c, 'xhs aftersale-reject'])),
    ...Object.fromEntries(Object.values(DELAY_KINDS).flatMap((k) => k.actionCodes).map((c) => [c, 'xhs aftersale-delay'])),
});

// ── the order: the list row and the detail ──

/** The list answer → { row } of this return, or { conflict } when the list has none (the detail of an unknown id is a server error, so it is not asked). */
export function lookupOrder(listData, id) {
    if (!isObject(listData) || !Array.isArray(listData.after_sales)) throw changed('the after-sales list answer has no after_sales list; a missing list is not "no returns"');
    const row = assertAfterSaleRows(listData.after_sales).find((r) => r.returns_id === id);
    return row === undefined ? { conflict: `the after-sales list has no order ${id} ("xhs aftersales" lists them); nothing else was asked` } : { row };
}

const flagOf = (v, name, id) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v;
    if (v === 0 || v === 1) return v === 1;
    throw changed(`after-sales order ${id}: ${name} (${typeof v}) is neither a boolean nor 0 / 1; the page tests it for truth, and a shape that was not seen is not read`);
};

/** The flags only the LIST row carries (the detail has none of them): the page's own readings (903.a08f89b7 @52848, @109285, @66786). null is "not stated" — never off. */
export function listFlagsOf(row) {
    const id = row.returns_id;
    const t = row.sign_auto_receive_type;
    if (t !== undefined && t !== null && !Number.isInteger(t)) throw changed(`after-sales order ${id}: the list row's sign_auto_receive_type is not a whole number`);
    return {
        signAutoReceiveType: Number.isInteger(t) ? t : null,
        // the page's button 物流签收自动退 is blocked once the type is 1 or 2 (903.a08f89b7 @52848): that is what "already set" is
        signAutoReceiveSet: Number.isInteger(t) ? [1, 2].includes(t) : null,
        agreeAutoRejectAudit: flagOf(row.agree_auto_reject_audit, 'the list row\'s agree_auto_reject_audit', id),
        // the list page hides its 快递拦截 entry for a row that says so (903.a08f89b7 @66786: `!rowData.hideLogisticsIntercept`)
        hideLogisticsIntercept: flagOf(row.hide_logistics_intercept, 'the list row\'s hide_logistics_intercept', id),
    };
}

/** The list flags of a state read without its list row (a read-back that does not need them): nothing is stated. */
export const NO_LIST_FLAGS = Object.freeze({ signAutoReceiveType: null, signAutoReceiveSet: null, agreeAutoRejectAudit: null, hideLogisticsIntercept: null });

const textField = (a, key, id) => {
    const v = a[key];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') throw changed(`after-sales order ${id}: ${key} is not text`);
    return v;
};

/** The page's reading of an interception order on the detail (`!afterSaleInfo.remsLogisticInterceptOrder`, chunk 194.f4d95bc7 @161800): a value that is truthy. */
function interceptOrderPresent(v, id) {
    if (v === undefined || v === null || v === false || v === '' || v === 0) return false;
    if (isObject(v)) return Object.keys(v).length > 0;
    if (typeof v === 'string' || typeof v === 'number' || v === true) return true;
    throw changed(`after-sales order ${id}: rems_logistic_intercept_order is neither an object nor a plain value; a shape that was not seen is not read`);
}

/**
 * The detail's answer → the order's state: everything readOrderState reads (status, type, update time, the buttons, the refund facts …) and what these writes add — the order's
 * package id (the carrier select's key), the buyer's account id (only for the direct refund's body: it is never carried into a result), the exchange shipment's package id /
 * waybill / carrier, the return's waybill / carrier, the interception order's presence, and the list row's two flags. A field that is there must be text; one that is not there is
 * null (not stated).
 */
export function readLogisticsState(detail, id, row = null) {
    const base = readOrderState(detail, id);
    const a = detail.after_sale;
    const rems = interceptOrderPresent(a.rems_logistic_intercept_order, id);
    const delivery = a.refund_only_delivery_status;
    if (delivery !== undefined && delivery !== null && !Number.isInteger(delivery)) throw changed(`after-sales order ${id}: refund_only_delivery_status is not a whole number`);
    const need = a.need_receive_and_ship;
    if (need !== undefined && need !== null && typeof need !== 'boolean') throw changed(`after-sales order ${id}: need_receive_and_ship is not a boolean`);
    return {
        ...base,
        packageId: textField(a, 'package_id', id),
        userId: textField(a, 'user_id', id),
        exchange: {
            packageId: textField(a, 'exchange_package_id', id),
            expressNo: textField(a, 'exchange_express_no', id),
            company: textField(a, 'exchange_express_company', id),
            companyCode: textField(a, 'exchange_express_company_code', id),
            companyName: textField(a, 'exchange_express_company_name', id),
        },
        returnExpress: {
            no: textField(a, 'return_express_no', id),
            company: textField(a, 'return_express_company', id),
            companyCode: textField(a, 'return_express_company_code', id),
        },
        interceptOrderPresent: rems,
        refundOnlyDeliveryStatus: Number.isInteger(delivery) ? delivery : null,
        needReceiveAndShip: typeof need === 'boolean' ? need : null,
        list: row === null || row === undefined ? NO_LIST_FLAGS : listFlagsOf(row),
    };
}

/** What the detail and the list row both say about the order must agree before anything is judged on either. → a problem text or null. */
export const rowProblem = (row, afterSale) => {
    const differing = agreementProblems(row, afterSale);
    return differing.length ? `the list row and the detail disagree on ${differing.join(', ')}: the order changed between the two reads — read again` : null;
};

// ── the button the server offers ──

/**
 * Which of `codes` the platform offers this order, enabled. One of
 *   { conflict }    no buttons at all (a finished or cancelled order has none), none of these, or all of them blocked — the platform's own words are in it;
 *   { enabled }     the enabled ones (SCHEMA_MISMATCH when one has no boolean `blocked`: the page's own "not disabled" fallback is a display default, not the platform's statement).
 */
export function offered(state, codes, label) {
    if (state.actions === null) return { conflict: noButtonsConflict(state, label) };
    const named = state.actions.filter((a) => a.code !== null && codes.includes(a.code));
    if (named.length === 0) {
        const others = state.actions.filter((a) => a.code !== null && Object.hasOwn(CODE_HOME, a.code));
        const seen = others.length ? `; it does carry ${others.map((a) => `${describeAction(a)} → ${CODE_HOME[a.code]}`).join('; ')}` : '';
        return { conflict: `the platform does not offer 「${label}」 (${codes.join(' / ')}) for this order${seen}` };
    }
    assertBlockedFlags(named, state.returnsId);
    const enabled = named.filter((a) => a.blocked === false);
    if (enabled.length === 0) {
        const a = named[0];
        return { conflict: `the platform shows 「${a.text ?? label}」 (${a.code}) disabled (blocked)${a.hint ? `: ${cut(a.hint, 160)}` : ''}` };
    }
    return { enabled };
}

/**
 * The enabled button that is drawn for this order's type and status (BUTTONS). A button offered for an order outside its row is SCHEMA_MISMATCH (not judged): `extra` is a sentence
 * for the one case that needs it (a receipt that would be a refund).
 * → { conflict } | { action, alternatives }
 */
export function chooseButton({ state, codes, label, extra = '' }) {
    const o = offered(state, codes, label);
    if (o.conflict !== undefined) return o;
    const fits = o.enabled.filter((a) => BUTTONS[a.code].types.includes(state.returnType) && BUTTONS[a.code].statuses.includes(state.status));
    if (fits.length === 0) {
        const a = o.enabled[0];
        const row = BUTTONS[a.code];
        throw changed(`after-sales order ${state.returnsId}: the platform offers 「${label}」 (${a.code}) for ${typeName(state.returnType)} in ${statusName(state.status)} (status ${state.status}), `
            + `which is not where the page's table has it (${row.types.map(typeName).join(' / ')}, status ${row.statuses.join(' / ')}); nothing is judged${extra ? `. ${extra}` : ''}`);
    }
    return { action: fits[0], alternatives: fits.slice(1).map((a) => a.code) };
}

/** The freight-reimbursement window the page diverts a receipt or a shipment into (§G9, `openRefundWithFreightModal`): not built → a conflict text, or null. */
export function reimbursementConflict(state, label) {
    const { window: w, promise: p } = state.reimbursement;
    if (w === true && p === null) {
        throw changed(`after-sales order ${state.returnsId}: new_reimbursement_window is on and promise_ship_fee is not stated; whether the page would divert 「${label}」 to the freight-reimbursement flow is not known`);
    }
    return w === true && p === true
        ? `the order has a freight-reimbursement window open (new_reimbursement_window and promise_ship_fee): the page diverts 「${label}」 to the reimbursement flow (promiss/express/*), which this tool does not build — handle the reimbursement first`
        : null;
}

// ── carriers ──

/** `POST package/logistics/companies` as the express dialog sends it when it has a packageId: {packageId, packageIdList: [packageId]} (wire snake_case). */
export const companiesBody = (packageId) => ({ package_id: packageId, package_id_list: [packageId] });

/** The page appends this entry to the account's return-carrier list (194.f4d95bc7 @22725); its name is the default of `expressCompanyName`. */
export const OTHER_CARRIER = Object.freeze({ code: 'other', name: '其他快递' });

/**
 * The carrier the seller names, as the select would offer it: in the platform's list (codes are case-sensitive), or — for the dialog without a packageId — the page's own
 * 「其他快递」. The name is what the page sends as `expressCompany` / `expressCompanyName`.
 * → { carrier: {code, name} } | { conflict }
 */
export function pickCarrier(list, code, { allowOther = false } = {}) {
    const hit = list.find((c) => c.code === code);
    if (hit) return { carrier: { code: hit.code, name: hit.name } };
    if (allowOther && code === OTHER_CARRIER.code) return { carrier: { ...OTHER_CARRIER } };
    const why = unknownCompany(list, code);
    return { conflict: `${why ?? `the carrier code "${code}" is not in the platform's list`}${allowOther ? ' (and it is not `other`, the page\'s 其他快递)' : ''}` };
}

// ── what a result may show ──

const WITHHELD_ID = '(withheld: the buyer\'s account id)';

/** The request as a result shows it: every waybill number by its last four characters (--raw leaves them), and the buyer's account id always withheld. Returns a copy. */
export function shownRequest(request, { raw = false } = {}) {
    if (!request?.body || !isObject(request.body)) return request;
    const walk = (v) => {
        if (Array.isArray(v)) return v.map(walk);
        if (!isObject(v)) return v;
        const out = {};
        for (const [k, x] of Object.entries(v)) {
            if (k === 'user_id' && typeof x === 'string') out[k] = WITHHELD_ID;
            else if (k === 'express_no' && typeof x === 'string' && !raw) out[k] = expressNoTail(x);
            else out[k] = walk(x);
        }
        return out;
    };
    return { ...request, body: walk(request.body) };
}

/** The codes of an order's buttons, for a row (null when the platform sent none). */
export const codesOf = (state) => (state.actions === null ? null : state.actions.filter((a) => a.code !== null).map((a) => a.code));

/** What moved that no write of this package asks to move: the buyer's application amount and the order's type — and, for a write that must not refund, the refund. */
export function movedUnasked(before, after, { refund = false } = {}) {
    const moved = [];
    if (before.appliedAmount !== after.appliedAmount) moved.push('applied_amount');
    if (before.returnType !== after.returnType) moved.push('return_type');
    if (refund && before.refunded !== after.refunded) moved.push('refunded');
    return moved;
}

/** The status pair of a row. */
export const statusPair = (before, after) => ({ before: before.status, beforeName: statusName(before.status), after: after.status, afterName: statusName(after.status) });

/** The platform's answers that mean "ask the seller first" on the express writes (the page's 发货确认 / 继续发货 dialog: 402 and 12; 403 and -22 are the same family on the order side). */
export const CONFIRM_CODES = Object.freeze([402, 403, 12, -22]);

/**
 * What the platform said beyond its words when it did not say ok, for the row (the plan's `failure` hook): the second-confirmation dialog of a refusal (reject_dialog: title,
 * content, the buttons it would offer) and the page's 发货确认 prompt (code 402 / 12 / 403 / -22). Shown, never answered: the continue flags are not a thing this tool sends.
 */
export function promptOf(env) {
    const dialog = dialogOf(env?.json);
    const parts = [];
    // inside an answer that said ok the refusal's own words already carry the dialog's title and content (refusalOf): only its buttons are added then
    if (dialog !== null && env?.ok !== true) parts.push(`[the platform's second confirmation — reject_dialog${dialog.title ? `: ${dialog.title}` : ''}${dialog.content ? ` — ${dialog.content}` : ''}; this tool does not press 继续]`);
    if (CONFIRM_CODES.includes(env?.code)) {
        parts.push(`[the platform asks the seller for a confirmation (code ${env.code}: the page's 发货确认 / 继续发货 dialog); this tool never sends the continue flags (confirmDelivery, ignoreWarning) and does not send again]`);
    }
    if (parts.length === 0) return dialog !== null ? { platformDialog: dialog } : null;
    return { ...(dialog !== null ? { platformDialog: dialog } : {}), detail: parts.join(' ') };
}

// ═══════════ the write guard's shapes (src/write-guard.mjs imports these; this module never imports the guard) ═══════════
//
// The request shapes of the logistics-type and automatic after-sales writes, as the guard holds them. The page code of every shape is cited in the registry entry that uses it
// (src/write-guard.mjs). The rules every one of them shares:
//   * the order id is the platform's (letters and digits, 6 to 32) and, where the page puts it in the path as well as in the body, the same on both sides — the registry's `*`
//     matches any text of one path segment, so the id in the path is checked here;
//   * the page's "continue / bypass" flags are never in a body: the page sets them only after the platform answered with a prompt (402 / 12 / -22 / reject_dialog) and the seller
//     pressed 继续; this tool answers no prompt, so a key that is one of them — at the top of the body or in an entry of a list — is refused with the first one found;
//   * a waybill number is a text with no white space, at most 64 characters; a carrier code is a word of letters (of any script — the platform's own list has codes in Chinese),
//     digits, "_" and "-", and is never `selfdelivery` (the 无物流发货 form: its "number" is a text for the buyer to read, not a waybill — not built).

export const AFTERSALE_RETURNS_ID = /^[A-Za-z0-9]{6,32}$/;
const CARRIER_CODE = /^[\p{L}\p{N}_-]{1,40}$/u;
const PACKAGE_ID = /^[A-Za-z0-9_-]{4,64}$/;
const USER_ID = /^[A-Za-z0-9_-]{4,64}$/;
export const EXPRESS_NO_MAX = 64;
export const COMPANY_NAME_MAX = 60;
export const NO_LOGISTICS_CODE = 'selfdelivery';
/** The refuse dialog's own limits (src/ark/aftersale-reject.mjs): 说明 of 10 to 100 characters. */
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 100;

const FLAG = /(ignore|confirm|bypass|force|skip)/i;
const emptyList = (v) => Array.isArray(v) && v.length === 0;
const epochMs = (v) => Number.isSafeInteger(v) && v >= 1e12 && v < 1e14;
const REAL_TEXT = /^[^\u0000-\u001f\u007f]+$/;

/** The first key of an object that is a continue / bypass flag, or undefined. */
export const continueFlagOf = (o) => (isObject(o) ? Object.keys(o).find((k) => FLAG.test(k)) : undefined);

function flagProblem(b) {
    const f = continueFlagOf(b);
    return f === undefined ? null : `the body carries ${f}: a continue / bypass flag, which this tool never raises (the page sets one only after the platform asked for a confirmation and the seller pressed 继续)`;
}

/** The order's id, and — when the request has one in its path — the same id there. */
function idProblem(id, pathId, name = 'returns_id') {
    if (typeof id !== 'string' || !AFTERSALE_RETURNS_ID.test(id)) return `${name} must be the after-sales order's id (letters and digits, 6 to 32, as "xhs aftersales" lists it)`;
    if (pathId !== undefined && pathId !== id) return `the id in the path (${pathId}) must be the body's ${name} (${id}): the page's path takes its id from the body`;
    return null;
}

const pathIdOf = (pathname, re) => re.exec(String(pathname ?? ''))?.[1];

/** A waybill: the carrier's code and the number, as the page's express dialog holds them (必填项; no space in the number). */
function waybillProblem(code, no, where = '') {
    if (typeof code !== 'string' || !CARRIER_CODE.test(code)) return `${where}express_company_code must be a carrier code (letters, digits, "_" and "-", as the platform's own list has them)`;
    if (code === NO_LOGISTICS_CODE) return `${where}express_company_code ${NO_LOGISTICS_CODE} is the 无物流发货 form (a delivery text, not a waybill): not built`;
    if (typeof no !== 'string' || no === '') return `${where}express_no must be a non-empty text (the waybill number)`;
    if (/\s/u.test(no)) return `${where}express_no must not contain spaces (请输入正确的物流单号)`;
    const n = [...no].length;
    return n > EXPRESS_NO_MAX ? `${where}express_no is ${n} characters; this write takes at most ${EXPRESS_NO_MAX}` : null;
}

const companyNameProblem = (name, key) => {
    if (typeof name !== 'string' || name === '') return `${key} must be the carrier's name as the platform's list shows it (a non-empty text)`;
    if (!REAL_TEXT.test(name)) return `${key} must be one line of text`;
    return [...name].length > COMPANY_NAME_MAX ? `${key} is ${[...name].length} characters; at most ${COMPANY_NAME_MAX} are taken` : null;
};

const onlyKeys = (o, keys, what) => {
    const extra = Object.keys(o).filter((k) => !keys.includes(k));
    return extra.length ? `${what} carries ${extra.join(', ')}: the page's has ${keys.join(', ')}` : null;
};

// ── 换货 · 确认收货 (POST returns/<id>/reception_v2 {returns_id, goods: []}) ──

const PATH_RECEPTION = /^\/api\/edith\/after-sales\/returns\/([^/]+)\/reception_v2$/;

/**
 * 确认收货 of an exchange. The request is byte for byte the one 「已收到货同意退款」 sends (aftersale.reception.confirm_refund): what tells them apart is the order — an exchange
 * (type 2), where the receipt refunds nothing — and the command checks that before it sends; the body cannot say it.
 */
export function receiptProblem(b, pathname) {
    return flagProblem(b)
        ?? idProblem(b.returns_id, pathIdOf(pathname, PATH_RECEPTION))
        ?? (emptyList(b.goods) ? null : 'goods must be [] (the page\'s whole-order form): a goods list is a partial receipt, which is not built');
}

// ── 换货 · 确认收货并发货 (POST receive_and_ship) / 发货 (PUT exchange/express) / 修改换货运单 (POST save_multi_express_v2) ──

/** POST after-sales/receive_and_ship: {express_company_code, express_no, returns_id} — the page's first call; ignore_warning comes only after a 402 / 12 prompt. */
export function receiveAndShipProblem(b) {
    return flagProblem(b) ?? idProblem(b.returns_id, undefined) ?? waybillProblem(b.express_company_code, b.express_no);
}

/** PUT after-sales/exchange/express: {returns_id, express_company_code, express_no, express_company_name}. */
export function shipProblem(b) {
    return flagProblem(b) ?? idProblem(b.returns_id, undefined) ?? waybillProblem(b.express_company_code, b.express_no) ?? companyNameProblem(b.express_company_name, 'express_company_name');
}

/**
 * POST save_multi_express_v2: {package_id, update_express_info_list: [{delivery_package_id, express_company_code, express_no}]} — the EXCHANGE package's id on both (the page puts
 * exchangePackageId in both places); no uid (the order app's update_multi_express has one, this call does not) and no confirm_delivery (the page sets it only after a 402 prompt).
 */
export function expressEditProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    if (typeof b.package_id !== 'string' || !PACKAGE_ID.test(b.package_id)) return 'package_id must be the exchange package\'s id (letters, digits, "_" and "-")';
    const list = b.update_express_info_list;
    if (!Array.isArray(list) || list.length !== 1) return 'update_express_info_list must be a list of exactly one entry (the exchange package): the page sends one';
    const e = list[0];
    if (!isObject(e)) return 'the update_express_info_list entry must be an object';
    const entryFlag = continueFlagOf(e);
    if (entryFlag !== undefined) return `the entry carries ${entryFlag}: a continue / bypass flag, which this tool never raises`;
    const extra = onlyKeys(e, ['delivery_package_id', 'express_company_code', 'express_no'], 'the entry');
    if (extra) return extra;
    if (e.delivery_package_id !== b.package_id) return 'the entry\'s delivery_package_id must be the package_id (the page puts the exchange package\'s id in both)';
    return waybillProblem(e.express_company_code, e.express_no, 'the entry\'s ');
}

// ── 代买家填写运单 (PUT returns/<id>/express {express_company, express_no}) ──

const PATH_FILL = /^\/api\/edith\/after-sales\/returns\/([^/]+)\/express$/;

/** PUT after-sales/returns/<id>/express: the carrier's NAME (not its code) and the number; the id is in the path only. */
export function fillExpressProblem(b, pathname) {
    const pathId = pathIdOf(pathname, PATH_FILL);
    if (pathId === undefined || !AFTERSALE_RETURNS_ID.test(pathId)) return 'the after-sales order id in the path must be letters and digits (6 to 32), as "xhs aftersales" lists it';
    const flag = flagProblem(b);
    if (flag) return flag;
    const extra = onlyKeys(b, ['express_company', 'express_no'], 'the body');
    if (extra) return extra;
    const name = companyNameProblem(b.express_company, 'express_company');
    if (name) return name;
    if (typeof b.express_no !== 'string' || b.express_no === '') return 'express_no must be a non-empty text (the waybill number)';
    if (/\s/u.test(b.express_no)) return 'express_no must not contain spaces (请输入正确的物流单号)';
    return [...b.express_no].length > EXPRESS_NO_MAX ? `express_no is ${[...b.express_no].length} characters; this write takes at most ${EXPRESS_NO_MAX}` : null;
}

// ── 自动类：物流签收自动退、直接退款、省心拦截退、拦拒自动退、自动拒绝 ──

/** The three that carry only the order's id: sign_auto_receive, agree_auto_refund_after_logistics_back, logistic_back_refund — {returns_id}. The merged refuse-form form of the second is refused. */
export function returnsIdOnlyProblem(b) {
    return flagProblem(b) ?? onlyKeys(b, ['returns_id'], 'the body') ?? idProblem(b.returns_id, undefined);
}

/** POST return/direct_refund: {after_sale_id, user_id} — the buyer's account id, from the detail, put in the body and nowhere else. */
export function directRefundProblem(b) {
    const flag = flagProblem(b) ?? onlyKeys(b, ['after_sale_id', 'user_id'], 'the body');
    if (flag) return flag;
    const id = idProblem(b.after_sale_id, undefined, 'after_sale_id');
    if (id) return id;
    return typeof b.user_id === 'string' && USER_ID.test(b.user_id) ? null : 'user_id must be the buyer\'s account id as the order\'s detail has it (a text)';
}

/**
 * POST agree_auto_reject_audit: {after_sale_id, audit_result: 500, reason, audit_description, ship_needed: -1, reject_proof_photos: [], update_at}. The refusal's words (10 to 100
 * characters), a reason id, no photos (the upload is another write), the order's own update time as the lock token. No ignore_warning: the page sends false on its first call and
 * true after a second confirmation; this tool sends neither.
 */
export function autoRejectProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    const extra = onlyKeys(b, ['after_sale_id', 'audit_result', 'reason', 'audit_description', 'ship_needed', 'reject_proof_photos', 'update_at'], 'the body');
    if (extra) return extra;
    const id = idProblem(b.after_sale_id, undefined, 'after_sale_id');
    if (id) return id;
    if (b.audit_result !== 500) return `audit_result must be 500, the refusal's value (got ${JSON.stringify(b.audit_result)})`;
    if (b.ship_needed !== -1) return `ship_needed must be -1, the refusal's value (got ${JSON.stringify(b.ship_needed)})`;
    if (!Number.isSafeInteger(b.reason) || b.reason <= 0) return 'reason must be the platform\'s reject reason id (a whole number)';
    if (typeof b.audit_description !== 'string') return 'audit_description must be a text';
    if ([...b.audit_description.trim()].length < DESCRIPTION_MIN) return `audit_description has ${[...b.audit_description.trim()].length} characters after a trim; the page asks for at least ${DESCRIPTION_MIN}`;
    if (b.audit_description.length > DESCRIPTION_MAX) return `audit_description has ${b.audit_description.length} characters; the page's box takes at most ${DESCRIPTION_MAX}`;
    if (!emptyList(b.reject_proof_photos)) return 'reject_proof_photos must be [] (a photo upload is another write, which this tool does not build)';
    return epochMs(b.update_at) ? null : 'update_at must be the order\'s update time read just before (epoch milliseconds, 13 digits): the call\'s lock token';
}

// ── 快递拦截 (POST logistic_intercept/create {returns_id, request_header: {}}) ──

export function interceptCreateProblem(b) {
    const flag = flagProblem(b) ?? onlyKeys(b, ['returns_id', 'request_header'], 'the body');
    if (flag) return flag;
    const id = idProblem(b.returns_id, undefined);
    if (id) return id;
    return isObject(b.request_header) && Object.keys(b.request_header).length === 0 ? null : 'request_header must be {} (the page sends an empty object)';
}
