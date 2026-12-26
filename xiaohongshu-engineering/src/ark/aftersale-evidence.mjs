// 售后 · 平台介入的举证与留言 (the 售后详情页's 「补充举证」 and 「留言」 of a return the platform stepped into — status 14 平台介入中): the one request both are, the page's form for each, and what
// the dispute's record must show afterwards. Pure — no browser, no network.
//
// What the seller writes here goes to the PLATFORM's arbitration: "提交后不可撤回，平台据此裁决" — the platform may rule against the seller, and a ruling can move money. The buyer's side is
// told through the ticket. There is no way to withdraw a proof or a message on the page (undo null).
//
// Page code (fulfillmentaftersaleark, chunk 43.7955b3da module 74240): the request `cp` (POST after-sale/arbitrate/supply_proof, transform true: snake_case, no bill-type); the message
// drawers `MessageDrawer` (@208261) and `MessageDrawerNew` (@~395000, the one shown when the detail says `routeToDispute`), the proof drawer `cT` (@~217300, the gray form when
// `isGray` = `!!routeToDispute`, @405250), the buttons handleProofApply / handleMessageApply (@146040, gated by the detail's actions and, for the proof, by the gray
// AFTERSALE_ARBITRATE_MODULE) and the config read `cB` (GET after-sale/arbitrate/supply_proof/config). No request of these was ever captured or sent: no return of the account is under
// platform intervention, none has a ticket.
//
//   message   POST after-sale/arbitrate/supply_proof {supply_proof_desc, ticket_no, returns_id, supply_proof_type: 2, proof_photos: [], proof_files: []}
//   evidence  POST after-sale/arbitrate/supply_proof {[reject_reason_desc, reject_reason_name,] supply_proof_desc, proof_photos: [], proof_files: [], [concat_user_type,]
//                                                     supply_proof_type: 1, ticket_no, returns_id}       (the bracketed keys are the non-gray form's, chosen from the config)
//
// What is built and what is not: the words (≤ 200 characters, required) and, in the non-gray form, a reason and a way to contact the buyer chosen from the platform's own config
// lists. The photos and files (≤ 3 files of 10 MB, ≤ 9 photos of 5 MB; both "非必填") are another write — their lists are [] — so nothing here needs an upload.

import { usageError } from '../errors.mjs';
import { toWire } from './wire-case.mjs';
import { MESSAGE_APPLY_CODES, PROOF_APPLY_CODES, changed, either, wordsOf } from './aftersale-forms-write.mjs';
import { assertBlockedFlags, describeAction, noButtonsConflict, STATUS } from './aftersale-action-state.mjs';

export { AFTERSALE_APP } from './aftersales.mjs';
export const SUPPLY_PROOF_PATH = 'edith:/after-sale/arbitrate/supply_proof';
export const WORDS_MAX = 200;

/** The two forms of the one request: `type` is the page's supplyProofType, `codes` the buttons that open its drawer. */
export const EVIDENCE_KINDS = Object.freeze({
    message: Object.freeze({ write: 'aftersale.arbitrate.message', label: '留言', type: 2, codes: MESSAGE_APPLY_CODES, button: '留言（*_PLATFORM_INVOLVED_LEAVE_MESSAGE）' }),
    evidence: Object.freeze({ write: 'aftersale.arbitrate.evidence', label: '补充举证', type: 1, codes: PROOF_APPLY_CODES, button: '补充举证（*_PLATFORM_INVOLVED_REPLENISH）' }),
});
export const EVIDENCE_KIND_NAMES = Object.freeze(Object.keys(EVIDENCE_KINDS));

export function checkKind(value) {
    const k = typeof value === 'string' ? value.trim() : '';
    if (!EVIDENCE_KIND_NAMES.includes(k)) {
        throw usageError(`--kind is required: ${EVIDENCE_KIND_NAMES.map((n) => `${n} (${EVIDENCE_KINDS[n].label})`).join(' | ')}`,
            'Both are the same request with a different supply_proof_type; the buttons the platform offers are in "xhs aftersale --id <returns_id>" (availableActions).');
    }
    return k;
}

/** The operator's inputs → { kind, text, rejectReason, concatUserType }. The two values of the non-gray form are checked against the platform's config after the order is read. */
export function evidenceOptions(opts = {}) {
    const kind = checkKind(opts.kind);
    const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
    const text = wordsOf(opts.text === undefined ? undefined : String(one(opts.text)), { name: 'the words sent to the platform', option: '--text', max: WORDS_MAX });
    const pick = (v, flag) => {
        if (v === undefined) return null;
        const s = String(one(v)).trim();
        if (s === '' || s.length > 100) throw usageError(`${flag} takes one of the names the platform lists in its supply_proof/config (1 to 100 characters)`);
        return s;
    };
    const rejectReason = pick(opts['reject-reason'], '--reject-reason');
    const concatUserType = pick(opts['concat-user-type'], '--concat-user-type');
    if (kind === 'message' && (rejectReason !== null || concatUserType !== null)) {
        throw usageError('--reject-reason and --concat-user-type belong to --kind evidence (the non-gray proof form); a message has only the words');
    }
    return { kind, text, rejectReason, concatUserType };
}

/**
 * The page's body, camelCase as the page builds it, then the wire's (snake_case). `gray` says which form: the gray one has only the words; the other adds the reason (both its
 * `rejectReasonDesc` and `rejectReasonName` are the config entry's `name`) and the way to contact the buyer. `newDrawer` — the message the detail shows with routeToDispute — builds
 * the same keys in the form library's order (the words first, the ticket after).
 */
export function supplyProofBody({ kind, text, ticketNo, returnsId, gray = true, rejectReason = null, concatUserType = null, newDrawer = false }) {
    const k = EVIDENCE_KINDS[checkKind(kind)];
    let page;
    if (k.type === 2) {
        page = newDrawer
            ? { supplyProofDesc: text, proofPhotos: [], proofFiles: [], supplyProofType: 2, ticketNo, returnsId }
            : { supplyProofDesc: text, ticketNo, returnsId, supplyProofType: 2, proofPhotos: [], proofFiles: [] };
    } else {
        page = {};
        if (!gray) { page.rejectReasonDesc = rejectReason; page.rejectReasonName = rejectReason; }
        page.supplyProofDesc = text;
        page.proofPhotos = [];
        page.proofFiles = [];
        if (!gray) page.concatUserType = concatUserType;
        page.supplyProofType = 1;
        page.ticketNo = ticketNo;
        page.returnsId = returnsId;
    }
    return { page, wire: toWire(page) };
}

/** The preview's body: what the operator gave; the ticket and the form (gray or not) are read at --execute. */
export const previewBody = ({ kind, text, returnsId }) => supplyProofBody({ kind, text, ticketNo: null, returnsId, gray: true }).wire;

/**
 * The supply-proof config's answer (the proof drawer's form description) → { examples, rejectReasons, concatUserTypes, bannerStated }. Every list is optional and typed when
 * present (the page maps a missing one to [] — a display default, so here it is `null`, "not stated"); `requireProofDesc` is the platform's banner for the form (the page renders it
 * as a schema or text, NOT a flag — read live it has not been seen), named but not interpreted. Never seen on a real ticket.
 */
export function proofConfigOf(data, name = 'the supply-proof config') {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw changed(`${name} answered without a data object; nothing was sent`);
    const names = (key, what) => {
        const v = either(data, key);
        if (v === undefined || v === null) return null;
        if (!Array.isArray(v)) throw changed(`${name}: ${what} is not a list`);
        return v.map((e, i) => {
            if (e === null || typeof e !== 'object' || typeof e.name !== 'string') throw changed(`${name}: ${what} entry ${i + 1} has no name text`);
            return e.name;
        });
    };
    const examples = either(data, 'proofExamples');
    if (examples !== undefined && examples !== null && !Array.isArray(examples)) throw changed(`${name}: proof_examples is not a list`);
    return {
        examples: Array.isArray(examples) ? examples.length : null,
        rejectReasons: names('arbitrateSupplyProofRejectReasons', 'arbitrate_supply_proof_reject_reasons'),
        concatUserTypes: names('arbitrateConcatUserTypes', 'arbitrate_concat_user_types'),
        bannerStated: either(data, 'requireProofDesc') !== undefined && either(data, 'requireProofDesc') !== null && either(data, 'requireProofDesc') !== '',
    };
}

/**
 * The page's gate, from the detail alone (so it is asked before the dispute's record and the form's config are): the platform's button of the kind is there with blocked false
 * (the SERVER decides), the order is under intervention (status 14, which the button names) and the detail has the ticket (the drawers are mounted only with
 * `afterSaleInfo.ticketNo`). → { conflict } | { action, alternatives }.
 */
export function evidenceGate({ kind, state }) {
    const k = EVIDENCE_KINDS[checkKind(kind)];
    const id = state.returnsId;
    if (state.actions === null) return { conflict: noButtonsConflict(state, k.label) };
    const named = state.actions.filter((a) => a.code !== null && k.codes.includes(a.code));
    if (named.length === 0) {
        const related = state.actions.filter((a) => a.code !== null && (PROOF_APPLY_CODES.includes(a.code) || MESSAGE_APPLY_CODES.includes(a.code)));
        return { conflict: `the platform does not offer 「${k.label}」 (${k.codes.join(' / ')}) for this order${related.length ? `; it does carry ${related.map(describeAction).join(', ')}` : ''}` };
    }
    assertBlockedFlags(named, id);
    const enabled = named.filter((a) => a.blocked === false);
    if (enabled.length === 0) {
        const a = named[0];
        return { conflict: `the platform shows 「${a.text ?? k.label}」 (${a.code}) disabled (blocked)${a.hint ? `: ${a.hint.slice(0, 160)}` : ''}` };
    }
    if (state.status !== STATUS.PLATFORM_INVOLVED) {
        return { conflict: `the platform offers 「${k.label}」 for an order that is not under intervention (status ${state.status}, not 14 平台介入中), which the button names — a state the page was not read for; nothing is sent` };
    }
    if (state.ticketNo === null) {
        return { conflict: 'the detail has no ticket_no: the page mounts the drawer only with the platform ticket, and the request names it' };
    }
    return { action: enabled[0], alternatives: enabled.slice(1).map((a) => a.code) };
}

/**
 * Whether the page lets this order's seller write (message / proof) now, and the request it would send. → { conflict } | { action, gray, page, wire, requested, unverifiable }.
 *   * the gate (evidenceGate);
 *   * the dispute's current record, when the list names one, is the same ticket;
 *   * the non-gray proof form needs a reason and a contact type that are in the platform's lists.
 * @param {object} p
 * @param {string} p.kind
 * @param {object} p.state       readFormsState's
 * @param {object} p.inputs      evidenceOptions'
 * @param {object|null} p.config proofConfigOf's (read for --kind evidence's non-gray form only)
 * @param {object|null} p.current the arbitration list's current record (recordsOf)
 */
export function judgeEvidence({ kind, state, inputs, config = null, current = null }) {
    const k = EVIDENCE_KINDS[checkKind(kind)];
    const id = state.returnsId;
    const gate = evidenceGate({ kind, state });
    if (gate.conflict) return gate;
    if (current !== null && current.ticketNo !== state.ticketNo) {
        return { conflict: `the dispute's current record is ticket ${current.ticketNo}, not the detail's ${state.ticketNo}: the platform's two answers do not agree about which ticket this is` };
    }
    const action = gate.action;
    let gray = true;
    if (k.type === 1) {
        gray = state.routeToDispute === true;
        if (!gray) {
            if (config === null) throw changed(`after-sales order ${id}: the non-gray proof form needs the platform's supply_proof/config, which was not read`);
            const reasons = config.rejectReasons ?? [];
            const contacts = config.concatUserTypes ?? [];
            if (reasons.length === 0 || contacts.length === 0) {
                return { conflict: `the platform's supply_proof/config lists ${reasons.length} reject reason(s) and ${contacts.length} contact type(s) for the non-gray proof form (route_to_dispute is ${state.routeToDispute === null ? 'not stated' : 'false'}); the form cannot be completed` };
            }
            if (inputs.rejectReason === null || !reasons.includes(inputs.rejectReason)) {
                return { conflict: `--reject-reason must be one of the platform's reasons for this form: ${reasons.join(' / ')}` };
            }
            if (inputs.concatUserType === null || !contacts.includes(inputs.concatUserType)) {
                return { conflict: `--concat-user-type must be one of the platform's contact types for this form: ${contacts.join(' / ')}` };
            }
        } else if (inputs.rejectReason !== null || inputs.concatUserType !== null) {
            return { conflict: 'route_to_dispute is true: the gray proof form has only the words — --reject-reason and --concat-user-type belong to the other form' };
        }
    }
    const body = supplyProofBody({
        kind, text: inputs.text, ticketNo: state.ticketNo, returnsId: id, gray, rejectReason: inputs.rejectReason, concatUserType: inputs.concatUserType, newDrawer: k.type === 2 && state.routeToDispute === true,
    });
    const before = current;
    const requested = { returnsId: id };
    const notes = [];
    if (k.type === 2) requested.merchantMessages = (before?.merchantMessages ?? 0) + 1;
    else {
        requested.merchantSupplyProof = true;
        if (before?.merchantSupplyProof === true) notes.push('the dispute record already showed a merchant proof before this one was sent: the read-back cannot tell this submission from the earlier one');
    }
    const why = 'the dispute record names the seller\'s messages and proof as counts and a flag only (the words are the seller\'s own and are not carried by any field the page reads back)';
    const unverifiable = [{ field: 'supply_proof_desc', reason: why }];
    if (!gray) unverifiable.push({ field: 'reject_reason_name', reason: why }, { field: 'concat_user_type', reason: why });
    return { action, gray, page: body.page, wire: body.wire, requested, unverifiable, notes, info: { kind, label: k.label, supplyProofType: k.type, gray, form: gray ? 'words only' : 'reason + words + contact type', words: { characters: [...inputs.text].length } } };
}

/** What the dispute record shows now, in the fields the request was made of. */
export function observedAfter({ state, current }) {
    const observed = { returnsId: state.returnsId };
    if (current) {
        observed.merchantMessages = current.merchantMessages;
        observed.merchantSupplyProof = current.merchantSupplyProof;
    }
    return observed;
}

/** What moved that nobody asked to move: the order's own status, type and money (a message or a proof changes none of them by itself). */
export function movedUnasked(before, after) {
    const moved = [];
    for (const [name, key] of [['status', 'status'], ['return_type', 'returnType'], ['refunded', 'refunded'], ['applied_amount', 'appliedAmount']]) {
        if (before[key] !== after[key]) moved.push(name);
    }
    return moved;
}

export const EVIDENCE_UNITS = Object.freeze({
    words: 'characters (the page\'s box: max-length 200, required)',
    attachments: 'none: proof_photos and proof_files are [] (the page\'s attachments are optional: ≤ 9 photos of 5 MB and ≤ 3 files of 10 MB; an upload is another write)',
    record: 'merchantMessages is a count of the seller\'s messages in the dispute\'s current record, merchantSupplyProof whether it holds a proof (both are what arbitration-records reports; the record\'s rows were never seen)',
});
