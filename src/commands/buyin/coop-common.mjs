// Shared pieces of the 百应 cooperation-loop WRITE commands (plan-*.mjs, coop-*.mjs, sample-*.mjs of the by-coop loop): request builders as
// the page's own clients build them, the way an answer is read for per-target attribution, and one runner that takes a command from its
// targets to a finished result. This file is a helper module: it has no `run` and is registered nowhere. Nothing here sends anything by
// itself; a command does, through write-plan.mjs (one send, never retried, an independent read-back after it).
//
// THE PAGES AND THEIR REQUESTS (evidence grade B: the requests as the pages' OWN front-end code builds them, read offline in the local
// bundle store on 2026-09-29; no request of these writes has been captured on the wire yet and no write has ever been sent). Every
// CITE line in these files is a slice of the bundle store (file, offset within 400 characters, at most 300 characters).
//
// Two clients build the requests, and they differ in the body they send:
//   the generated clients (`buyin_api_serviceClient`, `buyin_plan_api_serviceClient`, `ecom_alliance_apply_sample_pc_api_serviceClient`) POST
//   JSON: the fetch-style wrapper defaults to the JSON header, and the axios helper it calls turns the body into JSON text when the header
//   says so:
// CITE smallShop_14614dd942.js @3957969 {method:i="GET",body:o={},headers:u={"content-type":"application/json"}}=n,{resolveType:s=U.RESOLVE}=r||
// CITE smallShop_14614dd942.js @3950240 d=(i=n,"application/json"===((null==(o=r)?void 0:null===(a=o.headers)||void 0===a?void 0:a["content-type"])
//   the older hand-written wrappers call the same axios helper WITHOUT the JSON header, and the helper then encodes the body with `qs.stringify`
//   (form encoding, flat scalars written key=value&key=value); axios 0.x sends such a body as application/x-www-form-urlencoded:
// CITE smallShop_14614dd942.js @3950360 (i=n,"application/json"===((null==(o=r)?void 0:null===(a=o.headers)||void 0===a?void 0:a["content-type"])||(nu
// CITE framework_2f0d9d3f42.js @41900 u={"Content-Type":"application/x-www-form-urlencoded"};function s(t,e){!i.isUndefined(t)&&i.isUndefined(t["Content-Type"])
// The helper counts an answer as success only when its `st` is 0; anything else is an error toast:
// CITE smallShop_14614dd942.js @3952426 M=(t,n)=>{if((null==t?void 0:t.data)&&(null==t?void 0:null===(r=t.data)||void 0===r?void 0:r.st)===0)return null==t?void 0:t.data;
// The page SDK adds a_bogus / verifyFp / fp and the anti-forgery token step; the page transport supplies them, so they are not part of what a
// command builds.

import { DyError, usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseWriteResponse, platformId, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';

export const SITE = SITES.buyin;
export { TRANSPORT_OPTIONS, AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, mapLimit, parseIdList, readAgreement };

// ---------------------------------------------------------------------------------------------------------------------
// Requests

/** The Content-Type of the generated clients' POSTs: exactly application/json, no charset. */
export const JSON_HEADERS = Object.freeze([['Content-Type', 'application/json']]);
/** The Content-Type axios 0.x sends for a form body: exactly application/x-www-form-urlencoded, no charset. */
export const FORM_HEADERS = Object.freeze([['Content-Type', 'application/x-www-form-urlencoded']]);

/**
 * qs.stringify's percent-encoding (the default RFC 3986 format): everything but letters, digits and - . _ ~ is written %XX, so that
 * ! ' ( ) * are encoded too (encodeURIComponent leaves those five alone).
 */
export const qsEncode = (text) => encodeURIComponent(String(text)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * `qs.stringify(fields)` for a flat object of scalars, as the axios helper writes a form body: keys in insertion order, strings, numbers
 * and booleans as their text, null as an empty value, undefined left out. Anything nested is refused (the helper would write it with
 * bracket keys, and no command here needs that).
 */
export function qsStringify(fields) {
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) throw new TypeError('qsStringify takes an object');
    const parts = [];
    for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) continue;
        if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
            throw new TypeError(`qsStringify: "${key}" is not a scalar`);
        }
        if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError(`qsStringify: "${key}" is not a finite number`);
        parts.push(`${qsEncode(key)}=${value === null ? '' : qsEncode(value)}`);
    }
    return parts.join('&');
}

/** A generated client's POST: JSON. Pure. */
export function postJson(path, body) {
    return buildRequest({ site: SITE, path, method: 'POST', body, headers: JSON_HEADERS.map(([k, v]) => [k, v]) });
}

/** An axios-helper POST: the fields written with qs.stringify, sent as a form. Pure. */
export function postForm(path, fields) {
    return buildRequest({ site: SITE, path, method: 'POST', body: qsStringify(fields), bodyType: 'form', headers: FORM_HEADERS.map(([k, v]) => [k, v]) });
}

/** A request as plain data for the preview: { method, path, query?, body? } (a JSON body parsed, a form body as its fields). */
export function describeOf(request) {
    const url = new URL(request.url);
    const query = Object.fromEntries(url.searchParams);
    let body;
    if (request.body !== null && request.body !== undefined) {
        body = request.bodyType === 'json' ? JSON.parse(request.body) : Object.fromEntries(new URLSearchParams(request.body));
    }
    return { method: request.method, path: url.pathname, ...(Object.keys(query).length ? { query } : {}), ...(body !== undefined ? { body } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Shapes

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
export const isDigits = (v) => typeof v === 'string' && /^\d{1,32}$/.test(v);

export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/**
 * An id the platform sent, as text: a text of digits is kept; a JSON number is taken only when it is exact (above 2^53 it has lost digits
 * already and cannot name anything); anything else is SCHEMA_MISMATCH.
 */
export function idOf(v, what, where) {
    if (typeof v === 'string' && /^\d{1,32}$/.test(v)) return v;
    if (typeof v === 'number') {
        if (!Number.isSafeInteger(v) || v < 0) throw mismatch(what, `${where} is a number that cannot be read exactly (${Number.isFinite(v) ? 'above 2^53 or negative' : 'not finite'})`);
        return String(v);
    }
    throw mismatch(what, `${where} is ${kindOf(v)}, not an id`);
}

/** A required whole number (JSON number, integer). */
export function wholeOf(v, what, where) {
    if (!Number.isInteger(v)) throw mismatch(what, `${where} is ${kindOf(v)}${typeof v === 'number' ? ` (${v})` : ''}, not a whole number`);
    return v;
}

/** A required text. */
export function textOf(v, what, where) {
    if (typeof v !== 'string') throw mismatch(what, `${where} is ${kindOf(v)}, not a text`);
    return v;
}

/** A required true / false. */
export function flagOf(v, what, where) {
    if (typeof v !== 'boolean') throw mismatch(what, `${where} is ${kindOf(v)}, not true or false`);
    return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// Answers

const NON_EMPTY = (v) => v !== undefined && v !== null && v !== false && v !== 0 && v !== '' && !(Array.isArray(v) && v.length === 0)
    && !(isObject(v) && Object.keys(v).length === 0);
const FAILURE_KEY = /fail|error|err_|reason/i;

/**
 * What every answer of these endpoints is checked for before its parts are read: the envelope is there and its `st` is 0 (the page's own
 * success test), and no failure-looking part that the caller has no reading for is non-empty. Returns the anomalies (a list of texts).
 * `known` lists the data keys the endpoint's reading covers.
 */
export function answerAnomalies(envelope, data, known = []) {
    const anomalies = [];
    if (!isObject(envelope)) anomalies.push('the answer envelope is missing');
    else if (envelope.st !== 0) anomalies.push(`the answer's st is ${JSON.stringify(envelope.st) ?? 'missing'}, not 0 (the page counts only st 0 as success)`);
    for (const key of Object.keys(data ?? {})) {
        if (!known.includes(key) && FAILURE_KEY.test(key) && NON_EMPTY(data[key])) {
            anomalies.push(`the answer carries "${key}", which this command has no evidence how to read`);
        }
    }
    return anomalies;
}

/**
 * The answer of a write as parseWriteResponse reads it: `normalized` is { errorCount, errorDetails } (each detail { <idKind>?, msg }), and
 * `anomalies` what answerAnomalies (or the endpoint's own reading) found. An anomaly makes the answer untrustworthy as a whole: every
 * target is then INDETERMINATE and the read-back decides.
 */
export function finishParse(normalized, o, anomalies = []) {
    const parsed = parseWriteResponse(normalized, {
        expectedIds: o.expectedIds, idKind: o.idKind, endpointName: o.endpointName, contract: o.contract, knownNotices: o.knownNotices, envelope: null,
    });
    parsed.anomalies.push(...anomalies);
    parsed.trustworthy = parsed.anomalies.length === 0 && !parsed.hasUnattributedError;
    return parsed;
}

/**
 * The failure entries of a "failed ids" list as parseWriteResponse reads them: each id is a failed target, with `message` as the platform's words (such a list carries
 * none). An entry that is not an id is not thrown at (the write went out): it becomes an anomaly, and the read-back then decides for every target.
 * @returns {{ normalized: { errorCount: number, errorDetails: object[] }, anomalies: string[] }}
 */
export function failuresFromIds(list, { idKind, message, what }) {
    const details = [];
    const anomalies = [];
    list.forEach((entry, i) => {
        const id = isObject(entry) ? entry[idKind] : entry;
        if (typeof id !== 'string' && typeof id !== 'number') { anomalies.push(`entry ${i} of ${what} is ${isObject(entry) ? `an object with no ${idKind}` : kindOf(entry)}, not an id`); return; }
        try {
            details.push({ [idKind]: platformId(id, idKind), msg: message });
        } catch (err) {
            anomalies.push(`entry ${i} of ${what}: ${String(err.message).replace(/^\[[A-Z_]+\] /, '')}`);
        }
    });
    return { normalized: { errorCount: details.length, errorDetails: details }, anomalies };
}

/** A target's preview text: a block comes first and says the target is not sent; the description of the target follows. */
export const withBlocks = (detail, blocked) => (blocked.length ? `blocked (${blocked.join('; ')}); nothing would be sent for it. ${detail}` : detail);

// ---------------------------------------------------------------------------------------------------------------------
// The run

/** The outcome words, for the help of every write of this loop. */
export const OUTCOME_HELP = `Outcomes, per target: VERIFIED_SUCCESS (acknowledged and the requested state read back), ACCEPTED_UNVERIFIED (acknowledged, the read-back
does not show it), OBSERVED_DESIRED_STATE (the answer was not clean or was lost, the requested state was read back), INDETERMINATE (sent,
unknown), FAILED (the platform refused, or nothing was sent), STATE_CONFLICT (the approved current value no longer holds; nothing was sent),
NO_CHANGE_NEEDED. Exit 0 only for a preview, verified targets and targets that needed no change; 76 / 77 stop at a wall / a login problem;
anything else 1. A write is sent once and never retried.
`;

/**
 * The transport paragraph of the help of a WRITE command of this loop. The shared block (transports.mjs TRANSPORT_HELP) offers http and its session options; a write has neither — it goes
 * over the page transport and refuses `--transport http` with a usage error — so it is not used here. The identity-precheck flags (--expect-*) are the same for every transport and stay.
 */
export const WRITE_TRANSPORT_HELP = `  --transport <t>      page (the only one a write has) — the request is made inside a logged-in 百应 tab of Chrome-Debug, signed by the page;
                       http is refused for this command (a usage error, exit 2: HTTP writes have never been verified)
${PRECHECK_HELP}`;

/**
 * What every write command of this loop says about its own status, in its help: the execution path was verified offline only, real execution is not authorized, the command has never been
 * run against the real platform, the request is what the page's own code builds (grade B, never seen on the wire), and http is refused.
 */
export const transportNote = (exception = '') => `Status: the execution path is implemented and was verified OFFLINE (a fake platform that answers only shapes the page's code or a capture shows); real execution is NOT
authorized; this command has never been run against the real platform. The request is what the page's own front-end code builds (evidence grade B: never seen on the wire)${exception}.
The page transport is the way it was designed for (the page adds its signature and its anti-forgery header); --transport http is refused as a usage error (exit 2, nothing sent).`;
/**
 * The status note of a command whose request is the page's own without exception. A command that DELIBERATELY differs from the page's body in some field says so with transportNote(', EXCEPT …'),
 * so that grade B is not claimed for that part.
 */
export const TRANSPORT_NOTE = transportNote();

/**
 * One write of this loop, end to end: the targets' state read (one call, `spec.read`), a plan per target, the ONE send, the read-back.
 *
 *   spec.command, spec.endpointName, spec.idKind        names (idKind: the key the answer's failure entries use for a target)
 *   spec.targets     [{ id, to, from, note }]            ids are distinct texts of digits (usage-checked by the command)
 *   spec.maxTargets, spec.restorable
 *   spec.read(t, ids, { phase })  → { states: Map(id → state | null), why?: Map(id → text), notes?: string[] }
 *        a Map entry of null is a proven absence; an id the read could not settle is left OUT of the Map (`why` says why): such a target is
 *        never sent and never claimed absent. The read may throw (nothing is sent then).
 *   spec.evaluate(state, target) → { current, desired, matches?, noChange, blocked, previewDetail, watched?, approvedCurrent? }
 *        `current` and `desired` are the texts a preview shows (`current` is what an agreement's "from" quotes); `matches(value)` judges a re-read
 *        value; `blocked` is a list of reasons the target must not be sent.
 *   spec.request(accepted) → the built request; accepted is [{ plan, state, target }] in the plans' order (one send for all of them)
 *   spec.parse(data, options) → the parsed answer (see finishParse)
 *   spec.readValue(state) → the value the read-back compares with `desired` (default: state.value)
 *   spec.preSend({ first, again, accepted }) → null | { reason } | { perTarget: Map }   optional guard on the whole request (see write-plan.mjs preSendCheck); `first` and `again`
 *        are the plan-time and the re-read results of spec.read, `accepted` the targets about to be sent as [{ plan, state, target }]
 *   spec.notesFor(run, first) → string[]     optional: notes added to the result once the run is known (`run.platformWrites`, `run.items`, `run.restore`); read after the framework's own
 *   spec.redact(description) → description   optional: what a preview and a result print of the request when it carries more than a reader should see by default (the names of people: see
 *        coop-crm-author-common.mjs describeCrm). It only changes the PRINTED description: the request that is sent is the one `spec.request` builds, and the framework checks that the
 *        description does not contradict it (a placeholder agrees with whatever was sent there)
 *   spec.watchFields / spec.expectFields / spec.contract / spec.extra(read)
 */
export async function runCoopWrite(spec, opts, ctx) {
    const t = await makeWriteTransport(SITE, opts, ctx); // the page transport: a write never obeys DY_TRANSPORT, and --transport http is refused here
    try {
        identityAdvice(opts, ctx, t);
        const ids = spec.targets.map((x) => x.id);
        const targetOf = new Map(spec.targets.map((x) => [x.id, x]));
        const first = await spec.read(t, ids, { phase: 'plan' });
        const stateOf = (id) => first.states.get(id);
        // ONE re-read for every target that has an approved baseline, made at the first conflict check (right before the send).
        let rechecked = null;
        const recheck = (id, target) => async () => {
            rechecked ??= spec.read(t, ids, { phase: 'recheck' });
            const again = await rechecked;
            const state = again.states.get(id);
            if (state === undefined || state === null) return { conflictDetail: 'the target could not be re-read just before the write; nothing was sent' };
            return { value: spec.evaluate(state, target).current };
        };
        const plans = spec.targets.map((target) => {
            const approvedCurrent = target.from === null || target.from === undefined ? undefined : String(target.from);
            if (!first.states.has(target.id)) {
                return { id: target.id, current: null, desired: null, located: false, previewDetail: first.why?.get(target.id) ?? `the state of ${target.id} could not be determined; nothing would be sent for it`, approvedCurrent };
            }
            const state = stateOf(target.id);
            if (state === null) {
                return { id: target.id, current: null, desired: null, located: false, previewDetail: first.why?.get(target.id) ?? `${target.id} was not found; nothing would be sent for it`, approvedCurrent };
            }
            const e = spec.evaluate(state, target);
            return {
                id: target.id, current: e.current, desired: e.desired, ...(e.matches ? { matches: e.matches } : {}), noChange: e.noChange, blocked: e.blocked,
                previewDetail: e.previewDetail, approvedCurrent: e.approvedCurrent ?? approvedCurrent, conflictCheck: recheck(target.id, target),
                ...(e.watched ? { watched: e.watched } : {}), ...(e.alsoRequested ? { alsoRequested: e.alsoRequested } : {}),
            };
        });
        const requestOf = (accepted) => spec.request(accepted.map((p) => ({ plan: p, state: stateOf(p.id), target: targetOf.get(p.id) })));
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: spec.idKind, endpointName: spec.endpointName, attempts: () => writeAttempts(t),
            maxTargets: spec.maxTargets, restorable: spec.restorable, contract: spec.contract, watchFields: spec.watchFields ?? [], expectFields: spec.expectFields ?? [],
            readValue: (observed) => (observed === null || observed === undefined ? null : spec.readValue(observed)),
            // A guard on the WHOLE request, run after every per-target check and right before the send (spec.preSend, optional): for a request that carries more than
            // the targets' own values (a setting saved as a whole list), it re-reads with the same single re-read the approved-value checks use.
            preSendCheck: spec.preSend ? async (accepted) => {
                rechecked ??= spec.read(t, ids, { phase: 'recheck' });
                const again = await rechecked;
                return spec.preSend({ first, again, accepted: accepted.map((p) => ({ plan: p, state: stateOf(p.id), target: targetOf.get(p.id) })) });
            } : null,
            describeRequest: (accepted) => (spec.describe ? spec.describe(accepted.map((p) => ({ plan: p, state: stateOf(p.id), target: targetOf.get(p.id) }))) : (spec.redact ?? ((d) => d))(describeOf(requestOf(accepted)))),
            send: (accepted) => sendWrite(t, SITE, requestOf(accepted)),
            parse: (data, o) => spec.parse(data, o),
            verify: async (asked) => {
                const again = await spec.read(t, asked.map((p) => p.id), { phase: 'verify' });
                return new Map(asked.flatMap((p) => (again.states.has(p.id) ? [[p.id, again.states.get(p.id)]] : [])));
            },
        });
        // Notes that only the finished run can decide (what was sent, how the targets ended): the command's own, after the framework's.
        const more = spec.notesFor ? spec.notesFor(run, first) : [];
        if (Array.isArray(more) && more.length > 0) run.notes = [...(run.notes ?? []), ...more];
        return finishWrite({
            site: SITE, command: spec.command, execute: opts.execute, run, ctx,
            extra: { ...(first.notes?.length ? { readNotes: first.notes } : {}), ...(spec.extra ? spec.extra(first) : {}) },
        });
    } finally {
        t.close();
    }
}

/**
 * The targets of a run as [{ id, to, from, note }]. The usage check that comes first — nothing is opened here.
 *   --id <ids>          (each `to` is the command's implied word, `words[0]`, or null), with --from as the approved current value of every one; or
 *   --agreement <file>  each target with its own `to` and approved `from`.
 * `words`: the "to" words an agreement may carry for a command that changes a STATE (null: "to" is a value, read by `valueOf`); `fromOf(raw, id)` validates and
 * normalises an approved current value (default: its text).
 */
export function readTargets(opts, { max, words = null, valueOf = null, fromOf = null }) {
    const fromText = (raw, id) => (raw === null || raw === undefined ? null : fromOf ? fromOf(raw, id) : String(raw));
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement, or --id (with --from), not both');
        return readAgreement(opts.agreement, { max }).map(({ id, to, from, note }) => {
            if (words !== null && !words.includes(to)) throw usageError(`target ${id}: "to" must be ${words.map((w) => `"${w}"`).join(' or ')} for this command (it changes a state, not a value)`);
            return { id, to: words !== null || valueOf === null ? to : valueOf(to, id), from: fromText(from, id), note };
        });
    }
    if (opts.id === undefined) throw usageError('--id (or --agreement) is required');
    const from = opts.from === undefined ? null : fromText(opts.from, '--from');
    return parseIdList(opts.id, { name: 'id', max }).map((id) => ({ id, to: words !== null ? words[0] : null, from, note: null }));
}
