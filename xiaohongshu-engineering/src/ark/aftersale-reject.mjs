// 售后 · 拒绝 (the 售后详情页's 「拒绝」 dialog): the two requests that REFUSE an after-sales order, the page's rules for when the button is there and what the dialog needs, and what the
// order must look like afterwards. Pure — no browser, no network.
//
// A refusal is told to the buyer at once, and the buyer may then ask the platform to step in; the page has no way to take it back (「拒绝即时通知买家，买家可申请平台介入」). Page code
// (fulfillmentaftersaleark: the dialog is chunk 43.7955b3da module 74240 RefuseModal — `fromAudit` at @162291, handleRefuse @197298 —; the store behind it is chunk 970.0bbe54c5 module 85322,
// handleRefuseBase @386156; the two wrappers are index.bc91e31f module 61355 and module 28512 @18501; the reasons read is the existing `aftersale-negotiation --view reasons`). No request of
// these two was ever captured or sent:
//
//   audit    POST after-sales/audit_with_dialog/<returnsId>   page {auditResult: 500, returnsId, reason, auditDescription, shipNeeded: -1, rejectProofPhotos, updateAt, ignoreWarning, rejectInstruction}
//                                                              wire {audit_result, returns_id, reason, audit_description, ship_needed, reject_proof_photos, update_at, ignore_warning, reject_instruction}
//            the order is NOT waiting for the receipt (status ≠ 3): 「拒绝申请」
//   receive  POST after-sales/returns/<returnsId>/reception/reject_with_dialog   page {reason, description, rejectProofPhotos, ignoreWarning, rejectInstruction}
//            the order waits for the seller's receipt (status 3): 「拒绝收货」
//
// What the page does that this tool does NOT (each a decision, written down so the operator can change it):
//   * the page first asks POST after-sales/reject-warning-check {returnsId, description} — the text the seller typed — and sends the warning it gets back as `rejectInstruction` ("" when
//     there is none). The task's rule is that this check is not called and `reject_instruction` is not sent; the platform may therefore answer with a `reject_dialog` (a second confirmation)
//     where the page would have shown the warning under the text box. That answer is FAILED with the platform's words — the tool never raises `ignoreWarning` (the page's 「继续提交」);
//   * the proof photos (`rejectProofPhotos`, ≤ 3, jpg / png, < 5 MB each, required when the chosen reason's `photoNeeded` is true) need the upload permit and the object store: another
//     write. `reject_proof_photos` is always [], so a reason that needs photos is STATE_CONFLICT (read live 2026-10-13: every reason of the account's two orders read says photo_needed true);
//   * the buttons *_REJECT_RECOMMEND (the page first reads the platform's recommended solution and may show it instead of the dialog) and *_REJECT_GUIDANCE (the negotiate drawer) are
//     other flows; only the six *_REJECT buttons that open the dialog are served. 未发货仅退款's 「拒绝」 (CANCEL_ORDER_AUDIT_REJECT_FILL_EXPRESS) has no refuse request at all: the only way
//     to refuse it is to ship the order.

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_APP, assertReturnsId } from './aftersales.mjs';
import { STATUS, assertBlockedFlags, confirmOf, describeAction, noButtonsConflict, statusName, typeName } from './aftersale-action-state.mjs';

export { AFTERSALE_APP };

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 售后 detail page and compare. Nothing was sent.' });
const cut = (t, n) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** The six buttons that open the refuse dialog (chunk 970.0bbe54c5 module 10825: handler openRefuseModal), and the stage each is drawn for. */
export const REJECT_CODES = Object.freeze({
    REFUND_ONLY_OPERATION_REJECT: 'audit', RETURN_WAIT_AUDIT_REJECT: 'audit', CANCEL_ORDER_AUDIT_REJECT: 'audit', EXCHANGE_AUDIT_REJECT: 'audit',
    RETURN_WAIT_RECEIVE_REJECT: 'receive', EXCHANGE_WAIT_RECEIVE_REJECT: 'receive',
});
/** The refuse buttons of the other flows (handler handleRejectRecommend: reads the platform's recommended solution first; openRefuseNegotiateModal: the negotiate drawer). */
export const RECOMMEND_CODES = Object.freeze(['REFUND_ONLY_WAIT_AUDIT_REJECT_RECOMMEND', 'RETURN_WAIT_AUDIT_REJECT_RECOMMEND', 'RETURN_WAIT_RECEIVE_REJECT_RECOMMEND']);
export const GUIDANCE_CODES = Object.freeze(['RETURN_WAIT_AUDIT_REJECT_GUIDANCE', 'REFUND_ONLY_WAIT_AUDIT_REJECT_GUIDANCE']);
/** 未发货仅退款's 「拒绝」 (handler handleUnDeliverRefundRefuse): no refuse request — the page says 「仅可通过填写发货物流信息驳回买家的未发货仅退款申请」 and goes to the shipping page. */
export const FILL_EXPRESS_CODE = 'CANCEL_ORDER_AUDIT_REJECT_FILL_EXPRESS';

/** reject_reason_type of the reasons read: 1 AUDIT_REJECT, 2 RECEIVE_REJECT (the page's constants, module 55476 fM). */
export const REASON_TYPE = Object.freeze({ audit: 1, receive: 2 });
/** What the refuse dialog takes: 拒绝说明 at least 10 characters after a trim (「请至少输入10个字符」), the box's maxlength 100. */
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 100;
/** The statuses an order shows after a refusal: 9 已拒绝 (9001 the receipt refused, the buyer handling it) and 14 平台介入中 (the buyer may ask the platform to step in at once). */
export const REFUSED_STATUSES = Object.freeze([STATUS.REFUSED, STATUS.WAITING_RECEIVE_REJECTED, STATUS.PLATFORM_INVOLVED]);

export const REJECT_KINDS = Object.freeze({
    audit: Object.freeze({
        write: 'aftersale.audit.reject', label: '拒绝申请', orders: '待商家审核（status 1，换货 / 退货 / 仅退款）',
        declared: '页面：您的拒绝说明会展示于用户退换货详情页；拒绝即时通知买家，买家可申请平台介入处理',
    }),
    receive: Object.freeze({
        write: 'aftersale.reception.reject', label: '拒绝收货', orders: '待商家收货（status 3，退货退款 / 换货）',
        declared: '页面：您的拒绝说明会展示于用户退换货详情页；拒绝即时通知买家，买家可申请平台介入处理',
    }),
});
export const REJECT_KIND_NAMES = Object.freeze(Object.keys(REJECT_KINDS));

export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!REJECT_KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${REJECT_KIND_NAMES.map((n) => `${n} (${REJECT_KINDS[n].label}: ${REJECT_KINDS[n].orders})`).join(' | ')}`,
            'The page sends an order in status 3 (待商家收货) through the receipt refusal and every other through the audit refusal: "xhs aftersale --id <returns_id>" shows the status; a wrong --kind is refused after the order is read, nothing is sent.');
    }
    return k;
}

/** The reject reason id: the platform's own number (the reasons read lists them), digits only. */
export function checkReason(value) {
    const s = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!/^[1-9]\d{0,9}$/.test(s)) throw usageError('--reason is required: the platform\'s reject reason id of this order ("xhs aftersale-negotiation --id <returns_id> --view reasons" lists them with their names)');
    return Number(s);
}

/** 拒绝说明: at least 10 characters (code points, after a trim — stricter than the page's UTF-16 count), at most 100 (UTF-16 units, as the page's box counts). Sent as given. */
export function checkDescription(value) {
    if (typeof value !== 'string') throw usageError(`--description is required: the 拒绝说明 shown to the buyer (at least ${DESCRIPTION_MIN} characters, at most ${DESCRIPTION_MAX})`);
    const trimmed = value.trim();
    if ([...trimmed].length < DESCRIPTION_MIN) throw usageError(`--description has ${[...trimmed].length} characters after a trim; the page asks for at least ${DESCRIPTION_MIN} (请至少输入10个字符)`);
    if (value.length > DESCRIPTION_MAX) throw usageError(`--description has ${value.length} characters; the page's box takes at most ${DESCRIPTION_MAX}`);
    return value;
}

// ── requests ──

export function rejectPath(kind, returnsId) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    return k === 'audit' ? `edith:/after-sales/audit_with_dialog/${id}` : `edith:/after-sales/returns/${id}/reception/reject_with_dialog`;
}

/** The body as the wire carries it, in the order the page's object has its keys. No `reject_instruction` (the warning check is not called), no proof photos, `ignore_warning` false. */
export function rejectBody(kind, returnsId, { reason, description, updateAt = null }) {
    const k = checkKind(kind);
    const id = assertReturnsId(returnsId);
    if (k === 'audit') {
        return { audit_result: 500, returns_id: id, reason, audit_description: description, ship_needed: -1, reject_proof_photos: [], update_at: updateAt, ignore_warning: false };
    }
    return { reason, description, reject_proof_photos: [], ignore_warning: false };
}

// ── the page's rules ──

/** The page's choice between the two requests (RefuseModal: `fromAudit = returnStatus !== RECEIVED_PENDING`). */
export const stageOf = (status) => (status === STATUS.RECEIVED_PENDING ? 'receive' : 'audit');

/**
 * Whether the refusal of `kind` can be asked of this order now — before the reasons are read. One of
 *   { atDesired }      the audit refusal is already in place with this reason and these words: nothing is sent;
 *   { conflict }       the platform does not offer it (or it is another flow, or the order is one this tool does not serve): nothing is sent;
 *   { action, stage }  the dialog's button is there, enabled, for the stage `kind` names.
 * Throws SCHEMA_MISMATCH for what is not there at all (a button without a blocked flag, a status the dialog was not seen for, no update_at for the audit form).
 */
export function judgeReject({ state, kind, reasonId, description }) {
    const wanted = checkKind(kind);
    const k = REJECT_KINDS[wanted];
    const id = state.returnsId;
    // the audit refusal is already there: the order is refused and its audit_infos carry this reason and these words (what a first run of this command, a lost answer, left)
    if (wanted === 'audit' && REFUSED_STATUSES.includes(state.status) && state.audit.reason === reasonId && state.audit.description === description) {
        return { atDesired: true, kind: wanted, stage: 'audit' };
    }
    if (state.actions === null) return { conflict: noButtonsConflict(state, '拒绝') };
    const fill = state.actions.find((a) => a.code === FILL_EXPRESS_CODE);
    if (fill !== undefined && !state.actions.some((a) => a.code !== null && Object.hasOwn(REJECT_CODES, a.code))) {
        return {
            conflict: `the platform offers ${FILL_EXPRESS_CODE} for this order (未发货仅退款's 「拒绝」): the refuse dialog does not exist for it — the page says 「仅可通过填写发货物流信息驳回买家的未发货仅退款申请」 `
                + 'and goes to the shipping page, so the only way to refuse it is to ship the order (the shipping command, order-ship, is not built yet)',
        };
    }
    const named = state.actions.filter((a) => a.code !== null && Object.hasOwn(REJECT_CODES, a.code));
    if (named.length === 0) {
        const flows = state.actions.filter((a) => a.code !== null && (RECOMMEND_CODES.includes(a.code) || GUIDANCE_CODES.includes(a.code)));
        const seen = state.actions.filter((a) => a.code !== null && /REJECT|REFUSE/.test(a.code)).map(describeAction);
        const why = flows.length
            ? `; the platform offers the refusal through another flow (${flows.map((a) => a.code).join(', ')}: the recommended-solution read, or the negotiate drawer), which this tool does not drive`
            : '';
        return { conflict: `the platform does not offer 「拒绝」 (${Object.keys(REJECT_CODES).join(' / ')}) for this order${seen.length ? `; it does carry ${seen.join(', ')}` : ''}${why}` };
    }
    assertBlockedFlags(named, id);
    const enabled = named.filter((a) => a.blocked === false);
    if (enabled.length === 0) {
        const a = named[0];
        return { conflict: `the platform shows 「${a.text ?? '拒绝'}」 (${a.code}) disabled (blocked)${a.hint ? `: ${cut(a.hint, 160)}` : ''}` };
    }
    if (state.status !== STATUS.CHECK_PENDING && state.status !== STATUS.RECEIVED_PENDING) {
        throw changed(`after-sales order ${id}: the platform offers 「拒绝」 for status ${state.status} (${statusName(state.status)}), which has not been seen (the dialog's buttons are drawn for 待商家审核 and 待商家收货); nothing is judged`);
    }
    const stage = stageOf(state.status);
    if (stage !== wanted) {
        return { conflict: `the page sends an order in ${statusName(state.status)} (status ${state.status}, ${typeName(state.returnType)}) through the ${stage === 'audit' ? 'audit refusal (--kind audit, 拒绝申请)' : 'receipt refusal (--kind receive, 拒绝收货)'}, not --kind ${wanted}` };
    }
    const consistent = enabled.filter((a) => REJECT_CODES[a.code] === stage);
    if (consistent.length === 0) {
        return { conflict: `the platform's enabled button (${enabled.map((a) => a.code).join(', ')}) is drawn for the ${REJECT_CODES[enabled[0].code]} stage and the order is in ${statusName(state.status)} (status ${state.status}): they disagree, so nothing is sent` };
    }
    if (wanted === 'audit' && state.updateAt === null) {
        throw changed(`after-sales order ${id}: the detail has no update_at; the audit refusal carries it back as its lock token and is not sent without it`);
    }
    const action = consistent[0];
    return { action, stage, kind: wanted, confirm: confirmOf(action), alternatives: consistent.slice(1).map((a) => a.code), label: k.label };
}

/**
 * The chosen reason against the platform's list for this order (`rejectReasonsOf` of src/ark/aftersale-negotiation.mjs): it must be in it, and it must not need proof photos.
 * `photoNeeded` absent is SCHEMA_MISMATCH (the page's `!!selectedReason.photoNeeded` reads it as "no", which is a display default, not the platform's statement).
 */
export function judgeReason({ reasons, reasonId }) {
    const r = reasons.find((x) => x.rejectReasonId === reasonId);
    if (r === undefined) {
        const offered = reasons.map((x) => `${x.rejectReasonId} ${x.rejectReasonName}`);
        return { conflict: `reason ${reasonId} is not one the platform offers for this order (${offered.length ? offered.join('; ') : 'it offers none'})` };
    }
    if (typeof r.photoNeeded !== 'boolean') {
        throw changed(`the reject reason ${reasonId} (${r.rejectReasonName}) does not say whether it needs proof photos (photo_needed); the page's own fallback for that is "no", which is not the platform's statement`);
    }
    if (r.photoNeeded) {
        return { conflict: `该原因要凭证图片，本命令不支持上传: the reason ${reasonId} (${r.rejectReasonName}) needs proof photos (photo_needed true), and uploading them is another write (the upload permit, then the object store); refuse on the page` };
    }
    return { reason: r };
}

/**
 * The platform's second confirmation in an answer body (the page reads `err.data.reject_dialog || err.data.data.reject_dialog`, `err.data` being the answer body, and the code from `err.data.code || err.data.data.code`): its
 * title, its content and the buttons it would offer (code and text) — the platform's own words, shown so the operator can see what it asked; never answered. null when there is none.
 */
export function dialogOf(body) {
    const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const found = [body?.reject_dialog, body?.data?.reject_dialog, body?.data?.data?.reject_dialog].find(isObject);
    if (found === undefined) return null;
    const text = (v) => (typeof v === 'string' && v !== '' ? cut(v, 400) : null);
    // the page's `err.data.code || err.data.data.code`: the body's own code first, a 0 (or none) falling through to the data's
    const codes = [body?.code, body?.data?.code].filter((c) => Number.isInteger(c) && c !== 0);
    return {
        code: codes.length ? codes[0] : null, title: text(found.title), content: text(found.content),
        operations: (Array.isArray(found.operations) ? found.operations : []).filter(isObject).map((o) => ({ code: text(o.code), text: text(o.text) })),
    };
}

// ── after the send ──

/**
 * What a read-back must show. The order is refused (status 9, 9001 or 14: see REFUSED_STATUSES). For the audit refusal the detail's audit_infos is expected to carry the reason id and the
 * seller's words (audit_reason / audit_description) — the field names say so, no refused order has been read, so a read-back that does not show them is "not found", never a match.
 * The receipt refusal has no field known to carry them: they are listed as not verifiable by the command.
 */
export function requestedAfter({ kind, reasonId, description }, returnsId) {
    const req = { returnsId, refused: true };
    if (kind === 'audit') {
        req.reason = reasonId;
        req.description = description === '' ? '' : 'as sent';
    }
    return req;
}

export function observedAfter(state, { kind, description }) {
    const observed = { returnsId: state.returnsId, refused: REFUSED_STATUSES.includes(state.status) };
    if (kind === 'audit') {
        if (state.audit.reason !== null) observed.reason = state.audit.reason;
        if (state.audit.description !== null) observed.description = state.audit.description === description ? 'as sent' : 'differs';
    }
    return observed;
}

/** What is sent and cannot be read back, for the rows' `cannotVerify` (the receipt refusal: where the platform keeps the reason and the words is not known). */
export function unverifiableOf(kind) {
    if (kind === 'audit') return [];
    return [
        { field: 'reason', reason: 'no field of the detail is known to carry the reason of a refused receipt (audit_infos.audit_reason is the audit stage\'s); the status is what is read back' },
        { field: 'description', reason: 'no field of the detail is known to carry the words of a refused receipt; they are shown to the buyer, not read back' },
    ];
}

/** What moved that nobody asked to move: the type, the buyer's amount, and a refund (a refusal must not refund). */
export function movedUnasked(before, after) {
    const moved = [];
    if (before.returnType !== after.returnType) moved.push('return_type');
    if (before.appliedAmount !== after.appliedAmount) moved.push('applied_amount');
    if (before.refunded !== after.refunded) moved.push('refunded');
    return moved;
}

const codesOf = (state) => (state.actions === null ? null : state.actions.filter((a) => a.code !== null).map((a) => a.code));

export function describeReject({ before, after, judged, reason }) {
    return {
        status: { before: before.status, beforeName: statusName(before.status), after: after.status, afterName: statusName(after.status) },
        refused: REFUSED_STATUSES.includes(after.status),
        returnType: { before: before.returnType, after: after.returnType },
        updateAt: { before: before.updateAt, after: after.updateAt },
        actions: { before: codesOf(before), after: codesOf(after) },
        reason: { id: reason.rejectReasonId, name: reason.rejectReasonName, observed: after.audit.reason },
        button: { code: judged.action.code, text: judged.action.text, confirm: judged.confirm },
        auditInfos: { result: after.audit.result, hasDescription: after.audit.description !== null },
    };
}

export const REJECT_UNITS = Object.freeze({
    status: 'after-sales status codes (src/ark/aftersales.mjs RETURN_STATUS): 1 待商家审核, 3 待商家收货, 9 已拒绝, 9001 已拒绝 (收货被拒), 14 平台介入中',
    reason: 'the platform\'s own reject reason id (reject_reason_id of GET after-sales/reject-reasons/<id>/v2)',
    time: 'epoch milliseconds (update_at is the order\'s last-change time, sent back as the audit refusal\'s lock token)',
});
