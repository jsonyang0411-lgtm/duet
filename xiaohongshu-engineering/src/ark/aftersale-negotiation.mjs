// 售后 (fulfillmentaftersaleark), what the seller is OFFERED when it answers a return — the reads that feed the detail page's refuse and negotiate dialogs: the platform's REJECT REASONS
// of a return, its REJECT GUIDANCE, the REJECT RECOMMENDATION, the negotiation SCENES the platform allows, the negotiation REASONS, and the express-company dictionary of the
// "fill in the waybill" dialogs. Request builders, answer parsers. Pure — no browser, no network. Read only: refusing (POST after-sales/audit_with_dialog, reception/reject_with_dialog,
// agree_auto_reject_audit), creating or changing a negotiation (create_negotiate, update_negotiate), the warning check of a typed rejection text (reject-warning-check) and every
// other action of the page are writes or take a seller's text, and are neither built nor registered.
//
// Requests: the page code (fulfillmentaftersaleark chunks 43 `RefuseDrawer` / `openRejectRecommendDrawer`, 970 the negotiate drawer's store and the refuse store, 194 the refuse
// form and the express modal, index the API table); none of the dialogs was captured — they open on a click — and all six were read live on 2026-10-13 with the guarded probe, on
// returns that are all finished or cancelled (the account has none in progress):
//
//   GET  after-sales/query_negotiate_scene_template?returns_id                       → data {success, error_code}  (+ negotiate_scene_list, government_promotion_info when there are scenes)
//   GET  after-sales/reject-reasons/<id>/v2?returns_id&reject_reason_type            → data {rems_reject_reason_list: [{reject_reason_id, reject_reason_name, photo_needed, guidance,
//                                                                                        proof_examples: [{title, desc, image_url}], linked_operation_list: [{code, text, blocked}],
//                                                                                        reject_reason_recommend_desc, version}]}
//   POST after-sales/return_seller_reject_guidance/list {after_sale_id, after_sale_type}   → data [{reject_reason_id, reject_reason_name, prompt_type, prompt_text, text, suggestion,
//                                                                                        instruction, recommended_negotiate_scene_types: ["26"]}]
//   POST after-sales/seller/reject/recommend/solution {after_sale_id}                → no data at all for a finished return (code 0, success true, "ok")
//   POST after-sales/ark_return_reasons {returns_id, package_id, return_types: [t], cargo_status?}   → data {success, message, reasons: [{value, name, upper, return_types, …}]}
//   GET  after-sales/returns/companies/v1                                            → data [{code, name}]    (the express dictionary of the 填写运单 modals)
//
// What the platform does that a caller must know (read live):
//   * reject_reason_type is 1 (AUDIT_REJECT: refuse the application) except 2 (RECEIVE_REJECT: refuse the receipt) for a return whose status is 3 待商家收货 — the page's own rule;
//   * the reject reasons and the guidance are answered for a FINISHED return as for an open one: the platform does not refuse a return that can no longer be refused. They describe
//     what the seller would be offered, not an open decision;
//   * the guidance of a return of type 5 (未发货仅退款) is HTTP 200 / code 0 / success FALSE / msg "ok" with no data at all — a business "no" (seen on the one such return asked;
//     the account has six). It is taken as "no guidance" only in that form and only for type 5; the same answer for another type is an error, not a refusal;
//   * the scene template of a finished return is `{success: true, error_code: 0}` with NO list at all — the platform omits the list when no scene is allowed; the page's `[]` is its own
//     display default. The scenes' row shape has never been seen (all 19 returns are finished or cancelled), so it is the page code's;
//   * the recommendation is an answer with no `data` key for a finished return (the page treats a falsy answer as "no recommendation"); an answer with `data` has never been seen;
//   * the negotiation reasons depend on the return TYPE and the goods state the seller selects in the drawer, not on the return: the request carries the type (the return's own
//     by default) and, when given, the cargo status (0 not applicable, 1 not received, 2 received — the page's values);
//   * none of these answers names the return it was asked about — only the list lookup before them says the id exists; the result says `ownerChecked: false` for them;
//   * the guidance's `recommended_negotiate_scene_types` are TEXT ("26"), the scene numbers of the page's table (26 invite the buyer to supply proof photos, 24 negotiate cancelling the
//     return, 25 negotiate a reissue, 3 partial refund).
//
// Personal data: none of these answers carries the buyer's data (platform dictionaries and the platform's own wording). The scene template, when it has rows, carries amounts of the
// return (元 on the page) and the seller's comment, and the recommendation an unseen solution: the rows are named by their keys and shown with a whitelist; --raw whole, sensitive.

import { XhsError, usageError } from '../errors.mjs';
import { filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';
import { RETURN_TYPE } from './aftersales.mjs';

export const NEGOTIATION_PATHS = Object.freeze({
    scenes: 'edith:/after-sales/query_negotiate_scene_template',
    guidance: 'edith:/after-sales/return_seller_reject_guidance/list',
    recommend: 'edith:/after-sales/seller/reject/recommend/solution',
    negotiateReasons: 'edith:/after-sales/ark_return_reasons',
    companies: 'edith:/after-sales/returns/companies/v1',
});
export const rejectReasonsPath = (id) => `edith:/after-sales/reject-reasons/${id}/v2`;

/** The page's two reject kinds (module constants AUDIT_REJECT, RECEIVE_REJECT) and the status that selects the second (RECEIVED_PENDING 3). */
export const REJECT_REASON_TYPE = Object.freeze({ AUDIT_REJECT: 1, RECEIVE_REJECT: 2 });
export const RECEIVED_PENDING = 3;
export const rejectReasonTypeOf = (status) => (status === RECEIVED_PENDING ? REJECT_REASON_TYPE.RECEIVE_REJECT : REJECT_REASON_TYPE.AUDIT_REJECT);

/** The page's negotiation scene numbers (its enum in the negotiate store, the English constants as the page names them; the platform sends the Chinese name with each scene). */
export const SCENE_TYPES = Object.freeze({
    1: 'TYPE_MISTAKE', 2: 'FREIGHT_COST', 3: 'PARTIAL_REFUND', 4: 'SLOW_LOGISTICS', 5: 'CONSUMER_KNOWN', 6: 'REFUND_CHANGE', 7: 'RETURN_AND_REFUND', 8: 'OTHERS',
    9: 'EXCHANGE_TRANSFER_REFUND_ONLY', 10: 'EXCHANGE_TRANSFER_RETURN', 11: 'EXCHANGE_WAIT_USER_SEND_TRANSFER_RETURN', 12: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_TRANSFER_RETURN',
    14: 'EXCHANGE_WAIT_MERCHANT_SHIP_TRANSFER_RETURN', 15: 'EXCHANGE_WAIT_AUDIT_DELAY_DAYS', 16: 'EXCHANGE_WAIT_USER_SEND_DELAY_DAYS', 17: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_DELAY_DAYS',
    19: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_DELAY_DAYS', 20: 'EXCHANGE_WAIT_AUDIT_DELAY_DAYS_OR_TRANSFER_RETURNS', 21: 'EXCHANGE_WAIT_USER_SEND_DELAY_DAYS_OR_TRANSFER_RETURNS',
    22: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_DELAY_DAYS_OR_TRANSFER_RETURNS', 23: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_DELAY_DAYS_OR_TRANSFER_RETURNS', 24: 'NEGOTIATE_CANCEL_RETURNS',
    25: 'NEGOTIATE_REISSUE', 26: 'INVITE_BUYERS_PROVIDE_PROOF_PHOTOS', 27: 'RETURN_FAST_CHANGE_AMOUNT_AFTER_RECEIVED', 28: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_TRANSFER_RETURN',
});

/**
 * The scenes the page itself tags "推荐" per reject reason (its table in the refuse form: reason 10060 → 26, 10120 → 24, 10170 → 25, 24, 3). The platform's guidance names the same
 * scenes for those three reasons (3 of 3 read on 2026-10-13): reported beside each guidance entry as `pageTable`, not a rule.
 */
export const PAGE_RECOMMENDED_SCENES = Object.freeze({ 10060: Object.freeze([26]), 10120: Object.freeze([24]), 10170: Object.freeze([25, 24, 3]) });

/** The goods state the negotiate drawer selects (the page's values; 0 does not apply). */
export const CARGO_STATUS = Object.freeze({ 0: '不适用', 1: '未收到货', 2: '已收到货' });

export const VIEWS = Object.freeze(['reasons', 'guidance', 'recommend', 'scenes', 'negotiate-reasons', 'companies', 'gates']);
/** Per return: the three that carry the return's own answer. `all` adds the recommendation, the negotiation reasons and the two account-level reads. */
export const DEFAULT_VIEWS = Object.freeze(['reasons', 'guidance', 'scenes']);
const PER_RETURN = Object.freeze(['reasons', 'guidance', 'recommend', 'scenes', 'negotiate-reasons']);
export const isPerReturn = (v) => PER_RETURN.includes(v);

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const camel = (k) => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const either = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : o && Object.hasOwn(o, snake(k)) ? o[snake(k)] : undefined);

// ═══════════ options and requests ═══════════

export function viewsOf(opts = {}) {
    if (opts.view === undefined) return [...DEFAULT_VIEWS];
    const names = [].concat(opts.view).flatMap((v) => String(v).split(/[,\s]+/)).filter(Boolean);
    if (names.length === 0) throw usageError(`--view takes ${VIEWS.join(', ')} or all`);
    if (names.includes('all')) return [...VIEWS];
    for (const n of names) if (!VIEWS.includes(n)) throw usageError(`--view ${n} is not one of ${VIEWS.join(', ')} or all`);
    return VIEWS.filter((v) => names.includes(v));
}

/** The negotiated return type (--negotiate-type): one of the page's five, default the return's own; and the goods state (--cargo-status) when given. */
export function negotiateOptions(opts = {}) {
    let returnType = null;
    if (opts['negotiate-type'] !== undefined) {
        const v = String(Array.isArray(opts['negotiate-type']) ? opts['negotiate-type'].at(-1) : opts['negotiate-type']).trim();
        if (!/^\d+$/.test(v) || !Object.hasOwn(RETURN_TYPE, Number(v))) throw usageError(`--negotiate-type must be one of ${Object.entries(RETURN_TYPE).map(([k, n]) => `${k} ${n}`).join(', ')} (got "${v}")`);
        returnType = Number(v);
    }
    let cargoStatus = null;
    if (opts['cargo-status'] !== undefined) {
        const v = String(Array.isArray(opts['cargo-status']) ? opts['cargo-status'].at(-1) : opts['cargo-status']).trim();
        if (!/^\d+$/.test(v) || !Object.hasOwn(CARGO_STATUS, Number(v))) throw usageError(`--cargo-status must be one of ${Object.entries(CARGO_STATUS).map(([k, n]) => `${k} ${n}`).join(', ')} (got "${v}")`);
        cargoStatus = Number(v);
    }
    return { returnType, cargoStatus };
}

export const scenesQuery = (id) => ({ returns_id: id });
export const rejectReasonsQuery = (id, status) => ({ returns_id: id, reject_reason_type: rejectReasonTypeOf(status) });
export const guidanceBody = (row) => ({ after_sale_id: row.returns_id, after_sale_type: row.return_type });
export const recommendBody = (row) => ({ after_sale_id: row.returns_id });
/** The negotiate drawer's request: the return, its package, the negotiated type as a one-element list, the goods state only when there is one (the page drops an undefined key). */
export function negotiateReasonsBody(row, { returnType, cargoStatus }) {
    const body = { returns_id: row.returns_id, package_id: row.package_id, return_types: [returnType ?? row.return_type] };
    if (cargoStatus !== null && cargoStatus !== undefined) body.cargo_status = cargoStatus;
    return body;
}

// ═══════════ answers ═══════════

const innerOk = (data, name, { codeKey = 'error_code', successKey = 'success' } = {}) => {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (data[successKey] !== true) throw changed(`${name}: the inner answer is not ${successKey} true (${JSON.stringify(data[successKey])})`);
    if (codeKey && data[codeKey] !== undefined && data[codeKey] !== 0) throw changed(`${name}: the inner ${codeKey} is ${JSON.stringify(data[codeKey])}, not 0`);
};

const SCENE_FIELDS = Object.freeze({
    negotiateSceneType: 'number', negotiateSceneTypeName: 'string', negotiateSceneDescription: 'string', negotiateSceneAdditionalDescription: 'string', originReturnsType: 'number',
    originRefundAmount: 'number', canApplyTotalAmount: 'number', governRecommendAmount: 'number', maxNegotiateDelayDays: 'number', minNegotiateDelayDays: 'number', merchantComment: 'string',
});
const typeOk = (v, t) => (t === 'number' ? finite(v) : t === 'string' ? typeof v === 'string' : t === 'boolean' ? typeof v === 'boolean' : Array.isArray(v));

/**
 * The scene template's answer → { listPresent, scenes, governmentPromotion }. Inner success true and error_code 0 (both seen on all returns read); the list is optional because the
 * platform leaves it out when no scene is allowed — absent is `scenes: null` (not "[]", not an error); present it must be a list, each scene with its numeric type.
 */
export function scenesOf(data, name = 'the negotiation scene template') {
    innerOk(data, name);
    const raw = either(data, 'negotiateSceneList');
    let scenes = null;
    if (raw !== undefined) {
        if (!Array.isArray(raw)) throw changed(`${name}: negotiate_scene_list is not a list`);
        const seen = new Set();
        scenes = raw.map((s, i) => {
            if (!isObject(s)) throw changed(`${name}: scene ${i + 1} is not an object`);
            const o = Object.fromEntries(Object.entries(s).map(([k, v]) => [camel(k), v]));
            if (!finite(o.negotiateSceneType)) throw changed(`${name}: scene ${i + 1} has no numeric negotiate_scene_type`);
            const out = {};
            for (const [k, t] of Object.entries(SCENE_FIELDS)) {
                if (o[k] === undefined) continue;
                if (!typeOk(o[k], t)) throw changed(`${name}: scene ${o.negotiateSceneType}: ${k} is not a ${t}`);
                out[k] = o[k];
            }
            if (seen.has(out.negotiateSceneType)) throw changed(`${name}: scene ${out.negotiateSceneType} is listed twice`);
            seen.add(out.negotiateSceneType);
            out.sceneConstant = SCENE_TYPES[out.negotiateSceneType] ?? null;
            out.otherKeys = Object.keys(o).filter((k) => !Object.hasOwn(SCENE_FIELDS, k)).sort();
            return out;
        });
    }
    const gp = either(data, 'governmentPromotionInfo');
    if (gp !== undefined && !isObject(gp)) throw changed(`${name}: government_promotion_info is not an object`);
    const known = new Set(['success', 'errorCode', 'negotiateSceneList', 'governmentPromotionInfo']);
    return {
        listPresent: raw !== undefined, scenes, governmentPromotion: gp === undefined ? null : { keys: Object.keys(gp).sort() },
        otherKeys: Object.keys(data).map(camel).filter((k) => !known.has(k)).sort(),
    };
}

/**
 * The reject reasons → [{rejectReasonId, rejectReasonName, photoNeeded, guidance, recommendDesc, version, proofExamples, linkedOperations}]. The list under rems_reject_reason_list is
 * required (a missing list is not "no reasons"); ids unique; the example images are counted, their links not returned (the titles and texts are the platform's static examples).
 */
export function rejectReasonsOf(data, name = 'the reject reasons') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const list = either(data, 'remsRejectReasonList');
    if (!Array.isArray(list)) throw changed(`${name} answer has no rems_reject_reason_list; a missing list is not "no reasons"`);
    const seen = new Set();
    const reasons = list.map((r, i) => {
        if (!isObject(r)) throw changed(`${name}: reason ${i + 1} is not an object`);
        const id = either(r, 'rejectReasonId');
        const nm = either(r, 'rejectReasonName');
        if (!finite(id) || typeof nm !== 'string' || nm === '') throw changed(`${name}: reason ${i + 1} has no numeric reject_reason_id and a reject_reason_name`);
        if (seen.has(id)) throw changed(`${name}: reason ${id} is listed twice`);
        seen.add(id);
        const out = { rejectReasonId: id, rejectReasonName: nm };
        const opt = (k, t, to) => { const v = either(r, k); if (v === undefined) return; if (!typeOk(v, t)) throw changed(`${name}: reason ${id}: ${snake(k)} is not a ${t}`); out[to ?? k] = v; };
        opt('photoNeeded', 'boolean');
        opt('guidance', 'string');
        opt('rejectReasonRecommendDesc', 'string', 'recommendDesc');
        opt('version', 'number');
        const pe = either(r, 'proofExamples');
        if (pe !== undefined) {
            if (!Array.isArray(pe)) throw changed(`${name}: reason ${id}: proof_examples is not a list`);
            out.proofExamples = pe.map((e, j) => {
                if (!isObject(e) || (e.title !== undefined && typeof e.title !== 'string') || (e.desc !== undefined && typeof e.desc !== 'string')) throw changed(`${name}: reason ${id}: proof example ${j + 1} is not {title, desc, image_url}`);
                return { title: e.title ?? null, desc: e.desc ?? null, hasImage: typeof either(e, 'imageUrl') === 'string' };
            });
        }
        const lo = either(r, 'linkedOperationList');
        if (lo !== undefined) {
            if (!Array.isArray(lo)) throw changed(`${name}: reason ${id}: linked_operation_list is not a list`);
            out.linkedOperations = lo.map((o, j) => {
                if (!isObject(o) || typeof o.code !== 'string' || (o.text !== undefined && typeof o.text !== 'string') || (o.blocked !== undefined && typeof o.blocked !== 'boolean')) throw changed(`${name}: reason ${id}: operation ${j + 1} is not {code, text, blocked}`);
                return { code: o.code, text: o.text ?? null, blocked: o.blocked ?? null };
            });
        }
        const known = new Set(['rejectReasonId', 'rejectReasonName', 'photoNeeded', 'guidance', 'rejectReasonRecommendDesc', 'version', 'proofExamples', 'linkedOperationList']);
        out.otherKeys = Object.keys(r).map(camel).filter((k) => !known.has(k)).sort();
        return out;
    });
    return { reasons, otherKeys: Object.keys(data).map(camel).filter((k) => k !== 'remsRejectReasonList').sort() };
}

/**
 * The reject guidance → [{rejectReasonId, rejectReasonName, promptType, promptText, text, suggestion, instruction, recommendedNegotiateSceneTypes, recommendedScenes}]. `data` is the
 * list itself (seen). Its recommended scenes are text in the answer ("26"): read as numbers and named by the page's table; one that is not a number is a changed answer.
 */
export function guidanceOf(data, name = 'the reject guidance') {
    if (!Array.isArray(data)) throw changed(`${name} answer is not a list (data: ${data === undefined ? 'absent' : typeof data}); a missing list is not "no guidance"`);
    const seen = new Set();
    return data.map((r, i) => {
        if (!isObject(r)) throw changed(`${name}: entry ${i + 1} is not an object`);
        const id = either(r, 'rejectReasonId');
        const nm = either(r, 'rejectReasonName');
        if (!finite(id) || typeof nm !== 'string') throw changed(`${name}: entry ${i + 1} has no numeric reject_reason_id and a reject_reason_name`);
        if (seen.has(id)) throw changed(`${name}: reason ${id} is listed twice`);
        seen.add(id);
        const out = { rejectReasonId: id, rejectReasonName: nm };
        for (const k of ['promptType', 'promptText', 'text', 'suggestion', 'instruction']) {
            const v = either(r, k);
            if (v === undefined) continue;
            if (typeof v !== 'string') throw changed(`${name}: reason ${id}: ${snake(k)} is not text`);
            out[k] = v;
        }
        const rec = either(r, 'recommendedNegotiateSceneTypes');
        if (rec !== undefined) {
            if (!Array.isArray(rec)) throw changed(`${name}: reason ${id}: recommended_negotiate_scene_types is not a list`);
            out.recommendedNegotiateSceneTypes = rec;
            out.recommendedScenes = rec.map((v) => {
                const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN);
                if (!Number.isInteger(n)) throw changed(`${name}: reason ${id}: scene type ${JSON.stringify(v)} is not a scene number`);
                return { type: n, constant: SCENE_TYPES[n] ?? null };
            });
        }
        const table = PAGE_RECOMMENDED_SCENES[id] ?? null;
        const named = out.recommendedScenes ?? [];
        out.pageTable = table === null ? null : { scenes: [...table], agrees: table.length === named.length && table.every((s) => named.some((x) => x.type === s)) };
        const known = new Set(['rejectReasonId', 'rejectReasonName', 'promptType', 'promptText', 'text', 'suggestion', 'instruction', 'recommendedNegotiateSceneTypes']);
        out.otherKeys = Object.keys(r).map(camel).filter((k) => !known.has(k)).sort();
        return out;
    });
}

/**
 * The recommendation → { recommended: false } for an answer with no `data` (seen, a finished return); an answer with data is the page's `{title, recommendSolutionList, ddlTime,
 * sellerOperation}` (never seen): named and counted, its text only with --raw.
 */
export function recommendOf(data, name = 'the reject recommendation') {
    if (data === undefined || data === null) return { recommended: false, dataForm: data === null ? 'null' : 'absent', solution: null };
    if (!isObject(data)) throw changed(`${name}: data is neither absent nor an object`);
    const list = either(data, 'recommendSolutionList');
    if (list !== undefined && !Array.isArray(list)) throw changed(`${name}: recommend_solution_list is not a list`);
    const so = either(data, 'sellerOperation');
    if (so !== undefined && !isObject(so)) throw changed(`${name}: seller_operation is not an object`);
    const title = either(data, 'title');
    if (title !== undefined && typeof title !== 'string') throw changed(`${name}: title is not text`);
    const ddl = either(data, 'ddlTime');
    if (ddl !== undefined && !finite(ddl)) throw changed(`${name}: ddl_time is not a number`);
    return {
        recommended: Boolean(title) || (list?.length ?? 0) > 0, dataForm: 'object',
        solution: { hasTitle: typeof title === 'string' && title !== '', solutions: list ? list.length : 0, ddlTime: ddl ?? null, sellerOperationKeys: so ? Object.keys(so).sort() : [], keys: Object.keys(data).sort() },
    };
}

const REASON_FIELDS = Object.freeze({
    value: 'number', name: 'string', upper: 'string', returnTypes: 'array', receivedNeededV2: 'number', receiveNeeded: 'boolean', returnable: 'boolean', sevenDaysNoReason: 'boolean',
    sortId: 'number', ename: 'string', version: 'number', reasonDesc: 'string', reasonDutyOwnerDesc: 'string',
});

/** The negotiation reasons → [reasons]: inner success true (seen), `reasons` required, value unique; return_types a list of numbers. */
export function negotiateReasonsOf(data, name = 'the negotiation reasons') {
    innerOk(data, name, { codeKey: null });
    if (!Array.isArray(data.reasons)) throw changed(`${name} answer has no reasons list; a missing list is not "no reasons"`);
    const seen = new Set();
    return data.reasons.map((r, i) => {
        if (!isObject(r)) throw changed(`${name}: reason ${i + 1} is not an object`);
        const o = Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v]));
        if (!finite(o.value) || typeof o.name !== 'string' || o.name === '') throw changed(`${name}: reason ${i + 1} has no numeric value and a name`);
        if (seen.has(o.value)) throw changed(`${name}: reason ${o.value} is listed twice`);
        seen.add(o.value);
        const out = {};
        for (const [k, t] of Object.entries(REASON_FIELDS)) {
            if (o[k] === undefined) continue;
            if (!typeOk(o[k], t)) throw changed(`${name}: reason ${o.value}: ${snake(k)} is not a ${t}`);
            if (k === 'returnTypes' && o[k].some((x) => !finite(x))) throw changed(`${name}: reason ${o.value}: return_types is not a list of numbers`);
            out[k] = o[k];
        }
        out.otherKeys = Object.keys(o).filter((k) => !Object.hasOwn(REASON_FIELDS, k)).sort();
        return out;
    });
}

/**
 * What the negotiation reasons say of the filters that were sent: the asked return type is held to every row's own `return_types` (13 of 13 rows on both reads of 2026-10-13 list
 * it) — a row that does not list it means the platform did not apply the parameter (it ignores it on the reason DICTIONARY, return-reasons/v1), an error, not a smaller list; a row
 * with no return_types is not checked on it. The goods state is NOT checked: the page itself filters the answer client-side by it (received_needed_v2, return type 4 only), so what
 * the platform does with the parameter is not known and the rows carry no field that says. → [filtersChecked entries].
 */
export function negotiateReasonsFilters(reasons, { returnType, cargoStatus }) {
    const entry = filterEntry('return type', returnType, 'the reason lists the asked type in its return_types');
    for (const r of reasons) {
        if (!Array.isArray(r.returnTypes)) { unverifiedRow(entry, 'field_missing', 'return_types is absent'); continue; }
        if (!r.returnTypes.includes(returnType)) {
            throw new XhsError('SCHEMA_MISMATCH', `the negotiation reasons returned reason ${r.value}, which does not list return type ${returnType}; the platform did not apply that parameter`,
                { hint: `Its return_types are ${JSON.stringify(r.returnTypes)}. Nothing was returned.` });
        }
        entry.rows_checked += 1;
    }
    const out = [settle(entry, reasons.length)];
    if (cargoStatus !== null && cargoStatus !== undefined) {
        out.push(...unverifiedFilters([{ filter: 'cargo status', asked: cargoStatus }], reasons.length,
            'the page filters the answer by the goods state itself (received_needed_v2, for return type 4 only), so what the platform does with the parameter is not known and no row field says'));
    }
    return out;
}

/** The express dictionary → [{code, name}], codes unique (the page appends its own 「其他快递」 entry; it is not the platform's). */
export function companiesOf(data, name = 'the express-company dictionary') {
    if (!Array.isArray(data)) throw changed(`${name} answer is not a list (data: ${data === undefined ? 'absent' : typeof data}); a missing list is not "no companies"`);
    const seen = new Set();
    return data.map((c, i) => {
        if (!isObject(c) || typeof c.code !== 'string' || c.code === '' || typeof c.name !== 'string' || c.name === '') throw changed(`${name}: entry ${i + 1} has no code and a name`);
        if (seen.has(c.code)) throw changed(`${name}: code ${c.code} is listed twice`);
        seen.add(c.code);
        return { code: c.code, name: c.name };
    });
}

/** The guidance answer of a return of type 5: the form seen (HTTP 200, code 0, success false, "ok", no data). readPlatform may take it as a refusal only for that type. */
export const NO_GUIDANCE_TYPE = 5;
export const GUIDANCE_REFUSAL = Object.freeze({ message: 'ok', code: 0, httpStatus: 200 });
/** → { answered: false, platformSaid, form } for the refusal above; the refusal must carry no data, and it is taken only for the type it was seen for. */
export function noGuidance(data, row, name = 'the reject guidance') {
    if (data !== undefined) throw changed(`${name}: a "success false" answer that carries data is not the form seen for "no guidance"`);
    if (row.return_type !== NO_GUIDANCE_TYPE) throw changed(`${name}: "success false" was seen as "no guidance" for return type ${NO_GUIDANCE_TYPE} only, not for type ${row.return_type}`);
    return { answered: false, platformSaid: GUIDANCE_REFUSAL.message, form: 'HTTP 200, code 0, success false, no data (seen for return type 5)' };
}

/** How the guidance and the reject reasons of one return line up: the ids only one of them has (reported; the relation between the two is not a rule). */
export function reasonsVsGuidance(reasons, guidance) {
    const a = new Set(reasons.map((r) => r.rejectReasonId));
    const b = new Set(guidance.map((g) => g.rejectReasonId));
    return { inBoth: [...a].filter((x) => b.has(x)).sort((x, y) => x - y), onlyInReasons: [...a].filter((x) => !b.has(x)).sort((x, y) => x - y), onlyInGuidance: [...b].filter((x) => !a.has(x)).sort((x, y) => x - y) };
}

export const NEGOTIATION_UNITS = Object.freeze({
    owner: 'none of the answers names the return it was asked about (no id in them): `ownerChecked` is false; only the list lookup before them says the id exists',
    state: 'the platform answers the reject reasons, the guidance and the negotiation reasons for a finished or cancelled return as for an open one — they are what the seller WOULD be offered, not an open decision',
    no_guidance: 'a return of type 5 (未发货仅退款) gets code 0 / success false / "ok" with no data for the guidance: reported as guidance null with guidanceNone, only in that form and only for type 5',
    scenes: 'the scene template of a finished return has no list at all (success true, error_code 0): scenes null, listPresent false. The scenes\' rows were never seen: their amounts are 元 on the page (toFixed(2)), the page code\'s only',
    reject_type: '1 = refuse the application (AUDIT_REJECT), 2 = refuse the receipt (RECEIVE_REJECT) for a return in status 3 — the page\'s own rule, sent as reject_reason_type',
    cargo_status: CARGO_STATUS,
    scene_types: 'the scene numbers are the page\'s table (SCENE_TYPES, English constants); the platform sends the Chinese name with each scene',
});
