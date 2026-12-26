// 售后 · the forms that carry the seller's OWN WORDS to the buyer or to the platform — the negotiation offer (协商方案), the platform-involvement proof and message (举证 / 留言), the freight
// reimbursement answer (运费报销), the appeal (申诉) — and the after-sales assistant's switch: what the five write commands aftersale-negotiate, aftersale-evidence, aftersale-freight-claim,
// aftersale-appeal and aftersale-assistant-set share, and the shape checks the write registry (src/write-guard.mjs) holds each request to. Pure — no browser, no network.
//
// Page code (fulfillmentaftersaleark): the negotiate drawer is chunk 194.f4d95bc7 module 84015 over the store in chunk 970.0bbe54c5 module 91253 (the per-scene form classes, the request
// wrappers are index.bc91e31f module 28512); the proof / message drawers and the appeal drawer are chunk 43.7955b3da module 74240; the freight dialog is chunk 194.f4d95bc7 module 88388; the
// assistant's list is chunk 488.d2ec220f module 11194. No request of these forms was ever captured or sent: the account's 19 after-sales orders are all finished or cancelled, so none
// has a button, a negotiation, a platform ticket or a reimbursement window, and every shape below that an in-progress order would show is the PAGE CODE's.
//
// Two rules hold for all of them (the task's, and the house rules'):
//   * the page's "continue / bypass" flags are never raised — the page sets them only after the platform asked and the seller pressed 继续 — and the guard refuses a body that has one;
//   * a photo or a file is another write (the upload permit, then the object store): every proof-photo list is [] here, and a form the page cannot complete without one is refused with
//     「需要上传凭证，本命令不支持」 after the order is read, nothing sent.

import { XhsError, usageError } from '../errors.mjs';
import { afterSaleAnswer } from './aftersales.mjs';
import { readOrderState } from './aftersale-action-state.mjs';
import { dialogOf } from './aftersale-reject.mjs';
import { snakeKey } from './wire-case.mjs';

export const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const wholeNumber = (v) => Number.isSafeInteger(v);
/** A value under the camelCase spelling of a key or its snake_case one (the detail is snake_case on the wire; the page reads it camelCase). */
export const either = (o, camel) => (isObject(o) ? (Object.hasOwn(o, camel) ? o[camel] : Object.hasOwn(o, snakeKey(camel)) ? o[snakeKey(camel)] : undefined) : undefined);

// ═══════════ money ═══════════

/**
 * 元 typed by the operator → whole 分. Decimal-safe (the text is split, never multiplied as a float) and strict: digits, at most two decimals, no sign, no exponent. A number is read as
 * its shortest text. Anything else is a usage error that says what is wanted.
 */
export function yuanToFen(value, name = 'the amount') {
    const s = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(s)) throw usageError(`${name} takes 元 with at most two decimals, such as 12.34 (got "${String(value).slice(0, 24)}")`);
    const [whole, fraction = ''] = s.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** A platform amount in 元 (a JSON number, 2 decimals on the page) → whole 分; a number that is not a whole number of 分 is a changed answer, not rounded away. */
export function platformYuanToFen(value, name = 'the amount') {
    if (!finite(value)) throw changed(`${name} is not a number (元)`);
    const fen = Math.round(value * 100);
    if (Math.abs(value * 100 - fen) > 1e-6) throw changed(`${name} (${value}) is not a whole number of 分; the page shows amounts with two decimals`);
    return fen;
}

/** The 元 number of a whole 分 (12.34 for 1234): what the page puts in a body that is in 元. */
export const fenToYuan = (fen) => Number((fen / 100).toFixed(2));
export const fenText = (fen) => (fen / 100).toFixed(2);

// ═══════════ words ═══════════

/**
 * The seller's words, for a box the page limits: not blank, at most `max` as the page's box counts (UTF-16 units). Sent as typed (not trimmed).
 * @returns {string}
 */
export function wordsOf(value, { name, option, max }) {
    if (typeof value !== 'string' || value.trim() === '') throw usageError(`${option ?? name} is required: ${name} (not empty, at most ${max})`);
    if (value.length > max) throw usageError(`${option ?? name} has ${value.length} characters; the page's box takes at most ${max}`);
    return value;
}

// ═══════════ the order as the forms read it ═══════════

/**
 * The detail's `after_sale.negotiate_order` — the 协商方案 card's data (the page reads `negotiateOrder[0]`: the latest) → null when the detail has none (the key absent: a return that
 * never had a negotiation, as the page reads it), else [{negotiateId, negotiateScene, status, statusName, canEdit, negotiateReturnsType, originNegotiateReturnsType, cargoStatus,
 * negotiateReturnsAmount, originNegotiateReturnsAmount, negotiateReturnsStatusName, originNegotiateReturnsStatusName, negotiateSceneName}] (keys typed when present). No negotiation
 * order was ever seen (the account has none): the key names are the page code's (module 74240 AfterSaleNegotiateInfo).
 */
export function negotiateOrderOf(list, id) {
    if (list === undefined || list === null) return null;
    if (!Array.isArray(list)) throw changed(`after-sales order ${id}: negotiate_order is not a list`);
    return list.map((o, i) => {
        if (!isObject(o)) throw changed(`after-sales order ${id}: negotiate_order[${i}] is not an object`);
        const get = (k) => either(o, k);
        const num = (k) => {
            const v = get(k);
            if (v === undefined || v === null) return null;
            if (!finite(v)) throw changed(`after-sales order ${id}: negotiate_order[${i}].${snakeKey(k)} is not a number`);
            return v;
        };
        const txt = (k) => {
            const v = get(k);
            if (v === undefined || v === null) return null;
            if (typeof v !== 'string') throw changed(`after-sales order ${id}: negotiate_order[${i}].${snakeKey(k)} is not text`);
            return v;
        };
        const negotiateId = get('negotiateId');
        if (negotiateId !== undefined && negotiateId !== null && !(typeof negotiateId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(negotiateId)) && !(wholeNumber(negotiateId) && negotiateId > 0)) {
            throw changed(`after-sales order ${id}: negotiate_order[${i}].negotiate_id is neither a whole number nor an id text`);
        }
        const canEdit = get('canEdit');
        if (canEdit !== undefined && canEdit !== null && typeof canEdit !== 'boolean') throw changed(`after-sales order ${id}: negotiate_order[${i}].can_edit is not a boolean`);
        return {
            negotiateId: negotiateId ?? null, negotiateScene: num('negotiateScene'), status: num('status'), statusName: txt('statusName'), canEdit: typeof canEdit === 'boolean' ? canEdit : null,
            negotiateReturnsType: num('negotiateReturnsType'), originNegotiateReturnsType: num('originNegotiateReturnsType'), cargoStatus: num('cargoStatus'),
            negotiateReturnsAmount: num('negotiateReturnsAmount'), originNegotiateReturnsAmount: num('originNegotiateReturnsAmount'),
            negotiateReturnsStatusName: txt('negotiateReturnsStatusName'), originNegotiateReturnsStatusName: txt('originNegotiateReturnsStatusName'), negotiateSceneName: txt('negotiateSceneName'),
        };
    });
}

/**
 * The detail's answer → the order's state for the forms: readOrderState's (status, type, buttons, amounts, the lock time) and what these forms stand on besides — the package id the
 * negotiation is created on, the platform ticket of an intervention (`ticket_no`), whether the platform routes the dispute to its own page (`route_to_dispute`: the page's isGray of the
 * proof drawer), whether the order ships without logistics (`ship_without_logistic`: the negotiate drawer drops 退货退款 from the type choice), and the negotiation card's list. The
 * buyer's id, name, phone and address are not carried.
 */
export function readFormsState(data, id) {
    const state = readOrderState(data, id);
    const { afterSale: a } = afterSaleAnswer(data, id, 'the after-sales detail');
    if (typeof a.package_id !== 'string' || a.package_id === '') throw changed(`after-sales order ${id}: package_id is not text; the negotiation is created on the order's package`);
    if (a.ticket_no !== undefined && a.ticket_no !== null && typeof a.ticket_no !== 'string') throw changed(`after-sales order ${id}: ticket_no is not text`);
    const flag = (v, name) => {
        if (v === undefined || v === null) return null;
        if (typeof v === 'boolean') return v;
        if (v === 0 || v === 1) return v === 1;
        throw changed(`after-sales order ${id}: ${name} is neither a boolean nor 0 / 1`);
    };
    return {
        ...state,
        packageId: a.package_id,
        ticketNo: typeof a.ticket_no === 'string' && a.ticket_no !== '' ? a.ticket_no : null,
        routeToDispute: flag(a.route_to_dispute, 'route_to_dispute'),
        shipWithoutLogistic: flag(a.ship_without_logistic, 'ship_without_logistic'),
        negotiateOrder: negotiateOrderOf(a.negotiate_order, id),
    };
}

/** The platform's second confirmation (reject_dialog) on a failed answer, for the plan's `failure` hook: shown on the row, never answered. */
export function dialogFailure(answer) {
    const dialog = dialogOf(answer?.env?.json);
    if (dialog === null) return null;
    return {
        platformDialog: dialog,
        detail: `[the platform's second confirmation — reject_dialog${dialog.title ? `: ${dialog.title}` : ''}${dialog.content ? ` — ${dialog.content}` : ''}; this tool does not press 继续]`,
    };
}

// ═══════════ the page's buttons of these forms ═══════════

/** The seven buttons that open the negotiate drawer (chunk 970.0bbe54c5 module 10825: handler openNegotiateDrawer). */
export const NEGOTIATE_START_CODES = Object.freeze([
    'REFUND_ONLY_OPERATOR_NEGOTIATE_START', 'RETURN_WAIT_AUDIT_OPERATOR_NEGOTIATE_START', 'RETURN_WAIT_RECEIVE_OPERATOR_NEGOTIATE_START', 'EXCHANGE_AUDIT_OPERATOR_NEGOTIATE_START',
    'EXCHANGE_WAIT_EXPRESS_NEGOTIATE_START', 'EXCHANGE_WAIT_RECEIVE_OPERATOR_NEGOTIATE_START', 'EXCHANGE_WAIT_MERCHANT_NEGOTIATE_START',
]);
/** 补充举证 (handler handleProofApply) and 留言 (handleMessageApply) of a platform-involved return. */
export const PROOF_APPLY_CODES = Object.freeze([
    'CANCEL_ORDER_PLATFORM_INVOLVED_REPLENISH', 'RETURN_ONLY_PLATFORM_INVOLVED_REPLENISH', 'RETURN_PLATFORM_INVOLVED_REPLENISH', 'EXCHANGE_PLATFORM_INVOLVED_REPLENISH',
]);
export const MESSAGE_APPLY_CODES = Object.freeze([
    'CANCEL_ORDER_PLATFORM_INVOLVED_LEAVE_MESSAGE', 'RETURN_ONLY_PLATFORM_INVOLVED_LEAVE_MESSAGE', 'RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', 'EXCHANGE_PLATFORM_INVOLVED_LEAVE_MESSAGE',
]);

// ═══════════ the negotiation's scenes (chunk 970.0bbe54c5 module 91253) ═══════════

/** The type choices the negotiate drawer offers (its three option objects: label, negotiateReturnsType, cargoStatus). */
export const NEGOTIATE_TYPES = Object.freeze({
    'refund-not-received': Object.freeze({ label: '仅退款 未收到货', negotiateReturnsType: 4, cargoStatus: 1 }),
    'refund-received': Object.freeze({ label: '仅退款 已收到货', negotiateReturnsType: 4, cargoStatus: 2 }),
    'return-refund': Object.freeze({ label: '退货退款', negotiateReturnsType: 1, cargoStatus: 0 }),
});
export const NEGOTIATE_TYPE_NAMES = Object.freeze(Object.keys(NEGOTIATE_TYPES));

/** The wire keys of each form class's getFormData (page order, snake_case as the request layer sends them). */
const AMOUNT_FIELDS = Object.freeze(['cargo_status', 'negotiate_returns_type', 'negotiate_returns_amount', 'negotiate_returns_reason', 'negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc']);
export const NEGOTIATE_FORM_FIELDS = Object.freeze({
    amount: AMOUNT_FIELDS,
    'exchange-return': Object.freeze([...AMOUNT_FIELDS, 'returns_address']),
    'exchange-choice': Object.freeze([...AMOUNT_FIELDS, 'negotiate_delay_days', 'returns_address']),
    'exchange-delay': Object.freeze(['negotiate_returns_type', 'cargo_status', 'negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc', 'negotiate_delay_days']),
    status: Object.freeze(['negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc', 'negotiate_returns_status']),
    desc: Object.freeze(['negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc']),
});

const scene = (constant, name, form, extra = {}) => Object.freeze({ constant, name, form, ...extra });
/**
 * The scenes of the page's table (§G7 of the round-19 spec, checked against module 91253's switch in `updateForm`): each a form class with its own fields and locks.
 *   type    'choose' — the three options (two when the order ships without logistics), the order's own type is the default; 'locked' — the order's own type, not editable;
 *           'return-refund' — the one option 退货退款; 'refund-only' — the two 仅退款 options; fixed types are the exchange forms'.
 *   reason  'follow' — locked at the order's reason until the type is changed (then chosen from the platform's list); 'locked'; 'free' — chosen, the order's reason is the default.
 *   form    'proof' (scene 28) is built by no one: the page requires proof photos.
 */
export const NEGOTIATE_SCENES = Object.freeze({
    1: scene('TYPE_MISTAKE', '售后类型选错', 'amount', { type: 'choose', reason: 'follow', typeChangeRequired: true }),
    2: scene('FREIGHT_COST', '运费', 'amount', { type: 'choose', reason: 'follow' }),
    3: scene('PARTIAL_REFUND', '部分退款', 'amount', { type: 'choose', reason: 'follow' }),
    4: scene('SLOW_LOGISTICS', '物流慢', 'status', { statusOptional: true, statusTip: 'cancel' }),
    5: scene('CONSUMER_KNOWN', '消费者已知', 'amount', { type: 'choose', reason: 'follow' }),
    6: scene('REFUND_CHANGE', '退款变更', 'amount', { type: 'locked', reason: 'locked' }),
    7: scene('RETURN_AND_REFUND', '退货退款', 'amount', { type: 'return-refund', reason: 'free' }),
    8: scene('OTHERS', '其它', 'amount', { type: 'choose', reason: 'follow' }),
    9: scene('EXCHANGE_TRANSFER_REFUND_ONLY', '换货转仅退款', 'amount', { type: 'refund-only', reason: 'free' }),
    10: scene('EXCHANGE_TRANSFER_RETURN', '换货转退货', 'exchange-return', { type: 'exchange-return', reason: 'free', address: true }),
    11: scene('EXCHANGE_WAIT_USER_SEND_TRANSFER_RETURN', '换货转退货（待买家寄回）', 'exchange-return', { type: 'exchange-return', reason: 'free', address: true }),
    12: scene('EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_TRANSFER_RETURN', '换货转退货（待商家收货发货）', 'exchange-return', { type: 'exchange-return', reason: 'free', address: true }),
    14: scene('EXCHANGE_WAIT_MERCHANT_SHIP_TRANSFER_RETURN', '换货转退货（待商家发货）', 'exchange-return', { type: 'exchange-return', reason: 'free', address: true }),
    15: scene('EXCHANGE_WAIT_AUDIT_DELAY_DAYS', '换货延期', 'exchange-delay', { type: 'exchange', delay: true }),
    16: scene('EXCHANGE_WAIT_USER_SEND_DELAY_DAYS', '换货延期（待买家寄回）', 'exchange-delay', { type: 'exchange', delay: true }),
    17: scene('EXCHANGE_WAIT_MERCHANT_RECEIVE_DELAY_DAYS', '换货延期（待商家收货）', 'exchange-delay', { type: 'exchange', delay: true }),
    19: scene('EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_DELAY_DAYS', '换货延期（待商家收货发货）', 'exchange-delay', { type: 'exchange', delay: true }),
    20: scene('EXCHANGE_WAIT_AUDIT_DELAY_DAYS_OR_TRANSFER_RETURNS', '换货延期或转退货（买家选）', 'exchange-choice', { type: 'exchange-return', reason: 'free', address: true, delay: true }),
    21: scene('EXCHANGE_WAIT_USER_SEND_DELAY_DAYS_OR_TRANSFER_RETURNS', '换货延期或转退货（待买家寄回）', 'exchange-choice', { type: 'exchange-return', reason: 'free', address: true, delay: true }),
    22: scene('EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_DELAY_DAYS_OR_TRANSFER_RETURNS', '换货延期或转退货（待商家收货发货）', 'exchange-choice', { type: 'exchange-return', reason: 'free', address: true, delay: true }),
    23: scene('EXCHANGE_WAIT_MERCHANT_RECEIVE_DELAY_DAYS_OR_TRANSFER_RETURNS', '换货延期或转退货（待商家收货）', 'exchange-choice', { type: 'exchange-return', reason: 'free', address: true, delay: true }),
    24: scene('NEGOTIATE_CANCEL_RETURNS', '协商取消退货', 'status', { statusTip: 'cancel-or-empty' }),
    25: scene('NEGOTIATE_REISSUE', '协商补发', 'status', { statusTip: 'cancel-or-empty' }),
    26: scene('INVITE_BUYERS_PROVIDE_PROOF_PHOTOS', '邀请买家补充凭证', 'desc', {}),
    27: scene('RETURN_FAST_CHANGE_AMOUNT_AFTER_RECEIVED', '收货后快速改金额', 'amount', { type: 'locked', reason: 'locked' }),
    28: scene('EXCHANGE_WAIT_MERCHANT_RECEIVE_TRANSFER_RETURN', '待商家收货时换货转退货', 'proof', { type: 'exchange-return', reason: 'free', address: true, proofRequired: true }),
});
export const NEGOTIATE_SCENE_NUMBERS = Object.freeze(Object.keys(NEGOTIATE_SCENES).map(Number));
/** The scenes this tool builds: every one the page has but 28, whose form requires proof photos (an upload is another write). */
export const BUILT_SCENES = Object.freeze(NEGOTIATE_SCENE_NUMBERS.filter((n) => NEGOTIATE_SCENES[n].form !== 'proof'));

/** The keys a negotiation body can carry, for the registry (the union over the built scenes and the page's own envelope keys). */
export const NEGOTIATE_BODY_KEYS = Object.freeze([...new Set([...Object.values(NEGOTIATE_FORM_FIELDS).flat(), 'negotiate_scene', 'returns_id', 'timeout_auto_reject_enabled'])]);

/** The words the page shows for a scene it cannot be completed without a photo. */
export const PROOF_CONFLICT = '需要上传凭证，本命令不支持';

// ═══════════ the registry's shape checks ═══════════

const RETURNS_ID = /^[A-Za-z0-9]{6,32}$/;
const ID_TEXT = /^[A-Za-z0-9_-]{1,64}$/;
const CONTINUE_FLAG = /^(ignore|confirm|bypass|force|skip|is_?confirm|is_?ignore)/i;
const continueFlagOf = (b) => Object.keys(b).find((k) => CONTINUE_FLAG.test(k));
const flagProblem = (k) => `the body carries ${k}: a continue / bypass flag, which this tool never raises (the page sets one only after the platform asked and the seller pressed 继续)`;
const emptyList = (v) => Array.isArray(v) && v.length === 0;
const noMoreThanTwoDecimals = (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** The seller's return-address record as the page sends it inside a negotiation: the raw row of GET after_sales/seller_address, snake_cased (every key a text, a number, a flag or null). */
const ADDRESS_KEYS = Object.freeze(['seller_address_record_id', 'delivery_default', 'seller_id', 'phone_area_code', 'landline_phone', 'code', 'version', 'aftersale_default', 'phone', 'country_name',
    'city_name', 'address', 'full_address', 'to_user_description', 'contact_name', 'province_name', 'town_name', 'landline_area_code', 'landline_extension_number', 'county_name', 'ship_needed']);
function addressProblem(a) {
    if (!isObject(a)) return 'returns_address must be the seller\'s return-address record (an object)';
    if (!wholeNumber(a.seller_address_record_id) || a.seller_address_record_id <= 0) return 'returns_address.seller_address_record_id must be the record\'s whole-number id';
    const stray = Object.keys(a).find((k) => !ADDRESS_KEYS.includes(k));
    if (stray !== undefined) return `returns_address carries ${stray}, which is not a field of the seller's address record`;
    for (const [k, v] of Object.entries(a)) {
        if (!(v === null || ['string', 'number', 'boolean'].includes(typeof v))) return `returns_address.${k} must be a text, a number, a flag or null`;
    }
    return null;
}

/** The (type, cargo) pairs a scene's form can produce. */
const TYPE_PAIRS = Object.freeze({
    choose: [[4, 1], [4, 2], [1, 0]], locked: [[4, 1], [4, 2], [1, 0]], 'return-refund': [[1, 0]], 'refund-only': [[4, 1], [4, 2]], 'exchange-return': [[1, 0]], exchange: [[2, 0]],
});

/**
 * 协商 create / update (aftersale.negotiate.create | update): the scene's own field set — no more, no fewer —, the values the form can give them, the timeout-auto-reject module at 0
 * (it is a switch that would refuse the buyer's after-sales on its own later: never turned on here), no proof photos, no continue flag.
 * @param {object} b  the wire body
 * @param {boolean} update  true for update_negotiate (negotiate_id, no package_id)
 */
export function negotiateProblem(b, update) {
    const flag = continueFlagOf(b);
    if (flag) return flagProblem(flag);
    const n = b.negotiate_scene;
    if (!wholeNumber(n) || !Object.hasOwn(NEGOTIATE_SCENES, n)) return `negotiate_scene must be a scene number of the page's table (${NEGOTIATE_SCENE_NUMBERS.join(', ')}) (got ${JSON.stringify(n)})`;
    const sc = NEGOTIATE_SCENES[n];
    if (sc.form === 'proof') return `scene ${n} (${sc.constant}) requires proof photos (negotiate_proof_photos: 「上传凭证」 is required by the page): an upload is another write, which is not built`;
    if (typeof b.returns_id !== 'string' || !RETURNS_ID.test(b.returns_id)) return 'returns_id must be the after-sales order\'s id (letters and digits, 6 to 32, as "xhs aftersales" lists it)';
    if (update) {
        if ('package_id' in b) return 'update_negotiate carries no package_id (the page adds it to create only)';
        const id = b.negotiate_id;
        if (!((typeof id === 'string' && ID_TEXT.test(id)) || (wholeNumber(id) && id > 0))) return 'negotiate_id must be the negotiation\'s id (the detail\'s negotiate_order[0].negotiate_id)';
    } else {
        if ('negotiate_id' in b) return 'create_negotiate carries no negotiate_id (the page adds it to update only)';
        if (typeof b.package_id !== 'string' || !ID_TEXT.test(b.package_id)) return 'package_id must be the order\'s package id (a text)';
    }
    if ('timeout_auto_reject_enabled' in b && b.timeout_auto_reject_enabled !== 0) {
        return 'timeout_auto_reject_enabled must be 0 or absent: 1 is the 协商超时自动拒绝 module, a switch that refuses the buyer\'s after-sales by itself later — not built, and its reason / proof photos are not either';
    }
    const fields = NEGOTIATE_FORM_FIELDS[sc.form];
    const envelope = ['negotiate_scene', 'returns_id', update ? 'negotiate_id' : 'package_id', 'timeout_auto_reject_enabled'];
    const stray = Object.keys(b).find((k) => !fields.includes(k) && !envelope.includes(k));
    if (stray !== undefined) return `scene ${n} (${sc.constant}) has no field ${stray}: its form sends ${fields.join(', ')}`;
    const optional = new Set(['negotiate_comment_desc', ...(sc.statusOptional ? ['negotiate_returns_status'] : [])]);
    const missing = fields.find((k) => !(k in b) && !optional.has(k));
    if (missing !== undefined) return `scene ${n} (${sc.constant}) needs ${missing}: its form always sends it`;
    // the values
    if ('negotiate_returns_type' in b) {       // the forms that have the type have the goods state too (both are in `fields`: the missing / stray checks above)
        const pairs = TYPE_PAIRS[sc.type];
        if (!pairs || !pairs.some(([t, c]) => t === b.negotiate_returns_type && c === b.cargo_status)) {
            return `scene ${n}: negotiate_returns_type ${JSON.stringify(b.negotiate_returns_type)} with cargo_status ${JSON.stringify(b.cargo_status)} is not a choice of this scene's form`
                + ` (${(pairs ?? []).map(([t, c]) => `${t}/${c}`).join(', ')})`;
        }
    }
    if ('negotiate_returns_amount' in b) {
        const a = b.negotiate_returns_amount;
        if (!finite(a) || a <= 0 || a > 1_000_000 || !noMoreThanTwoDecimals(a)) return `negotiate_returns_amount must be a number of 元 above 0 with at most two decimals, not above 1000000 (got ${JSON.stringify(a)}): the page sends 元, not 分`;
    }
    if ('negotiate_returns_reason' in b && !(wholeNumber(b.negotiate_returns_reason) && b.negotiate_returns_reason > 0)) return 'negotiate_returns_reason must be the platform\'s reason id (a whole number)';
    if (sc.form === 'desc') {
        if (b.negotiate_change_comment !== null) return 'negotiate_change_comment must be null for this scene (the form has no change text)';
    } else if (!(typeof b.negotiate_change_comment === 'string' && b.negotiate_change_comment.length <= 300)) {
        return 'negotiate_change_comment must be the form\'s change text (at most 300 characters)';
    }
    if (!text(b.merchant_comment, 300)) return 'merchant_comment must be the 协商文案: a text that is not empty (请输入协商文案), at most 300 characters';
    if ('negotiate_comment_desc' in b && !(typeof b.negotiate_comment_desc === 'string' && b.negotiate_comment_desc.length <= 1000)) return 'negotiate_comment_desc must be the scene\'s own text (at most 1000 characters)';
    if ('negotiate_returns_status' in b && b.negotiate_returns_status !== 5) return `negotiate_returns_status must be 5 (已取消), the only status the form offers (got ${JSON.stringify(b.negotiate_returns_status)})`;
    if ('negotiate_delay_days' in b && !(wholeNumber(b.negotiate_delay_days) && b.negotiate_delay_days >= 1 && b.negotiate_delay_days <= 30)) return 'negotiate_delay_days must be a whole number of days (1 to 30; the scene\'s own bounds are 3 to 7 unless the platform says otherwise)';
    if ('returns_address' in b) {
        const p = addressProblem(b.returns_address);
        if (p) return p;
    }
    return null;
}

/**
 * 补充举证 / 留言 (aftersale.arbitrate.evidence | message): POST after-sale/arbitrate/supply_proof. `type` 1 is the proof form (the gray form: only the words; the other form also names a
 * reason and a way to contact the buyer from the platform's config), 2 the message. Photos and files are [].
 */
export function supplyProofProblem(b, type) {
    const flag = continueFlagOf(b);
    if (flag) return flagProblem(flag);
    if (b.supply_proof_type !== type) return `supply_proof_type must be ${type} (${type === 1 ? '补充举证' : '留言'}) (got ${JSON.stringify(b.supply_proof_type)}): the other value is the other write`;
    if (typeof b.returns_id !== 'string' || !RETURNS_ID.test(b.returns_id)) return 'returns_id must be the after-sales order\'s id (letters and digits, 6 to 32)';
    if (typeof b.ticket_no !== 'string' || !/^[A-Za-z0-9_-]{4,64}$/.test(b.ticket_no)) return 'ticket_no must be the platform ticket of the intervention (the detail\'s ticket_no)';
    if (!text(b.supply_proof_desc, 200)) return 'supply_proof_desc must be the words (a text that is not empty, at most 200 characters)';
    if (!emptyList(b.proof_photos)) return 'proof_photos must be [] (a photo upload is another write, which is not built)';
    if (!emptyList(b.proof_files)) return 'proof_files must be [] (a file upload is another write, which is not built)';
    const form = ['reject_reason_desc', 'reject_reason_name', 'concat_user_type'];
    const present = form.filter((k) => k in b);
    if (type === 2 && present.length) return `a message has no ${present.join(', ')} (those belong to the non-gray proof form)`;
    if (present.length !== 0 && present.length !== form.length) return `${form.join(', ')} go together (the non-gray proof form sends all three, the gray form none)`;
    for (const k of present) if (!text(b[k], 100)) return `${k} must be a value the platform's supply_proof/config listed (a text, at most 100 characters)`;
    const stray = Object.keys(b).find((k) => !['supply_proof_desc', 'ticket_no', 'returns_id', 'supply_proof_type', 'proof_photos', 'proof_files', ...form].includes(k));
    return stray === undefined ? null : `the body carries ${stray}, which the page's form never sends`;
}

/** The freight reimbursement answer's money is 分 (times(100)); the page's own bounds: the amount of a change is 0 to 1000 元. */
export const FREIGHT_MAX_FEN = 100_000;

/**
 * 运费报销 (aftersale.freight_claim.agree | modify | reject): POST promiss/express/agree | modify | reject. Amounts are whole 分 and not above the page's own 1000 元; the reasons are
 * the box's (modify 100 characters, reject 200); the proof lists are []; the exchange forms' express_no / express_company_code are not built, and nor is ignore_warning.
 */
export function freightProblem(b, kind) {
    const flag = continueFlagOf(b);
    if (flag) return flagProblem(flag);
    if (typeof b.returns_id !== 'string' || !RETURNS_ID.test(b.returns_id)) return 'returns_id must be the after-sales order\'s id (letters and digits, 6 to 32)';
    const shapes = {
        agree: ['returns_id', 'approve_amount'],
        modify: ['returns_id', 'modified_amount', 'modify_reason', 'modified_proof_photos'],
        reject: ['returns_id', 'reject_reason', 'reject_proof_photos'],
    };
    const keys = shapes[kind];
    const stray = Object.keys(b).find((k) => !keys.includes(k));
    if (stray !== undefined) return `the body carries ${stray}: the ${kind} form sends ${keys.join(', ')} (express_no / express_company_code are the exchange form's and are not built)`;
    const missing = keys.find((k) => !(k in b));
    if (missing !== undefined) return `${missing} is missing: the ${kind} form always sends it`;
    const fen = (v, name) => (wholeNumber(v) && v >= 0 && v <= FREIGHT_MAX_FEN ? null : `${name} must be a whole number of 分 from 0 to ${FREIGHT_MAX_FEN} (1000 元, the page's own bound): the freight answer is in 分, not 元 (got ${JSON.stringify(v)})`);
    if (kind === 'agree') {
        const p = fen(b.approve_amount, 'approve_amount');
        return p ?? (b.approve_amount > 0 ? null : 'approve_amount must be above 0: it is the freight the platform computed for the buyer\'s return shipment');
    }
    if (kind === 'modify') {
        const p = fen(b.modified_amount, 'modified_amount');
        if (p) return p;
        if (!text(b.modify_reason, 100)) return 'modify_reason must be the words (not blank, at most 100 characters)';
        return emptyList(b.modified_proof_photos) ? null : 'modified_proof_photos must be [] (a photo upload is another write, which is not built)';
    }
    if (!text(b.reject_reason, 200)) return 'reject_reason must be the words (not blank, at most 200 characters)';
    return emptyList(b.reject_proof_photos) ? null : 'reject_proof_photos must be [] (a photo upload is another write, which is not built)';
}

/** The appeal's page constants (chunk 43.7955b3da module 74240: cX source types, cG channels, cZ duty statuses). */
export const APPEAL_SOURCE = 'pc-aftersale';
export const APPEAL_CHANNEL = 2;
export const APPEAL_STATUS = Object.freeze({ 0: '可申诉', 1: '申诉中', 2: '申诉成功', 3: '申诉失败', 4: '补充申诉超时', 5: '可补充申诉', 6: '超时未申诉', 100: '不可申诉' });
export const APPEAL_WAIT = 0;
export const APPEAL_IN_PROGRESS = 1;

/**
 * 申诉 (aftersale.appeal.submit): POST governance/traction/batch_appeal. camelCase on the wire — the page calls it with `transform: false`. The aftersale page's own constants:
 * channel 2 (ORDER_REFUND), source type "pc-aftersale", appeal type "1" ("2" is only for "pc-kf", another page); one duty; attachments [].
 */
export function appealProblem(b) {
    const flag = continueFlagOf(b);
    if (flag) return flagProblem(flag);
    const keys = ['summaryReason', 'orderId', 'compensateIds', 'appealReason', 'channel', 'sourceType', 'appealType', 'attchs'];
    const stray = Object.keys(b).find((k) => !keys.includes(k));
    if (stray !== undefined) return `the body carries ${stray}, which the page's appeal form never sends (it is camelCase: ${keys.join(', ')})`;
    const missing = keys.find((k) => !(k in b));
    if (missing !== undefined) return `${missing} is missing: the appeal form always sends it`;
    if (!text(b.summaryReason, 100)) return 'summaryReason must be one of the reasons the platform lists for this duty (a text)';
    if (typeof b.orderId !== 'string' || !ID_TEXT.test(b.orderId)) return 'orderId must be the order\'s package id (a text)';
    const ids = b.compensateIds;
    if (!Array.isArray(ids) || ids.length !== 1 || !((typeof ids[0] === 'string' && ID_TEXT.test(ids[0])) || (wholeNumber(ids[0]) && ids[0] > 0))) return 'compensateIds must be a list of exactly one duty id (the duty row\'s bizId): the batch form is not built';
    if (!text(b.appealReason, 200)) return 'appealReason must be the words (not blank, at most 200 characters)';
    if (b.channel !== APPEAL_CHANNEL) return `channel must be ${APPEAL_CHANNEL} (ORDER_REFUND), the after-sales page's own (got ${JSON.stringify(b.channel)})`;
    if (b.sourceType !== APPEAL_SOURCE) return `sourceType must be "${APPEAL_SOURCE}" (got ${JSON.stringify(b.sourceType)}): the other pages' appeals are not built`;
    if (b.appealType !== '1') return 'appealType must be "1" ("2" is for sourceType "pc-kf", the customer-service page: not built)';
    return emptyList(b.attchs) ? null : 'attchs must be [] (an attachment upload is another write, which is not built)';
}

/** The assistant's switch: strategy_id and change_status_type 1 启用 / 2 停用 / 3 删除. */
export const ASSISTANT_ACTIONS = Object.freeze({ enable: 1, disable: 2, delete: 3 });
export function assistantChangeProblem(b) {
    const flag = continueFlagOf(b);
    if (flag) return flagProblem(flag);
    const stray = Object.keys(b).find((k) => !['strategy_id', 'change_status_type'].includes(k));
    if (stray !== undefined) return `the body carries ${stray}: the page's switch sends strategy_id and change_status_type`;
    if (!(wholeNumber(b.strategy_id) && b.strategy_id > 0)) return 'strategy_id must be the strategy\'s whole-number id (the list row\'s strategyId)';
    return [1, 2, 3].includes(b.change_status_type) ? null : `change_status_type must be 1 (启用), 2 (停用) or 3 (删除) (got ${JSON.stringify(b.change_status_type)})`;
}
