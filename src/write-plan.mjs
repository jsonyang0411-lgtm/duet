// Shared write mechanics: preview, an optional caller precondition, ONE send, what the answer says per target, an
// independent read-back, and a per-target outcome that never reads kinder than the evidence.
//
// The flow and its rules come from the Taobao-side tool layer (campaign-engineering, write-flow.js `runWritePlan`) and are
// rewritten here for this project's transports and answer classification; nothing is imported from that project.
//
// The principle throughout is to FAIL CLOSED, and the promises that matter are kept by structure, not by a convention a module has to
// follow: a write request can only be made from the send() of a run, only once per run, and what send() hands back is only the platform's
// answer if it is the very object sendWrite returned. Input that is out of contract, an answer of a shape nobody knows, a check that
// cannot run and a proof that is missing all mean: before the send, refuse (the call throws WRITE_PLAN_INVALID with exit 2, or a target is
// refused without a request); after it, INDETERMINATE — never a kinder outcome than the evidence, and "not sent" only with proof.
//
//   1. PREVIEW: without `execute` (false or undefined; anything but true / false / undefined throws) nothing is written
//      (`platformWrites: 0`). The reads a command makes to fill the plans are its own business; this module sends nothing but the
//      one write. A preview shows what a run would do: a target whose approved baseline no longer holds is STATE_CONFLICT already,
//      and `describeRequest` says what would be sent.
//   2. COMPARE-AND-SET (optional): a target whose plan carries `approvedCurrent` is written only if it still reads that
//      value — once when the plan was read, once more immediately before sending (`conflictCheck`). Narrowing, not a lock:
//      the platform offers no atomicity and this does not pretend otherwise. A drifted target is STATE_CONFLICT, not sent. Re-reads
//      that asked the platform nothing (a cache) are not re-reads (see "the transport a run reads through" below).
//   3. ONE SEND, never retried. sendWrite is refused outside the send() of a run (a preview, a step before the run and every other hook
//      cannot write) and, once a request of the run may have left, refuses any other before the transport is asked (a retry, a second
//      chunk, a concurrent duplicate: the run is then INDETERMINATE and says so). What the platform's answer means is decided from the
//      transport's own result: a request that did not leave (a local refusal, a connection that could not be made, the anti-forgery
//      token step) is FAILED with `notSent`; one that left and got no readable answer — or may have left — is INDETERMINATE; a business
//      refusal is FAILED with the platform's own words; a wall (76) or a login that is gone (77) is INDETERMINATE and ends the run
//      (`stop`), also when send() swallowed it, and halts the transport for whatever is written through it next.
//   4. ATTRIBUTION: a batch answer that says "something failed" without saying WHICH target must never let an untouched
//      target read as accepted. Anything the answer cannot account for makes every target it covers INDETERMINATE.
//   5. READ-BACK: `verify` reads the targets again — also a target the platform named as failed, so that a refusal the object
//      contradicts is not lost. Only "acknowledged and the requested value read back", with every check the caller asked for actually
//      made, is VERIFIED_SUCCESS; a refusal that the read-back contradicts is INDETERMINATE (the object and the answer disagree);
//      fields nobody asked to change that moved are CHANGED_WITH_SIDE_EFFECT. A check that cannot run is not claimed, and a read-back
//      that asked the platform nothing is not a read-back.
//   6. RESTORE: every target that may have changed carries what it read before the write (`restore: { to, from }`), so
//      undoing it is the same write in the other direction, with `from` as the approved current value — `restorable: false`
//      says a write cannot be undone that way (a delete, a create) and leaves `restore` empty.
//
// Plans and hooks. The run works from frozen COPIES of the plans and hands those to every hook (`send`, `preSendCheck`, `describeRequest`,
// `verify`): an assignment to one throws inside the hook, and nothing a hook (or the module, on its own objects) does while the run goes on
// changes what the run judges, sends or restores. A plan says what it means or is refused: `located` is true, false or not given; `noChange`
// is true, false or not given; `desired` is given (a delete says null or "deleted"); numbers are finite. A Promise held in a plan (a
// forgotten await) is refused or read as what it is, and its rejection is never left unhandled.
//
// What a request may say. A request that names a target this run did not accept (refused, unchanged, not found, blocked) is refused before
// it is sent; so is one that carries a target id above 2^53 only as the rounded number it became (Number(id) in a body) and, for a plan that
// asks (`idInRequest`), one that leaves its id out. The request that left is compared with the one the command described (`sentAsDescribed`,
// an anomaly naming WHERE they differ — key names, never values: a command's description deliberately leaves out what it will not print, and so
// does this result). What a description does not spell out is not compared: a placeholder ("<not printed: …>"), an outline ({ outline: true }),
// a body that is not text.
//
// The transport a run reads through. A run can tell a read-back or a re-read that asked the platform something from one that did not: a verify()
// that hands back the value it was asked to check, or re-reads that were all answered from memory, are not used. The run learns which transport to
// look at in three ways. (1) A real command needs to say nothing: its transport comes from makeWriteTransport, which marks it a write transport, and
// sendWrite hands the run the one the write goes through — the read-back must have asked THAT one; a re-read before the write that never went through
// it is refused at the send (nothing sent). (2) `transport: t`, or a counter wired `attempts: () => writeAttempts(t)` (which says which the moment it
// is asked), names one by hand: it is held to the same, before the send. (3) A stand-in a base test brands with `independent: false` and names nothing:
// nothing is claimed. A transport that is not a write transport at all is not written through (see sendWrite).
//
// What runWritePlan resolves with (a run and a preview alike):
//   items           one per target, in the plans' order: { targetKind, targetId, outcome, detail, currentValue, desiredValue,
//                   unlocated, blocked, and — when they apply — notSent (nothing was sent for it), observedValue (what the read-back
//                   showed), restore ({ to, from }, or null when what it read before is not a value) }
//   summary         { overall, counts, wroteToPlatform } — outcome.mjs `summarize`; the headline never reads kinder than a row
//   executed        true for a run, false for a preview
//   platformWrites  0 or 1, counted by the base itself from the record of send(): 1 when a write request may have left (an answer, a lost
//                   answer, a request around sendWrite, or an answer that came although nothing was made through sendWrite), 0 when the
//                   write provably did not leave (every request it was handed was refused before it went, or it was handed none), and
//                   always 0 for a preview
//   anomalies       what the answer could not account for (a duplicated id, a stranger, a counter that disagrees), what send() did that a
//                   run may not (a second request, one still on its way, an answer that is not sendWrite's), masked
//   restore         [{ targetId, to, from }] for every target that may have changed — the reverse write, as an agreement it is
//                   { targets: [{ id, to, from }] } (write-command.mjs readAgreement takes it)
//   stop            null, or { kind: 'wall' | 'login', requestSent, message }: the run met a wall (76) or a login problem
//   notes           only when there are some: the platform's words that no target owns, a restore that is empty on purpose, a
//                   description of the request that could not be made
//   request         only when `describeRequest` gave a usable description: { method, path, query?, body? }, masked, never headers
//                   or cookies — what a preview would send, or what a run was about to send
//   sentAsDescribed only when a request may have left and the command described one: false when something in the request contradicts the description
//                   (an anomaly says where); never the request itself
//   responseUnreadable  only when set: why the answer was not read (no target is called accepted then)
//
// An interrupt while a write request is in flight (Ctrl-C, SIGTERM, SIGHUP, SIGQUIT). The process then ends with exit 130 before the run can say anything, and nothing would say which write it was —
// the most likely start of a blind re-send. So from the moment a write request is handed to the transport until its send settles there is an interrupt hook (src/interrupt.mjs) that prints ONE line on
// stderr: that a write request of this run was in flight and may or may not have been applied, the endpoint and the first 20 targets of the batch (and how many there are), that this tool made no retry, that
// it must not be sent again before the targets are read back, and that they are to be read back again after a few seconds and again later if they still look unchanged (the platform's lists lag, for
// some by more than ten seconds: a read right after the interrupt that shows the old state does not show that nothing was applied). It prints only that — no request, header, cookie, token or page text; the ids are the ones the run holds (the plan ids and the platform's ids for them,
// printed as they are, cleaned and cut) — sends and reads nothing, and is registered and unregistered on every way the request can end (an answer, a timeout, a wall, a login, a thrown error, a send()
// that was not awaited); none is registered for a request that was refused before the transport was asked, and none exists before the hand-over (a preview, the re-reads) or after the request settled —
// the window closes when the answer is in hand, so the read-back (the patient one waits up to 12.5 s, material-tags-set's up to 117.5 s), the gap between the two runs of a command that makes two (asset-upload-image) and the making of
// the result are outside it: a signal there leaves the generic line of bin/dy.mjs and no result, and exit 130 is the same as for "stopped before sending". SIGKILL cannot be handled at all.
//
// Nothing here decides whether a change is a good idea: no thresholds, no allowlist, no repeated confirmation. The caller
// owns the business decision; this module only makes what happened visible and never claims more than was observed.
// Who the session is is checked BEFORE any of this, by the identity precheck in makeTransport (identity-guard.mjs).

import { AsyncLocalStorage } from 'node:async_hooks';
import { DyError, EXIT } from './errors.mjs';
import { readEnvelope } from './envelope.mjs';
import { requestAccounts } from './identity-guard.mjs';
import { onInterrupt } from './interrupt.mjs';
import { OUTCOME, OUTCOMES_UNCERTAIN, OUTCOMES_WITH_WRITE, makeItem, summarize } from './outcome.mjs';
import { tokenStopKind } from './read.mjs';
import { redirectedTo, riskSignal } from './risk.mjs';
import { isLoginUrl, pathOnly } from './sites.mjs';
import { markWriteTransport, writeBrandOf } from './write-transports.mjs';

export { OUTCOME, summarize };

// ---------------------------------------------------------------------------------------------------------------------
// Text and ids

/**
 * Text that came from the platform, safe to put in a result: a run of six or more digits is masked unless it is the id of
 * one of the targets (plan, unit and product ids may be shown; an account or shop id that the platform repeats may not).
 */
export function safeText(text, keepIds = []) {
    const keep = new Set(keepIds.map(String));
    return String(text ?? '').replace(/\d{6,}/g, (m) => (keep.has(m) ? m : '<digits>'));
}

/** The most characters one explanation of a result (a target's detail, an anomaly, a note) may have, and the most entries one list of them may have. */
const MAX_WORDS = 2000;
const MAX_LISTED = 50;

/** `text` cut at MAX_WORDS characters, saying how many were cut. The values a restore needs (currentValue, desiredValue, restore) are not words and are never cut. */
const capWords = (text) => {
    const t = String(text ?? '');
    return t.length > MAX_WORDS ? `${t.slice(0, MAX_WORDS)}… (${t.length - MAX_WORDS} more characters cut)` : t;
};

/** A list of explanations bounded the same way: every entry cut, at most MAX_LISTED of them, then one entry that says how many were left out. */
const capList = (list) => (list.length > MAX_LISTED
    ? [...list.slice(0, MAX_LISTED).map(capWords), `(and ${list.length - MAX_LISTED} more, not shown)`]
    : list.map(capWords));

/**
 * An id as the platform sent it, as a string. A number above 2^53 has already been rounded by JSON.parse, so it cannot be
 * used to attribute anything to a target: it raises instead of guessing. null for a missing id.
 */
export function platformId(raw, kind = 'id') {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw === 'number') {
        if (!Number.isSafeInteger(raw)) {
            throw new DyError('ID_PRECISION_LOST', `the platform sent a ${kind} as a number too large to be read exactly`,
                { hint: 'JSON numbers above 2^53 are rounded when parsed; an id like that cannot be told apart from its neighbours.' });
        }
        return String(raw);
    }
    return String(raw);
}

/** The run stopped because of a wall (76) or a login that is gone (77): what `err` says, or null. */
export function stopOf(err) {
    if (err instanceof DyError && err.exitCode === EXIT.RISK) return 'wall';
    if (err instanceof DyError && err.exitCode === EXIT.AUTH) return 'login';
    return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The send, and what an answer to it means

/** What sits inside an answer's own `data`: that object, or {} when the answer has none (or it is not an object). */
function innerData(envelope) {
    const d = envelope?.data;
    return d !== null && typeof d === 'object' && !Array.isArray(d) ? d : {};
}

/**
 * What a transport result means for a WRITE. Judged from the result itself (not from the errors readJson would throw), because
 * for a write the decisive question is "did the request leave?" and readJson folds that into its messages.
 *
 *   ok       the platform answered with a business success; `envelope` is its JSON, `data` what sits inside its own `data`.
 *   refused  the platform answered and said no (a business code that is not success): its own words in `message`.
 *   not-sent nothing reached the platform: refused locally, the connection could not be made, or the anti-forgery token step
 *            stopped it (`stop` says when that was a wall or a login page).
 *   stopped  the platform answered with a wall (76) or a login that is gone (77): whether it processed the write is unknown.
 *   unknown  the request left and no usable answer came back (lost, cut, not JSON, an error status without a business code, or a
 *            server error — 5xx — even with one).
 *
 * @returns {{kind: 'ok'|'refused'|'not-sent'|'stopped'|'unknown', sent: boolean, stop: null|'wall'|'login',
 *            message: string, data?: object, envelope?: any, status?: number, platformCode?: number|null}}
 *   For `ok`: `envelope` is the whole parsed answer ({ code, msg, data, … }) and `data` what sits inside its own `data`.
 */
export function classifyWriteAnswer(r, { siteId = null, requestUrl = '', nested = null, okCodes = [] } = {}) {
    if (r.stage === 'csrf-handshake' && r.handshake && r.sent === false) {
        const stop = tokenStopKind(r.handshake, new URL('/getSecsdkCsrfToken', requestUrl).href);
        const why = stop.kind === 'wall' ? `${stop.wall.kind} — ${stop.wall.evidence}` : stop.kind === 'login' ? `the answer came from a login page (${stop.at})` : stop.kind === 'not-sent' ? String(stop.error) : `the token step ended (${stop.kind})`;
        return {
            kind: 'not-sent', sent: false, stop: stop.kind === 'wall' ? 'wall' : stop.kind === 'login' ? 'login' : null,
            message: `the anti-forgery token step stopped it, so the request itself was not sent (${why})`,
        };
    }
    // "Not sent" is the transport's word and only `sent: false` is it. A result that says nothing about it, or something that is not a
    // boolean (`sent: 1`, `sent: 'yes'`), cannot vouch for the request either way: it may have left.
    if (r.sent === false) return { kind: 'not-sent', sent: false, stop: null, message: String(r.error ?? 'the request could not be sent') };
    if (r.sent !== true) return { kind: 'unknown', sent: true, stop: null, message: 'the transport result does not say whether the request was sent (`sent` is neither true nor false), so it may have left' };
    if (r.networkError || r.timedOut || r.aborted) {
        const why = r.timedOut ? 'timed out' : r.aborted ? 'was aborted' : 'failed at the network level';
        return { kind: 'unknown', sent: true, stop: null, message: `the request was handed to the network and ${why} without an answer` };
    }
    const env = r.incomplete ? null : readEnvelope(r.text, { httpStatus: r.status, siteId, nested, okCodes });
    // A wall is read from the status, the headers and the redirect, so it is still a wall when the body was cut. It is also read
    // from the platform's own words: a business refusal that says the login is gone (`env.login` below) or that the request rate
    // is too high is a STOP (76 / 77), exactly as it is for a read (read.mjs readJson). That is deliberate: the tool cannot tell a
    // session that died from a refusal that merely mentions one, and carrying on against a platform that may be limiting us is the
    // costlier mistake. Every target is then INDETERMINATE and nothing is read while the run is stopped.
    const wall = riskSignal({ status: r.status, headerNames: r.headerNames, redirectTo: redirectedTo(r, requestUrl), env });
    if (wall) return { kind: 'stopped', sent: true, stop: 'wall', message: `${wall.kind} — ${wall.evidence}` };
    if (r.incomplete) {
        return { kind: 'unknown', sent: true, stop: null, message: `the platform answered HTTP ${r.status} but the answer could not be read completely (${r.incomplete.reason})` };
    }
    if ((r.responseURL && pathOnly(r.responseURL) !== pathOnly(requestUrl) && isLoginUrl(r.responseURL)) || env.login) {
        return { kind: 'stopped', sent: true, stop: 'login', message: env.login ? `the platform said: ${env.message || `code ${env.code}`}` : `the answer came from a login page (${pathOnly(r.responseURL)})` };
    }
    if (r.redirect) return { kind: 'unknown', sent: true, stop: null, message: `HTTP ${r.status} redirecting to ${r.redirect.location ?? '(no usable location)'}; redirects are not followed` };
    // An answer that came from another URL than the request's (a page's XMLHttpRequest follows redirects by itself: a POST answered by a GET of
    // something else) is not this write's answer, whatever it says: what the platform did with the write is unknown.
    if (typeof r.responseURL === 'string' && r.responseURL !== '' && pathOnly(r.responseURL) !== pathOnly(requestUrl)) {
        return { kind: 'unknown', sent: true, stop: null, message: `the answer came from another URL than the request's (${pathOnly(r.responseURL)}), so a redirect was followed and it is not this write's answer` };
    }
    if (!env.parsed) {
        const n = typeof r.text === 'string' ? r.text.length : 0;
        return { kind: 'unknown', sent: true, stop: null, message: `the answer is not JSON (HTTP ${r.status}, ${n} bytes)${n === 0 ? '; an empty body is not an answer' : ''}` };
    }
    if (r.status >= 400 && env.ok !== false) {
        return { kind: 'unknown', sent: true, stop: null, message: `HTTP ${r.status}${env.ok === true ? `, although the body says ${env.codeField} ${env.code}` : ' with no business code in the body'}` };
    }
    // A server error that still carries a business code is not the platform saying no to this write: the request reached a
    // server that failed, and whether it changed anything before it did is unknown. (A 4xx with a business code IS a refusal.)
    if (r.status >= 500) {
        return { kind: 'unknown', sent: true, stop: null, message: `HTTP ${r.status} with ${env.codeField} ${env.code}${env.message ? ` — ${env.message}` : ''}: a server error is not a business refusal, so the write may have been processed` };
    }
    if (env.ok === true) return { kind: 'ok', sent: true, stop: null, message: '', data: innerData(env.json), envelope: env.json, status: r.status };
    if (env.ok === false) {
        // `data`: what the refusal's own `data` member holds (an object, else {}). Words for a command to REPORT (a per-item reason the page shows beside the refusal, such as the
        // failedReason of a 素材追投 create), never what decides the outcome: a refusal is a refusal whatever it carries.
        return { kind: 'refused', sent: true, stop: null, message: `${env.codeField ?? 'code'} ${env.code ?? '(none)'}${env.message ? ` — ${env.message}` : ''}`, platformCode: env.code, data: innerData(env.json) };
    }
    // Parsed JSON without any recognisable business code: not a success, and not a refusal either.
    return { kind: 'unknown', sent: true, stop: null, message: 'the answer carries no business code, so it is neither a success nor a refusal' };
}

/** An answer to a write that is not a success, as a throwable: `kind` and `sent` say what to make of it. */
export class WriteSendError extends Error {
    constructor(classification) {
        super(classification.message);
        this.name = 'WriteSendError';
        this.kind = classification.kind;
        this.sent = classification.sent;
        this.stop = classification.stop;
        this.platformCode = classification.platformCode ?? null;
        // A refusal's `data` (classifyWriteAnswer), frozen and not enumerable: a command may read it to report the platform's per-item words; nothing in the base reads it.
        if (classification.kind === 'refused' && classification.data !== null && typeof classification.data === 'object') {
            Object.defineProperty(this, 'refusedData', { value: deepFreeze(classification.data), enumerable: false });
        }
    }
}

/** How many times sendWrite has been ENTERED for a transport — every call that reaches it, also one that is then refused (no run around it, the run already over, a second request, a wall). Kept here, not on the transport: it must not depend on what the transport counts or when. */
const ATTEMPTS = new WeakMap();

/**
 * The transports an `attempts` counter names while a run asks it: writeAttempts(t) puts `t` here. That is how a run learns which transport
 * the module's own reads go through, without the module having to say so (every write command wires `attempts: () => writeAttempts(t)`).
 */
const PROBE = new AsyncLocalStorage();

/**
 * The number of write requests handed to sendWrite through `t` so far (every call that reached it, refused ones included). sendWrite
 * counts itself on ENTRY, before its first await, so the count has moved by the time anything can go wrong. runWritePlan compares it
 * before and after send(): a count that moved by more than the run's own record holds means something entered sendWrite around the
 * run, and the run then claims nothing (a second opinion, and only ever a veto). Asked from inside a run, it also tells the run which
 * transport the module's reads go through (see `transport` of runWritePlan). A command passes `attempts: () => writeAttempts(t)`.
 */
export function writeAttempts(t) {
    PROBE.getStore()?.transports.add(t);
    return ATTEMPTS.get(t) ?? 0;
}

/**
 * The record of one run's send(): runWritePlan runs send() inside a scope, and every write request made in it (however deep, however
 * late — the scope follows the async calls) is put on the scope's list the moment it is made. So what a run knows about "did
 * a write leave?" is what the base itself recorded, not what a module wired: a counter passed by the module can be dead, or another
 * transport's, and that must not turn "the write left" into "nothing was sent". An entry is `provenNotSent` only where the base
 * itself proved that request never left (see sendWrite); it is `ok` only where the platform answered it with a business success, and
 * it keeps by KIND how it failed otherwise (`failure`: refused | not-sent | stopped | unknown, and the `stop` of a wall or a login).
 */
const SEND_SCOPE = new AsyncLocalStorage();

/** The transports a write request of a run may have left through: added the moment the request is handed to the transport (sendWrite's own, or one made around it). */
const WRITE_LEFT = new WeakSet();

/**
 * Whether a write request may have reached the platform through `t` (it was handed over; whether it arrived is not known). A failure that ends a command after that — a crash, a
 * typed error — is not "nothing was sent", and cli.mjs says so on stderr. Never true for a request that was refused before the transport was asked.
 */
export const writeMayHaveLeft = (t) => WRITE_LEFT.has(t);

/**
 * Marks `t` as a transport a write request may have left through, for a write that is made around sendWrite: the POSTs of the media upload (PageTransport.requestMedia — the VOD stages of
 * the video and audio uploads are not one write request of a plan, but each POST of them is a write all the same). Called the moment the request is handed to the page, as sendWrite does.
 */
export const markWriteMayHaveLeft = (t) => { WRITE_LEFT.add(t); };

/** The answer objects sendWrite gave, each with the entry of the request that got it: what send() hands back must be one of them, itself. */
const ANSWERS = new WeakMap();

/** A transport that met a wall or a login problem in a write: t -> { kind, message }. Nothing more is written through it — by this run or the next. */
const STOPPED = new WeakMap();

/**
 * The ledger's label for a write request (transports take it as request(…, { purpose })). A label and nothing else: it is a public constant, so
 * a module could put it on any request, and nothing is decided by it. What tells sendWrite's own request from every other one that goes through a
 * write transport is SENDWRITE_MARK below.
 */
export const WRITE_PURPOSE = 'write';

/**
 * The mark of sendWrite's own request: a Symbol that only this module has (it is not exported), carried by the options sendWrite hands to the
 * transport — not enumerable, so a spread copy, a JSON dump and a deep comparison do not see it. recordDirectRequests leaves unrecorded only a
 * request that carries it (and reads), so a direct request that copies the ledger label is on the record like any other, and a layer that drops
 * the mark fails closed: sendWrite's own request is then refused as a second write.
 */
const SENDWRITE_MARK = Symbol('sendWrite');

// The write transports (write-transports.mjs): the transports the base has put under the record of a run (recordDirectRequests), each with what it was made
// for. makeWriteTransport does it to every transport a command gets — `execute`: THIS invocation was started with --execute, as the DISPATCHER recorded the command
// line (declareInvocation, from main(); not the `opts` the module holds); `independent`: a real command's transport, through which the run must be able to show
// that its re-reads and its read-back asked the platform, whatever the module wired. sendWrite writes only through one of these, and only when it was made for an
// invocation with --execute: a module that makes a transport of its own, or that decides by itself to execute (`execute: opts.execute !== false`, `opts.execute ??= true`,
// `{ ...opts, execute: true }`), is refused before anything is asked, as proven not sent — whatever its source text looks like. (A registry in a WeakMap, not a flag on
// the transport: nothing a module can set makes a transport one.)

/**
 * While a conflictCheck runs (the re-read immediately before the write): the independent write transports that handed a request to the network meanwhile
 * (`touched`). The run does not know its transport yet at that point; sendWrite does, and refuses to send through an independent one that none of the re-reads
 * went through, when the run named no transport of its own to be checked earlier.
 */
const REREAD = new AsyncLocalStorage();

/**
 * The platform a write goes to is the transport's own: `site` is only the module's word for it. A write that names another site than the
 * transport belongs to is refused (a copy-pasted module that changed one constant would otherwise lose the checks that are made per site).
 */
function siteProblem(t, site) {
    if (t.site?.id === undefined) return null;
    return site?.id === t.site.id ? null : `the write names ${site?.id ?? 'no site'} but the transport belongs to ${t.site.id}`;
}

/**
 * A 千川 request acts as the advertiser account(s) it names — anywhere: query, form, JSON at any depth (identity-guard.mjs
 * requestAccounts). When the transport's identity check was made, it was made FOR one account (identity-guard.mjs records it, in
 * memory): a write must name at least one account and ALL it names must be that one. None, another, or one that cannot be read would
 * go out as an account nobody checked. Null when there is nothing to contradict (another site, no identity check), otherwise the
 * reason to refuse.
 */
function actingAsProblem(t, site, request) {
    if ((t.site ?? site)?.id !== 'qianchuan') return null;
    const check = t.identityCheck;
    if (!check) return null;
    let found;
    try {
        found = requestAccounts(request);
    } catch (err) {
        return `the accounts this request names cannot be read (${String(err?.message ?? err).replace(/^\[[A-Z_]+\] /, '')})`;
    }
    if (found.problem !== null) return `the accounts this request names cannot be read (${found.problem})`;
    if (found.accounts.length === 0) return 'the request names no advertiser account, so the identity check cannot be shown to cover it';
    // (An account the check did not record is `undefined`: it equals none of them, so the request is refused.)
    if (found.accounts.some((a) => a !== check.askedAavid)) {
        return 'the identity check was made for another advertiser account than the one this request acts as (or for one it does not record)';
    }
    return null;
}

/** The transport's own count of the requests it handed to the network: a whole number, or null when it has none it can vouch for. */
const requestsOf = (t) => (Number.isInteger(t?.requests) && t.requests >= 0 ? t.requests : null);

/** What a request names, as text to look for ids in: its URL (the query included) and its body when that is text. */
const requestText = (request) => `${request?.url ?? ''}\n${typeof request?.body === 'string' ? request.body : ''}`;

/** Whether `text` names `id`: as a whole number when it is digits (a longer number that contains it is another number), else as written. */
const namesId = (text, id) => (/^\d+$/.test(id) ? new RegExp(`(?<!\\d)${id}(?!\\d)`).test(text) : text.includes(id));

// ---------------------------------------------------------------------------------------------------------------------
// The window in which a write request is in flight (SV-04, G4-16)

/** The most targets an interrupt snapshot names, and the longest an id (or the endpoint) in it may be: a longer one is cut. */
const SNAPSHOT_TARGETS = 20;
const SNAPSHOT_ID_CHARS = 64;
const SNAPSHOT_ENDPOINT_CHARS = 80;

/**
 * `value` as text for ONE line of a terminal: a RUN of control and format characters (line breaks, escapes, bidi overrides) and line / paragraph separators becomes ONE space (a CRLF is one space), the
 * ends are trimmed, nothing left is `(blank)`; cut at `max` code points (not grapheme clusters: a character made of several code points, a flag or a skin-toned emoji, can still be cut in two).
 * Used for everything the line prints that is not fixed text: the endpoint, the plan ids, and the ids the PLATFORM answers with (platform-sourced text).
 */
function oneLine(value, max = SNAPSHOT_ID_CHARS) {
    const flat = String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    if (flat === '') return '(blank)';
    const chars = [...flat];
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : flat;
}

/**
 * The line an interrupt prints for a write request that is in flight: the endpoint, the targets (the first SNAPSHOT_TARGETS, and how many there are), that the write may or may not have been
 * applied, that this tool made no retry (what the page does after the process ends was never observed), that it must not be sent again before the targets are read back — and read back again after
 * a few seconds, and again later if they still look unchanged, because the platform's lists lag behind a write (src/commands/qianchuan/read-back.mjs: reads made at once were told the old state although
 * a later read showed the change; the lag of some lists is longer than ten seconds), so an unchanged read right after the interrupt does not show that nothing was applied. Nothing but the endpoint's name and the ids the run holds — no request, header, cookie, token or page text. The ids are printed as the run holds them (the plan ids, and the ids
 * the platform knows the targets by), not masked: they are the ids of the objects written, and no registered command names an account-level id as a plan id — but nothing in this code stops a
 * command from doing so. One line: ids and names are cleaned and cut.
 */
function snapshotLine({ endpoint, targets }) {
    const listed = targets.slice(0, SNAPSHOT_TARGETS).map(([id, platformId]) => (platformId === id ? oneLine(id) : `${oneLine(id)} (platform id ${oneLine(platformId)})`));
    const left = targets.length - listed.length;
    return '[INTERRUPTED] a write request of this run was in flight '
        + `(endpoint: ${oneLine(endpoint, SNAPSHOT_ENDPOINT_CHARS)}) and may or may not have been applied by the platform; `
        + `it covers ${targets.length} target(s)${left > 0 ? ` (the first ${listed.length} are listed)` : ''}: ${listed.join(', ')}${left > 0 ? `, and ${left} more` : ''}. `
        + 'This tool made no retry. Do NOT send it again before the target(s) are read back (the command\'s own read, or the list of the object), '
        + 'and read them back again after a few seconds, and again later if they still look unchanged: the platform\'s lists can lag (by more than ten seconds for some), so an unchanged read right after the interrupt does not show that nothing was applied.\n';
}

/**
 * Opens the window in which a write request of a run is in flight — at the moment it is handed to the transport, not earlier — as an interrupt hook (src/interrupt.mjs) that says which write it
 * was, and nothing else: it sends nothing, reads nothing, touches no transport and no file (all it holds is what it says, `inFlight`, and whether the request has settled). Returns the function
 * that closes the window; the caller closes it when the request settles, whichever way it ends, and not before (a request that never ends stays in flight). A hook the registry listed a moment
 * before the request settled stays silent: it is not in flight any more.
 */
function openInterruptWindow(inFlight, entry) {
    return onInterrupt(({ write } = {}) => {
        if (entry.settled) return;
        try {
            (write ?? ((text) => process.stderr.write(text)))(snapshotLine(inFlight));
        } catch { /* the terminal is gone: a hook that says something does not throw out of it */ }
    });
}

/**
 * Send ONE write request through `t` and return `{ data, envelope, status }` on a business success: `data` is what sits
 * inside the answer's own `data` (the per-target fields of a batch answer live there; {} when the answer has none), `envelope`
 * the whole parsed answer, `status` the HTTP status. Anything else is thrown as a WriteSendError (`kind`: refused | not-sent |
 * stopped | unknown). This never retries and never falls back to another transport.
 *
 * `options`: `timeoutMs`; `nested` and `okCodes` change how ONE endpoint's answer is read, exactly as they do for readJson (envelope.mjs).
 * A bad option is a TypeError before anything is asked.
 *
 * It is the only way to make a write request, and it is structural about that. It writes only through a write transport (makeWriteTransport marks the
 * transport of a command) made for an invocation that was given --execute: any other transport is refused before it is asked, as proven not sent. It works only from the send() of a runWritePlan run (a
 * preview never enters send(), so a preview cannot write; a step before the run cannot either) and only ONCE per run: once a request of
 * the run may have left, any other is refused before anything is asked of the transport (a retry, a second chunk of a batch, a
 * concurrent duplicate would each be a second real write). It is refused too when the write names another site than the transport's
 * own, when the transport already met a wall or a login, when the request names a target this run did not accept, or carries a target id
 * only as a rounded number, or leaves out an id its plan asked to see (idInRequest), and for a 千川 request that names an account other
 * than the one the identity check asked about. What it returns is marked: a run takes for the platform's answer only that very object.
 *
 * "Not sent" is claimed only with proof: the transport's result says the request did not leave, or the transport threw while
 * its own request count (t.requests, a whole number) did not move. A transport that cannot say (no count, an unreadable count, a
 * throw after the count moved) and a result nobody can read are `unknown` — the request may have left. One that lost its
 * connection to the page after the hand-over (`outcomeUnknown`) is `unknown` too.
 */
export function sendWrite(t, site, request, options = {}) {
    // The promise this returns is given a no-op catch: a caller that forgets to await it (a send() without its `return`) must not turn a
    // failure that comes later into an unhandled rejection that ends the process after the write.
    const done = sendWriteNow(t, site, request, options);
    done.catch(() => {});
    return done;
}

/** The longest wait a write may be given: the most a timer can hold (2^31-1 ms), less the 5 seconds the page transport adds to it for its own wait. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1 - 5000;

async function sendWriteNow(t, site, request, { timeoutMs = 30000, nested = null, okCodes = [] } = {}) {
    if (t === null || (typeof t !== 'object' && typeof t !== 'function')) throw new TypeError('sendWrite needs the transport to send through');
    // What is wrong with the CALL is said before anything is asked (a request that was sent and then could not be read is unknown, not refused).
    if (!Array.isArray(okCodes) || okCodes.some((c) => !Number.isInteger(c))) throw new TypeError('sendWrite: okCodes is a list of integer business codes');
    if (nested !== null && typeof nested !== 'string') throw new TypeError('sendWrite: nested names the member of the answer that holds the code (a text) or is null');
    // The wait for the answer is armed from this number (the page transport: timeoutMs + 5 s in a timer): a value no timer can hold — NaN, 0, a negative, Infinity, text, a
    // fraction, more than 2^31-1 ms — fires at once, the write that was handed to the page is declared "outcome unknown" while it is still in flight, and the read-back follows.
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
        throw new TypeError(`sendWrite: timeoutMs is a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS} (what a timer can hold, less the 5 seconds the page transport adds); got ${typeof timeoutMs === 'number' ? timeoutMs : typeof timeoutMs}`);
    }
    const scope = SEND_SCOPE.getStore();
    // Counted HERE, synchronously, before the first await, for every call that gets this far — also one that is refused below for having no run around
    // it (a timer, a callback made before the run) or for coming after the run took send()'s answer. Whatever follows — the transport's own answer, a
    // timeout the calling module put around this call, a bug — the count has already moved, so no error that comes after can be mistaken for "nothing was
    // sent"; and a run that wires the counter (`attempts: () => writeAttempts(t)`) and sees it move by more than its own record holds claims nothing.
    ATTEMPTS.set(t, writeAttempts(t) + 1);
    if (scope === undefined) {
        throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'a write request may only be made from the send() of runWritePlan (no run is sending, so a preview or a step before the run cannot write); it was not made' });
    }
    // A run that has taken send()'s answer has judged what it made: a request after that (a timer, a callback that outlived send()) is on nobody's
    // record, and "nothing was sent" would stop being true after it was said.
    if (scope.closed) {
        throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'the send() of this run has already returned, so the run has judged what it made; a write request made after that was not made' });
    }
    // On the record of the run from the very start; it counts as "may have left" until this function itself proves it did not.
    const entry = newEntry(timeoutMs);
    scope.entries.push(entry);
    // Every way out says how it failed, by kind; a wall or a login also halts the transport for whatever is written through it next.
    const fail = (error, { proven = false } = {}) => {
        if (proven) entry.provenNotSent = true;
        entry.failure = { kind: error.kind, stop: error.stop ?? null, message: error.message };
        if (error.stop) STOPPED.set(t, { kind: error.stop, message: error.message });
        return error;
    };
    const notSent = (classification, cause) => fail(Object.assign(new WriteSendError(classification), cause === undefined ? {} : { cause }), { proven: true });
    // The interrupt window of this request (openInterruptWindow): opened when it is handed to the transport, closed in the `finally` below whichever way it ends.
    let closeWindow = null;
    try {
        // A write goes only through a write transport (recordDirectRequests: makeWriteTransport does it for every command), and only one made for an invocation that
        // was given --execute — as the dispatcher recorded the command line: nothing a module builds, defaults or decides by itself can change that. Refused before the
        // transport is asked, with proof.
        const brand = writeBrandOf(t);
        if (brand === undefined) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: 'this transport is not a write transport (a command takes it from makeWriteTransport, which marks it): a write is sent only through one, so nothing was sent' });
        }
        if (brand.execute !== true) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: 'this transport was made for a run started without --execute, so nothing is written through it; nothing was sent' });
        }
        // The transports a real command writes through are the ones its read-back must have asked (see runWritePlan): the run learns which from here.
        if (brand.independent) scope.writeTransports.add(t);
        // The re-reads before the write went through some transport or none: an independent one that none of them went through was never re-read (a cached value).
        if (brand.independent && scope.reread !== null && !scope.reread.touched.has(t)) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: 'the re-read immediately before writing did not go through the transport this write is sent through (a cached value?), so it cannot show that the targets still read the approved values; nothing was sent' });
        }
        // Refused before the transport is asked: nothing can have been sent, and that is a fact about this code path.
        const wrongSite = siteProblem(t, site);
        if (wrongSite !== null) throw notSent({ kind: 'not-sent', sent: false, stop: null, message: wrongSite });
        if (scope.entries.some((e) => e !== entry && !e.provenNotSent)) {
            entry.overrun = true;
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: 'a write request of this run may already have left, and one run sends one write request; this one was refused before it went' });
        }
        const halted = STOPPED.get(t);
        if (halted !== undefined) {
            throw notSent({ kind: 'not-sent', sent: false, stop: halted.kind, message: `a write on this transport already met a stop condition (${halted.message}); nothing more is written through it` });
        }
        // What the request names, checked against the batch (one whose fields cannot be read names nothing here, and is refused below, with proof).
        let text = '';
        try {
            text = requestText(request);
        } catch { /* refused below, after the guard that reads the accounts has had its say */ }
        const named = scope.otherIds.filter((id) => namesId(text, id));
        if (named.length > 0) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: `the request names ${named.length} target(s) that are not part of this batch (a target that was refused, unchanged or not found is not written); nothing was sent` });
        }
        const missing = scope.mustName.filter((id) => !namesId(text, id));
        if (missing.length > 0) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: `the request does not name ${missing.length} target(s) of this batch by their id, digit for digit, as their plans ask (idInRequest); nothing was sent` });
        }
        const roundedOnly = [...scope.roundedForms].filter(([id, forms]) => forms.some((form) => namesId(text, form)) && !namesId(text, id));
        if (roundedOnly.length > 0) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: `the request carries ${roundedOnly.length} target id(s) only as a rounded number (a JSON number above 2^53 is rounded: it names another object); nothing was sent` });
        }
        const asAnother = actingAsProblem(t, site, request);
        if (asAnother !== null) throw notSent({ kind: 'not-sent', sent: false, stop: null, message: asAnother });
        // What was handed over, read once: a request whose fields throw when read cannot be sent by any transport, and that is proven here.
        try {
            entry.request = { method: request?.method, url: request?.url, body: request?.body, bodyType: request?.bodyType };
        } catch (err) {
            throw notSent({ kind: 'not-sent', sent: false, stop: null, message: `the request cannot be read (${String(err?.message ?? err)}); nothing was sent` }, err);
        }
        const before = requestsOf(t);
        let r;
        try {
            const sendOptions = { timeoutMs, purpose: WRITE_PURPOSE };
            Object.defineProperty(sendOptions, SENDWRITE_MARK, { value: true });
            WRITE_LEFT.add(t);
            closeWindow = openInterruptWindow(scope.inFlight, entry);
            r = await t.request(request, sendOptions);
        } catch (err) {
            if (err?.outcomeUnknown) {
                throw fail(new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'the connection to the page failed after the request was handed over' }));
            }
            const message = String(err?.message ?? err);
            const after = requestsOf(t);
            if (before !== null && after !== null && after === before) {
                // Thrown while the transport's own count did not move: it never handed anything to the network (no tab, no cookies, a refused URL).
                throw notSent({ kind: 'not-sent', sent: false, stop: stopOf(err), message }, err);
            }
            throw fail(Object.assign(new WriteSendError({ kind: 'unknown', sent: true, stop: stopOf(err), message: `the transport failed while sending (${message}); the request may or may not have left` }), { cause: err }));
        }
        if (r === null || typeof r !== 'object') {
            throw fail(new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'the transport returned no result for the request' }));
        }
        // The page's network events show this very request (method, URL, parameters) more than once: a fact the run says, whatever the answer was.
        if (r.signing?.ambiguous === true) entry.repeated = true;
        let c;
        try {
            c = classifyWriteAnswer(r, { siteId: site?.id ?? null, requestUrl: request.url, nested, okCodes });
        } catch (err) {
            // The transport's own word that nothing left stands; a result it called sent that nobody can read may have been an answer.
            if (r.sent === false) {
                throw notSent({ kind: 'not-sent', sent: false, stop: null, message: `the transport reported the request as not sent (${String(r.error ?? 'no reason given')}); the rest of its result could not be read` }, err);
            }
            throw fail(Object.assign(new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: `the transport's answer could not be read (${String(err?.message ?? err)}); the request may have left` }), { cause: err }));
        }
        if (c.kind === 'not-sent') throw notSent(c);
        if (c.kind !== 'ok') throw fail(new WriteSendError(c));
        // What comes back is the platform's word as it was read: frozen, all the way down, so that what a module returns is what sendWrite gave it.
        const answer = deepFreeze({ data: c.data, envelope: c.envelope, status: c.status });
        ANSWERS.set(answer, entry);
        return answer;
    } finally {
        closeWindow?.();
        entry.settled = true;
        entry.settle();
    }
}

/** The shape of one request on the record of a run (sendWrite's own, or one made around it). `whenSettled` resolves once the request has ended, however it ended. */
function newEntry(timeoutMs = 30000) {
    const entry = { provenNotSent: false, settled: false, failure: null, overrun: false, request: null, repeated: false, timeoutMs, whenSettled: null, settle: null };
    entry.whenSettled = new Promise((resolve) => { entry.settle = resolve; });
    return entry;
}

/** What the page transport adds to a request's timeout for its own wait for the answer. */
const WAIT_SLACK_MS = 5000;

/**
 * Waits until every one of `entries` has ended, at most as long as the longest of their own timeouts plus the page transport's 5 seconds: what they ended with is what the run
 * judges by — a wall that comes late is a stop. A request that never ends does not hold the run: it is judged as still on its way.
 */
async function untilSettled(entries) {
    const limit = Math.min(MAX_TIMEOUT_MS, Math.max(...entries.map((e) => e.timeoutMs)) + WAIT_SLACK_MS);
    let timer;
    try {
        await Promise.race([
            Promise.all(entries.map((e) => e.whenSettled)),
            new Promise((resolve) => { timer = setTimeout(resolve, limit); timer.unref?.(); }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Puts a write transport (makeWriteTransport) under the record of the run: a state-changing request (not GET / HEAD) made through it while
 * send() runs that is NOT sendWrite's (readJson with a POST, t.request called directly) goes on the scope as one that may have left, with the
 * wall or the login page it met. Then a failure after it can never read as "nothing was sent", the answer it produced is not taken for the
 * platform's (no sendWrite call answered), and a wall still stops the run. A second such request, while an earlier one may have left, is
 * refused before it reaches the transport, as a second sendWrite is. Reads (GET / HEAD) and everything outside send() are untouched.
 */
export function recordDirectRequests(t, options) {
    if (typeof t?.request !== 'function') return t;
    // Put under the record with no word about what it is for: a write transport for a PREVIEW (nothing is written through it: only a caller that says `execute: true` makes one
    // that writes — makeWriteTransport, from the dispatcher's record of the command line), and independent (the run must show that its re-reads and its read-back asked the
    // platform through it). Only a caller that says otherwise gets less (a stand-in of a base test: `independent: false`).
    // One that is under the record already keeps what it is, unless the caller says what it is for (makeWriteTransport, for an invocation, does).
    const wasRecorded = writeBrandOf(t) !== undefined;
    if (!wasRecorded || options !== undefined) {
        const { execute = false, independent = true } = options ?? {};
        markWriteTransport(t, { execute, independent });
    }
    if (wasRecorded) return t;
    const inner = t.request.bind(t);
    const recorded = async (req, options = {}) => {
        const scope = SEND_SCOPE.getStore();
        const method = String(req?.method ?? 'GET').toUpperCase();
        if (scope === undefined || options?.[SENDWRITE_MARK] === true || method === 'GET' || method === 'HEAD') return inner(req, options);
        if (scope.closed) {
            throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'the send() of this run has already returned, so the run has judged what it made; a request that changes something made after that was not made' });
        }
        const entry = newEntry(Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 30000);
        scope.entries.push(entry);
        let closeWindow = null; // a write made around sendWrite is in flight too: the same window (openInterruptWindow)
        try {
            // A transport made for an invocation started without --execute writes nothing, and that holds for a request made AROUND sendWrite as well as for sendWrite's own: a run is
            // only sending (send() is only entered) because the module decided to execute by itself, and what it asks of this transport is refused before it reaches it.
            if (writeBrandOf(t)?.execute !== true) {
                entry.provenNotSent = true;
                entry.failure = { kind: 'not-sent', stop: null, message: 'a request that is not a read, through a transport made for a run started without --execute' };
                throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'a request that changes something was made around sendWrite through a transport made for a run started without --execute, so nothing is written through it; it was not sent' });
            }
            if (scope.entries.some((e) => e !== entry && !e.provenNotSent)) {
                entry.overrun = true;
                entry.failure = { kind: 'not-sent', stop: null, message: 'a request that is not a read, while an earlier request of this run may have left' };
                throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'a request that changes something was made around sendWrite while an earlier request of this run may already have left; one run sends one write request, so this one was refused before it went' });
            }
            entry.request = { method, url: req?.url, body: req?.body, bodyType: req?.bodyType };
            let r;
            try {
                WRITE_LEFT.add(t);
                closeWindow = openInterruptWindow(scope.inFlight, entry);
                r = await inner(req, options);
            } catch (err) {
                if (stopOf(err)) {
                    entry.failure = { kind: 'stopped', stop: stopOf(err), message: String(err?.message ?? err) };
                    STOPPED.set(t, { kind: entry.failure.stop, message: entry.failure.message });
                }
                throw err;
            }
            if (r?.signing?.ambiguous === true) entry.repeated = true;
            try {
                const c = classifyWriteAnswer(r, { siteId: t.site?.id ?? null, requestUrl: req?.url ?? '' });
                if (c.stop) {
                    entry.failure = { kind: 'stopped', stop: c.stop, message: c.message };
                    STOPPED.set(t, { kind: c.stop, message: c.message });
                }
            } catch { /* an answer that cannot be classified is the module's to read; the entry already says "may have left" */ }
            return r;
        } finally {
            closeWindow?.();
            entry.settled = true;
            entry.settle();
        }
    };
    // Every request through the transport, inside a conflictCheck: did it hand anything to the network? (see REREAD)
    t.request = async (req, options = {}) => {
        const reread = REREAD.getStore();
        if (reread === undefined) return recorded(req, options);
        const before = requestsOf(t);
        try {
            return await recorded(req, options);
        } finally {
            const after = requestsOf(t);
            if (before === null || after === null || after > before) reread.touched.add(t);
        }
    };
    t.directRequestsRecorded = true; // informational: what makes a transport a write transport is the registry above, not this flag
    return t;
}

// ---------------------------------------------------------------------------------------------------------------------
// Per-target attribution of a batch answer

/** What a write endpoint's answer is known to contain. 'unknown' is the honest default: absence is neither an anomaly nor an acknowledgement. */
export const DEFAULT_WRITE_CONTRACT = Object.freeze({ successList: 'unknown', counters: 'unknown' });

/** A count of errors as the answer gave it: a whole number of 0 or more (a numeric string counts too), else null. */
function normalizeCount(value) {
    let n = null;
    if (typeof value === 'number') n = value;
    else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
    return Number.isInteger(n) && n >= 0 ? n : null;
}

/** What stands in for the words of a platform error that came without any. */
const DEFAULT_FAILURE_TEXT = 'unspecified platform error';

/** The most anomalies the parser of an answer lists (see parseWriteResponse). */
const MAX_PARSE_ANOMALIES = 20;

/**
 * Parse a batch-style write answer of the shape { list: [{<idKind>}], errorCount, errorDetails: [{msg, <idKind>}] } (the
 * shape the Taobao-side flow was built on). A command whose endpoint answers in another shape passes its own `parse` to
 * runWritePlan that returns the same structure.
 *
 * The job is attribution, and the failure it guards against is specific: an answer that says "one thing failed" without
 * saying WHICH must never let an untouched target fall through to a success-shaped outcome. Anything the answer cannot
 * account for — an unattributed error, a duplicated id, an id that was never a target, a target the answer never mentions
 * (when its list is meant to enumerate), a counter that disagrees with its own detail list — makes it untrustworthy as a
 * whole, and every target it covers becomes INDETERMINATE rather than accepted.
 */
export function parseWriteResponse(data, { expectedIds = [], idKind = 'id', endpointName = '', contract = DEFAULT_WRITE_CONTRACT, knownNotices = [], envelope = null } = {}) {
    const expected = new Set(expectedIds.map(String));
    const errorCount = normalizeCount(data?.errorCount);
    const detailsPresent = Array.isArray(data?.errorDetails);
    const details = detailsPresent ? data.errorDetails : [];
    const list = Array.isArray(data?.list) ? data.list : null;

    // One anomaly is listed, up to a bound: an answer with 100,000 duplicated rows is 20 of them and a count, not 100,000 strings. What the list says — that the answer
    // cannot be trusted — does not depend on how many there are, and `anomalies.length > 0` still means "there was one".
    const anomalies = [];
    let notListed = 0;
    const add = (text) => { if (anomalies.length < MAX_PARSE_ANOMALIES) anomalies.push(text); else notListed += 1; };
    // The per-target fields live inside `data`. When they sit BESIDE it (in the envelope) instead, reading `data` alone finds
    // nothing and reads "no error reported": say so, and leave the reading of that endpoint to a parse written for it.
    if (envelope !== null && typeof envelope === 'object') {
        const outside = ['list', 'errorCount', 'errorDetails'].filter((k) => envelope[k] !== undefined && envelope[k] !== null && (data?.[k] === undefined || data[k] === null));
        if (outside.length) add(`the answer carries ${outside.join(', ')} beside data, not inside it; a command whose endpoint answers like that must pass its own parse to runWritePlan`);
    }
    if (data?.errorDetails !== undefined && data.errorDetails !== null && !detailsPresent) add('errorDetails is present but is not a list');
    if (data?.list !== undefined && data.list !== null && list === null) add('the answer\'s list is present but is not a list');
    const duplicateIds = [];
    const extraIds = [];
    // When the request named exactly ONE target, an acknowledgement row that carries no id can only be about that target.
    // Deliberately narrow: only a MISSING id (never a different one), only when it is the only row, never for an ERROR (an
    // id-less error need not be about the target at all; filing it as FAILED would hide a write that did land).
    const soleTarget = expectedIds.length === 1 ? String(expectedIds[0]) : null;

    const failuresById = new Map();
    let unattributedFailureCount = 0;
    const unattributedMessages = [];
    const notices = [];
    for (const d of details) {
        // The platform's own words: the first of msg / message that says anything. A target it names is FAILED even when it
        // says nothing (the default text stands in), so that silence can never read as acceptance.
        const said = typeof d === 'string' ? d : [d?.msg, d?.message].map((v) => (v === undefined || v === null ? '' : String(v))).find((v) => v.trim() !== '') ?? '';
        const msg = said.trim() === '' ? DEFAULT_FAILURE_TEXT : said;
        const id = platformId(d?.result?.[idKind] ?? d?.[idKind], idKind);
        if (id === null) {
            if (knownNotices.includes(said)) { notices.push(said); continue; }
            unattributedFailureCount += 1;
            unattributedMessages.push(safeText(msg, expectedIds).slice(0, 200));
            continue;
        }
        if (failuresById.has(id)) {
            duplicateIds.push(id);
            add(`errorDetails names ${idKind} ${id} more than once`);
        }
        failuresById.set(id, msg);
        if (!expected.has(id)) {
            extraIds.push(id);
            add(`errorDetails names ${idKind} ${id}, which was not a target of this write`);
        }
    }

    const acknowledgedIds = new Set();
    if (list) {
        for (const row of list) {
            // A row must be an object that carries the target's id: null, a bare id or a bare number confirms nothing.
            if (row === null || typeof row !== 'object' || Array.isArray(row)) {
                add('the answer list contains a row that is not an object');
                continue;
            }
            const id = platformId(row[idKind], idKind);
            if (id === null) {
                if (soleTarget !== null && list.length === 1) { acknowledgedIds.add(soleTarget); continue; }
                add(`the answer list contains a row with no ${idKind}`);
                continue;
            }
            if (acknowledgedIds.has(id)) {
                duplicateIds.push(id);
                add(`the answer list names ${idKind} ${id} more than once`);
            }
            acknowledgedIds.add(id);
            if (!expected.has(id)) {
                extraIds.push(id);
                add(`the answer list names ${idKind} ${id}, which was not a target of this write`);
            }
        }
    } else if (contract.successList === 'required') {
        add(`${endpointName || 'the endpoint'} is documented to return a per-target list and did not`);
    }

    if (errorCount !== null && detailsPresent && errorCount !== details.length) {
        add(`errorCount is ${errorCount} but errorDetails carries ${details.length} entries`);
    }
    if (errorCount === null && data?.errorCount !== undefined && data?.errorCount !== null) {
        add('errorCount is present but is not a number of errors (a whole number, 0 or more)');
    }
    if (contract.counters === 'required' && (data?.errorCount === undefined || data?.errorCount === null)) {
        add(`${endpointName || 'the endpoint'} is documented to return errorCount and did not`);
    }

    // "Missing from the list" only means something once the list is meant to enumerate per target: the contract says so,
    // or the list is non-empty and therefore demonstrably enumerating. An EMPTY list on an unknown contract says nothing.
    const listEnumerates = Boolean(list) && (list.length > 0 || contract.successList === 'required');
    const missingIds = listEnumerates
        ? expectedIds.map(String).filter((id) => !acknowledgedIds.has(id) && !failuresById.has(id))
        : [];
    for (const id of missingIds) add(`${idKind} ${id} was a target of this write but appears nowhere in the answer`);

    if (notListed > 0) anomalies.push(`(and ${notListed} more anomalies not listed)`);
    const attributedFailures = failuresById.size;
    const countedErrors = errorCount === null ? null : errorCount - notices.length;
    const hasExplicitFailure = (countedErrors !== null && countedErrors > 0) || attributedFailures > 0 || unattributedFailureCount > 0;
    const hasUnattributedError = unattributedFailureCount > 0 || (countedErrors !== null && countedErrors > attributedFailures);

    return {
        reportedErrorCount: errorCount, attributedFailures, unattributedFailureCount, unattributedMessages, notices,
        hasExplicitFailure, hasUnattributedError, failuresById, acknowledgedIds, listPresent: list !== null, listEnumerates,
        contract, expectedIds: expectedIds.map(String), missingIds,
        extraIds: [...new Set(extraIds)], duplicateIds: [...new Set(duplicateIds)], anomalies,
        /** Safe to attribute per target only when nothing above is off. */
        trustworthy: anomalies.length === 0 && !hasUnattributedError,
    };
}

/**
 * Why a parsed answer cannot be used to attribute outcomes, or null when it can. A custom `parse` must return the structure
 * parseWriteResponse does; one that leaves out something the attribution decides on (a missing flag reads as "no error") would
 * otherwise turn into a kinder outcome than the answer earned, or throw after the write went out.
 */
function unusableParse(p) {
    if (isThenable(p)) return 'a Promise (a parse must answer now, not later)';
    if (p === null || p === undefined || typeof p !== 'object') return 'nothing usable';
    if (!(p.failuresById instanceof Map)) return 'a structure without failuresById (a Map)';
    if (!(p.acknowledgedIds instanceof Set)) return 'a structure without acknowledgedIds (a Set)';
    if (!Array.isArray(p.anomalies)) return 'a structure without an anomalies list';
    // Ids are compared as text: a Map keyed by numbers never matches the target it names, and the failure it holds is lost.
    if ([...p.failuresById.keys()].some((k) => typeof k !== 'string')) return 'a structure with failuresById keyed by something that is not text (ids are compared as text)';
    if ([...p.acknowledgedIds].some((k) => typeof k !== 'string')) return 'a structure with acknowledgedIds holding something that is not text (ids are compared as text)';
    for (const flag of ['hasUnattributedError', 'hasExplicitFailure', 'listEnumerates']) {
        if (typeof p[flag] !== 'boolean') return `a structure whose ${flag} is not true or false`;
    }
    return null;
}

/** One target's outcome from a parsed answer. Split out so the attribution rules can be tested against an answer alone. */
export function attributeOutcome(parsed, id) {
    // The platform NAMED this target as failed: whatever it said (or did not say) with it, the target is FAILED.
    if (parsed.failuresById.has(String(id))) return { outcome: OUTCOME.FAILED, detail: parsed.failuresById.get(String(id)) || DEFAULT_FAILURE_TEXT };
    if (parsed.hasUnattributedError) {
        return {
            outcome: OUTCOME.INDETERMINATE,
            detail: 'the platform reported an error it did not attribute to any target '
                + `(errorCount=${parsed.reportedErrorCount ?? 'n/a'}, attributed=${parsed.attributedFailures}, unattributed=${parsed.unattributedFailureCount}); `
                + 'this target cannot be reported as accepted',
        };
    }
    if (parsed.anomalies.length > 0) {
        return { outcome: OUTCOME.INDETERMINATE, detail: `the write answer was structurally inconsistent, so it cannot be attributed per target: ${parsed.anomalies.join('; ')}` };
    }
    // A parser that says it does not trust its own reading, without saying why, is not a parser whose "no error" is one.
    if (parsed.trustworthy === false) {
        return { outcome: OUTCOME.INDETERMINATE, detail: 'the parser says the answer is not trustworthy (trustworthy: false), so it cannot be attributed per target' };
    }
    if (parsed.listEnumerates && !parsed.acknowledgedIds.has(String(id))) {
        return { outcome: OUTCOME.INDETERMINATE, detail: 'the answer listed other targets but never mentioned this one' };
    }
    // Everything the answer reported is accounted for and none of it is about this target: acceptance, not confirmation.
    return {
        outcome: OUTCOME.ACCEPTED_UNVERIFIED,
        detail: parsed.hasExplicitFailure
            ? 'accepted by the platform; other targets in the batch failed, but every reported error was attributed to a different target. Not yet re-read.'
            : 'accepted by the platform; not yet re-read',
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The flow

/** A call that is wrong in itself, refused before anything is asked or sent: a DyError with the usage exit code (2). */
const refuse = (message) => new DyError('WRITE_PLAN_INVALID', message, { exitCode: EXIT.USAGE, hint: 'Refused before anything was sent.' });

/** A value the default comparison can handle (as text); anything else needs the plan's own matches(). */
const isPlainValue = (v) => v === undefined || v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** A value that can be compared as it is: text, a number, true / false, or nothing. Anything else compares as "[object Object]" or throws. */
const isScalar = (v) => v === undefined || v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

const MAX_JSON_DEPTH = 32;


/** Keys whose values name an account, a shop or a user, once lower-cased and stripped of `_` and `-` (aavid, advertiser_id, shopId, UID, userIds …). */
const IDENTITY_KEY = /^((aavid|uid)s?|(advertiser|adv|shop|user|account|seller|merchant|store|buyer|customer|open|union|login|owner)(ids?|no|code|uid)?)$/;

/**
 * A copy of `value` that JSON.stringify cannot choke on: a BigInt is its digits as text, a cycle is "[circular]", a non-finite
 * number is its text, a function or a symbol is dropped (null inside a list), a Date is its ISO text, a value nested too deep or a
 * getter that throws is a marker. Everything a run hands back goes through this — a write has already happened when the result is
 * printed, and a result that cannot be printed is a result lost. `undefined` is returned for what is dropped.
 */
export function jsonSafe(value, ancestors = [], depth = 0) {
    if (value === null) return null;
    switch (typeof value) {
        case 'string': case 'boolean': return value;
        case 'number': return Number.isFinite(value) ? value : String(value);
        case 'bigint': return String(value);
        case 'undefined': case 'function': case 'symbol': return undefined;
        default: break;
    }
    if (ancestors.includes(value)) return '[circular]';
    if (depth >= MAX_JSON_DEPTH) return '[too deep]';
    try {
        let plain = value;
        if (typeof value.toJSON === 'function') {
            plain = value.toJSON();
            if (plain === null || typeof plain !== 'object') return jsonSafe(plain, ancestors, depth + 1);
        }
        const inside = [...ancestors, value];
        if (Array.isArray(plain)) return plain.map((x) => jsonSafe(x, inside, depth + 1) ?? null);
        return Object.fromEntries(Object.keys(plain).map((k) => [k, jsonSafe(plain[k], inside, depth + 1)]).filter(([, v]) => v !== undefined));
    } catch {
        return '[unreadable]';
    }
}

/** The requested state of a delete, as a plan spells it. A re-read that finds nothing is that state. */
const DELETED = 'deleted';

/** Whether a re-read that reports no value can be the requested state: a delete, or a plan that asks for no value at all. */
function absenceRequested(plan) {
    return plan.desired === null || plan.desired === undefined || plan.desired === DELETED;
}

/** What a read-back that missed the requested value actually showed. */
function missedRead(plan, value) {
    const before = plan.current;
    const beforeKnown = before !== null && before !== undefined && !/^\(.*\)$/.test(String(before));
    if (value === null || value === undefined) return 'a later read reported no value for the field this write changed';
    if (beforeKnown && String(value) === String(before)) return 'a later read still shows the previous value';
    return beforeKnown
        ? `a later read shows ${String(value)}, which is neither the previous value (${String(before)}) nor the requested ${String(plan.desired)}`
        : `a later read shows ${String(value)}, not the requested ${String(plan.desired)}; before the write the target reported ${String(before ?? 'no value')}`;
}

const knownValue = (v) => v !== null && v !== undefined && !/^\(.*\)$/.test(String(v));

/**
 * The rows of an EXECUTED run that nothing decided (still PREVIEW when the run ends): none may stay a preview. Before the write
 * could have left they were never processed — FAILED with `notSent`, saying why the run stopped when it did; once send() was
 * called the write may have gone out, so what happened to them is unknown (INDETERMINATE).
 */
export function settleUndecided(items, { sendStarted, stopMessage = null }) {
    for (const item of items) {
        if (item.outcome !== OUTCOME.PREVIEW) continue;
        if (sendStarted) {
            item.outcome = OUTCOME.INDETERMINATE;
            item.detail = 'the run ended without a verdict for this target after the write was sent; read the object before acting on it';
        } else {
            item.outcome = OUTCOME.FAILED;
            item.notSent = true;
            item.detail = `not processed: ${stopMessage !== null ? `the run stopped (${stopMessage})` : 'the run ended before this target was handled'}; nothing was sent for it`;
        }
    }
}

/** Located unless the plan says it was not found: `located: false`. (checkCall refuses any `located` that is not true or false, and undefined given.) */
const isLocated = (p) => p.located !== false;

/**
 * Why a target is blocked, or null when it is not. Only undefined, false and [] mean "not blocked"; any other value blocks, and a
 * string or a list of strings is the reason (anything else is just "blocked").
 */
function blockReason(p) {
    const b = p.blocked;
    if (b === undefined || b === false) return null;
    if (Array.isArray(b)) return b.length === 0 ? null : (b.map(String).filter((r) => r.trim() !== '').join('; ') || 'blocked');
    return typeof b === 'string' && b.trim() !== '' ? b : 'blocked';
}

/**
 * What a preSendCheck verdict says: null / undefined go on; { reason: non-empty text } refuses the whole batch; { perTarget: Map }
 * refuses the targets it names (keys compared as text). Any other shape — text, true, {}, an empty reason, a perTarget that is not
 * a Map or names a target that is not in the batch — is `unusable`: it must never be read as "go ahead". A reason and a perTarget at
 * once is a programming error and throws.
 */
function readVerdict(verdict, batchIds) {
    if (verdict === null || verdict === undefined) return { kind: 'go' };
    if (typeof verdict !== 'object' || Array.isArray(verdict) || verdict instanceof Map) return { kind: 'unusable', why: 'it is not an object with a reason or a perTarget' };
    forget(verdict.reason);
    forget(verdict.perTarget);
    const hasReason = verdict.reason !== undefined;
    const hasTargets = verdict.perTarget !== undefined;
    if (hasReason && hasTargets && typeof verdict.reason === 'string' && verdict.reason.trim() !== '' && verdict.perTarget instanceof Map) {
        throw refuse('preSendCheck returned both a batch reason and per-target refusals; a guard is either about the batch or about its targets');
    }
    if (hasReason) {
        if (typeof verdict.reason === 'string' && verdict.reason.trim() !== '' && !hasTargets) return { kind: 'batch', reason: verdict.reason };
        return { kind: 'unusable', why: 'its reason is not text that says something' };
    }
    if (!hasTargets) return { kind: 'unusable', why: 'it has neither a reason nor a perTarget' };
    if (!(verdict.perTarget instanceof Map)) return { kind: 'unusable', why: 'its perTarget is not a Map' };
    const refusals = new Map([...verdict.perTarget].map(([k, detail]) => [String(k), detail]));
    for (const [key, detail] of refusals) {
        forget(detail);
        if (!batchIds.has(key)) return { kind: 'unusable', why: 'it names a target that is not in this batch' };
        if (isThenable(detail)) return { kind: 'unusable', why: 'a target\'s detail is a Promise, not text' };
    }
    return { kind: 'targets', refusals };
}

const DEFAULT_MAX_TARGETS = 200;

/**
 * Everything wrong with the CALL itself, refused before anything is asked or sent (a preview refuses what a run would refuse): a
 * flag that is not exactly true or false, no targets, the same target twice, more targets than `maxTargets`, a hook that is not
 * a function. Each would otherwise be read the kind way (a truthy "false" that writes, a duplicated id whose first row never gets
 * an outcome), or fail after the write went out.
 */
function checkCall({ execute, plans, send, verify, readValue, watchFields, expectFields, preSendCheck, parse, platformIdOf, attempts, describeRequest, restorable, maxTargets, transport }) {
    if (execute !== true && execute !== false && execute !== undefined) throw refuse(`execute must be true, false or undefined (got ${execute === null ? 'null' : typeof execute})`);
    if (typeof send !== 'function') throw refuse('send must be a function');
    for (const [name, fn] of Object.entries({ verify, preSendCheck, attempts, describeRequest })) {
        if (fn !== null && fn !== undefined && typeof fn !== 'function') throw refuse(`${name} must be a function or null`);
    }
    for (const [name, fn] of Object.entries({ readValue, parse, platformIdOf })) {
        if (typeof fn !== 'function') throw refuse(`${name} must be a function`);
    }
    for (const [name, list] of Object.entries({ watchFields, expectFields })) {
        if (!Array.isArray(list) || list.some((f) => typeof f !== 'string')) throw refuse(`${name} must be a list of field names`);
    }
    if (transport !== null && transport !== undefined && typeof transport !== 'object' && typeof transport !== 'function') throw refuse('transport must be the transport the run\'s reads and its write go through');
    if (typeof restorable !== 'boolean') throw refuse('restorable must be true or false');
    if (!Number.isInteger(maxTargets) || maxTargets < 1) throw refuse('maxTargets must be a whole number of 1 or more');
    if (!Array.isArray(plans)) throw refuse('plans must be a list of targets');
    if (plans.length === 0) throw refuse('no targets: plans is empty, so there is nothing to preview or write');
    if (plans.length > maxTargets) throw refuse(`${plans.length} targets; this write takes at most ${maxTargets} at a time`);
    // A Promise nobody will wait for (a forgotten await) must not become an unhandled rejection that ends the process after a write, whether the
    // call is refused for it or goes on: every Promise a plan holds is told to keep its failure to itself before anything is checked.
    for (const p of plans) {
        if (p === null || typeof p !== 'object') continue;
        for (const v of Object.values(p)) forget(v);
        for (const v of Object.values(p.watched !== null && typeof p.watched === 'object' ? p.watched : {})) forget(v);
        if (Array.isArray(p.blocked)) p.blocked.forEach(forget);
    }
    const seen = new Set();
    plans.forEach((p, i) => {
        if (p === null || typeof p !== 'object') throw refuse(`target ${i} is not an object`);
        if (typeof p.id !== 'string' || p.id === '') throw refuse(`target ${i}: id must be a non-empty string`);
        if (seen.has(p.id)) throw refuse(`the plans name target ${p.id} twice`);
        seen.add(p.id);
        // A field that is GIVEN but undefined is a lookup that found nothing, or a misspelt field: it is never read as "found" or as "no value wanted".
        if (Object.hasOwn(p, 'located') && typeof p.located !== 'boolean') {
            throw refuse(`target ${p.id}: located is given but is ${describeAnswer(p.located)}, not true or false (a lookup that found nothing gives undefined: say false, or leave the field out when the target was found)`);
        }
        if (p.noChange !== undefined && typeof p.noChange !== 'boolean') throw refuse(`target ${p.id}: noChange must be true or false, not ${describeAnswer(p.noChange)}`);
        if (p.idInRequest !== undefined && typeof p.idInRequest !== 'boolean') throw refuse(`target ${p.id}: idInRequest must be true or false, not ${describeAnswer(p.idInRequest)}`);
        if (p.previewDetail !== undefined && p.previewDetail !== null && typeof p.previewDetail !== 'string') throw refuse(`target ${p.id}: previewDetail must be text, not ${describeAnswer(p.previewDetail)}`);
        if (p.desired === undefined) throw refuse(`target ${p.id}: desired is not given (what the target is asked to become; a delete says null or "deleted")`);
        if (!isPlainValue(p.desired) && typeof p.matches !== 'function') {
            throw refuse(`target ${p.id}: desired is not a plain value and needs matches() to be compared with what a re-read shows`);
        }
        // Values that are compared as text must be plain: an object is "[object Object]" to every comparison, so two different objects
        // would be the same value and a compare-and-set on them would guard nothing.
        for (const name of ['current', 'approvedCurrent']) {
            if (!isScalar(p[name])) throw refuse(`target ${p.id}: ${name} must be a plain value (text, a number, true / false or nothing), not ${describeAnswer(p[name])}`);
        }
        // ... and a number is a number: NaN read back as NaN would be "the requested value".
        for (const name of ['desired', 'current', 'approvedCurrent']) {
            if (typeof p[name] === 'number' && !Number.isFinite(p[name])) throw refuse(`target ${p.id}: ${name} is not a finite number (${String(p[name])})`);
        }
        for (const name of ['matches', 'conflictCheck']) {
            if (p[name] !== undefined && p[name] !== null && typeof p[name] !== 'function') throw refuse(`target ${p.id}: ${name} must be a function`);
        }
        if (p.watched !== undefined && p.watched !== null && (typeof p.watched !== 'object' || Array.isArray(p.watched))) throw refuse(`target ${p.id}: watched must be an object`);
        for (const [field, v] of Object.entries(p.watched ?? {})) {
            if (!isScalar(v)) throw refuse(`target ${p.id}: watched.${field} must be a plain value (text, a number, true / false or nothing), not ${describeAnswer(v)}`);
            if (typeof v === 'number' && !Number.isFinite(v)) throw refuse(`target ${p.id}: watched.${field} is not a finite number (${String(v)})`);
        }
        if (p.alsoRequested !== undefined && p.alsoRequested !== null) {
            if (!Array.isArray(p.alsoRequested)) throw refuse(`target ${p.id}: alsoRequested must be a list`);
            for (const r of p.alsoRequested) {
                if (r === null || typeof r !== 'object' || typeof r.field !== 'string' || typeof r.matches !== 'function' || typeof r.observed !== 'function') {
                    throw refuse(`target ${p.id}: every alsoRequested entry needs a field, matches() and observed()`);
                }
            }
        }
    });
}

/** Something to wait for. Where this flow needs the answer NOW (a predicate, a value, an id), a thenable is out of contract. */
const isThenable = (v) => v !== null && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function';

/** A thenable nobody will wait for must not become an unhandled rejection that ends the process after a write. */
function forget(v) {
    if (isThenable(v)) Promise.resolve(v).catch(() => {});
}

/** What a value was, for a message: never its content (it may be anything, and hostile). */
const describeAnswer = (v) => (isThenable(v) ? 'a Promise' : v === undefined ? 'nothing' : v === null ? 'null' : typeof v === 'object' ? 'an object' : `${typeof v} ${String(v).slice(0, 20)}`);

/** What a command puts where it will not print a value ("<not printed: it encodes the shop id>", "<digits>"): it stands for whatever was sent there. */
const PLACEHOLDER = /^<[\s\S]*>$/;
const isPlaceholder = (v) => typeof v === 'string' && PLACEHOLDER.test(v);
const asText = (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Where (key names and list positions, never values) `described` does not agree with `sent`; a placeholder in the description agrees with anything. */
function valueDifferences(described, sent, at = '') {
    if (isPlaceholder(described)) return [];
    if (Array.isArray(described)) {
        if (!Array.isArray(sent) || sent.length !== described.length) return [at || '(the whole)'];
        return described.flatMap((d, i) => valueDifferences(d, sent[i], `${at}[${i}]`));
    }
    if (described !== null && typeof described === 'object') {
        if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) return [at || '(the whole)'];
        return [...new Set([...Object.keys(described), ...Object.keys(sent)])].flatMap((k) => {
            const here = at === '' ? k : `${at}.${k}`;
            return Object.hasOwn(described, k) && Object.hasOwn(sent, k) ? valueDifferences(described[k], sent[k], here) : [here];
        });
    }
    return asText(described) === asText(sent) ? [] : [at || '(the whole)'];
}

/**
 * A form (or a query) as fields: name -> the list of its values, in order. How a command describes a list or an object follows how the page writes it: a list
 * is `k[]=a&k[]=b` or the key repeated ('repeat'), `k[0]=a&k[1]=b` ('indexed') or its JSON text in one field ('text'); an object is `k[sub]=v` ('nested') or
 * its JSON text in one field ('text'). Brackets at the end of a name are not part of it. Text given as text ("a=1&b=2") is read as the pairs it is.
 */
function formFields(body, lists = 'repeat', objects = 'nested') {
    const fields = new Map();
    const add = (name, value) => fields.set(name, [...(fields.get(name) ?? []), value]);
    const walk = (name, value) => {
        if (Array.isArray(value)) {
            if (lists === 'text') add(name, asText(value));
            else value.forEach((v, i) => walk(lists === 'indexed' ? `${name}[${i}]` : name, v));
        } else if (value !== null && typeof value === 'object') {
            if (objects === 'text') add(name, asText(value));
            else Object.entries(value).forEach(([k, v]) => walk(`${name}[${k}]`, v));
        } else {
            add(name, typeof value === 'string' ? value : asText(value));
        }
    };
    const entries = typeof body === 'string' ? [...new URLSearchParams(body)] : body instanceof URLSearchParams ? [...body] : Object.entries(body ?? {});
    for (const [key, value] of entries) walk(key.replace(/\[\]$/, ''), value);
    return fields;
}

/**
 * The fields at which a described form (or query) does not agree with the one that was sent. A placeholder ("<not printed>") stands for whatever was sent
 * under that name — any number of values, or the fields of an object (`name[sub]`) — but not for a name that was not sent at all.
 */
function formDifferences(described, sent) {
    const placeholderOnly = (values) => values.length === 1 && isPlaceholder(values[0]);
    const covers = (name, other) => other === name || other.startsWith(`${name}[`);
    const out = [];
    const sentNames = [...sent.keys()];
    const placeholders = [];
    for (const [name, d] of described) {
        if (placeholderOnly(d)) {
            placeholders.push(name);
            if (!sentNames.some((k) => covers(name, k))) out.push(name);
            continue;
        }
        const s = sent.get(name);
        if (s === undefined || d.length !== s.length || d.some((v, i) => !isPlaceholder(v) && v !== s[i])) out.push(name);
    }
    for (const name of sentNames) {
        if (!described.has(name) && !placeholders.some((n) => covers(n, name))) out.push(name);
    }
    return out;
}

/** The fewest differences of a described form (or query) from what was sent, over the ways a list and an object can be written. */
function bestFormDifferences(given, sentFields) {
    let best = null;
    for (const lists of ['repeat', 'text', 'indexed']) {
        for (const objects of ['nested', 'text']) {
            const found = formDifferences(formFields(given, lists, objects), sentFields);
            if (best === null || found.length < best.length) best = found;
        }
    }
    return best;
}

/**
 * Which parts of the request a command described before sending (`described`: method, path, query, body as the command gave them, not masked —
 * they are compared, never printed) disagree with what sendWrite was handed (`sentRaw`: method, url, body, bodyType): names only, never values;
 * [] when nothing contradicts the description. What a description deliberately does not spell out is not compared: a placeholder, a body it gives
 * as an outline ({ outline: true }), a body that is not text (a file upload). Query values compare as text, a JSON body as JSON, a form as fields.
 */
function requestDifferences(described, sentRaw) {
    const differences = [];
    let url;
    try {
        url = new URL(sentRaw.url);
    } catch {
        return ['url'];
    }
    if (String(described.method).toUpperCase() !== String(sentRaw.method).toUpperCase()) differences.push('method');
    if (described.path !== url.pathname) differences.push('path');
    if (!isPlaceholder(described.query)) differences.push(...bestFormDifferences(described.query ?? {}, formFields(url.searchParams)).map((name) => `query.${name}`));
    const given = described.body;
    const sentBody = sentRaw.body;
    const none = sentBody === null || sentBody === undefined || sentBody === '';
    if (given !== null && typeof given === 'object' && !Array.isArray(given) && given.outline === true) return differences;
    // A file upload (multipart: the file is not text) and any other body the page writes in its own way is not something a description can be held to.
    if (!['json', 'form', 'raw', null, undefined].includes(sentRaw.bodyType) || (!none && typeof sentBody !== 'string')) return differences;
    if (given === undefined && none) return differences;
    if (given === undefined || none) return [...differences, 'body'];
    if (isPlaceholder(given)) return differences;
    try {
        if (sentRaw.bodyType === 'form') {
            differences.push(...bestFormDifferences(given, formFields(sentBody)).map((name) => `body.${name}`));
        } else if (sentRaw.bodyType === 'json') {
            const parsed = JSON.parse(sentBody, (k, v, ctx) => (typeof v === 'number' && !Number.isSafeInteger(v) && /^-?\d+$/.test(ctx?.source ?? '') ? ctx.source : v));
            // A description that is JSON text is compared as that JSON; one that is text and not JSON, as text.
            let describedValue = given;
            if (typeof given === 'string') {
                try { describedValue = JSON.parse(given); } catch { describedValue = undefined; }
            }
            if (describedValue === undefined) {
                if (given !== sentBody) differences.push('body');
            } else {
                differences.push(...valueDifferences(describedValue, parsed, 'body'));
            }
        } else if (asText(given) !== sentBody) {
            differences.push('body');
        }
    } catch {
        differences.push('body');
    }
    return differences;
}

/** Ask a predicate: its answer must be exactly true or false. Anything else cannot be relied on and is reported as such, never read as a yes. */
function askPredicate(fn, arg, label) {
    const answer = fn(arg);
    if (answer === true || answer === false) return { hit: answer, problem: null };
    forget(answer);
    return { hit: false, problem: `${label} returned ${describeAnswer(answer)}, not true or false` };
}

/** A sentence that ends like one, so that more text can follow it. */
const sentence = (t) => (/[.!?。！？]\s*$/.test(t) ? t : `${t}.`);

/**
 * What a read-back shows about one target, as { outcome, detail, observedValue } — computed whole, so a row is never half
 * judged. A check the caller asked for that cannot run (no snapshot to compare with, a field the re-read does not carry, a bare
 * value where a row is needed) is neither run silently nor claimed: the target is not called verified, and the detail says which
 * check could not be run. `refusal` is the platform's words when it named this target as failed: the read-back can only confirm
 * that or contradict it.
 */
function judgeReadBack({ plan, item, row, readValue, watchFields, expectFields, refusal }) {
    // A check of the MAIN value that cannot be relied on (a predicate that answers later than now, something that is not true or
    // false): the row is not called verified, and a refusal cannot be held against the read.
    const problems = [];
    let value;
    if (isThenable(row)) {
        // A row that is only a Promise (a verify() that forgot to resolve what it put in its Map) is not the object; nothing is read from it.
        forget(row);
        problems.push('verify() returned a Promise for this target where the row was expected (it must resolve what it returns)');
    } else {
        value = readValue(row);
        if (isThenable(value)) {
            forget(value);
            problems.push('readValue() returned a Promise; it must return the value itself');
        }
    }
    const usable = problems.length === 0;
    const observedValue = usable ? (value ?? null) : null;
    // A re-read that reports no value cannot show the requested value; absence counts only where absence was asked for.
    const reported = usable && value !== null && value !== undefined;
    // No value is a hit only where no value was asked for (a delete, or a plan with nothing to show); a reported value is compared
    // with the plan's matcher, by default with the requested value as text.
    let hit = false;
    if (usable && (reported || absenceRequested(plan))) {
        if (plan.matches) {
            const asked = askPredicate(plan.matches, value, 'matches()');
            hit = asked.hit;
            if (asked.problem !== null) problems.push(asked.problem);
        } else {
            hit = reported ? String(value) === String(plan.desired) : true;
        }
    }
    const isRow = row !== null && typeof row === 'object';
    const snapshot = plan.watched !== null && typeof plan.watched === 'object' ? plan.watched : null;

    const compared = [];
    const notRun = [];
    const moved = [];
    const expected = [];
    for (const f of watchFields) {
        if (snapshot === null || snapshot[f] === undefined) notRun.push(`${f} (nothing was read before the write)`);
        else if (!isRow || row[f] === undefined) notRun.push(`${f} (the re-read does not carry it)`);
        else {
            compared.push(f);
            if (String(snapshot[f]) !== String(row[f])) moved.push(`${f}: ${String(snapshot[f])} -> ${String(row[f])}`);
        }
    }
    for (const f of expectFields) {
        if (snapshot !== null && snapshot[f] !== undefined && isRow && row[f] !== undefined && String(snapshot[f]) !== String(row[f])) {
            expected.push(`${f}: ${String(snapshot[f])} -> ${String(row[f])}`);
        }
    }
    const also = Array.isArray(plan.alsoRequested) ? plan.alsoRequested : [];
    let unmet = [];
    if (hit && also.length > 0) {
        if (!isRow) {
            notRun.push(`the other field(s) this request also set (${also.map((r) => r.field).join(', ')}): the re-read returned a bare value, not a row`);
        } else {
            for (const r of also) {
                const asked = askPredicate(r.matches, row, `${r.field}: matches()`);
                if (asked.problem !== null) notRun.push(asked.problem);
                else if (!asked.hit) {
                    // Only for the words of the message; a Promise here is out of contract, is said to be one and is not left to reject unhandled.
                    const seen = r.observed(row);
                    forget(seen);
                    unmet.push(`${r.field}: requested ${String(r.desired)}, read ${isThenable(seen) ? 'a Promise (observed() must answer now)' : String(seen ?? null)}`);
                }
            }
        }
    }
    const movedNote = moved.length ? ` A field this write was not meant to change moved as well — ${moved.join('; ')}; nothing was rolled back.` : '';
    const notRunText = `not everything that was asked to be checked could be — these checks could not be run: ${notRun.join('; ')}`;
    const checkedText = compared.length ? `. Checked unchanged: ${compared.join(', ')} (these fields only — other fields were not read and no claim is made about them)` : '';
    const expectedText = expected.length ? `. Expected change also observed: ${expected.join('; ')}` : '';

    if (problems.length > 0) {
        if (refusal !== null) {
            return { outcome: OUTCOME.FAILED, observedValue, detail: `${sentence(item.detail)} A later read could not be checked against the refusal: ${problems.join('; ')}.${movedNote}` };
        }
        // Whatever the send made of the row stays: the read added nothing that can be relied on.
        return { outcome: item.outcome, observedValue, detail: `${item.detail} — the read-back could not be checked: ${problems.join('; ')}.${movedNote}` };
    }
    if (refusal !== null) {
        if (hit || moved.length > 0) {
            // The platform said no and the object moved anyway: not a success and not a failure, a contradiction.
            return {
                outcome: OUTCOME.INDETERMINATE, observedValue,
                detail: `the platform REFUSED this write (${refusal}), but a later read ${hit ? 'shows the requested value.' : 'shows other fields changed.'} `
                    + `The refusal and the object disagree; nothing was retried and nothing was rolled back. Inspect this object before acting on it.${movedNote}`,
            };
        }
        return {
            outcome: OUTCOME.FAILED, observedValue,
            detail: `${sentence(item.detail)}${reported ? ' A later read confirms the value did not change.' : ' A later read reported no value for this field, so it neither confirms nor contradicts the refusal.'}`,
        };
    }
    if (unmet.length > 0) {
        const partial = `a re-read shows the requested value, but ${unmet.length} other field(s) this request also set read differently — ${unmet.join('; ')}. `
            + 'The write may have applied only in part; nothing was retried or rolled back. Inspect the object before relying on it.'
            + (moved.length ? ` It also changed field(s) that were not part of it — ${moved.join('; ')}.` : '');
        if (item.outcome === OUTCOME.INDETERMINATE) return { outcome: OUTCOME.INDETERMINATE, detail: `${item.detail} — ${partial}`, observedValue };
        return { outcome: OUTCOME.ACCEPTED_UNVERIFIED, detail: partial, observedValue };
    }
    if (hit && moved.length > 0 && item.outcome === OUTCOME.INDETERMINATE) {
        // The send left no usable answer (lost, or an error nobody owns): the read shows the requested value and a moved field, and neither says
        // what THIS write did — so it is an observation, with the platform's own words kept, never "the requested change applied".
        return {
            outcome: OUTCOME.OBSERVED_DESIRED_STATE, observedValue,
            detail: `${item.detail} — a later read shows the requested value, but that only records the state observed just now: it does not prove this write produced it. `
                + `A field this write was not meant to change moved as well — ${moved.join('; ')}; nothing was rolled back.`,
        };
    }
    if (hit && moved.length > 0) {
        return {
            outcome: OUTCOME.CHANGED_WITH_SIDE_EFFECT, observedValue,
            detail: `the requested change applied, but this write ALSO changed ${moved.length} field(s) that were not part of it — ${moved.join('; ')}. `
                + `Inspect the object before relying on it; nothing was rolled back.${expected.length ? ` (Expected change: ${expected.join('; ')}.)` : ''}`,
        };
    }
    if (hit && item.outcome === OUTCOME.ACCEPTED_UNVERIFIED) {
        // ACCEPTED_UNVERIFIED is only ever given to a target the answer acknowledged cleanly (see attributeOutcome).
        if (notRun.length > 0) {
            return {
                outcome: OUTCOME.ACCEPTED_UNVERIFIED, observedValue,
                detail: `the platform acknowledged this target with no reported error and a re-read shows the requested value, but it is not called verified: ${notRunText}${checkedText}${expectedText}`,
            };
        }
        return {
            outcome: OUTCOME.VERIFIED_SUCCESS, observedValue,
            detail: `the platform acknowledged this target with no reported error, and a re-read shows the requested value${checkedText}${expectedText}`,
        };
    }
    if (hit) {
        return {
            outcome: OUTCOME.OBSERVED_DESIRED_STATE, observedValue,
            detail: `${item.detail} — a later read shows the requested value, but that only records the state observed just now: it does not clear the problem above, `
                + `does not prove this write produced the value, and says nothing about targets that were not read${notRun.length ? ` (${notRunText})` : ''}`,
        };
    }
    if (item.outcome === OUTCOME.INDETERMINATE) {
        return { outcome: OUTCOME.INDETERMINATE, detail: `${item.detail} — ${missedRead(plan, value)}; the write may not have applied.${movedNote}`, observedValue };
    }
    return { outcome: OUTCOME.ACCEPTED_UNVERIFIED, detail: `the platform reported no error for this target, but ${missedRead(plan, value)}.${movedNote}`, observedValue };
}

/** Freezes `value` and everything reachable from it (iteratively: an answer can be nested as deep as its sender likes). Returns `value`. */
function deepFreeze(value) {
    const todo = [value];
    const seen = new Set();
    while (todo.length > 0) {
        const v = todo.pop();
        if (v === null || (typeof v !== 'object' && typeof v !== 'function') || seen.has(v)) continue;
        seen.add(v);
        Object.freeze(v);
        for (const k of Reflect.ownKeys(v)) {
            const d = Object.getOwnPropertyDescriptor(v, k);
            if (d && 'value' in d) todo.push(d.value);
        }
    }
    return value;
}

/**
 * The copy of a plan a run works from and hands to its hooks: every field the run judges by is frozen, and so is what hangs off it (the
 * snapshot of watched fields, the list of reasons, the other fields the request also set). Anything else a module put on the plan for its own
 * hooks is shared as it is, not frozen: it is the module's own data.
 */
function frozenPlan(p) {
    const copy = { ...p };
    if (p.watched !== undefined && p.watched !== null && typeof p.watched === 'object') copy.watched = Object.freeze({ ...p.watched });
    if (Array.isArray(p.blocked)) copy.blocked = Object.freeze([...p.blocked]);
    if (Array.isArray(p.alsoRequested)) copy.alsoRequested = Object.freeze(p.alsoRequested.map((r) => Object.freeze({ ...r })));
    // A requested value that is an object (it needs matches()) is cloned and frozen too, so that a hook cannot change what the run reports as asked for
    // or as the way back; one that cannot be cloned (a function in it) is shared as the module made it.
    if (p.desired !== null && typeof p.desired === 'object') {
        try {
            copy.desired = deepFreeze(structuredClone(p.desired));
        } catch { /* not plain data: the module's own object */ }
    }
    return Object.freeze(copy);
}

/**
 * Run a write plan. Everything wrong with the CALL is refused before anything is asked or sent: a DyError WRITE_PLAN_INVALID
 * with exit code 2 (a preview refuses what a run would refuse).
 *
 * @param {object} p
 * @param {true|false|undefined} p.execute  exactly true writes; false or undefined is a preview (zero write requests); any other
 *        value throws
 * @param {object[]} p.plans        one per target (at least one, at most `maxTargets`, each id a distinct non-empty string):
 *        { id, current, desired, noChange, approvedCurrent, conflictCheck, matches, watched, located, blocked,
 *          previewDetail, alsoRequested, idInRequest }
 *        `current` is what the target read before (kept for the preview, the conflict check and RESTORE); `desired` what it is asked
 *        to become — GIVEN, always ('deleted' or null when the target is to be removed / has no value; a string, number or boolean is
 *        compared as text, anything else needs `matches`); numbers must be finite. `noChange`: true, false or not given — already at
 *        the requested value. `approvedCurrent`: the baseline the OPERATOR approved, optional; when given it constrains this invocation.
 *        `conflictCheck` (async, no arguments) re-reads the target immediately before sending and returns a bare value or
 *        { value, conflictDetail }. `matches(value)` is consulted only for a re-read that reported a value (unless `desired` is 'deleted'
 *        or null: absence is never a match otherwise). `watched` is the pre-write snapshot of the fields named in watchFields /
 *        expectFields. `located` (true, false or not given: a lookup that found nothing is `false`, never undefined — undefined, null
 *        and every other value are refused) and `blocked` (undefined, false or []: not blocked; anything else blocks, a string or a list
 *        of strings being the reason) mean the target is never sent; `previewDetail` (text) says why in the preview. `alsoRequested`:
 *        other fields the same request set, [{ field, desired, matches(row), observed(row) }], all of which must read right before a
 *        target is called verified. `idInRequest`: true when the target's id must be named verbatim in the request (a creation, whose
 *        target is not in its request, leaves it out). The run works from frozen copies of these objects (see the header).
 * @param {function} p.send         async (acceptedPlans) => { data, envelope } — ONE write call: return `sendWrite(...)` itself. It is given
 *        frozen COPIES of the accepted plans and runs in a scope that records every write request made in it. What it returns must
 *        be the very object sendWrite returned: its data, a copy, a look-alike or an answer of its own is not the platform's word (every
 *        target is INDETERMINATE and the run says so). The one conversion accepted is a business refusal into per-target errors: a lost
 *        answer, a timeout, a wall or a login page swallowed by a send() that then answers is unknown (a wall or a login still stops the
 *        run). A second write request is refused before it goes; one made around sendWrite (readJson with a POST, the transport called
 *        directly) is recorded when the transport comes from makeWriteTransport, and is never "nothing was sent". A send() that returns
 *        while its request is still on its way, or after taking a target out of its batch, leaves those targets INDETERMINATE.
 * @param {function} [p.verify]     async (plansToVerify) => Map(id -> observed row or value) — the independent read-back
 * @param {function} [p.readValue]  (observed) => the field this write changed (default: the observed value itself)
 * @param {string[]} [p.watchFields]  fields that must NOT have changed (a change is CHANGED_WITH_SIDE_EFFECT); a field the target
 *        has no `watched` value for, or the re-read does not carry, cannot be checked: the target is then not called verified
 * @param {string[]} [p.expectFields] fields whose change is EXPECTED (a platform counter): reported, never a side effect
 * @param {string}   [p.idKind]     the key the answer uses for a target's id
 * @param {string}   [p.endpointName]
 * @param {function} [p.platformIdOf] (planId) => the id the PLATFORM uses for that target in its answer (default: identity)
 * @param {function} [p.preSendCheck] async (acceptedPlans) => null | undefined | { reason: text } | { perTarget: Map(id -> detail) },
 *        run after every per-target check and BEFORE send: { reason } ends the whole batch as STATE_CONFLICT, { perTarget }
 *        refuses only the named targets (keys compared as text; one that is not a target of the batch is unusable); both at once
 *        is a programming error and throws; any other verdict — text, true, {}, an empty reason, a perTarget that is not a Map —
 *        refuses the whole batch as unusable and never sends. A wall or a login problem it throws stops the run.
 * @param {function} [p.describeRequest] (acceptedPlans) => { method, path, query?, body? } — what the send will say, as plain data:
 *        kept masked in `request` (in a preview: what a run would send; in a run: what it was about to send). Never headers or
 *        cookies; a description that cannot be used is dropped with a note and does not affect the run.
 * @param {function} [p.parse]      (data, { expectedIds, idKind, endpointName, contract, knownNotices, envelope }) => a parsed answer
 *        of the shape parseWriteResponse returns (a structure missing what the attribution decides on leaves every target
 *        INDETERMINATE); default parseWriteResponse
 * @param {object}   [p.contract]   the endpoint's WRITE contract ({ successList, counters })
 * @param {string[]} [p.knownNotices]
 * @param {function} [p.attempts]   optional, `() => writeAttempts(t)`: a second opinion, and only ever a veto — and one way the run learns which
 *        transport the module's reads go through (see `transport`; a real command's transport is known without it). "Nothing was sent" is decided from the record the base keeps of the
 *        requests send() made (an error that leaves none, or only ones proven never to have left, is a request that never went out), so a
 *        counter a module wired wrongly — dead, another transport's, unreadable — cannot turn "the write left" into "nothing was sent".
 *        A counter that moved by MORE than the sendWrite calls on record says the module went around sendWrite: then nothing is claimed.
 * @param {object}   [p.transport]  optional: the transport the module's reads and its write go through. With it (or with `attempts`
 *        wired as above) a verify() or conflictCheck() that asked the platform nothing is told from one that did: the first is not used.
 *        A real command's transport (makeWriteTransport) is held to that whether or not it is named here.
 * @param {boolean}  [p.restorable] default true; false when a write cannot be undone by writing the other way (a delete, a
 *        create): `restore` stays empty and a note says so
 * @param {number}   [p.maxTargets] default 200, the most targets one call takes (the parsers keep their own, smaller, limits)
 * @returns {Promise<{items: object[], summary: object, executed: boolean, platformWrites: number, anomalies: string[],
 *                    restore: object[], stop: null|{kind: 'wall'|'login', requestSent: boolean, message: string},
 *                    notes?: string[], request?: object, responseUnreadable?: string}>}  see the header of this file
 */
export async function runWritePlan({
    execute, plans: plansGiven, send, verify = null, readValue = (observed) => observed, watchFields = [], expectFields = [],
    idKind = 'id', endpointName = 'write', platformIdOf = (planId) => planId, preSendCheck = null,
    parse = parseWriteResponse, contract = DEFAULT_WRITE_CONTRACT, knownNotices = [], attempts = null, restorable = true,
    describeRequest = null, maxTargets = DEFAULT_MAX_TARGETS, transport = null,
}) {
    checkCall({ execute, plans: plansGiven, send, verify, readValue, watchFields, expectFields, preSendCheck, parse, platformIdOf, attempts, describeRequest, restorable, maxTargets, transport });
    // A run that writes, started from inside the send() of another, makes a request that is on the record of neither's caller: the outer run
    // would report "nothing was sent" for a write the inner one made.
    if (execute === true && SEND_SCOPE.getStore() !== undefined) throw refuse('runWritePlan with execute: true may not be called from the send() of another run');
    // The run works from frozen COPIES of the plans, and hands those to every hook: what a hook does to a plan it was given (an assignment throws) cannot
    // change what the run judges, sends or restores, and what the module does to its own plan objects while the run goes on cannot either.
    const plans = plansGiven.map(frozenPlan);
    // The id the platform uses for each target: a string or a number, now — not something to wait for.
    const platformIds = plans.map((p) => {
        const id = platformIdOf(p.id);
        if (isThenable(id) || (typeof id !== 'string' && typeof id !== 'number')) {
            forget(id);
            throw refuse(`platformIdOf must return the platform's id itself (a string or a number), not ${describeAnswer(id)} (target ${p.id})`);
        }
        return String(id);
    });
    const keepIds = plans.flatMap((p, i) => [String(p.id), platformIds[i]]);
    const text = (s) => safeText(s, keepIds);
    const items = plans.map((p) => {
        const located = isLocated(p);
        const reason = blockReason(p);
        return makeItem(idKind, p.id, {
            currentValue: p.current ?? null,
            desiredValue: p.desired ?? null,
            detail: p.noChange
                ? 'already at the requested value'
                : text(p.previewDetail || (!located ? 'not found; nothing would be sent for it' : reason !== null ? `blocked (${reason}); nothing would be sent for it` : '')),
            outcome: p.noChange ? OUTCOME.NO_CHANGE_NEEDED : OUTCOME.PREVIEW,
            unlocated: !located,
            blocked: reason !== null && located,
        });
    });
    const byId = new Map(items.map((it) => [it.targetId, it]));
    let stop = null;
    let sendStarted = false; // send() has been called: from then on a write may have gone out
    let platformWrites = 0;
    let responseUnreadable = null;
    const anomalies = [];
    const notesOut = [];
    let request = null; // what a preview would send, or what a run was about to send: { method, path, query?, body? }, masked
    let describedPlain = null; // the same description as the command gave it (plain data), not masked: only ever compared with the request that left, never printed
    let sentAsDescribed = null; // true / false once both the description and the request that left exist: whether nothing in the request contradicts the description
    const finish = () => {
        // No row of an executed run ends as PREVIEW: a row nothing decided is reported as what it is.
        if (execute) settleUndecided(items, { sendStarted, stopMessage: stop?.message ?? null });
        // What each target read before the write, kept so the change can be undone with the same write the other way. A FAILED row
        // keeps none: either nothing was sent for it, or the platform named it as failed (the whole batch, or that target by name)
        // and no read-back contradicted that — a target that was refused and never read back stays FAILED on the platform's word
        // alone. A refusal that a read-back DID contradict is INDETERMINATE, and keeps its way back like every row that may have
        // changed.
        const restore = [];
        let wrote = false;
        for (const plan of plans) {
            const item = byId.get(plan.id);
            if (!OUTCOMES_WITH_WRITE.has(item.outcome) || item.outcome === OUTCOME.FAILED) continue;
            wrote = true;
            if (!restorable) continue;
            if (!knownValue(plan.current)) { item.restore = null; continue; }
            item.restore = { to: jsonSafe(plan.current) ?? null, from: jsonSafe(plan.desired ?? null) ?? null };
            restore.push({ targetId: plan.id, ...item.restore });
        }
        // Whatever a value was when it came in, what goes out can be printed — and what the run says about a target in words is bounded (capWords): the values the way
        // back needs (currentValue, desiredValue, restore) are data, not words, and are never cut.
        for (const item of items) {
            item.desiredValue = jsonSafe(item.desiredValue) ?? null;
            if (item.observedValue !== undefined) item.observedValue = jsonSafe(item.observedValue) ?? null;
            item.detail = capWords(item.detail);
        }
        if (wrote && !restorable) {
            notesOut.push('restore is empty on purpose (restorable: false): this write cannot be undone by writing the other way; what each target read before is in currentValue');
        }
        return {
            items, summary: summarize(items), executed: execute === true, platformWrites, anomalies: capList(anomalies.map(text)), restore, stop,
            ...(request !== null ? { request } : {}),
            ...(sentAsDescribed !== null ? { sentAsDescribed } : {}),
            ...(responseUnreadable !== null ? { responseUnreadable } : {}),
            ...(notesOut.length ? { notes: capList(notesOut) } : {}),
        };
    };
    // The request as far as a reader may see it: what the command says it sends (method, path, query, body), never headers or
    // cookies. What is hidden is an identifier, not a number: the value of a key that names an account, a shop or a user (aavid,
    // advertiser_id, shopId, uid …, in any case), a digit run of six or more inside TEXT (an account id a message repeats), and a
    // key that is such a run. A target's own id is kept. Amounts — a stock of 1000000, a budget of 50000000 — are what a preview is FOR.
    const maskDeep = (v, hide = false) => {
        if (hide) {
            if (Array.isArray(v)) return v.map((x) => maskDeep(x, true));
            if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), maskDeep(x, true)]));
            return v === null || typeof v === 'boolean' || keepIds.includes(String(v)) ? v : '<digits>';
        }
        if (typeof v === 'string') return text(v);
        if (Array.isArray(v)) return v.map((x) => maskDeep(x));
        if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), maskDeep(x, IDENTITY_KEY.test(k.toLowerCase().replace(/[^a-z0-9]/g, '')))]));
        return v;
    };
    const describe = (planList) => {
        if (typeof describeRequest !== 'function' || planList.length === 0) return;
        try {
            // Plain JSON only: a function or an undefined is dropped, a BigInt is its digits, a cycle is marked.
            const raw = describeRequest(planList);
            if (isThenable(raw)) {
                forget(raw);
                throw new Error('describeRequest must be synchronous: it returned a Promise');
            }
            const plain = jsonSafe(raw);
            if (plain === null || typeof plain !== 'object' || Array.isArray(plain) || typeof plain.method !== 'string' || typeof plain.path !== 'string') {
                throw new Error('it must return a plain { method, path, query?, body? } object');
            }
            const given = { method: plain.method, path: plain.path, ...(plain.query !== undefined ? { query: plain.query } : {}), ...(plain.body !== undefined ? { body: plain.body } : {}) };
            request = maskDeep(given);
            describedPlain = given;
        } catch (err) {
            request = null;
            notesOut.push(`describeRequest could not describe the request (${text(String(err?.message ?? err))}); the run itself is not affected`);
        }
    };
    // A target that is not found or is blocked is never sent, in a preview and in a run (where it is FAILED, not sent).
    const sendable = (p) => isLocated(p) && blockReason(p) === null;
    const actionable = plans.filter((p) => !p.noChange && sendable(p));
    if (execute) {
        for (const p of plans) {
            if (p.noChange || sendable(p)) continue;
            const item = byId.get(p.id);
            const reason = blockReason(p);
            item.outcome = OUTCOME.FAILED;
            item.notSent = true;
            item.detail = text(p.previewDetail || (!isLocated(p) ? 'not found; nothing was sent for it' : `blocked (${reason}); nothing was sent for it`));
        }
    }
    // The baseline the operator approved against what the target reads now: a pure local comparison, so a preview can make it too.
    const baselineDrift = (p) => {
        if (p.approvedCurrent === undefined || p.approvedCurrent === null || String(p.current) === String(p.approvedCurrent)) return null;
        return `the approved baseline was ${String(p.approvedCurrent)}, but this target currently reads ${String(p.current)}`;
    };
    if (!execute) {
        for (const p of actionable) {
            const drift = baselineDrift(p);
            if (drift === null) continue;
            const item = byId.get(p.id);
            item.outcome = OUTCOME.STATE_CONFLICT;
            item.detail = `${drift}; a run with --execute would not send it (STATE_CONFLICT). Re-run the preview and approve the new value.`;
        }
        describe(actionable.filter((p) => byId.get(p.id).outcome === OUTCOME.PREVIEW));
        return finish();
    }
    if (actionable.length === 0) return finish();

    // The transports the module's own reads go through, so that a re-read or a read-back that asked the platform NOTHING (a cache, a value
    // handed back as if it had been read) is told from one that did: the one it names (`transport`) and the one its counter names
    // (`attempts: () => writeAttempts(t)` says which, the moment it is asked). None known, nothing is claimed.
    const probe = { transports: new Set() };
    if (typeof attempts === 'function') {
        try {
            forget(PROBE.run(probe, () => attempts()));
        } catch { /* a counter that throws says nothing */ }
    }
    if (transport !== null) probe.transports.add(transport);
    const asked = () => new Map([...probe.transports].map((tt) => [tt, requestsOf(tt)]));
    // Whether any of them handed a request to the network since `before`; one that keeps no count cannot say, and is taken to have.
    const askedSince = (before) => probe.transports.size === 0 || [...probe.transports].some((tt) => { const b = before.get(tt); const a = requestsOf(tt); return b === null || a === null || a > b; });

    // --- optional compare-and-set: only an explicitly supplied baseline constrains the write ---
    const accepted = [];
    const reRead = new Set();
    const rereadStore = { touched: new Set() };
    const askedBeforeCas = asked();
    for (const plan of actionable) {
        const item = byId.get(plan.id);
        if (plan.approvedCurrent === undefined || plan.approvedCurrent === null) { accepted.push(plan); continue; }
        const approved = String(plan.approvedCurrent);
        const drift = baselineDrift(plan);
        if (drift !== null) {
            item.outcome = OUTCOME.STATE_CONFLICT;
            item.detail = `${drift}; nothing was sent. Re-run the preview and approve the new value.`;
            continue;
        }
        // Re-read immediately before writing and compare with the SAME approved baseline. A narrowing check, not a lock.
        if (typeof plan.conflictCheck === 'function') {
            let observed;
            try {
                observed = await REREAD.run(rereadStore, () => plan.conflictCheck());
            } catch (err) {
                const s = stopOf(err);
                if (s) {
                    const said = text(String(err?.message ?? err));
                    stop = { kind: s, requestSent: false, message: said };
                    item.outcome = OUTCOME.STATE_CONFLICT;
                    item.detail = `could not re-confirm current state (${s}); nothing was sent`;
                    return finish();
                }
                item.outcome = OUTCOME.STATE_CONFLICT;
                item.detail = `could not re-confirm current state: ${text(String(err?.message ?? err))}`;
                continue;
            }
            if (observed !== null && typeof observed === 'object' && Object.hasOwn(observed, 'value')) {
                forget(observed.conflictDetail);
                if (observed.conflictDetail) { item.outcome = OUTCOME.STATE_CONFLICT; item.detail = text(String(observed.conflictDetail)); continue; }
                observed = observed.value;
            }
            if (!isScalar(observed)) {
                forget(observed);
                item.outcome = OUTCOME.STATE_CONFLICT;
                item.detail = 'the re-read returned something that is not a plain value, so it cannot be compared with the approved one; nothing was sent';
                continue;
            }
            if (observed === null || observed === undefined) {
                item.outcome = OUTCOME.STATE_CONFLICT;
                item.detail = 'the target could not be re-read immediately before writing; nothing was sent';
                continue;
            }
            if (String(observed) !== approved) {
                item.outcome = OUTCOME.STATE_CONFLICT;
                item.observedValue = observed;
                item.detail = `state changed after approval (approved ${approved}, now ${String(observed)}); skipped rather than overwriting it`;
                continue;
            }
            reRead.add(plan.id);
        }
        accepted.push(plan);
    }
    // Re-reads that asked the platform nothing between them (every one answered from memory) are not re-reads: what they show is what the plan
    // already held. One request among them is enough — a command may read once per product and share the answer between its SKUs.
    if (reRead.size > 0 && !askedSince(askedBeforeCas)) {
        for (const plan of [...accepted]) {
            if (!reRead.has(plan.id)) continue;
            const item = byId.get(plan.id);
            item.outcome = OUTCOME.STATE_CONFLICT;
            item.detail = 'the re-read immediately before writing made no request to the platform (a cached value?), so it cannot show that the target still reads the approved value; nothing was sent for it';
            accepted.splice(accepted.indexOf(plan), 1);
        }
    }
    if (accepted.length === 0) return finish();

    // --- batch-level guards, immediately before sending ---
    if (typeof preSendCheck === 'function') {
        let verdict = null;
        try {
            verdict = await preSendCheck([...accepted]);
        } catch (err) {
            const said = text(String(err?.message ?? err));
            // A wall or a login met by the check ends the run, as when a re-read meets one.
            const s = stopOf(err);
            if (s) stop = { kind: s, requestSent: false, message: said };
            verdict = { reason: `the pre-send check could not complete: ${said}` };
        }
        const read = readVerdict(verdict, new Set(accepted.map((p) => p.id)));
        if (read.kind === 'batch') {
            for (const plan of accepted) { const item = byId.get(plan.id); item.outcome = OUTCOME.STATE_CONFLICT; item.detail = text(read.reason); }
            return finish();
        }
        if (read.kind === 'unusable') {
            // A guard that cannot be read is not a guard that passed: nothing is sent.
            for (const plan of accepted) {
                const item = byId.get(plan.id);
                item.outcome = OUTCOME.STATE_CONFLICT;
                item.detail = `the pre-send check returned an unusable verdict (${read.why}); nothing was sent`;
            }
            return finish();
        }
        if (read.kind === 'targets') {
            const survivors = [];
            for (const plan of accepted) {
                if (!read.refusals.has(plan.id)) { survivors.push(plan); continue; }
                const item = byId.get(plan.id);
                item.outcome = OUTCOME.STATE_CONFLICT;
                item.detail = text(String(read.refusals.get(plan.id)));
            }
            if (survivors.length === 0) return finish();
            accepted.length = 0;
            accepted.push(...survivors);
        }
    }
    // What the request will say, described before it is sent (so it is on record even when the send fails).
    describe([...accepted]);

    // --- the single write call. Once send() returns the write HAS gone out: whatever goes wrong while reading its answer
    // must not look like "it never ran". Nothing is retried. ---
    let parsed = null;
    let indeterminate = false;
    let platformRefusal = null;
    // plan id -> the platform's words, for every target it refused: the whole batch, or that target by name.
    const refusedBy = new Map();
    let stoppedByAnswer = null;
    let sent = null;
    let sendFailed = false;
    // The whole accepted batch gets one outcome (the answer cannot be attributed, or was never read).
    const allIndeterminate = (detail) => {
        indeterminate = true;
        for (const plan of accepted) {
            const item = byId.get(plan.id);
            item.outcome = OUTCOME.INDETERMINATE;
            item.detail = detail;
        }
    };
    // Unreadable: no verification read follows (nothing was concluded from an answer nobody could read).
    const unreadable = (why, detail) => {
        responseUnreadable = why;
        allIndeterminate(detail);
    };
    // The module's counter, when it passed one, is only ever a veto: a count that moved by MORE than the sendWrite calls on record says
    // the module went around sendWrite, so something may have left. It never proves anything by staying still (it can be dead, or
    // another transport's) and an unreadable one says nothing at all.
    const readCount = () => {
        if (typeof attempts !== 'function') return null;
        try {
            const n = attempts();
            forget(n);
            return Number.isInteger(n) && n >= 0 ? n : null;
        } catch {
            return null;
        }
    };
    sendStarted = true;
    const countBefore = readCount();
    // What the request may not name: the targets of this run that are NOT in the batch (refused, unchanged, not found, blocked — a request
    // built from all the plans instead of from `accepted` would write them). Only ids that look like ids (8+ digits — a shorter number in a request is as likely an
    // amount as an id, a stock of 1000 is not a target) or that their plan says are the ids its requests name (`idInRequest`, any number of digits), and never one that
    // a target of the batch shares (many SKUs of one product map to the product's id).
    const batchIdSet = new Set(accepted.map((p) => p.id));
    const inBatch = new Set(plans.flatMap((p, i) => (batchIdSet.has(p.id) ? [p.id, platformIds[i]] : [])));
    const otherIds = [...new Set(plans.flatMap((p, i) => (batchIdSet.has(p.id) ? [] : [p.id, platformIds[i]].filter((id) => /^\d{8,}$/.test(id) || (p.idInRequest === true && /^\d+$/.test(id))))).filter((id) => !inBatch.has(id)))];
    // What the request must name, and what it must not carry only in a rounded form. A plan that says `idInRequest` wants its id named verbatim; and
    // a target id above 2^53 that reaches the request as a JSON number was rounded to ANOTHER number, so the request names another object: it is
    // refused when its rounded form is there and its own digits are not.
    const mustName = [...new Set(plans.flatMap((p, i) => (batchIdSet.has(p.id) && p.idInRequest === true ? [platformIds[i]] : [])))];
    const roundedForms = new Map();
    for (const id of new Set(plans.flatMap((p, i) => (batchIdSet.has(p.id) ? [p.id, platformIds[i]] : [])))) {
        if (!/^\d{16,30}$/.test(id)) continue;
        // The number an id became is written by JSON.stringify as the shortest digits that read back to it (1234567890123456789 -> 1234567890123456800),
        // not as its exact value (1234567890123456768): both are the ways it can turn up in a request. (An id that survives the trip as it is is one of
        // its own forms: it is never "only a rounded form", because its own digits are then there.)
        roundedForms.set(id, [String(Number(id)), BigInt(Number(id)).toString()]);
    }
    // send() runs inside a scope that records every write request it makes; it is given a COPY of the batch, so nothing it does to the array can lose a target.
    // `reread`: the re-reads this run relied on went through no transport it was told about (none named), so sendWrite checks them against the transport the write is sent
    // through; `writeTransports`: the independent write transports sendWrite was handed — the ones the read-back must have asked.
    const relied = accepted.some((p) => reRead.has(p.id));
    // What an interrupt says about the write while it is in flight (openInterruptWindow): the endpoint, masked like every other text of a run ("write" when the module named none or named it with
    // something that is not text), and each target of the batch with the id the platform knows it by.
    const platformIdOfPlan = new Map(plans.map((p, i) => [p.id, platformIds[i]]));
    const inFlight = {
        endpoint: typeof endpointName === 'string' && endpointName !== '' ? text(endpointName) : 'write',
        targets: accepted.map((p) => [p.id, platformIdOfPlan.get(p.id)]),
    };
    const scope = { entries: [], otherIds, mustName, roundedForms, closed: false, writeTransports: new Set(), reread: probe.transports.size === 0 && relied ? rereadStore : null, inFlight };
    const batch = [...accepted];
    let thrown = null;
    try {
        sent = await SEND_SCOPE.run(scope, () => send(batch));
    } catch (err) {
        sendFailed = true;
        thrown = err;
    }
    scope.closed = true; // from here on the run judges what send() made; a request made later is refused
    // A send() that returned while a write request of its own run was still on its way (a forgotten await or return) has not judged it: the run waits for what they end with — a wall that
    // comes a moment later is this run's stop (76 / 77) and is never read into — for as long as their own timeouts allow (a request that never ends is judged as still on its way).
    const onItsWay = scope.entries.filter((e) => !e.settled);
    if (onItsWay.length > 0) {
        anomalies.push(`send() returned while ${onItsWay.length} write request(s) of this run had not finished (it was not awaited): the run waited for how they ended`);
        await untilSettled(onItsWay);
    }
    // What send() did, as the record says — never as the module says. `mayHaveLeft` are the requests that may have gone out; `extra` the ones
    // refused for coming after one that may have; `walled` the first request that met a wall or a login page, whatever send() then did.
    const record = scope.entries;
    const mayHaveLeft = record.filter((e) => !e.provenNotSent);
    const extra = record.filter((e) => e.overrun);
    const unsettled = record.filter((e) => !e.settled);
    const walled = record.find((e) => e.failure?.stop) ?? null;
    const left = mayHaveLeft.find((e) => e.request !== null);
    // What the command described (and what the preview showed) is its own description, not the request: where both exist they are compared — never printed.
    if (left !== undefined && describedPlain !== null) {
        let differences = null;
        try {
            differences = requestDifferences(describedPlain, left.request);
        } catch {
            anomalies.push('the request the command described (request) could not be compared with the one that was sent');
        }
        if (differences !== null) {
            sentAsDescribed = differences.length === 0;
            if (!sentAsDescribed) anomalies.push(`the request the command described (request) is not the request that was sent: they differ in ${differences.slice(0, 6).join(', ')}${differences.length > 6 ? ` (and ${differences.length - 6} more)` : ''}`);
        }
    }
    // The page's network events show a write request of this run more than once (the same method, URL and parameters): the page's own scripts may have
    // sent it twice. Nothing says they did (a script that retries after a token step looks the same), so no verdict changes; the run says what it saw.
    if (record.some((e) => e.repeated)) anomalies.push('the page\'s network events show the write request more than once (same method, URL and parameters): the page may have sent it twice; what the read-back shows is what counts');
    const extraText = `send() tried to make ${extra.length} more write request(s) after one that may already have left; each was refused before it went (a run sends ONE write request), `
        + 'so the first one may have written some of the targets and nothing was written for the others';
    if (sendFailed) {
        const err = thrown;
        const isSendError = err instanceof WriteSendError;
        const kind = isSendError ? err.kind : null;
        const s = isSendError ? err.stop : stopOf(err);
        const countAfter = readCount();
        // The counter moved by more than the sendWrite calls on record: something was requested around sendWrite (a counter wired as
        // writeAttempts(t) moves once per sendWrite call, which is exactly what the record already holds).
        const vetoed = countBefore !== null && countAfter !== null && countAfter - countBefore > record.length;
        // "Nothing left" is claimed only with proof, and the proof is the record of this send(): every request it made was refused before it
        // went (sendWrite says so itself), or it made none (a builder refused its input before sendWrite was entered) — and a
        // WriteSendError that speaks for the send says not-sent too. One request that may have left, a counter that moved, or an error
        // that says it left, and it is reported as may-have-left.
        const provablyNotSent = mayHaveLeft.length === 0 && !vetoed && (!isSendError || (err.kind === 'not-sent' && err.sent === false));
        if (provablyNotSent) {
            // Nothing reached the platform: a plain FAILED with no write, never INDETERMINATE (reporting "sent, outcome
            // unknown" would make an operator hesitate over a request that never existed).
            const stopKind = s ?? walled?.failure.stop ?? null;
            if (stopKind) stop = { kind: stopKind, requestSent: false, message: text(String(err?.message ?? err)) };
            for (const plan of accepted) {
                const item = byId.get(plan.id);
                item.outcome = OUTCOME.FAILED;
                item.notSent = true;
                item.detail = `the request could not be built or was stopped before sending (${text(String(err?.message ?? err))}); nothing was sent`;
            }
            return finish();
        }
        // One run, one write request that may have left (a second is refused before it goes): so the error is about that one.
        platformWrites = 1;
        indeterminate = true;
        const stopKind = (kind === 'stopped' || s) ? (s ?? 'wall') : (walled?.failure.stop ?? null);
        if (stopKind !== null) {
            stoppedByAnswer = text(String((kind === 'stopped' || s) ? (err?.message ?? err) : walled.failure.message));
            stop = { kind: stopKind, requestSent: true, message: stoppedByAnswer };
        }
        platformRefusal = kind === 'refused' && extra.length === 0 ? text(String(err?.message ?? err)) : null;
        for (const plan of accepted) {
            const item = byId.get(plan.id);
            if (platformRefusal !== null) refusedBy.set(plan.id, platformRefusal);
            item.outcome = platformRefusal === null ? OUTCOME.INDETERMINATE : OUTCOME.FAILED;
            item.detail = stoppedByAnswer !== null
                ? (kind === 'stopped'
                    ? `the write WAS SENT and the platform answered with a stop condition (${stoppedByAnswer}), so whether it was processed is unknown. `
                    : `the write may have been sent and the run met a stop condition (${stoppedByAnswer}), so whether it was processed is unknown. `)
                    + 'Nothing was retried and no verification read was made; read the object once the session works again, before acting on it.'
                : platformRefusal !== null
                    ? `the platform refused this write and said why: ${platformRefusal}. Nothing was retried.`
                    : kind === null
                        ? `an unexpected error came while sending (${text(String(err?.message ?? err))}); the request may or may not have gone out. No retry was attempted; read the object before acting again`
                        : `the write was sent but there is no usable answer (${text(String(err?.message ?? err))}); no retry was attempted`;
        }
        if (extra.length > 0) {
            anomalies.push(extraText);
            allIndeterminate(`${extraText}. Nothing was retried; read the objects before acting again.`);
        }
    } else {
        platformWrites = 1;
    }
    // The targets whose request the answer speaks for: what send() left of the batch it was given. A target it took out of its copy was
    // not part of the request as far as anyone can tell, so no answer is read for it (it ends unknown, below).
    const sentPlans = accepted.filter((p) => batch.includes(p));
    if (!sendFailed && sentPlans.length < accepted.length) {
        anomalies.push(`send() took ${accepted.length - sentPlans.length} target(s) out of the batch it was given; no answer is read for them, so their outcome is unknown`);
    }
    // The platform's own words when send() turned its business refusal into an answer of its own (see below): the base, not the module, decides what a refusal means.
    let convertedRefusal = null;
    if (!sendFailed) {
        // What send() handed back must be the answer sendWrite gave it — that very object. Anything else is not the platform's word.
        const own = sent !== null && typeof sent === 'object' ? ANSWERS.get(sent) : undefined;
        const ownAnswer = own !== undefined && record.includes(own);
        // The one thing a module may do with a failure is turn a BUSINESS refusal (the platform's answer: it said no and why) into per-target errors.
        const onlyRefusals = mayHaveLeft.length > 0 && mayHaveLeft.every((e) => e.failure?.kind === 'refused');
        if (walled !== null) {
            // A wall or a login page met by a request of this run stops it, whatever send() did with the failure (76 / 77, and nothing is read further).
            stoppedByAnswer = text(String(walled.failure.message));
            stop = { kind: walled.failure.stop, requestSent: !walled.provenNotSent, message: stoppedByAnswer };
            anomalies.push(`send() returned normally although a write request of this run ended at a ${walled.failure.stop}`);
            allIndeterminate(`send() went on although a write request of this run met a stop condition (${stoppedByAnswer}), so whether the write was processed is unknown. `
                + 'Nothing was retried and no verification read was made; read the object once the session works again, before acting on it.');
        } else if (record.length > 0 && mayHaveLeft.length === 0) {
            // send() answered although every request it made through sendWrite was refused before it went (it swallowed those failures and made
            // an answer up): nothing came from the platform, so nothing in that answer may read as its word.
            anomalies.push('send() returned an answer although every sendWrite call it made was refused before it went');
            allIndeterminate('send() returned an answer, but every write request it made was refused before it went (nothing reached the platform), so that answer did not come from the platform '
                + 'and this target\'s outcome is unknown: a request may have been made around sendWrite. Nothing was retried; read the object before acting again.');
        } else if (extra.length > 0) {
            anomalies.push(extraText);
            allIndeterminate(`${extraText}. Nothing was retried; read the objects before acting again.`);
        } else if (unsettled.length > 0) {
            // (said above, before the wait; what is left here is a request that did not end within its own timeout)
            allIndeterminate('send() returned while a write request of this run was still on its way (it was not awaited), so what the platform will make of it is unknown and no answer of it was read. '
                + 'Nothing was retried; read the object before acting again.');
        } else if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) {
            unreadable('send() returned no answer object', 'the write request was made but send() returned no answer object, so no answer was read and this target\'s outcome is unknown. '
                + 'No retry and no verification read was attempted; check the object before acting again.');
        } else if (!ownAnswer && !onlyRefusals) {
            const failed = mayHaveLeft.filter((e) => e.failure).map((e) => e.failure.kind);
            const why = record.length === 0
                ? 'no write request was made through sendWrite'
                : failed.length > 0
                    ? `the write request it made did not get an answer from the platform (${failed.join(', ')}) and send() went on`
                    : 'it is not the answer sendWrite gave (send() must return that answer itself, not its data, a copy or one of its own)';
            anomalies.push(`send() returned something that is not the answer of a write request: ${why}`);
            allIndeterminate(`send() returned an answer, but it is not the platform's (${why}), so what the platform said cannot be read for this target and its outcome is unknown. `
                + 'Nothing was retried; read the object before acting again.');
        } else {
            // An answer that is not sendWrite's can only be, here, send() turning the platform's recorded BUSINESS refusal into an answer of its own (every other
            // failure was sorted out above). The refusal covers the whole request: a target that answer does not name as refused is not acknowledged by it.
            if (!ownAnswer) convertedRefusal = text(String(mayHaveLeft[0].failure.message));
            try {
                parsed = parse(sent.data ?? {}, { expectedIds: sentPlans.map((p) => platformIdOf(p.id)), idKind, endpointName, contract, knownNotices, envelope: sent.envelope ?? null });
                forget(parsed); // a parse that answers later is refused below; it is not left to reject unhandled after the write
            } catch (err) {
                // The platform answered and we cannot read the answer. The write was issued, so every target is INDETERMINATE.
                const why = text(String(err?.message ?? err));
                unreadable(why, `the write request WAS SENT and the platform answered, but the answer could not be read (${why}), so this target's outcome is unknown. `
                    + 'No retry and no verification read was attempted; check the object before acting again.');
            }
            const unusable = indeterminate ? null : unusableParse(parsed);
            if (unusable !== null) {
                unreadable(`the answer parser returned ${unusable}`, `the write request WAS SENT and the platform answered, but the answer parser returned ${unusable}, so this target's outcome is unknown. `
                    + 'No retry and no verification read was attempted; check the object before acting again.');
                parsed = null;
            }
        }
    }

    if (Array.isArray(parsed?.notices) && parsed.notices.length) notesOut.push(`${endpointName}: the platform's notice, recognised as a notice and not counted as an error: ${parsed.notices.map((m) => JSON.stringify(text(m))).join('; ')}`);
    if (Array.isArray(parsed?.unattributedMessages) && parsed.unattributedMessages.length) {
        notesOut.push(`${endpointName}: the platform reported ${parsed.unattributedMessages.length} error(s) it did not tie to any target; its words: `
            + `${parsed.unattributedMessages.slice(0, 5).map((m) => JSON.stringify(text(m))).join('; ')}${parsed.unattributedMessages.length > 5 ? ` (+${parsed.unattributedMessages.length - 5} more)` : ''}`);
    }
    if (parsed !== null) anomalies.push(...parsed.anomalies);

    if (!indeterminate && parsed) {
        try {
            let overridden = 0;
            for (const plan of sentPlans) {
                const item = byId.get(plan.id);
                let { outcome, detail } = attributeOutcome(parsed, platformIdOf(plan.id));
                if (convertedRefusal !== null && outcome === OUTCOME.ACCEPTED_UNVERIFIED) {
                    // The platform refused the request this target was in, and what send() made of that refusal does not name this target: a refusal is never
                    // an acknowledgement. The platform's own recorded words stand for the target, and the read-back judges them like any refusal.
                    outcome = OUTCOME.FAILED;
                    detail = `the platform refused this write and said why: ${convertedRefusal}; the answer send() made of that refusal does not name this target as refused. Nothing was retried.`;
                    overridden += 1;
                }
                item.outcome = outcome;
                item.detail = text(detail);
                if (outcome === OUTCOME.FAILED) refusedBy.set(plan.id, item.detail);
            }
            if (overridden > 0) anomalies.push(`send() turned the platform's refusal into an answer that does not name ${overridden} target(s) of the refused request as refused; the platform's own words stand for them`);
        } catch (err) {
            // Whatever half-attributed the batch is thrown away: an answer that cannot be attributed leaves every target unknown.
            const why = text(String(err?.message ?? err));
            unreadable(`attributing the answer failed (${why})`, `the write request WAS SENT and the platform answered, but the answer could not be attributed (${why}), so this target's outcome is unknown. `
                + 'No retry and no verification read was attempted; check the object before acting again.');
        }
    }

    // --- bounded verification read: it can establish "the object reads this way now"; it cannot prove this write caused it,
    // cannot cancel an error the platform reported, and covers only the ids asked about. A target the platform named as failed
    // (the whole batch, or that target by name) is read too — so that a read that contradicts the refusal is not lost. ---
    const needVerify = responseUnreadable !== null || stoppedByAnswer !== null ? [] : sentPlans.filter((p) => {
        const o = byId.get(p.id).outcome;
        return o === OUTCOME.ACCEPTED_UNVERIFIED || o === OUTCOME.INDETERMINATE || (o === OUTCOME.FAILED && refusedBy.has(p.id));
    });
    if (needVerify.length > 0 && typeof verify === 'function') {
        // The rows judged so far keep what they were told; a failure part-way only speaks for the rows it kept from being judged.
        const judged = new Set();
        // The transport the write went through is one the read-back must ask, whether or not the module said so.
        for (const written of scope.writeTransports) probe.transports.add(written);
        try {
            const askedBeforeVerify = asked();
            const observed = await verify(needVerify);
            if (!(observed instanceof Map)) throw new Error('verify() must return a Map(id -> observed row or value)');
            // A read-back that asked the platform nothing is not a read-back: what it hands back was not read from the platform, so it is used for nothing.
            const readThrough = askedSince(askedBeforeVerify);
            if (!readThrough && observed.size > 0) anomalies.push('the read-back made no request to the platform (no request went through the transport the run reads with), so what verify() returned was not used');
            for (const plan of needVerify) {
                const item = byId.get(plan.id);
                if (!observed.has(plan.id)) {
                    item.detail += ' — re-read did not return this target';
                    judged.add(plan.id);
                    continue;
                }
                if (!readThrough) {
                    item.detail += ' — verify() returned a value for this target without asking the platform anything (no request went through the transport the run reads with), so it is not a read-back and was not used';
                    judged.add(plan.id);
                    continue;
                }
                const verdict = judgeReadBack({ plan, item, row: observed.get(plan.id), readValue, watchFields, expectFields, refusal: refusedBy.get(plan.id) ?? null });
                item.outcome = verdict.outcome;
                item.detail = verdict.detail;
                item.observedValue = verdict.observedValue;
                judged.add(plan.id);
            }
        } catch (err) {
            // The write above was sent. A read that stops here must not erase that: the rows keep the outcome the send gave
            // them and say why they were not verified. A wall or a login problem met by the read ends the run too.
            const s = stopOf(err);
            if (s && !stop) stop = { kind: s, requestSent: false, message: text(String(err?.message ?? err)) };
            // A transport says "nothing was sent" about the request it was handed — here the READ-BACK's. The write of this run was sent, and a row that says both
            // "the write was sent" and "nothing was sent" can be read as the second.
            const why = text(String(err?.message ?? err)).replace(/;\s*nothing was sent\s*$/i, '; the read-back request itself was not sent — the write WAS sent');
            for (const plan of needVerify) {
                if (judged.has(plan.id)) continue;
                byId.get(plan.id).detail += s
                    ? ` — verification read stopped (${why}); the write was still sent, and nothing was retried or read further`
                    : ` — verification read failed: ${why}`;
            }
        }
    }

    return finish();
}

// ---------------------------------------------------------------------------------------------------------------------
// The exit code of a write run

/**
 * The exit code and the one-line warning for a run's result: 76 / 77 when the run stopped at a wall or a login problem,
 * 0 for a preview (a warning names the targets a run would refuse), a verified write or nothing to change, 1 for everything
 * else (a refusal, a conflict, a partial result, or any target whose outcome is not confirmed). Never reads kinder than the
 * worst row of a run that wrote.
 */
export function writeExit(run) {
    // A stop can be met by the write itself (`requestSent`) or by a read after it; either way a write that was made is said so.
    const wrote = run.stop?.requestSent === true;
    const wroteEarlier = !wrote && run.platformWrites > 0;
    if (run.stop?.kind === 'wall') return { exitCode: EXIT.RISK, warning: `[RISK_CONTROL] ${run.stop.message}. Stop sending requests to this platform and do not retry.${wrote ? ' The write was sent: read the object back before acting on it.' : wroteEarlier ? ' A write was sent earlier in this run: read the object back before acting on it.' : ''}` };
    if (run.stop?.kind === 'login') return { exitCode: EXIT.AUTH, warning: `[SESSION_EXPIRED] ${run.stop.message}${wrote ? ' The write was sent: read the object back once the session works again.' : wroteEarlier ? ' A write was sent earlier in this run: read the object back once the session works again.' : ''}` };
    // A preview writes nothing, so it cannot fail: a target a run would refuse is a warning, not an exit code.
    if (run.executed === false) {
        const n = run.items.filter((it) => it.outcome === OUTCOME.STATE_CONFLICT).length;
        // Nothing would be sent at all and some target is not found or blocked: the headline of such a preview stays PREVIEW_ONLY (the rows say why), and "a preview that exits 0
        // and looks fine" is exactly what a gate in front of --execute reads — so the warning line says it. (Targets that are only refused by their approved baseline have their own
        // words, below, whether or not something else would be written.)
        const pending = run.items.filter((it) => it.outcome === OUTCOME.PREVIEW);
        const notFound = pending.filter((it) => it.unlocated === true).length;
        const blocked = pending.filter((it) => it.blocked === true).length;
        const wouldWrite = pending.length - notFound - blocked;
        if (wouldWrite === 0 && notFound + blocked > 0) {
            const parts = [notFound > 0 ? `${notFound} target(s) not found` : null, blocked > 0 ? `${blocked} blocked` : null, n > 0 ? `${n} refused (STATE_CONFLICT)` : null].filter(Boolean);
            return { exitCode: EXIT.OK, warning: `[PREVIEW] nothing would be written by a run with --execute: ${parts.join(', ')}; see each target's detail.` };
        }
        return { exitCode: EXIT.OK, warning: n > 0 ? `[PREVIEW] ${n} target(s) would be refused by a run with --execute (STATE_CONFLICT): see each target's detail.` : null };
    }
    const { overall } = run.summary;
    const uncertain = run.items.some((it) => OUTCOMES_UNCERTAIN.has(it.outcome));
    if (uncertain) {
        return { exitCode: EXIT.FAILURE, warning: '[OUTCOME_UNKNOWN] at least one target is not confirmed (see its detail): read it back before acting or re-sending; nothing was retried.' };
    }
    if (overall === 'PREVIEW_ONLY' || overall === 'VERIFIED' || overall === 'NO_CHANGE') return { exitCode: EXIT.OK, warning: null };
    return { exitCode: EXIT.FAILURE, warning: `[WRITE_${overall}] not every target was written and confirmed (see each target's outcome).` };
}
