// 售后 · 换货收发货与代填运单 (the 售后详情页's 「确认收货」 / 「确认收货并发货」 / 「发货」 / 「修改物流信息」 of an exchange, and 「代买家填写运单」 of a return or an exchange): the five
// requests, the page's rule for when each button is there, and what the order must look like afterwards. Pure — no browser, no network.
//
// None of these was ever sent: the account's 19 after-sales orders are all finished or cancelled and carry no buttons; the page code (src/ark/aftersale-logistics-write.mjs says where
// each handler is) is the whole evidence. The kinds:
//
//   receive           POST after-sales/returns/<id>/reception_v2   {returnsId, goods: []}                              wire {returns_id, goods: []}
//                     换货 · 确认收货 (「确认收货后操作将无法撤回，确定收货吗？」): the goods the buyer sent back are in; the exchange then waits for the seller's shipment (12). The request is
//                     the same bytes as 「已收到货同意退款」 of a return-and-refund order, which REFUNDS — so this kind is sent only for an order of type 换货 (2), and a receipt button on any
//                     other type is SCHEMA_MISMATCH, never sent
//   receive-and-ship  POST after-sales/receive_and_ship            {expressCompanyCode, expressNo, returnsId}         wire {express_company_code, express_no, returns_id}
//                     确认收货并发货: the receipt and the replacement's waybill in one request (「请保留物流公司发货证明，联系买家截图等相关证据，保护自身权益。」); the exchange then waits for
//                     the buyer's receipt (13)
//   ship              PUT  after-sales/exchange/express            {returnsId, expressCompanyCode, expressNo, expressCompanyName}   wire {returns_id, express_company_code, express_no, express_company_name}
//                     换货 · 发货 of an exchange the seller has already received (12)
//   express-edit      POST save_multi_express_v2                   {packageId: <exchange package>, updateExpressInfoList: [{deliveryPackageId: <exchange package>, expressCompanyCode, expressNo}]}
//                     修改换货包裹运单信息 (status 13): the waybill of the replacement, again — no uid, no confirm_delivery on the first call (the order app's update_multi_express has one)
//   fill-express      PUT  after-sales/returns/<id>/express        {expressCompany: <the carrier's NAME>, expressNo}   wire {express_company, express_no}
//                     代买家填写退货 / 换货运单 (status 2, 「请务必与用户确认，避免不必要的纠纷」): the buyer's own shipment waybill, written by the seller
//
// Every request is `transform: true` (snake_case on the wire, in the order the page builds the object) and carries NO continue flag: the page sets {confirmDelivery: true,
// ignoreWarning: true} only after the platform answered 402 or 12 and the seller pressed 继续发货 — this tool answers no prompt. Amounts: none are sent; no write here moves money by
// itself (a receipt of a return-and-refund order is another write's, see above).

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_APP, assertReturnsId } from './aftersales.mjs';
import { confirmOf, digestOf } from './aftersale-action-state.mjs';
import {
    PATHS, ST, chooseButton, codesOf, expressNoTail, movedUnasked, reimbursementConflict, statusPair,
} from './aftersale-logistics-write.mjs';

export { AFTERSALE_APP };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });

/** The kinds. `carriers` is where the page's select takes its options from: the order's package list, or the account's return-carrier list (plus 「其他快递」). */
export const EXCHANGE_KINDS = Object.freeze({
    receive: Object.freeze({
        write: 'aftersale.exchange.receive', label: '确认收货', method: 'POST', waybill: false, carriers: null,
        orders: '换货，待商家收货（或平台介入中：卖家拒收后买家申请了介入）',
        codes: Object.freeze(['EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', 'EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE']),
        declared: '页面：确认收货后操作将无法撤回，确定收货吗？',
        moves: 'nothing of money: the exchange goods the buyer sent back are marked received (no page can take that back) and the order waits for your shipment',
        expectedStatus: ST.WAITING_MERCHANT_EXPRESS,
    }),
    'receive-and-ship': Object.freeze({
        write: 'aftersale.exchange.receive_and_ship', label: '确认收货并发货', method: 'POST', waybill: true, carriers: 'package',
        orders: '换货，待商家收货（或平台介入中）',
        codes: Object.freeze(['EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP', 'EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIPT_AND_SHIP']),
        declared: '页面：请保留物流公司发货证明，联系买家截图等相关证据，保护自身权益。',
        moves: 'nothing of money: the receipt is final and the replacement parcel is recorded as shipped with this waybill — the buyer sees it at once; a wrong waybill is corrected with --kind express-edit',
        expectedStatus: ST.WAITING_USER_RECEIVE,
    }),
    ship: Object.freeze({
        write: 'aftersale.exchange.ship', label: '发货', method: 'PUT', waybill: true, carriers: 'package',
        orders: '换货，已确认收货、待商家发货（status 12）',
        codes: Object.freeze(['EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP']),
        declared: '页面：请保留物流公司发货证明，联系买家截图等相关证据，保护自身权益。',
        moves: 'nothing of money: the replacement parcel is recorded as shipped with this waybill — the buyer sees it at once; a wrong waybill is corrected with --kind express-edit',
        expectedStatus: ST.WAITING_USER_RECEIVE,
    }),
    'express-edit': Object.freeze({
        write: 'aftersale.exchange.express_edit', label: '修改物流信息', method: 'POST', waybill: true, carriers: 'package',
        orders: '换货，待用户收货（status 13）',
        codes: Object.freeze(['EXCHANGE_WAIT_USER_RECEIVE_MODIFY_EXPRESS_NO']),
        declared: '页面：修改换货包裹运单信息；请保留物流公司发货证明，联系买家截图等相关证据，保护自身权益。',
        moves: 'nothing of money: the replacement parcel\'s waybill the buyer sees changes at once; set again with the same command',
        expectedStatus: null,
    }),
    'fill-express': Object.freeze({
        write: 'aftersale.returns.express_fill', label: '代买家填写运单', method: 'PUT', waybill: true, carriers: 'returns',
        orders: '退货退款或换货，待用户寄回（status 2）',
        codes: Object.freeze(['RETURN_WAIT_EXPRESS_FILL_EXPRESS_NO', 'EXCHANGE_WAIT_EXPRESS_FILL_EXPRESS_NO']),
        declared: '页面：代用户填写退货 / 换货物流信息前，请务必与用户确认，避免不必要的纠纷。',
        moves: 'nothing of money: the BUYER\'s return shipment is recorded with this carrier and waybill on the buyer\'s behalf — the order then waits for your receipt (3); the page has no way to change it back',
        expectedStatus: ST.RECEIVED_PENDING,
    }),
});
export const EXCHANGE_KIND_NAMES = Object.freeze(Object.keys(EXCHANGE_KINDS));

/** The kind named by --kind; anything else is a usage error that says what each is for. */
export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!EXCHANGE_KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${EXCHANGE_KIND_NAMES.map((n) => `${n} (${EXCHANGE_KINDS[n].label}: ${EXCHANGE_KINDS[n].orders})`).join(' | ')}`,
            'The platform decides which button an order has: "xhs aftersale --id <returns_id>" shows the status, the type and the action buttons; a wrong --kind is refused after the order is read, nothing is sent.');
    }
    return k;
}

// ── requests ──

/** The path (on the page's origin, "edith:/…") of the request of this kind. */
export function exchangePath(kind, returnsId) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    if (k === 'receive') return PATHS.receipt(id);
    if (k === 'receive-and-ship') return PATHS.receiveAndShip;
    if (k === 'ship') return PATHS.ship;
    if (k === 'express-edit') return PATHS.expressEdit;
    return PATHS.fillExpress(id);
}

/**
 * The body as the wire carries it, in the order the page's object has its keys. `carrier` is {code, name} (the name is read at --execute: null in a preview), `expressNo` the
 * waybill number, `exchangePackageId` the order's own exchange package (express-edit; read at --execute).
 */
export function exchangeBody(kind, returnsId, { carrier = null, expressNo = null, exchangePackageId = null } = {}) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    const code = carrier?.code ?? null;
    const name = carrier?.name ?? null;
    if (k === 'receive') return { returns_id: id, goods: [] };
    if (k === 'receive-and-ship') return { express_company_code: code, express_no: expressNo, returns_id: id };
    if (k === 'ship') return { returns_id: id, express_company_code: code, express_no: expressNo, express_company_name: name };
    if (k === 'express-edit') return { package_id: exchangePackageId, update_express_info_list: [{ delivery_package_id: exchangePackageId, express_company_code: code, express_no: expressNo }] };
    return { express_company: name, express_no: expressNo };
}

// ── the page's rule ──

const RECEIPT_WARNING = 'reception_v2 of a return-and-refund order is 「已收到货同意退款」, which refunds the buyer; the exchange receipt is sent only for an exchange (type 2)';

/** The waybill the order shows now, set against the one asked for: by digest, never in the clear. null when the order states none. */
function sameWaybill(seenNo, seenCarrierTexts, want) {
    if (seenNo === null) return null;
    const noMatches = digestOf(seenNo) === digestOf(want.expressNo);
    const carrierStated = seenCarrierTexts.some((t) => t !== null);
    // the carrier is recorded as a code or as a name; the name of the carrier asked for is known only once the carrier list was read (null before): null never matches
    const carrierMatches = seenCarrierTexts.some((t) => t !== null && (t === want.carrier.code || (want.carrier.name !== null && want.carrier.name !== undefined && t === want.carrier.name)));
    return { noMatches, carrierStated, carrierMatches };
}

/** The exchange shipment the order records (exchange_express_no and the carrier as a code and / or a name), against the one asked for. */
export const exchangeShown = (state, want) => sameWaybill(state.exchange.expressNo, [state.exchange.companyCode, state.exchange.company, state.exchange.companyName], want);
/** The buyer's return shipment the order records (return_express_no / _company / _company_code). */
export const returnShown = (state, want) => sameWaybill(state.returnExpress.no, [state.returnExpress.companyCode, state.returnExpress.company], want);

/**
 * Whether `kind` can be sent for this order now. One of
 *   { atDesired }      the order already records this waybill (and, where the write moves the order on, has moved on): nothing is sent;
 *   { conflict }       the platform does not offer it for this order (or it is the page's other flow): nothing is sent;
 *   { action, … }      send it.
 * Throws SCHEMA_MISMATCH for what is not there at all (a button without a blocked flag, a button on an order the page's table does not have it for, an exchange without its
 * package id, a freight-reimbursement flag without its partner).
 * `want` is { carrier: {code, name}, expressNo } for the waybill kinds.
 */
export function judgeExchange({ state, kind, want = null }) {
    const wanted = checkKind(kind);
    const k = EXCHANGE_KINDS[wanted];
    if (k.waybill && want) {
        if (wanted === 'fill-express') {
            const shown = returnShown(state, want);
            if (shown && shown.noMatches && shown.carrierMatches && state.status !== ST.RETURNED_PENDING) return { atDesired: true, kind: wanted };
        } else if (wanted === 'express-edit') {
            const shown = exchangeShown(state, want);
            if (shown && shown.noMatches && shown.carrierMatches) return { atDesired: true, kind: wanted };
        } else {
            const shown = exchangeShown(state, want);
            if (shown && shown.noMatches && shown.carrierMatches && [ST.WAITING_USER_RECEIVE, ST.COMPLETED].includes(state.status)) return { atDesired: true, kind: wanted };
        }
    }
    const picked = chooseButton({ state, codes: k.codes, label: k.label, extra: wanted === 'receive' ? RECEIPT_WARNING : '' });
    if (picked.conflict !== undefined) return picked;
    const { action } = picked;
    if (wanted === 'receive' || wanted === 'receive-and-ship') {
        const diverted = reimbursementConflict(state, k.label);
        if (diverted !== null) return { conflict: diverted };
    }
    if (wanted === 'express-edit' && state.exchange.packageId === null) {
        throw changed(`after-sales order ${state.returnsId}: the detail has no exchange_package_id; the page's body for the exchange waybill carries it twice and is not sent without it`);
    }
    if (k.waybill && state.packageId === null && k.carriers === 'package') {
        throw changed(`after-sales order ${state.returnsId}: the detail has no package_id; the carrier select of the page is asked with it and is not guessed`);
    }
    const alertTexts = [];
    if (wanted === 'fill-express') alertTexts.push('the page asks you to confirm with the buyer first (务必先与用户确认): this tool cannot ask them for you');
    return {
        action, kind: wanted, confirm: confirmOf(action), alternatives: picked.alternatives, warnings: alertTexts,
        exchangePackageId: wanted === 'express-edit' ? state.exchange.packageId : null,
    };
}

// ── after the send ──

/** What a read-back must show (the waybill by "as sent": it is compared by digest and never printed). */
export function requestedAfter({ kind, returnsId, before }) {
    const k = EXCHANGE_KINDS[checkKind(kind)];
    const status = k.expectedStatus === null ? before.status : k.expectedStatus;
    if (kind === 'receive') return { returnsId, status };
    if (kind === 'fill-express') return { returnsId, status, returnExpressNo: 'as sent', returnExpressCompany: 'as sent' };
    return { returnsId, status, exchangeExpressNo: 'as sent', exchangeExpressCompany: 'as sent' };
}

/** What the order shows now, in the fields the request was made of (a field the platform does not state is left out: the comparison reports it as not found, never a match). */
export function observedAfter(state, { kind, want }) {
    const observed = { returnsId: state.returnsId, status: state.status };
    const put = (name, shown) => {
        if (shown === null) return;
        observed[`${name}No`] = shown.noMatches ? 'as sent' : 'differs';
        if (shown.carrierStated) observed[`${name}Company`] = shown.carrierMatches ? 'as sent' : 'differs';
    };
    if (kind === 'fill-express') put('returnExpress', returnShown(state, want));
    else if (kind !== 'receive') put('exchangeExpress', exchangeShown(state, want));
    return observed;
}

/** What moved that nobody asked to move: the buyer's application amount, the type — and a refund (no write of this file refunds). */
export const sideEffectsOf = (before, after) => movedUnasked(before, after, { refund: true });

/** What the order shows before and after, for the row: the status, the buttons, the waybill as the last four characters. Nothing personal. */
export function describeExchange({ before, after, judged, kind, want }) {
    const k = EXCHANGE_KINDS[checkKind(kind)];
    const row = {
        status: statusPair(before, after),
        returnType: { before: before.returnType, after: after.returnType },
        actions: { before: codesOf(before), after: codesOf(after) },
        button: { code: judged.action.code, text: judged.action.text, confirm: judged.confirm },
        refunded: { before: before.refunded, after: after.refunded },
    };
    if (k.waybill) {
        const seenNo = kind === 'fill-express' ? after.returnExpress.no : after.exchange.expressNo;
        row.waybill = { sent: { carrier: want.carrier.code, expressNo: expressNoTail(want.expressNo) }, recorded: seenNo === null ? null : expressNoTail(seenNo) };
    }
    return row;
}

/** The units of everything this module reports (the command puts them in its result). */
export const EXCHANGE_UNITS = Object.freeze({
    money: 'none: no field of these writes is an amount; refunded / refund fields are watched only to say that nothing was refunded',
    waybill: 'a waybill number is shown by its last four characters (--raw shows it whole); it is compared with the order\'s by a digest, never printed',
    status: 'after-sales status codes (src/ark/aftersales.mjs RETURN_STATUS): 2 待用户寄回, 3 待商家收货, 12 待商家发货, 13 待用户收货, 14 平台介入中',
});
