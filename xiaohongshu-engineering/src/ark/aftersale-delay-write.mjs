// 售后 · 延长处理时间 (the 售后详情页's 「延长处理时间」 and 「延期」 buttons): the request that extends one after-sales order's handling time limit, the page's rule for when the
// button is there, and what the order must look like afterwards. Pure — no browser, no network.
//
// The same seller-facing button is two requests, by the order's type and state. Page code (fulfillmentaftersaleark: the detail page, chunk 43.7955b3da module 74240 `handleDelayHandle`
// and `openDelayModal`; the request wrappers are index.bc91e31f module 92077, the API table module 22448; the second call site of delay/handle is the refuse dialog's
// `handleDelayAction`, chunk 970.0bbe54c5 module 57940; the list page's detail drawer has a third, chunk 903.a08f89b7). No live request was ever captured or sent:
//
//   handle   POST after-sales/delay/handle                          page {returnsId} → wire {returns_id}      the button 延长处理时间 of a 已发货仅退款 order waiting for the seller's audit
//            (the platform's action code REFUND_ONLY_OPERATION_DELAY_HANDLE; the page's words: 「请确认是否延长处理时间。使用后，售后处理时效将延长至七天，请根据后续物流状态及时同意或拒绝退款」)
//   receive  POST after-sales/returns/<returnsId>/reception/delay   page {} (the id is in the path)           the button 延期 / 延长处理时间 of a 退货退款 / 换货 order waiting for the seller to receive
//            (action codes RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE and EXCHANGE_WAIT_RECEIVE_DELAY; the page's words: 「您可以发起一次收货延长，支持延长7天，请在延长后的时间内完成售后处理，
//            否则系统将自动为用户退款」, once only)
//
// Both go through the after-sales wrapper (no `transform:false`: snake_case on the wire; no `bill-type` header). Neither carries `updateAt`: the page does not send it for these two (the
// audit calls do), so the write guard refuses a body that has it. The page does not decide whether the button is there: the SERVER sends the order's `actions[]` and the page draws a
// button for a code it knows, disabled when `blocked` is true (the round-19 spec of the after-sales writes, §G0, kept outside the repository). So the tool reads the detail first and
// sends only when the code of this kind is there with blocked false.
//
// What "extended" means in the read-back (the page's own words, nothing else): handle → the audit deadline becomes the audit's start + 7 days (「延长至七天」: a total, so
// audit_infos.audit_deadline = audit_infos.audit_create_at + 7 days; before it the real orders seen had a 36-hour window: audit_deadline − audit_create_at = audit_deadline_duration_hours × 1 h);
// receive → auto_receive_deadline + 7 days (「支持延长7天」: an increment). Every time is epoch milliseconds (the real detail: 13-digit numbers; 0 = none). Neither amount has been seen
// live: a read-back that is not exactly that is ACCEPTED_UNVERIFIED with what was observed, never a failure and never a "success". The page has no way to shorten the limit: no undo.

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_APP, afterSaleAnswer, assertReturnsId } from './aftersales.mjs';

export { AFTERSALE_APP };

export const DAY_MS = 86_400_000;
export const DECLARED_DAYS = 7;
export const DECLARED_MS = DECLARED_DAYS * DAY_MS;

/** The two forms of the button. `actionCodes` are the codes that map to this request in the page (a code it does not know draws no button). */
export const DELAY_KINDS = Object.freeze({
    handle: Object.freeze({
        write: 'aftersale.delay.handle',
        label: '延长处理时间',
        orders: '已发货仅退款，待商家审核',
        actionCodes: Object.freeze(['REFUND_ONLY_OPERATION_DELAY_HANDLE']),
        mirrorCode: '3',
        field: 'audit_deadline',
        declared: '售后处理时效延长至七天: audit_deadline = audit_create_at + 7 days (页面: 使用后，售后处理时效将延长至七天)',
    }),
    receive: Object.freeze({
        write: 'aftersale.delay.receive',
        label: '延期',
        orders: '退货退款 / 换货，待商家收货',
        actionCodes: Object.freeze(['RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE', 'EXCHANGE_WAIT_RECEIVE_DELAY']),
        mirrorCode: '5',
        field: 'auto_receive_deadline',
        declared: '收货期限延长 7 天，只能一次: auto_receive_deadline + 7 days (页面: 支持延长7天)',
    }),
});

const KIND_NAMES = Object.freeze(Object.keys(DELAY_KINDS));
/** Every code in an order's action list that is about delaying: the page's own codes and the generic numbered ones the platform sends beside them (3 延长处理时间, 5 延期). */
const DELAY_ACTION_CODES = Object.freeze([...new Set([...Object.values(DELAY_KINDS).flatMap((k) => [...k.actionCodes, k.mirrorCode])])]);

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `handle` or `receive`; anything else is a usage error that names both and when each applies. */
export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${KIND_NAMES.map((n) => `${n} (${DELAY_KINDS[n].label}: ${DELAY_KINDS[n].orders})`).join(' or ')}`,
            'The platform decides which button an order has: "xhs aftersale --id <returns_id>" lists its action buttons (availableActions).');
    }
    return k;
}

/** The path (on the page's origin, "edith:/…") of the request of this kind; the id is the platform's (letters and digits), anything else is refused before it is put in a path. */
export function delayPath(kind, returnsId) {
    const id = assertReturnsId(returnsId);
    return checkKind(kind) === 'handle' ? 'edith:/after-sales/delay/handle' : `edith:/after-sales/returns/${id}/reception/delay`;
}

/** The body, as the page builds it and the wire carries it: handle {returns_id} (the page's {returnsId}), receive {} (the id is in the path). */
export function delayBody(kind, returnsId) {
    const id = assertReturnsId(returnsId);
    return checkKind(kind) === 'handle' ? { returns_id: id } : {};
}

// ── the order, as the detail answers it ──

/** An epoch-millisecond time, 0 for "none", null when the field is not there. A positive number that is not 13 digits long is a unit error (seconds), not a time. */
function deadline(value, name, id) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw changed(`after-sales order ${id}: ${name} is not a time in milliseconds (0 when it has none); nothing is judged on it`);
    if (value !== 0 && (value < 1e12 || value >= 1e14)) throw changed(`after-sales order ${id}: ${name} (${value}) is not epoch milliseconds (seconds, or not a time); a deadline in the wrong unit would make the extension unreadable`);
    return value;
}

const numberOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function readActions(list, id) {
    if (list === undefined) return null;
    if (!Array.isArray(list)) throw changed(`after-sales order ${id}: actions is not a list; a missing list is not "no actions"`);
    return list.map((t, i) => {
        if (!isObject(t)) throw changed(`after-sales order ${id}: action ${i + 1} is not an object`);
        return {
            code: typeof t.code === 'string' && t.code !== '' ? t.code : null,
            text: typeof t.text === 'string' ? t.text : null,
            blocked: typeof t.blocked === 'boolean' ? t.blocked : null,
            hint: typeof t.hint === 'string' && t.hint !== '' ? t.hint : null,
        };
    });
}

/**
 * The detail's answer → what the delay is judged and read back on. Strict about what the decision stands on (the order is the one asked for, a whole-number status and return
 * type, `actions` a list when it is there, every deadline a number of epoch milliseconds); lenient about what is only watched for side effects (amounts, the refund flag).
 * `actions` is null when the platform sent none (a finished or cancelled order has none: 7 of 7 seen) — not "no delay offered", but not stated.
 */
export function readDelayState(data, id) {
    const { afterSale: a, extra: x } = afterSaleAnswer(data, id, 'the after-sales detail');
    if (!Number.isInteger(a.status)) throw changed(`after-sales order ${id}: status is not a whole number; a missing status is not a state`);
    if (!Number.isInteger(a.return_type)) throw changed(`after-sales order ${id}: return_type is not a whole number`);
    const audit = x.audit_infos;
    if (audit !== undefined && audit !== null && !isObject(audit)) throw changed(`after-sales order ${id}: extra_info.audit_infos is not an object`);
    const hours = audit?.audit_deadline_duration_hours;
    return {
        returnsId: a.returns_id,
        status: a.status,
        returnType: a.return_type,
        updateAt: numberOrNull(a.update_at),
        refunded: typeof a.refunded === 'boolean' ? a.refunded : null,
        appliedAmount: numberOrNull(a.applied_amount),
        expectedRefundAmount: numberOrNull(a.expected_refund_amount),
        actions: readActions(a.actions, id),
        deadlines: {
            deadline_for_sort: deadline(a.deadline_for_sort, 'deadline_for_sort', id),
            auto_receive_deadline: deadline(a.auto_receive_deadline, 'auto_receive_deadline', id),
            fill_express_no_deadline: deadline(a.fill_express_no_deadline, 'fill_express_no_deadline', id),
            audit_deadline: deadline(audit?.audit_deadline, 'extra_info.audit_infos.audit_deadline', id),
            audit_create_at: deadline(audit?.audit_create_at, 'extra_info.audit_infos.audit_create_at', id),
        },
        auditWindowHours: numberOrNull(hours),
    };
}

// ── before the send ──

const cut = (text, n = 120) => ([...text].length > n ? `${[...text].slice(0, n).join('')}…` : text);
const describeAction = (a) => `${a.code}${a.blocked === true ? ' (blocked)' : a.blocked === false ? ' (enabled)' : ' (no blocked flag)'}`;

/**
 * Whether the delay of `kind` can be asked of this order now, and what it must be read back as. Returns one of
 *   { conflict }                  the platform does not offer it (or the order cannot be read back): nothing is sent;
 *   { atDesired: true, … }        the limit is already what the page says it becomes;
 *   { action, expected, … }       send it; `expected` is { field, before, value } — the deadline and the time it must read after.
 * Throws SCHEMA_MISMATCH for what is not there at all (a button without a blocked flag, an audit window that cannot be read).
 */
export function judgeDelay({ state, kind }) {
    const k = DELAY_KINDS[checkKind(kind)];
    if (state.actions === null) {
        return { conflict: `the platform sent no action buttons for this order (status ${state.status}; a finished or cancelled order has none): the 「${k.label}」 button is not offered` };
    }
    const named = state.actions.filter((a) => a.code !== null && k.actionCodes.includes(a.code));
    if (named.length === 0) {
        const others = state.actions.filter((a) => a.code !== null && DELAY_ACTION_CODES.includes(a.code));
        const otherKind = KIND_NAMES.find((n) => n !== kind && state.actions.some((a) => DELAY_KINDS[n].actionCodes.includes(a.code) && a.blocked === false));
        const seen = others.length ? `; it does carry ${others.map(describeAction).join(', ')}` : '';
        const hint = otherKind ? `; the platform offers the other form for this order: --kind ${otherKind} (${DELAY_KINDS[otherKind].label})` : '';
        return { conflict: `the platform does not offer 「${k.label}」 (${k.actionCodes.join(' / ')}) for this order${seen}${hint}` };
    }
    for (const a of named) {
        if (a.blocked === null) throw changed(`after-sales order ${state.returnsId}: the action ${a.code} has no boolean blocked flag; whether the platform enables it is not known`);
    }
    const enabled = named.find((a) => a.blocked === false);
    const action = enabled === undefined ? named[0] : enabled;
    if (action.blocked !== false) {
        return { conflict: `the platform shows 「${action.text ?? k.label}」 (${action.code}) disabled (blocked)${action.hint ? `: ${cut(action.hint)}` : ''}` };
    }
    const generic = state.actions.find((a) => a.code === k.mirrorCode);
    const mirror = generic === undefined ? null : generic;
    if (k.field === 'auto_receive_deadline') {
        const before = state.deadlines.auto_receive_deadline;
        if (before === null) throw changed(`after-sales order ${state.returnsId}: the detail has no auto_receive_deadline; the extension of 「${k.label}」 could not be read back`);
        if (before === 0) return { conflict: 'auto_receive_deadline is 0 (the order has no auto-receive deadline): there is nothing to extend, and an extension could not be read back' };
        return { action, mirror, expected: { field: k.field, before, value: before + DECLARED_MS } };
    }
    const { audit_deadline: end, audit_create_at: start } = state.deadlines;
    if (end === null || start === null) throw changed(`after-sales order ${state.returnsId}: extra_info.audit_infos has no audit_deadline and audit_create_at; the extension of 「${k.label}」 could not be read back`);
    if (end === 0 || start === 0) return { conflict: 'the audit deadline is 0 (the order has none): there is nothing to extend, and an extension could not be read back' };
    if (end < start) throw changed(`after-sales order ${state.returnsId}: audit_deadline is earlier than audit_create_at; the audit window is not readable`);
    if (end - start >= DECLARED_MS) return { action, mirror, atDesired: true, expected: { field: k.field, before: end, value: end } };
    return { action, mirror, expected: { field: k.field, before: end, value: start + DECLARED_MS } };
}

// ── after the send ──

/** What a read-back must show: the order is this one, and its deadline is exactly what the page says it becomes. */
export const requestedAfter = (judged, returnsId) => ({ returnsId, [judged.expected.field]: judged.expected.value });

export const observedAfter = (state, judged) => ({ returnsId: state.returnsId, [judged.expected.field]: state.deadlines[judged.expected.field] });

/** Beijing time as text (the platform's times are epoch milliseconds; the page shows Beijing time). */
export const beijing = (ms) => (typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? new Date(ms + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19) : null);
const hoursOf = (ms) => Math.round((ms / 3_600_000) * 100) / 100;

/**
 * What the order shows before and after, for the row: the deadline that was extended (with the amount in hours), the other deadlines, the delay button after, the time the order
 * was last changed. Only reported: the judgement is the deadline's value (requestedAfter / observedAfter).
 */
export function describeDelay({ before, after, judged, kind }) {
    const k = DELAY_KINDS[checkKind(kind)];
    const field = judged.expected.field;
    const b = before.deadlines[field];
    const a = after.deadlines[field];
    const shown = after.actions === null ? undefined : after.actions.find((t) => t.code !== null && k.actionCodes.includes(t.code));
    return {
        deadline: {
            field, before: b, beforeAt: beijing(b), after: a, afterAt: beijing(a),
            extendedHours: typeof a === 'number' && typeof b === 'number' ? hoursOf(a - b) : null,
            declaredHours: hoursOf(judged.expected.value - b),
        },
        deadlinesAfter: after.deadlines,
        auditWindowHours: { before: before.auditWindowHours, after: after.auditWindowHours },
        genericButtonBefore: judged.mirror ? { code: judged.mirror.code, blocked: judged.mirror.blocked } : null,
        updatedAt: { before: before.updateAt, after: after.updateAt },
        button: after.actions === null ? { stated: false } : { stated: true, offered: shown !== undefined, blocked: shown === undefined ? null : shown.blocked },
    };
}

/** What moved that nobody asked to move: the order's status or type, the refund flag, the amounts. A delay changes none of them. */
export function movedUnasked(before, after) {
    const moved = [];
    for (const [name, key] of [['status', 'status'], ['return_type', 'returnType'], ['refunded', 'refunded'], ['applied_amount', 'appliedAmount'], ['expected_refund_amount', 'expectedRefundAmount']]) {
        if (before[key] !== after[key]) moved.push(name);
    }
    return moved;
}

/**
 * The platform's "no" inside an ok answer: the page reads `success === false` and the message of the data it gets back (the receive form does; the audit form does not look). Returns
 * the platform's words, or null when it did not say no.
 */
export function refusalOf(data) {
    if (!isObject(data) || data.success !== false) return null;
    const words = [data.message, data.msg].find((w) => typeof w === 'string' && w !== '');
    return words === undefined ? '(no message)' : words;
}
