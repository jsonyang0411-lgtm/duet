#!/usr/bin/env node
// tools/http-write-probe.mjs — ONE probe, approved by the user on 2026-10-09: does 千川 ENFORCE the page signature (a_bogus, verifyFp, fp) on a WRITE?
//
// Every 千川 write of this project goes through the page (the write base refuses --transport http: HTTP writes had never been verified when this tool was written). Reads over HTTP work for most endpoints,
// and the three per-request headers the front end's request layer computes (qc-date, qc-key, qc-auth) are computed locally by this project already (plan-common.mjs). What had not
// been tested when it was written is whether the platform answers an UNSIGNED write (no a_bogus / verifyFp / fp: no page runs) as it answers the page's, or the way it answers the unsigned reads of some
// endpoints (HTTP 200 and 0 bytes: docs/ARCHITECTURE.md, docs/REFERENCE.md "HTTP 直连"). This tool sends ONE business write to find out. It is a tool, not a `dy` command; the write base and every command
// are untouched, and nothing in src/ is changed for it.
//
//   node tools/http-write-probe.mjs --plan-id <id> --from <yuan> --to <yuan> --identity-from <baseline file>                       print what would be sent; contact nothing
//   node tools/http-write-probe.mjs --plan-id <id> --from <yuan> --to <yuan> --identity-from <baseline file> --out <file> --go     run the probe
//
// THE WRITE is the one `qianchuan plan-budget` sends: POST /ad/api/data/v1/creation/batch_update_budget?aavid&gfversion, body { UpdateBudgetInfos: [el], AdsData: [el], ForceAsync: false },
// el = { ID, AdId, Value, AdBudget, DeliveryExtra: null } (Value and AdBudget are the budget in 1/100000 yuan). It is built by the SAME functions plan-budget uses — budgetBody,
// planWriteParts, buildPlanWrite (plan-common.mjs, which computes qc-date / qc-key / qc-auth over the very JSON text that is sent and puts X-CSRFToken in only when the account carries
// the `csrftoken` cookie, which plan-budget's account does not) — and only the transport differs: the HTTP transport (http-transport.mjs) with the cookies of the session file. Beyond the
// four headers of the request the transport adds its own (user-agent, accept, accept-language, referer, origin, cookie) and, for a POST, the anti-forgery token of the page's security SDK
// protocol (HEAD /getSecsdkCsrfToken, then the token header) — when the step issues one: 千川 answered it HTTP 200 and issued NO token on 2026-09-29 (docs/VALIDATION.md section 9), so the write
// will most likely carry none, and the experiment is then "no page signature and no token"; the report says what the step answered this time. What the page's SDK adds (a_bogus, verifyFp, fp) is
// exactly what is missing; that is the experiment. qc-date is stamped when the request is built, a moment (the token step and the pacing, normally well under a second) before it is sent.
//
// THE GUARDS, all before the write is sent (a refusal sends nothing and exits 2, or the exit code of what stopped it):
//   * --go is given (else: a dry run, which contacts nothing), --plan-id --from --to --identity-from are given (--out too with --go), --from differs from --to;
//   * not under the test runner unless the platform is injected (a stand-in fetch and a scratch session file);
//   * the baseline file (JSON outside every git tree, mode 0600, shopId and aavid) is readable, and the report's destination is writable, outside every git tree, and does not exist;
//   * the report's destination is RESERVED for this run before the first request: a lock file <report>.lock is made exclusively (a run with the same --out that finds it is refused, so two runs
//     started together send ONE write), says "handed over at <time>" from the moment before the write, is removed once the report is published, and stays when the probe is killed or its report
//     cannot be written (a stale lock is how a killed probe is recognised; the sentence that refuses a run says what to do). It is a lock per --out: a run with another --out is another run;
//   * the session is the session FILE (DY_SESSION_FILE or the default path; never Chrome, never a Cookie database) and carries the account and the front-end version (gfversion);
//   * who the session is: the identity precheck of the project (identity-guard.mjs) over HTTP must say MATCH for the shop id AND the aavid of the baseline file — the values live in memory only;
//   * the plan, read over HTTP FIRST: it exists; its NAME starts with 「DY验收计划」 (the prefix of the plans the acceptance runs make: this is how "a plan this tool made" is known); its switch reads OFF
//     (paused); it reads the --from budget; its budget is a PERDAY budget that the platform does not lock and it is not deleted (plan-budget's own blockReasons / lockReason). The read is
//     campaign-detail's request (ad-detail-plus) through the project's own readPlanState. That request is on the list of commands that have no HTTP form (HTTP_UNSUPPORTED: the platform answered
//     it HTTP 200 and 0 bytes without the page signature, 2026-09-29, one observation), so when — and only when — it answers in exactly that form, the plan is read from the plan table's own
//     list request instead (list-required, the one `qianchuan uni-campaigns` sends and that answers over HTTP), and the report says which source was used (--detail-only turns this
//     fallback off: the empty answer is then a refusal). A wall, a login problem or any other failure of the detail read ends the run without that second read;
//   * the request that will be sent is checked against what plan-budget would send (path, query, body, signature, headers, ONE plan, the account the identity check vouched for).
//
// THEN: ONE POST, never retried, never falling back to the page; ONE read of the plan's budget (the same source, after a short wait: the platform's lists lag); the report. A wall (76) or a login
// problem (77) stops everything at once: the read after is not made. After the identity precheck (which is the project's own, made by makeTransport) every request goes through a sender that
// allows exactly the requests of this tool — the plan read, the plan-table list read, and the ONE write — and refuses a second write structurally.
//
// THE REPORT (--out, JSON, mode 0600, outside every git tree, never overwritten): what was asked and answered (header NAMES only, never a value), the guards, the HTTP status, content type and
// body length of the write's answer, the envelope's code and message and the words of a failed row (through the write base's safeText), whether the answer has the shape of the page transport's
// success, what the read after shows, the anti-forgery step's result, and one verdict. No cookie value, token or id of the session reaches anything printed or stored: each secret a request carries
// is handed to the scrubber as the request leaves (also the identity read, and the first POST), so whatever a platform quotes back of it is removed:
//   ACCEPTED_AND_APPLIED  the platform answered with a business success and the plan reads the new budget: it did NOT need the page signature for this write
//   ACCEPTED_NOT_APPLIED  the platform answered with a business success but the read right after still shows the old budget (a lag, or an unsigned write that is accepted and dropped: read it over the page)
//   REFUSED               the platform answered and said no, in its own words (a business code, a failed result row) — or with a bare HTTP error status and no business code (the report's
//                         `write.refusal` says which of the three): that last is a refusal at a gateway or by a server rule and does NOT show whether the page signature is the reason
//   EMPTY_ANSWER          HTTP 2xx and 0 bytes — the form in which the signature is enforced on other endpoints; whether the write was applied anyway is in `effect`
//   WALL                  a verification or rate-limit wall (76): everything stopped, nothing was retried
//   LOGIN                 the platform said the login is gone (77)
//   NOT_SENT              the write never left (a guard, the anti-forgery step, a local refusal, a connection that could not be made)
//   OUTCOME_UNKNOWN       the write may have left and what came back cannot tell what the platform did (no answer, an unreadable one, a server error, a success the read after cannot confirm)
// ONE probe proves one endpoint, on one account, at one moment. It does not prove any other write endpoint, other plans or accounts, or that the platform will keep answering so.
//
// Exit codes: 0 the platform gave a clear answer (ACCEPTED_AND_APPLIED, ACCEPTED_NOT_APPLIED, REFUSED, EMPTY_ANSWER); 1 NOT_SENT or OUTCOME_UNKNOWN (the verdict line says which; exit 1 does not mean
// the tool may be run again); 2 usage or a guard refused (nothing was sent); 76 wall; 77 login; 79 the login is not the expected one (the identity precheck); 130 interrupted (a line says whether the
// write was in flight). It was run once against the real platform, on 2026-10-09 (docs/VALIDATION.md section 38, which has what it showed); apart from that run it was tested against a fake one
// (test/http-write-probe-*.test.mjs, tools/http-write-probe-mutants.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readBaseline } from './with-identity.mjs';
import { BUDGET_PATH, buildPlanWrite, parseOperationAnswer, planWriteParts, qcAuthHeaders } from '../src/commands/qianchuan/plan-common.mjs';
import { blockReasons, budgetBody, budgetUnits, pageRules, parseYuan, unitsToYuan } from '../src/commands/qianchuan/plan-budget.mjs';
import { accountQuery, planPage } from '../src/commands/qianchuan/common.mjs';
import { DELIVERY_DELETED, PLAN_DETAIL_PATH, lockReason, planKind, readPlanState, switchText } from '../src/commands/qianchuan/plan-state.mjs';
import { BIDS, VIEWS, uniBody } from '../src/commands/qianchuan/uni-campaigns.mjs';
import { readEnvelope } from '../src/envelope.mjs';
import { DyError, EXIT } from '../src/errors.mjs';
import { requestAccounts } from '../src/identity-guard.mjs';
import { checkDestination, writePrivateFile } from '../src/private-file.mjs';
import { qianchuanContext } from '../src/qianchuan-account.mjs';
import { beijingDate, readJson } from '../src/read.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { makeTransport } from '../src/transports.mjs';
import { WRITE_PURPOSE, classifyWriteAnswer, safeText, stopOf } from '../src/write-plan.mjs';

export const COMMAND = 'http-write-probe';
/**
 * The prefix of the name of every PLAN the acceptance runs make (tools/acceptance-qc-run1.mjs: TEST_PLAN_PREFIX): the only plans this probe will touch. The other objects of the runs (images,
 * packages, atlases, tags) are named 「DY验收…」 without the 「计划」: they are not plans, and a name that is only their prefix is not accepted.
 */
export const NAME_PREFIX = 'DY验收计划';
export const QUESTION = 'does 千川 enforce the page signature (a_bogus, verifyFp, fp) on the daily-budget write of the plan table?';
export const VERDICTS = Object.freeze([
    'ACCEPTED_AND_APPLIED', 'ACCEPTED_NOT_APPLIED', 'REFUSED', 'EMPTY_ANSWER', 'WALL', 'LOGIN', 'NOT_SENT', 'OUTCOME_UNKNOWN',
]);
export const REDACTION = '<redacted>';
export const DEFAULT_SETTLE_MS = 3000;
export const MAX_SETTLE_MS = 60000;
const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
const TOKEN_PATH = '/getSecsdkCsrfToken';
const WRITE_KEY = `POST ${BUDGET_PATH}`;
/** The requests this tool may make through its sender (the identity read is the transport's own, made by makeTransport before the sender exists). */
const ALLOWED = Object.freeze(new Set([`GET ${PLAN_DETAIL_PATH}`, `POST ${LIST_PATH}`, WRITE_KEY]));
const LIST_PAGE_SIZE = 100;
const LIST_MAX_PAGES = 3;
const REQUEST_TIMEOUT_MS = 30000;
const MAX_WORDS = 300;
const INTERRUPTS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']);
const PLAN_ID = /^[1-9]\d{0,31}$/;

export const HELP = `usage: node tools/http-write-probe.mjs --plan-id <id> --from <yuan> --to <yuan> --identity-from <baseline file> [--out <report file> --go] [--settle-ms <n>] [--detail-only]

ONE probe: sends ONE business write — the daily-budget change that "qianchuan plan-budget" sends — over the HTTP transport (the cookies of the session file, NO page signature: no a_bogus, verifyFp
or fp), for ONE tool-made paused test plan, and reports what the platform answers. It is not a dy command; nothing in src/ was changed for it.

  --plan-id <id>          the test plan (digits). Its name must start with ${NAME_PREFIX}, its switch must read off, and it must read the --from budget.
  --from <yuan>           the daily budget the plan reads now (at most two decimals)
  --to <yuan>             the daily budget the write asks for (at most two decimals, greater than 0, not above 999999999.99; not the --from value)
  --identity-from <file>  the baseline file: JSON outside every git working tree, mode 0600, with "shopId" and "aavid" (digits). Required. The identity precheck over HTTP must say MATCH for both.
  --out <file>            the report (JSON, mode 0600): outside every git working tree, must not exist yet. Required with --go.
                          A lock file <file>.lock stands beside it from before the first request until the report is published, and stays when the probe is killed or its report
                          cannot be written: a run with the same --out is refused while that lock stands (so two runs started together send ONE write). Read the plan over the page,
                          then delete the lock by hand. A run with another --out is another run: nothing but your own care stops it.
  --settle-ms <n>         how long to wait between the write and the one read after it (default ${DEFAULT_SETTLE_MS}, at most ${MAX_SETTLE_MS})
  --detail-only           read the plan with campaign-detail's request ONLY: when that answers HTTP 200 with no body (as it did without the page signature on 2026-09-29) the guard refuses,
                          instead of reading the plan from the plan table's list
  --go                    run it. Without it the tool prints what it would do and contacts nothing.

The session is the session file (DY_SESSION_FILE, else ~/.douyin-engineering/session.json; "dy session export" makes it), never Chrome. The write is sent once and never retried, never over the page.
Requests of a --go run, in this order: the identity read (GET user/info); the plan read (GET ad-detail-plus; when that answers HTTP 200 with no body, the plan table's list read, POST list-required, up
to four views); the anti-forgery token (HEAD /getSecsdkCsrfToken, once, with the first POST); THE WRITE (POST batch_update_budget); one read of the plan after the wait.
The token step: 千川 answered HTTP 200 and issued no token there on 2026-09-29 (docs/VALIDATION.md section 9), so the write will most likely carry no x-secsdk-csrf-token: the experiment is then "no page
signature and no token". The report says what the step answered this time (csrfHandshake). qc-date is stamped when the request is built, a moment (the token step and the pacing) before it is sent.
DY_REQUEST_LOG=<file> (as for every dy request) adds one line per platform request — time, method, path without its query, status, purpose "write" for the write — a count that does not depend on this report.
Verdicts: ${VERDICTS.join(', ')}.
REFUSED is the platform's refusal in its own words (a business code, a failed result row) — or a bare HTTP error status with no business code (the report's "refusal" says which): that is a refusal at a
gateway or by a server rule, and it does NOT show whether the page signature is the reason.
Exit codes: 0 a clear answer (ACCEPTED_*, REFUSED, EMPTY_ANSWER), 1 NOT_SENT or OUTCOME_UNKNOWN (the verdict line says which; exit 1 does not mean you may run it again), 2 usage or a guard refused
(nothing was sent), 76 wall, 77 login, 79 identity mismatch, 130 interrupted.
One probe proves one endpoint, one account, one moment. Run it only with the user's go-ahead for that plan, and read the plan over the page afterwards (qianchuan campaign-detail).
`;

// ---------------------------------------------------------------------------------------------------------------------
// The command line

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const VALUE_OPTIONS = Object.freeze(['plan-id', 'from', 'to', 'identity-from', 'out', 'settle-ms']);

/**
 * @returns {{ help: true } | { error: string } | { planId: string, from: object, to: object, identityFrom: string, out: string|null, settleMs: number, go: boolean, detailOnly: boolean }}
 * An error is a fixed sentence: nothing that was typed after an option is repeated (apart from an amount's own words).
 */
export function parseArguments(argv) {
    if (!Array.isArray(argv)) throw new TypeError('parseArguments takes the list of arguments');
    if (argv.some((arg) => arg === '-h' || arg === '--help')) return { help: true };
    const opts = {};
    const flags = { go: false, 'detail-only': false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = String(argv[i]);
        const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(arg);
        if (m === null) return { error: arg.startsWith('-') ? 'unknown option' : 'unexpected argument' };
        const name = m[1];
        if (Object.hasOwn(flags, name)) {
            if (m[2] !== undefined) return { error: `--${name} takes no value` };
            if (flags[name]) return { error: `--${name} given twice` };
            flags[name] = true;
            continue;
        }
        if (!VALUE_OPTIONS.includes(name)) return { error: 'unknown option' };
        if (Object.hasOwn(opts, name)) return { error: `--${name} given twice` };
        let value = m[2];
        if (value === undefined) {
            i += 1;
            value = argv[i];
            if (value === undefined) return { error: `--${name} needs a value` };
        }
        opts[name] = String(value);
    }
    for (const name of ['plan-id', 'from', 'to', 'identity-from']) {
        if (opts[name] === undefined || opts[name] === '') return { error: `--${name} is required` };
    }
    if (flags.go && (opts.out === undefined || opts.out === '')) return { error: '--out is required with --go: the report is what a probe is for' };
    if (opts.out === '') return { error: '--out needs a file path' };
    if (!PLAN_ID.test(opts['plan-id'])) return { error: '--plan-id must be digits (no leading zero, at most 32)' };
    let from;
    let to;
    try {
        from = parseYuan(opts.from, { label: '--from' });
        to = parseYuan(opts.to, { label: '--to' });
    } catch (error) {
        return { error: String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, '') };
    }
    if (from.units === to.units) return { error: '--from and --to are the same amount: that would be no change at all' };
    let settleMs = DEFAULT_SETTLE_MS;
    if (opts['settle-ms'] !== undefined) {
        if (!/^\d{1,5}$/.test(opts['settle-ms']) || Number(opts['settle-ms']) > MAX_SETTLE_MS) return { error: `--settle-ms is a whole number of milliseconds from 0 to ${MAX_SETTLE_MS}` };
        settleMs = Number(opts['settle-ms']);
    }
    return { planId: opts['plan-id'], from, to, identityFrom: opts['identity-from'], out: opts.out ?? null, settleMs, go: flags.go, detailOnly: flags['detail-only'] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping values out of everything that is printed

/** Replaces every occurrence of a known secret (the baseline ids, a cookie value, the anti-forgery token) by REDACTION — in text, and in every string of a tree. */
export function makeScrubber(values = []) {
    const secrets = new Set();
    const add = (value) => { if (typeof value === 'string' && value.length >= 6) secrets.add(value); };
    values.forEach(add);
    const scrub = (text) => {
        let out = String(text ?? '');
        for (const secret of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(secret).join(REDACTION);
        return out;
    };
    const deep = (value, depth = 0) => {
        if (typeof value === 'string') return scrub(value);
        if (depth > 12 || value === null || typeof value !== 'object') return value;
        if (Array.isArray(value)) return value.map((x) => deep(x, depth + 1));
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [scrub(k), deep(v, depth + 1)]));
    };
    return Object.assign(scrub, { add, deep });
}

/** Text that came from the platform or from an error, for the report: a run of six or more digits is masked unless it is the plan's id, secrets are removed, and it is cut. */
function wordsOf(scrub, planId) {
    return (text) => {
        const said = safeText(scrub(String(text ?? '')), [planId]).replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim();
        const cut = said.length > MAX_WORDS ? `${said.slice(0, MAX_WORDS)}… (${said.length - MAX_WORDS} more characters cut)` : said;
        return scrub(cut);
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// What went over the wire (names only) and what may go

const headerNamesOf = (headers) => (headers instanceof Headers ? [...headers.keys()]
    : Array.isArray(headers) ? headers.map(([k]) => k)
        : Object.keys(headers ?? {})).map((n) => String(n).toLowerCase()).sort();

/**
 * The values a request is about to carry that must never be printed: each value of its Cookie header (what follows the first "=" of a pair, whatever the pair's name) and its anti-forgery token.
 * The names of the cookies are not secrets, an empty value is nothing.
 */
export function secretsOf(headers) {
    const entries = headers instanceof Headers ? [...headers] : Array.isArray(headers) ? headers : Object.entries(headers ?? {});
    const sent = Object.fromEntries(entries.map(([k, v]) => [String(k).toLowerCase(), v]));
    const found = [];
    for (const pair of String(sent.cookie ?? '').split(';')) {
        const trimmed = pair.trim();
        const at = trimmed.indexOf('=');
        const value = at < 0 ? '' : trimmed.slice(at + 1).trim();
        if (value !== '') found.push(value);
    }
    const token = sent['x-secsdk-csrf-token'];
    if (typeof token === 'string' && token !== '') found.push(token);
    return found;
}

/**
 * `inner` (a fetch) behind a recorder: one entry per call — method, path (no query), header NAMES, the status — pushed to `log` the moment the call is made. Before the call goes on, every secret the
 * request carries (secretsOf) is handed to `onSecret`: the scrubber knows the cookies and the token from the moment they leave, so whatever a platform quotes back of them — in an answer to ANY request,
 * also the identity read that is made before the tool sees the transport, and the first POST that carries the token — is removed from everything printed or stored.
 */
export function recordingFetch(inner, log, onSecret = () => {}) {
    return async function probeFetch(url, init = {}) {
        for (const secret of secretsOf(init.headers)) onSecret(secret);
        const entry = {
            seq: log.length + 1, method: String(init.method ?? 'GET').toUpperCase(), path: new URL(String(url)).pathname,
            headerNames: headerNamesOf(init.headers), bodyBytes: typeof init.body === 'string' ? Buffer.byteLength(init.body, 'utf8') : 0,
            status: null, answered: false, tokenHeader: false,
        };
        log.push(entry);
        const response = await inner(url, init);
        entry.status = response.status;
        entry.answered = true;
        entry.tokenHeader = response.headers?.has?.('x-ware-csrf-token') === true;
        return response;
    };
}

/**
 * The only way a request of the probe reaches the transport: it allows the plan read, the list read and ONE write, refuses anything else and a second write BEFORE the transport is
 * asked, and refuses everything once halted (a wall or a login problem was met). It keeps what each answer looked like (status, bytes) for the fallback decision.
 */
export function makeSender(inner) {
    const state = { writes: 0, halted: null };
    const raw = [];
    return {
        kind: 'http',
        raw,
        get writes() { return state.writes; },
        halt(reason) { state.halted ??= String(reason); },
        async request(req, options = {}) {
            const method = String(req?.method ?? 'GET').toUpperCase();
            const key = `${method} ${new URL(req.url).pathname}`;
            if (state.halted !== null) throw new DyError('PROBE_HALTED', `nothing more is sent: ${state.halted}`);
            if (!ALLOWED.has(key)) throw new DyError('PROBE_REFUSED_REQUEST', `this probe sends only its own few requests, and ${key} is not one of them`, { exitCode: EXIT.USAGE });
            if (key === WRITE_KEY) {
                if (state.writes >= 1) throw new DyError('PROBE_SECOND_WRITE', 'this probe sends ONE business write; a second one was refused before it went', { exitCode: EXIT.USAGE });
                state.writes += 1;
            }
            const r = await inner.request(req, options);
            raw.push({
                key, sent: r?.sent ?? null, status: r?.status ?? null, bytes: typeof r?.text === 'string' ? Buffer.byteLength(r.text, 'utf8') : null,
                redirect: Boolean(r?.redirect), incomplete: Boolean(r?.incomplete),
            });
            return r;
        },
    };
}

/** The last answer the sender saw for `key` ("GET /path"), or null. */
const lastRaw = (sender, key) => [...sender.raw].reverse().find((r) => r.key === key) ?? null;

/** HTTP 2xx and no byte of body: the form in which the platform enforces the page's signature on the endpoints that do (HTTP 200, 0 bytes). */
export const isEmptyAnswer = (r) => r !== null && r !== undefined && r.sent === true && r.status >= 200 && r.status < 300 && r.bytes === 0 && !r.redirect && !r.incomplete;

// ---------------------------------------------------------------------------------------------------------------------
// The plan: read over HTTP, and judged by the guards

const scalar = (v) => (v === undefined || v === null ? null : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(v));

/** The state of a plan from a ROW of the plan table's list (the fields the guards need, read strictly: a missing or odd field is null and the guard that needs it fails). */
export function stateFromListRow(row) {
    const integer = (v) => (Number.isSafeInteger(v) ? v : null);
    const adOptType = integer(row.adOptType);
    const op = isObject(row.operation) && isObject(row.operation.budgetEditOperation) ? row.operation.budgetEditOperation : null;
    return {
        id: String(row.id),
        name: typeof row.name === 'string' ? row.name : null,
        adOptType,
        switch: adOptType === null ? '(unknown: adOptType missing)' : switchText(adOptType),
        marGoal: integer(row.marGoal),
        kind: planKind(row.marGoal),
        smartBidType: scalar(row.smartBidType),
        budget: typeof row.budget === 'string' && /^\d+$/.test(row.budget) ? BigInt(row.budget).toString() : null,
        budgetMode: scalar(row.budgetMode),
        budgetModeView: scalar(row.budgetModeView),
        adDeliveryType: scalar(row.adDeliveryType),
        deleted: row.adDeliveryType === DELIVERY_DELETED,
        budgetEditable: typeof op?.editable === 'boolean' ? op.editable : null,
        budgetLockedBecause: op?.editable === false && typeof op.msg === 'string' ? safeText(op.msg, [String(row.id)]) : null,
    };
}

/**
 * The guards that concern the plan, evaluated all at once (a failing one does not hide another). `state` is null when the plan could not be read; `why` then says why.
 * Nothing here repeats the plan's name: it may be a real plan's.
 * @returns {{name: string, ok: boolean, detail: string}[]}
 */
export function evaluateGuards(state, { planId, fromUnits, why = null }) {
    const g = (name, ok, detail) => ({ name, ok: ok === true, detail });
    if (state === null || state === undefined) {
        const none = 'not evaluated: the plan could not be read';
        return [
            g('plan-exists', false, why ?? 'the plan could not be read over HTTP'),
            g('name-prefix', false, none), g('switch-off', false, none), g('budget-is-from', false, none), g('daily-budget', false, none), g('budget-edit-unlocked', false, none),
        ];
    }
    let units = null;
    let unitsProblem = null;
    try { units = budgetUnits(state, 'the plan'); } catch (error) { unitsProblem = String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, ''); }
    const block = blockReasons(state);
    const lock = lockReason(state, 'budget');
    const named = typeof state.name === 'string' && state.name.startsWith(NAME_PREFIX);
    return [
        g('plan-exists', String(state.id) === planId, String(state.id) === planId ? 'the plan was read' : 'the answer is for another plan than the one asked for'),
        g('name-prefix', named, named ? `the name starts with ${NAME_PREFIX}` : `the name does not start with ${NAME_PREFIX} (not shown): this is not a plan the acceptance runs made`),
        g('switch-off', state.switch === 'off', state.switch === 'off' ? 'the switch reads off (paused)' : `the switch reads ${state.switch}: the probe changes the budget of a PAUSED plan only`),
        g('budget-is-from', units !== null && BigInt(units) === BigInt(fromUnits),
            units === null ? unitsProblem : BigInt(units) === BigInt(fromUnits) ? 'the plan reads the --from budget' : 'the plan does not read the --from budget'),
        g('daily-budget', block.length === 0, block.length === 0 ? 'the budget is a daily budget and the plan is not deleted' : block.join('; ')),
        g('budget-edit-unlocked', lock === null, lock === null ? 'the platform does not lock the budget edit' : lock),
    ];
}

/** One page of the plan table's list for one view and bid type: the request `qianchuan uni-campaigns` sends, over the sender. */
async function listPage(sender, account, { view, bid, page }, today) {
    const what = `plan list ${view}/${bid} page ${page}`;
    const request = buildRequest({
        site: SITES.qianchuan, path: LIST_PATH, method: 'POST', query: accountQuery(account),
        body: uniBody({ aavid: account.aavid, view, bid, start: today, end: today, page, pageSize: LIST_PAGE_SIZE }),
    });
    return planPage(await readJson(sender, SITES.qianchuan, request, { what }), what, { totalRequired: true });
}

async function findInLists(sender, account, planId, today) {
    for (const view of Object.keys(VIEWS)) {
        for (const bid of Object.keys(BIDS)) {
            for (let page = 1; page <= LIST_MAX_PAGES; page += 1) {
                const answer = await listPage(sender, account, { view, bid, page }, today);
                const row = answer.list.find((ad) => String(ad.id) === planId);
                if (row !== undefined) return { where: { view, bid, page }, row };
                if (answer.list.length < LIST_PAGE_SIZE) break;
            }
        }
    }
    return null;
}

/**
 * Reads the plan over HTTP: campaign-detail's request through readPlanState; when — and only when — that answers HTTP 2xx with no body (the form of the page signature being enforced) the plan
 * table's list (unless `listFallback` is false: --detail-only). `attempts` collects what each source did. Throws what the read threw (a wall or a login problem always propagates); resolves { source, state, where } or { source: null, state: null }.
 */
export async function readPlan(sender, account, planId, today, attempts, { listFallback = true } = {}) {
    try {
        const state = await readPlanState(sender, account, planId);
        attempts.push({ source: 'detail', outcome: 'read' });
        return { source: 'detail', state, where: null, today };
    } catch (error) {
        const raw = lastRaw(sender, `GET ${PLAN_DETAIL_PATH}`);
        if (!(error instanceof DyError) || stopOf(error) !== null || !isEmptyAnswer(raw)) {
            attempts.push({ source: 'detail', outcome: 'failed', error: error instanceof DyError ? error.code : 'error' });
            throw error;
        }
        attempts.push({ source: 'detail', outcome: 'empty-answer', httpStatus: raw.status, bodyBytes: 0 });
        if (!listFallback) throw error; // --detail-only: campaign-detail's request or nothing
    }
    const found = await findInLists(sender, account, planId, today);
    if (found === null) {
        attempts.push({ source: 'list', outcome: 'not-found' });
        return { source: 'list', state: null, where: null, today };
    }
    attempts.push({ source: 'list', outcome: 'read', view: found.where.view, bid: found.where.bid, page: found.where.page });
    return { source: 'list', state: stateFromListRow(found.row), where: found.where, today };
}

/** The plan once more, from the source and the place the first read used (ONE request). */
async function rereadPlan(sender, account, planId, pre) {
    if (pre.source === 'detail') return readPlanState(sender, account, planId);
    const answer = await listPage(sender, account, pre.where, pre.today);
    const row = answer.list.find((ad) => String(ad.id) === planId);
    if (row === undefined) throw new DyError('PLAN_NOT_IN_LIST', 'the plan is not on the page of the plan table where it was read before');
    return stateFromListRow(row);
}

// ---------------------------------------------------------------------------------------------------------------------
// The request, checked against what plan-budget sends

/**
 * Why the built write is not the request plan-budget would send for this plan, or null. Re-derived from the request itself — its URL, its body text, its headers — not from the inputs.
 */
export function checkWriteRequest(request, { planId, toUnits, askedAavid }) {
    const problems = [];
    let url;
    try { url = new URL(request.url); } catch { return ['the request has no usable URL']; }
    if (request.method !== 'POST') problems.push('the method is not POST');
    if (url.origin !== SITES.qianchuan.origin) problems.push('the request does not go to the 千川 origin');
    if (url.pathname !== BUDGET_PATH) problems.push('the path is not the budget endpoint of the plan table');
    if (askedAavid === undefined || url.searchParams.get('aavid') !== askedAavid) problems.push('the query does not carry the account the identity check was made for');
    if (!url.searchParams.get('gfversion')) problems.push('the query carries no gfversion');
    if (![...url.searchParams.keys()].every((k) => k === 'aavid' || k === 'gfversion')) problems.push('the query carries something but aavid and gfversion');
    const accounts = requestAccounts(request);
    if (accounts.problem !== null || accounts.accounts.length === 0 || accounts.accounts.some((a) => a !== askedAavid)) problems.push('the request names an advertiser account other than the one checked');
    let body = null;
    try { body = JSON.parse(request.body); } catch { problems.push('the body is not JSON'); }
    if (body !== null) {
        const expected = { ID: planId, AdId: planId, Value: toUnits, AdBudget: toUnits, DeliveryExtra: null };
        const same = (list) => Array.isArray(list) && list.length === 1 && JSON.stringify(list[0]) === JSON.stringify(expected);
        if (!isObject(body) || JSON.stringify(Object.keys(body)) !== JSON.stringify(['UpdateBudgetInfos', 'AdsData', 'ForceAsync'])) problems.push('the body does not have the keys of the page\'s request');
        else {
            if (!same(body.UpdateBudgetInfos) || !same(body.AdsData)) problems.push('the body does not name exactly this plan with exactly the requested budget');
            if (body.ForceAsync !== false) problems.push('ForceAsync is not false');
        }
    }
    const names = (request.headers ?? []).map(([k]) => k);
    if (JSON.stringify(names) !== JSON.stringify(['Content-Type', 'qc-date', 'qc-key', 'qc-auth'])) problems.push('the headers are not the four of plan-budget\'s request');
    const h = Object.fromEntries(request.headers ?? []);
    if (h['Content-Type'] !== 'application/json') problems.push('the content type is not application/json');
    if (!/^\d{13}$/.test(h['qc-date'] ?? '') || !/^[0-9a-z]{8}$/.test(h['qc-key'] ?? '')) problems.push('qc-date / qc-key are not in the page\'s form');
    else if (typeof request.body === 'string' && qcAuthHeaders({ method: 'POST', path: BUDGET_PATH, bodyText: request.body, now: Number(h['qc-date']), key: h['qc-key'] })['qc-auth'] !== h['qc-auth']) {
        problems.push('qc-auth does not sign the body text and the path that will be sent');
    }
    return problems.length === 0 ? null : problems;
}

// ---------------------------------------------------------------------------------------------------------------------
// What the platform answered to the write

/**
 * The write's answer as the page reads it: data.results[{ flag, object: { objectId }, error: { errorMessage } }], data.isAsync, data.taskId (see plan-budget.mjs). Facts only.
 */
export function answerShape(json, planId) {
    const data = isObject(json?.data) ? json.data : {};
    const rows = Array.isArray(data.results) ? data.results : null;
    const count = (flag) => (rows === null ? 0 : rows.filter((row) => isObject(row) && row.flag === flag).length);
    const flagTrue = count(true);
    const flagFalse = count(false);
    let parsed;
    try {
        parsed = parseOperationAnswer(data, { expectedIds: [planId], endpointName: 'batch_update_budget' });
    } catch (error) {
        // (an id above 2^53 was rounded by JSON.parse: the answer cannot be attributed to the plan — it is an anomaly of the answer, and the read after still decides)
        parsed = { acknowledgedIds: new Set(), anomalies: [`the answer cannot be attributed to the plan (${error instanceof DyError ? error.code : 'error'})`] };
    }
    const acknowledgesPlan = parsed.acknowledgedIds.has(planId);
    const failureWords = rows === null ? [] : rows.filter((row) => isObject(row) && row.flag === false).map((row) => (typeof row.error?.errorMessage === 'string' ? row.error.errorMessage : ''));
    const isAsync = typeof data.isAsync === 'boolean' ? data.isAsync : null;
    const taskId = (typeof data.taskId === 'string' && /^\d+$/.test(data.taskId)) || Number.isSafeInteger(data.taskId) ? String(data.taskId) : null;
    const flagOther = rows === null ? 0 : rows.length - flagTrue - flagFalse;
    return {
        resultsRows: rows === null ? null : rows.length, flagTrue, flagFalse, flagOther, acknowledgesPlan, isAsync, taskId, failureWords,
        anomalies: [...parsed.anomalies],
        matchesPageSuccess: rows !== null && flagTrue === 1 && flagFalse === 0 && flagOther === 0 && acknowledgesPlan && isAsync !== true && parsed.anomalies.length === 0,
    };
}

/** The envelope facts of an answer's body for the report (the words go through `words`). */
function envelopeFacts(result, words) {
    if (typeof result?.text !== 'string' || result.text.length === 0) return null;
    const env = readEnvelope(result.text, { httpStatus: result.status ?? null, siteId: 'qianchuan' });
    return { parsedAsJson: env.parsed, codeField: env.codeField, code: env.code, message: words(env.message) };
}

const bytesOf = (text) => (typeof text === 'string' ? Buffer.byteLength(text, 'utf8') : null);

/**
 * What kind of answer the write got, from the transport's own result (not from errors).
 * `kind`: NOT_SENT | WALL | LOGIN | EMPTY_ANSWER | REFUSED | ACCEPTED | UNKNOWN.
 * @param {{result: object|null, thrown: Error|null, handedToFetch: boolean}} run  the transport's result, or what it threw, and whether the request was handed to the network (the recorder)
 */
export function judgeWrite({ result, thrown, handedToFetch }, { planId, requestUrl, words }) {
    if (result === null || result === undefined) {
        const said = words(thrown?.message ?? 'the transport returned no result');
        if (!handedToFetch) return { kind: 'NOT_SENT', stage: 'transport', detail: said, stop: thrown ? stopOf(thrown) : null, http: null, envelope: null, shape: null };
        return { kind: 'UNKNOWN', detail: `the transport failed after the request was handed to the network (${said}): it may have been applied`, stop: thrown ? stopOf(thrown) : null, http: null, envelope: null, shape: null };
    }
    const http = {
        status: result.status ?? null, contentType: result.contentType ?? null, bodyBytes: bytesOf(result.text),
        headerNames: Array.isArray(result.headerNames) ? result.headerNames.map((n) => String(n).toLowerCase()).sort() : [],
    };
    const base = { http, envelope: envelopeFacts(result, words), shape: null, stop: null };
    const c = classifyWriteAnswer(result, { siteId: 'qianchuan', requestUrl });
    if (c.kind === 'not-sent') {
        return { ...base, kind: 'NOT_SENT', stage: result.stage === 'csrf-handshake' ? 'csrf-handshake' : 'transport', detail: words(c.message), stop: c.stop };
    }
    if (c.kind === 'stopped') return { ...base, kind: c.stop === 'wall' ? 'WALL' : 'LOGIN', detail: words(c.message), stop: c.stop };
    if (c.kind === 'refused') return { ...base, kind: 'REFUSED', refusal: 'business-code', detail: words(c.message) };
    if (c.kind === 'unknown') {
        if (isEmptyAnswer({ sent: result.sent, status: result.status, bytes: bytesOf(result.text), redirect: result.redirect, incomplete: result.incomplete })) {
            return { ...base, kind: 'EMPTY_ANSWER', detail: `HTTP ${result.status} and no byte of body: the form in which the page signature is enforced on other endpoints` };
        }
        if (result.status >= 400 && result.status < 500 && !result.incomplete && !result.redirect) {
            const plain = typeof result.text === 'string' ? result.text.trim() : '';
            const said = plain !== '' && plain.length <= 120 && !/[<>]/.test(plain) ? ` — "${plain}"` : '';
            return { ...base, kind: 'REFUSED', refusal: 'http-status', detail: words(`HTTP ${result.status}${said} with no business code in the answer`) };
        }
        return { ...base, kind: 'UNKNOWN', detail: words(c.message) };
    }
    const shape = answerShape(c.envelope, planId);
    if (shape.flagFalse > 0) {
        // (the words of a failed row are the platform's too: the report keeps them cleaned — secrets removed, long numbers masked, control characters flattened, cut — never as they came)
        const cleaned = shape.failureWords.map((w) => (w.trim() === '' ? '' : words(w)));
        const said = cleaned.filter((w) => w !== '').join('; ');
        return { ...base, shape: { ...shape, failureWords: cleaned }, kind: 'REFUSED', refusal: 'result-row', detail: said === '' ? 'the platform marked the plan as failed without a word' : said };
    }
    return { ...base, shape, kind: 'ACCEPTED', detail: 'the platform answered with a business success' };
}

/** What the read after showed of the budget: 'applied' (the requested budget), 'not-applied' (the old one), 'other' (a third), 'not-read'. */
export function effectOf(after, { fromUnits, toUnits }) {
    if (!after?.performed || after.units === undefined || after.units === null) return 'not-read';
    if (BigInt(after.units) === BigInt(toUnits)) return 'applied';
    if (BigInt(after.units) === BigInt(fromUnits)) return 'not-applied';
    return 'other';
}

/** The verdict and its explanation from the judged answer and the effect the read after showed. */
export function decideVerdict(judged, effect) {
    const gone = effect === 'applied' ? ' NOTE: the plan reads the NEW budget all the same — the write WAS applied.' : '';
    switch (judged.kind) {
        case 'NOT_SENT': return { verdict: 'NOT_SENT', explanation: `the write never left (${judged.stage ?? 'a guard'}): ${judged.detail}` };
        case 'WALL': return { verdict: 'WALL', explanation: `a verification or rate-limit wall met the write: ${judged.detail}. Nothing was retried and nothing more was sent.${gone}` };
        case 'LOGIN': return { verdict: 'LOGIN', explanation: `the platform said the login is gone: ${judged.detail}. Nothing was retried.${gone}` };
        case 'EMPTY_ANSWER': return { verdict: 'EMPTY_ANSWER', explanation: `${judged.detail}.${gone}${effect === 'applied' ? '' : ' Whether it was applied is in "effect" (the read after).'}` };
        case 'REFUSED':
            if (judged.refusal === 'http-status') {
                return {
                    verdict: 'REFUSED',
                    explanation: `the platform answered with an HTTP error status and refused at a gateway or by a server rule (http-status): ${judged.detail}. That does NOT show whether the page signature is the reason `
                        + `(the report's csrfHandshake and the answer's header names are the other evidence).${gone}`,
                };
            }
            return { verdict: 'REFUSED', explanation: `the platform answered and refused (${judged.refusal}): ${judged.detail}.${gone}` };
        case 'ACCEPTED':
            if (effect === 'applied') return { verdict: 'ACCEPTED_AND_APPLIED', explanation: 'the platform answered with a business success and the plan reads the requested budget: the write was applied without the page signature.' };
            if (effect === 'not-applied') return { verdict: 'ACCEPTED_NOT_APPLIED', explanation: 'the platform answered with a business success but the one read after the write still shows the OLD budget: a lag of the read, an asynchronous task, or an accepted-and-dropped unsigned write. Read the plan over the page before concluding.' };
            return { verdict: 'OUTCOME_UNKNOWN', explanation: `the platform answered with a business success, but the read after ${effect === 'other' ? 'shows a budget that is neither the old nor the requested one' : 'could not be made'}: read the plan over the page.` };
        default: return { verdict: 'OUTCOME_UNKNOWN', explanation: `the write may have left and what came back cannot tell what the platform did: ${judged.detail}.${gone}` };
    }
}

/** The exit code of a finished run (see the header). */
export function exitCodeFor({ verdict, stop, errorExit }) {
    if (stop === 'wall') return EXIT.RISK;
    if (stop === 'login') return EXIT.AUTH;
    if (Number.isInteger(errorExit)) return errorExit;
    switch (verdict) {
        case 'ACCEPTED_AND_APPLIED': case 'ACCEPTED_NOT_APPLIED': case 'REFUSED': case 'EMPTY_ANSWER': return EXIT.OK;
        case 'WALL': return EXIT.RISK;
        case 'LOGIN': return EXIT.AUTH;
        default: return EXIT.FAILURE;
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// What a probe does and does not prove, and the way back

/**
 * What the verdict shows (and, whatever the verdict, what the read after showed of the budget). `refusal` is the kind of a REFUSED (a bare HTTP status shows less than the platform's own words);
 * `tokenIssued` is whether the anti-forgery step issued a token (true / false), or null when that is not known.
 */
export function provenBy(verdict, effect, { refusal = null, tokenIssued = null } = {}) {
    const carried = tokenIssued === true ? 'the cookies of the session, the anti-forgery token and qc-date / qc-key / qc-auth'
        : tokenIssued === false ? 'the cookies of the session and qc-date / qc-key / qc-auth, and NO anti-forgery token (the token step issued none)'
            : 'the cookies of the session and qc-date / qc-key / qc-auth (the report says whether an anti-forgery token went with it)';
    const proves = {
        ACCEPTED_AND_APPLIED: [`the daily-budget write of the plan table is accepted AND applied by 千川 without a_bogus / verifyFp / fp, when it carries ${carried}`],
        ACCEPTED_NOT_APPLIED: ['the gateway answers an unsigned budget write with a business success; whether the budget changed is NOT shown by one read right after it'],
        REFUSED: refusal === 'http-status'
            ? ['an HTTP error status with no business code: the unsigned budget write was refused at a gateway or by a server rule; that does NOT show whether the page signature is the reason (see csrfHandshake and the response header names in this report)']
            : ['the platform parsed and judged an unsigned budget write and said no in its own words (so the page signature is not what stopped it, unless the words say so)'],
        EMPTY_ANSWER: ['an unsigned budget write is answered with an empty 2xx — the form in which the signature is enforced on the endpoints that enforce it; "effect" says whether it was applied anyway'],
        WALL: ['an unsigned budget write (or a step before it) met a verification or rate-limit wall'],
        LOGIN: ['the session was not accepted as a login'],
        NOT_SENT: ['nothing about the platform\'s handling of a write: it never left'],
        OUTCOME_UNKNOWN: ['nothing certain about the platform\'s handling of the write'],
    };
    const base = proves[verdict] ?? [];
    return effect === 'applied' && verdict !== 'ACCEPTED_AND_APPLIED' ? [...base, 'the plan reads the requested budget after the write: it WAS applied'] : base;
}

export const DOES_NOT_PROVE = Object.freeze([
    'any other write endpoint (switch, rename, ROI, create, delete, uploads), or the multipart ones',
    'any other plan, kind of plan, account or session (one endpoint, one account, one moment)',
    'that the platform will keep answering so, or that repeated unsigned writes do not draw a wall',
    'that the page signature is never checked: only that this write, in this form, was or was not stopped by it',
]);

/** What to do about the plan's budget afterwards, from what the read after showed. */
export function restoreAdvice({ planId, fromText, toText, effect, source }) {
    const restore = (from) => `node tools/with-identity.mjs --baseline <your baseline file> --site qianchuan -- qianchuan plan-budget --id ${planId} --from ${from} --to ${fromText} --execute   (the page transport; read the plan over the page first)`;
    if (effect === 'applied') return { needed: 'yes', why: 'the plan reads the requested budget', command: restore(toText) };
    if (effect === 'other') return { needed: 'yes', why: 'the plan reads a budget that is neither the old nor the requested one', command: restore('<the budget the plan reads now>') };
    if (effect === 'not-applied') {
        return { needed: 'unknown', why: `the one read after (${source}) still shows the old budget, and the platform's reads lag: read the plan over the page (qianchuan campaign-detail --id ${planId}) before anything else, and again later`, command: null };
    }
    return { needed: 'unknown', why: `the read after could not be made: read the plan over the page (qianchuan campaign-detail --id ${planId}) before anything else`, command: null };
}

/** The advice of the page's own validator for this change (not a gate), or null when the plan's budget cannot be read as units. */
function pageRulesFor(state, toUnits) {
    try { return pageRules(state.smartBidType, budgetUnits(state, 'the plan'), toUnits); } catch { return null; }
}

// ---------------------------------------------------------------------------------------------------------------------
// The dry run

/** What a --go run would send, in order: no value of the session, the baseline or the platform is in it. */
export function describeDryRun(args) {
    const body = budgetBody([{ id: args.planId, units: args.to.units }]);
    const rules = (smartBidType) => pageRules(smartBidType, args.from.unitsText, args.to.units);
    return {
        mode: 'DRY RUN: nothing was contacted, no file was written (add --out <file> --go to run the probe)',
        question: QUESTION,
        plan: { id: args.planId, fromYuan: args.from.text, toYuan: args.to.text, mustStartWith: NAME_PREFIX, mustReadSwitch: 'off', mustReadBudget: args.from.text },
        sequence: [
            { step: 1, request: 'GET /ad/api/v1/account/user/info?aavid&gfversion', purpose: 'identity precheck: MATCH for the shop id and the aavid of the baseline file, or nothing else is sent' },
            { step: 2, request: `GET ${PLAN_DETAIL_PATH}?adid&aavid&gfversion`, purpose: 'the guards read the plan (campaign-detail\'s request)' },
            {
                step: '2b', request: `POST ${LIST_PATH} (up to four views)`,
                purpose: args.detailOnly ? 'NOT made (--detail-only): an empty answer to step 2 is a refusal'
                    : 'ONLY when step 2 answered HTTP 2xx with no body: the plan table\'s list, in the form `qianchuan uni-campaigns` sends',
            },
            {
                step: 3, request: `HEAD ${TOKEN_PATH}`,
                purpose: 'the anti-forgery token of the page\'s security SDK protocol (once, with the first POST). 千川 answered HTTP 200 and issued no token on 2026-09-29 (docs/VALIDATION.md section 9), so the write will most likely carry none: '
                    + 'the experiment is then "no page signature and no token"; the report says what the step answered this time',
            },
            { step: 4, request: `POST ${BUDGET_PATH}?aavid&gfversion`, purpose: 'THE WRITE: the only business write, sent once, never retried, never over the page' },
            { step: 5, request: 'the same read as step 2 (or the same list page)', purpose: `ONE read of the plan after ${args.settleMs} ms` },
        ],
        write: {
            method: 'POST', path: BUDGET_PATH,
            query: { aavid: '<the session\'s account>', gfversion: '<the session\'s front-end version>' },
            body,
            headersSetByTheRequest: ['Content-Type: application/json', 'qc-date', 'qc-key', 'qc-auth (md5 over the body text and the path, computed when the request is built, before the token step and the pacing)'],
            headersAddedByTheTransport: ['user-agent', 'accept', 'accept-language', 'referer', 'origin', 'cookie', 'x-secsdk-csrf-token (only when the token step issues one: 千川 issued none on 2026-09-29)'],
            notSent: ['a_bogus, verifyFp, fp (the page SDK\'s parameters: that is the experiment)', 'X-CSRFToken (plan-budget\'s request does not carry it either)', 'qc-sid'],
        },
        guards: ['--go', 'the baseline file and the report destination', 'the report destination is free: no report file and no lock file beside it', 'not under the test runner unless the platform is injected', 'a session file with the account and the front-end version',
            'identity MATCH (shop id and aavid)', `plan name starts with ${NAME_PREFIX}`, 'plan switch reads off', 'plan reads the --from budget', 'daily budget, not deleted, not locked', 'the request equals plan-budget\'s'],
        pageRulesAdvice: { control: rules(0), nobid: rules(7), note: 'advice from the page\'s own validator, not a gate: the platform decides and answers in its own words' },
        notChecked: ['the baseline file, and the report destination with the lock beside it when --out is given, are checked; the session file and everything on the platform are not'],
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// One run per report destination: the lock

const NOT_YET = 'not handed over yet';
const LOCK_MAX_BYTES = 4096;
const ISO_TIME = '\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z';
const ISO_TIME_FORM = new RegExp(`^${ISO_TIME}$`);
const WRITE_STATE_FORM = new RegExp(`^(?:${NOT_YET}|handed over at ${ISO_TIME})$`);

/** The lock that stands beside a report: `<report>.lock`. */
export const lockPathOf = (reportPath) => `${reportPath}.lock`;

/**
 * What a lock says, for the sentence that refuses a run — only what has a fixed form (a time, a process number, a plan id, the state of the write); null for the rest or when the file cannot be read
 * (it is not a regular file, it is more than 4 KiB, it is not JSON). No other text of the file is ever repeated.
 */
export function describeLock(file) {
    const none = { startedAt: null, pid: null, plan: null, write: null };
    let info;
    try {
        const st = fs.lstatSync(file);
        if (!st.isFile() || st.size > LOCK_MAX_BYTES) return none;
        info = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { return none; }
    if (!isObject(info)) return none;
    return {
        startedAt: typeof info.startedAt === 'string' && ISO_TIME_FORM.test(info.startedAt) ? info.startedAt : null,
        pid: Number.isSafeInteger(info.pid) && info.pid > 0 ? info.pid : null,
        plan: typeof info.plan === 'string' && PLAN_ID.test(info.plan) ? info.plan : null,
        write: typeof info.write === 'string' && WRITE_STATE_FORM.test(info.write) ? info.write : null,
    };
}

/** The refusal of a run whose report destination is already reserved (exit 2): what the lock says, and what to do. */
function lockedError(file, planId) {
    const left = describeLock(file);
    const when = left.startedAt === null ? '' : ` at ${left.startedAt}`;
    const who = left.pid === null ? '' : ` (pid ${left.pid})`;
    const state = left.write === null ? 'what it says could not be read' : left.write === NOT_YET ? 'its lock says the write had not been handed over yet' : `its lock says the write was ${left.write}`;
    return new DyError('PROBE_LOCKED',
        `${file} exists: a run with this --out was started${when}${who} and has not finished — it may still be running, or it was killed; ${state}. If a write was handed to the platform it may have been applied: `
        + `read the plan over the page first (node bin/dy.mjs qianchuan campaign-detail --id ${left.plan ?? planId}), then delete the lock file by hand (nothing was asked of the platform by this refusal).`,
        { exitCode: EXIT.USAGE });
}

/** Refuses (exit 2) when a lock stands beside the report: a dry run asks no more than that, and reserves nothing. */
export function assertNoLock(reportPath, planId) {
    if (fs.lstatSync(lockPathOf(reportPath), { throwIfNoEntry: false }) !== undefined) throw lockedError(lockPathOf(reportPath), planId);
}

/**
 * Reserves the report destination for ONE run: `<report>.lock` is made exclusively (0600, never through a link) before the first request — a run with the same --out that finds it is refused, so two
 * runs started together send ONE write, and a probe that was killed leaves the lock to say so. It holds the file open; `markWrite()` rewrites it as "handed over at <time>" just before the write
 * is sent (and throws when it cannot: then the write is not sent); `release()` removes it — only the file it made — once the report is published.
 * @returns {{ path: string, markWrite: () => void, release: () => boolean }}
 */
export function reserveReport(reportPath, { planId, now = Date.now } = {}) {
    const file = lockPathOf(reportPath);
    const startedAt = new Date(now()).toISOString(); // (a clock that is no clock fails here, before anything is made)
    let fd;
    try {
        fd = fs.openSync(file, 'wx', 0o600);
    } catch (error) {
        if (error?.code === 'EEXIST') throw lockedError(file, planId);
        throw new DyError('PROBE_LOCK', `the report destination could not be reserved (${file}: ${error?.code ?? 'error'}); nothing was asked of the platform`, { exitCode: EXIT.USAGE });
    }
    const put = (write) => {
        const bytes = Buffer.from(`${JSON.stringify({ tool: COMMAND, pid: process.pid, plan: planId, startedAt, write })}\n`, 'utf8');
        fs.ftruncateSync(fd, 0);
        for (let done = 0; done < bytes.length;) done += fs.writeSync(fd, bytes, done, bytes.length - done, done);
    };
    try {
        fs.fchmodSync(fd, 0o600);
        put(NOT_YET);
    } catch (error) {
        try { fs.closeSync(fd); } catch { /* closed */ }
        try { fs.unlinkSync(file); } catch { /* not made */ }
        throw new DyError('PROBE_LOCK', `the report destination could not be reserved (${file}: ${error?.code ?? 'error'}); nothing was asked of the platform`, { exitCode: EXIT.USAGE });
    }
    const mine = fs.fstatSync(fd);
    let released = false;
    return {
        path: file,
        markWrite() {
            if (released) throw new DyError('PROBE_LOCK', 'the lock was released: it cannot say that the write is about to go', { exitCode: EXIT.USAGE });
            put(`handed over at ${new Date(now()).toISOString()}`);
        },
        release() {
            if (released) return false;
            released = true;
            try { fs.closeSync(fd); } catch { /* closed */ }
            try {
                const there = fs.lstatSync(file, { throwIfNoEntry: false });
                if (there === undefined || there.ino !== mine.ino || there.dev !== mine.dev) return false; // gone, or another run's lock now: not mine to remove
                fs.unlinkSync(file);
                return true;
            } catch { return false; }
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

/** The real place of a path that may not exist yet (the real path of the nearest directory that does, plus the rest): what two spellings of one place have in common. */
function placeOf(file) {
    const rest = [];
    for (let at = path.resolve(file); ;) {
        try { return path.join(fs.realpathSync.native(at), ...rest); } catch { /* not there yet */ }
        const up = path.dirname(at);
        if (up === at) return path.resolve(file);
        rest.unshift(path.basename(at));
        at = up;
    }
}

/** Whether `file` is inside the directory of the real session file (~/.douyin-engineering) — of the HOME of this process or of the user as the system records it. */
function insideRealSessionDir(file) {
    const homes = new Set([os.homedir()]);
    try { homes.add(os.userInfo().homedir); } catch { /* no entry for the user */ }
    const place = placeOf(file);
    return [...homes].filter(Boolean).some((home) => {
        const dir = placeOf(path.join(home, '.douyin-engineering'));
        return place === dir || place.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
    });
}

const INTERRUPT_TEXT = {
    before: (id) => `[INTERRUPTED] http-write-probe: stopped before the write request of plan ${id} was handed to the network; nothing was changed. The lock file beside the report was removed.\n`,
    inFlight: (id, lock) => `[INTERRUPTED] http-write-probe: the write request of plan ${id} (daily budget) was IN FLIGHT and may or may not have been applied by the platform. This tool made no retry and writes no report now. `
        + `Do NOT run it again: read the plan over the page first (node bin/dy.mjs qianchuan campaign-detail --id ${id}), again after a few seconds, and restore the budget over the page if it changed. `
        + `The lock file ${lock} stays: a run with the same --out is refused until you delete it.\n`,
    after: (id, lock) => `[INTERRUPTED] http-write-probe: the write request of plan ${id} had already been sent and answered; the report was not written. Read the plan over the page (node bin/dy.mjs qianchuan campaign-detail --id ${id}) and restore the budget over the page if it changed. `
        + `The lock file ${lock} stays: a run with the same --out is refused until you delete it.\n`,
};

/** The summary the terminal gets: a few lines, no value. */
export function summaryLines(report) {
    const w = report.write;
    const lines = [`http-write-probe: ${report.verdict}${report.stop ? ` (stop: ${report.stop})` : ''}`, `  ${report.verdictExplanation}`];
    if (w) {
        const csrf = w.csrfHandshake?.performed ? `; anti-forgery step HTTP ${w.csrfHandshake.status}${w.csrfHandshake.tokenIssued ? ', token issued' : ', no token'}` : '';
        lines.push(`  the write: ${w.handedToNetwork ? 'handed to the network' : 'NOT sent'}${w.http ? `; HTTP ${w.http.status}, ${w.http.contentType ?? 'no content type'}, ${w.http.bodyBytes} bytes` : ''}${csrf}`);
        if (w.envelope) lines.push(`  the platform's envelope: ${w.envelope.codeField ?? 'no code'} ${w.envelope.code ?? ''}${w.envelope.message ? ` — ${w.envelope.message}` : ''}`);
    }
    if (report.readAfter?.performed) lines.push(`  the read after (${report.readAfter.source}): ${report.readAfter.effect}${report.readAfter.error ? ` (${report.readAfter.error})` : ''}`);
    for (const r of report.refusals ?? []) lines.push(`  guard refused: ${r.name} — ${r.detail}`);
    if (report.error && !(report.refusals ?? []).length) lines.push(`  stopped at ${report.error.stage}: ${report.error.code} — ${report.error.message}`);
    lines.push(report.restore?.needed && report.restore.needed !== 'no' ? `  restore: ${report.restore.needed} — ${report.restore.why}` : '  restore: not needed');
    lines.push(`  business write requests handed to the network: ${report.businessWritesHandedOver}; platform requests: ${report.platformRequests.length}`);
    lines.push(report.reportFile ? `  report: ${report.reportFile}` : `  ${report.reportNote ?? 'report: NOT WRITTEN'}`);
    return lines;
}

async function runProbe(args, deps, io) {
    const env = deps.env ?? process.env;
    const now = deps.now ?? Date.now;
    const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
    const injected = typeof deps.fetch === 'function' || typeof deps.makeTransport === 'function';
    // Under the test runner the real platform and the real session are not reachable: a stand-in platform (and, for a real HttpTransport, a scratch session file) must be handed over.
    if (process.env.NODE_TEST_CONTEXT !== undefined) {
        if (!injected) return io.usage('--go under the test runner needs an injected fetch or makeTransport: the real platform is not reached from a test');
        if (typeof deps.makeTransport !== 'function' && (typeof deps.env?.DY_SESSION_FILE !== 'string' || deps.env.DY_SESSION_FILE === '')) {
            return io.usage('--go under the test runner needs deps.env.DY_SESSION_FILE: the real session file is not read from a test');
        }
        if (typeof deps.env?.DY_SESSION_FILE === 'string' && deps.env.DY_SESSION_FILE !== '' && insideRealSessionDir(deps.env.DY_SESSION_FILE)) {
            return io.usage('--go under the test runner: the session file is inside the real session directory (~/.douyin-engineering): the real session is not read from a test');
        }
    }
    const baseline = readBaseline(args.identityFrom, { repoRoot: deps.repoRoot });
    if (!baseline.ok) return io.usage(baseline.reason);
    let destination;
    try { destination = checkDestination(args.out, { option: '--out', ...(deps.toolRoot ? { toolRoot: deps.toolRoot } : {}) }); } catch (error) { return io.usage(String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, '')); }

    // the values that must never be printed: the baseline's ids now, the session's cookie values and the anti-forgery token once they exist
    const scrub = makeScrubber([baseline.shopId, baseline.aavid]);
    const words = wordsOf(scrub, args.planId);
    const log = [];
    const report = {
        tool: COMMAND, schema: 1, startedAt: new Date(now()).toISOString(), finishedAt: null, mode: 'GO', question: QUESTION,
        plan: { id: args.planId, fromYuan: args.from.text, toYuan: args.to.text }, options: { settleMs: args.settleMs, detailOnly: args.detailOnly },
        guards: [], refusals: [], notes: [], preRead: [], identity: null, request: null,
        write: null, readAfter: null, verdict: null, verdictExplanation: null, effect: 'not-read', stop: null, error: null,
        session: null, transportNotes: [], answers: [], restore: null, businessWritesHandedOver: 0, platformRequests: log, proves: [], doesNotProve: DOES_NOT_PROVE, exitCode: null,
    };
    const guard = (name, ok, detail) => { report.guards.push({ name, ok: ok === true, detail }); return ok === true; };
    const refuseUnless = (ok, name, okDetail, failDetail) => {
        if (!guard(name, ok, ok === true ? okDetail : failDetail)) throw new DyError('PROBE_GUARD', failDetail, { exitCode: EXIT.USAGE });
    };
    guard('go', true, '--go was given');
    guard('arguments', true, 'plan id, amounts, baseline file and report destination are usable');
    guard('test-runner', true, process.env.NODE_TEST_CONTEXT === undefined ? 'not under the test runner' : 'under the test runner with an injected platform');
    const ctx = {
        env, command: COMMAND, now, fetch: recordingFetch(deps.fetch ?? globalThis.fetch, log, scrub.add),
        note: (text) => { const said = scrub(String(text)); report.notes.push(said); io.err(`${said}\n`); },
        ...(typeof deps.makeTransport === 'function' ? { makeTransport: deps.makeTransport } : {}),
    };

    // the report destination is reserved for THIS run before anything is asked of the platform (a run with the same --out finds the lock and is refused: ONE write per destination)
    let reservation;
    try { reservation = (deps.reserve ?? reserveReport)(destination.path, { planId: args.planId, now }); } catch (error) { return io.usage(String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, '')); }

    // an interrupt says what was in flight (the write base does the same for a command): nothing else would. Before the write was handed over nothing was changed, so the lock goes with the process.
    let phase = 'before';
    const signals = deps.signals ?? process;
    const onSignal = () => {
        if (phase === 'before') reservation.release();
        io.err(INTERRUPT_TEXT[phase](args.planId, reservation.path));
        (deps.exit ?? process.exit)(130);
    };
    for (const s of INTERRUPTS) signals.on(s, onSignal);

    let transport = null;
    let sender = null;
    let stage = 'session+identity';
    let errorExit = null;
    try {
        // ---- the session (the file only) and who it is: one HTTP identity read, MATCH for the shop and the aavid of the baseline file, or nothing else is sent
        transport = await makeTransport(SITES.qianchuan, { transport: 'http', 'expect-shop-id': baseline.shopId, 'expect-aavid': baseline.aavid }, ctx);
        refuseUnless(transport.kind === 'http', 'transport-is-http', 'the transport is the HTTP transport', 'the transport is not the HTTP transport: this probe never uses the page');
        for (const cookie of transport.entry?.cookies ?? []) scrub.add(cookie.value);
        stage = 'identity';
        const check = transport.identityCheck;
        const askedAavid = check?.askedAavid;
        report.identity = { verdict: check?.verdict ?? null, checked: check?.checked ?? [], via: check?.via ?? null, endpoint: check?.endpoint ?? null };
        refuseUnless(check?.verdict === 'MATCH' && !check.caveat && check.checked?.includes('shopId') && check.checked?.includes('advertiserId'), 'identity-match',
            'the platform\'s answer matched the shop id AND the aavid of the baseline file (values not shown)', 'the identity precheck did not say MATCH for both the shop id and the aavid');
        sender = makeSender(transport);
        const account = await qianchuanContext(transport, {});
        refuseUnless(Boolean(account.aavid) && account.aavid === askedAavid && Boolean(account.gfversion), 'account-and-version',
            'the session carries the account the identity check asked about and the front-end version (gfversion)',
            'the session carries no gfversion (the page\'s request always has one: export the session again from an open 千川 page), or an account other than the one the identity check asked about');

        // ---- the plan, read over HTTP, and the guards that concern it (all evaluated: a failing one does not hide another)
        stage = 'plan-read';
        const today = beijingDate(0, now());
        let pre = { source: null, state: null, where: null, today };
        let why = null;
        try {
            pre = await readPlan(sender, account, args.planId, today, report.preRead, { listFallback: !args.detailOnly });
            if (pre.state === null) why = 'the plan was not found over HTTP (the detail answered with no body, and no view of the plan table lists it)';
        } catch (error) {
            if (stopOf(error) !== null) throw error;
            why = words(String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, ''));
        }
        stage = 'guards';
        for (const g of evaluateGuards(pre.state, { planId: args.planId, fromUnits: args.from.units, why })) guard(g.name, g.ok, g.detail);
        if (pre.state !== null) {
            report.plan = {
                ...report.plan, source: pre.source, ...(pre.where ? { listView: pre.where.view, listBid: pre.where.bid, listPage: pre.where.page } : {}),
                nameStartsWithPrefix: typeof pre.state.name === 'string' && pre.state.name.startsWith(NAME_PREFIX), switch: pre.state.switch, kind: pre.state.kind,
                smartBidType: pre.state.smartBidType, budgetMode: pre.state.budgetMode, budgetModeView: pre.state.budgetModeView, deleted: pre.state.deleted,
                budgetEditable: pre.state.budgetEditable, pageRules: pageRulesFor(pre.state, args.to.units),
            };
        }
        const failed = report.guards.filter((g) => !g.ok);
        if (failed.length > 0) throw new DyError('PROBE_GUARD', `${failed.length} guard(s) refused: ${failed.map((g) => g.name).join(', ')}`, { exitCode: EXIT.USAGE });

        // ---- THE REQUEST, built by the functions plan-budget uses, and checked against what plan-budget sends
        stage = 'request';
        const request = buildPlanWrite(planWriteParts(account, BUDGET_PATH, budgetBody([{ id: args.planId, units: args.to.units }])), { now: now() });
        const problems = checkWriteRequest(request, { planId: args.planId, toUnits: args.to.units, askedAavid });
        report.request = {
            endpoint: `POST ${BUDGET_PATH}`, queryKeys: [...new URL(request.url).searchParams.keys()], body: JSON.parse(request.body), headersSetByTheRequest: request.headers.map(([k]) => k),
            signing: {
                qcHeaders: true, pageSignature: false, csrfHeader: false,
                note: 'qc-date / qc-key / qc-auth are computed as the page computes them; a_bogus, verifyFp and fp are what a page would add and are NOT sent; X-CSRFToken is not sent (plan-budget does not send it); the transport adds the anti-forgery token of the security SDK protocol',
            },
        };
        refuseUnless(problems === null, 'request-equals-plan-budget', 'path, query, body, signature, headers and the one plan are what plan-budget would send',
            `the request is not the one plan-budget would send: ${(problems ?? []).join('; ')}`);

        // ---- THE WRITE: once. The lock beside the report says so first: when it cannot, the write is not sent.
        stage = 'write';
        try {
            reservation.markWrite();
        } catch {
            throw new DyError('PROBE_LOCK', 'the lock beside the report could not say that the write is about to go: the write was not sent', { exitCode: EXIT.USAGE });
        }
        phase = 'inFlight';
        let result = null;
        let thrown = null;
        try {
            result = await sender.request(request, { timeoutMs: REQUEST_TIMEOUT_MS, purpose: WRITE_PURPOSE });
        } catch (error) {
            thrown = error;
        }
        phase = 'after';
        const handedToFetch = log.some((e) => e.method === 'POST' && e.path === BUDGET_PATH);
        for (const token of transport.csrf?.values?.() ?? []) scrub.add(token);
        const judged = judgeWrite({ result, thrown, handedToFetch }, { planId: args.planId, requestUrl: request.url, words });
        const handshake = log.find((e) => e.method === 'HEAD' && e.path === TOKEN_PATH);
        const post = log.find((e) => e.method === 'POST' && e.path === BUDGET_PATH);
        const left = judged.kind !== 'NOT_SENT';
        report.write = {
            handedToNetwork: left, classification: judged.kind, refusal: judged.refusal ?? null, detail: judged.detail, stage: judged.stage ?? null,
            http: judged.http, envelope: judged.envelope, answerShape: judged.shape,
            csrfHandshake: handshake ? { performed: true, status: handshake.status, tokenIssued: handshake.tokenHeader === true && handshake.status >= 200 && handshake.status < 300 } : { performed: false },
            headerNamesSent: post?.headerNames ?? [],
        };
        report.businessWritesHandedOver = left ? 1 : 0;
        if (judged.stop) { report.stop = judged.stop; sender.halt(`a ${judged.stop} was met`); }

        // ---- ONE read after, unless the platform stopped us or nothing left
        const after = { performed: false };
        if (judged.stop === null && judged.kind !== 'NOT_SENT') {
            stage = 'read-after';
            if (args.settleMs > 0) await sleep(args.settleMs);
            Object.assign(after, { performed: true, source: pre.source });
            try {
                const state = await rereadPlan(sender, account, args.planId, pre);
                after.units = budgetUnits(state, 'the plan after the write');
                after.budgetYuan = unitsToYuan(after.units);
            } catch (error) {
                after.error = words(String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, ''));
                if (stopOf(error) !== null) { report.stop = stopOf(error); sender.halt(`a ${report.stop} was met`); }
            }
        }
        after.effect = effectOf(after, { fromUnits: args.from.units, toUnits: args.to.units });
        report.readAfter = after.performed ? { performed: true, source: after.source, effect: after.effect, budgetYuan: after.budgetYuan ?? null, ...(after.error ? { error: after.error } : {}) } : { performed: false };
        report.effect = after.effect;
        const decided = decideVerdict(judged, after.effect);
        report.verdict = decided.verdict;
        report.verdictExplanation = decided.explanation;
        report.restore = judged.kind === 'NOT_SENT' ? { needed: 'no', why: 'the write never left', command: null }
            : restoreAdvice({ planId: args.planId, fromText: args.from.text, toText: args.to.text, effect: after.effect, source: after.source ?? 'none' });
    } catch (error) {
        const sent = log.some((e) => e.method === 'POST' && e.path === BUDGET_PATH);
        if (stopOf(error) !== null) report.stop = stopOf(error);
        sender?.halt('an error ended the run');
        errorExit = error instanceof DyError ? error.exitCode : EXIT.FAILURE;
        report.error = { stage, code: error instanceof DyError ? error.code : 'ERROR', message: words(String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, '')) };
        if (report.verdict === null) {
            report.businessWritesHandedOver = sent ? 1 : 0;
            report.verdict = sent ? 'OUTCOME_UNKNOWN' : 'NOT_SENT';
            report.verdictExplanation = sent
                ? `the write was handed to the network and then the probe failed (${report.error.code}): read the plan over the page before anything else`
                : `nothing was sent for the write: ${report.error.message}`;
            report.restore = sent ? { needed: 'unknown', why: 'the write may have left: read the plan over the page', command: null } : { needed: 'no', why: 'the write never left', command: null };
            if (!sent) report.refusals = report.guards.filter((g) => !g.ok);
        }
    } finally {
        for (const s of INTERRUPTS) signals.off(s, onSignal);
        const described = typeof transport?.describe === 'function' ? transport.describe() : null;
        if (described?.session) {
            const { source, origin, exportedAt, ageMinutes, cookies, expired } = described.session;
            report.session = { source, origin, exportedAt, ageMinutes, cookies, expired };
        }
        report.transportNotes = [...(described?.notes ?? [])];
        // what each request of the sender was answered with — the bodies that came back empty are the evidence of a signature being enforced
        report.answers = (sender?.raw ?? []).map((a) => ({ request: a.key, status: a.status, bodyBytes: a.bytes, redirect: a.redirect, incomplete: a.incomplete }));
        transport?.close?.();
    }

    report.finishedAt = new Date(now()).toISOString();
    report.exitCode = exitCodeFor({ verdict: report.verdict, stop: report.stop, errorExit });
    report.proves = provenBy(report.verdict, report.effect, {
        refusal: report.write?.refusal ?? null, tokenIssued: report.write?.csrfHandshake?.performed ? report.write.csrfHandshake.tokenIssued : null,
    });
    // A probe that met the platform leaves its report; one that never asked it anything has nothing to report.
    const tree = scrub.deep(report);
    const view = { ...tree, reportFile: null, reportNote: null }; // what the terminal is told: the report file does not name itself
    if (log.length > 0 || (transport?.requests ?? 0) > 0) {
        try {
            view.reportFile = writePrivateFile(destination.path, Buffer.from(`${JSON.stringify(tree, null, 1)}\n`, 'utf8')).path;
        } catch (error) {
            io.err(`the report could not be written (${scrub(String(error?.message ?? error?.code ?? 'error'))}); it follows on stdout\n`);
            io.out(`${JSON.stringify(tree, null, 1)}\n`);
        }
    } else {
        view.reportNote = 'report: none (nothing was asked of the platform)';
    }
    // The lock goes once the report is published (or when there is nothing to report). When the report file could not be written, the lock STAYS: it is the only trace of the run on disk.
    if (view.reportFile !== null || view.reportNote !== null) {
        reservation.release();
    } else {
        io.err(`the lock ${reservation.path} was left in place: no report file says what this run did, and a run with the same --out stays refused until you delete it by hand (read the plan over the page first)\n`);
    }
    for (const line of summaryLines(view)) io.out(`${line}\n`);
    return report.exitCode;
}

/**
 * @param {string[]} argv  the arguments after the script name
 * @param {{ stdout?: {write: Function}, stderr?: {write: Function}, env?: object, fetch?: Function, makeTransport?: Function, now?: Function, sleep?: Function,
 *           signals?: {on: Function, off: Function}, exit?: Function, reserve?: Function, repoRoot?: string, toolRoot?: string }} [deps]  stand-ins (tests); the command line passes none
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, deps = {}) {
    const stdout = deps.stdout ?? process.stdout;
    const stderr = deps.stderr ?? process.stderr;
    if (deps.stdout === undefined) process.stdout.on('error', () => {});
    if (deps.stderr === undefined) process.stderr.on('error', () => {});
    const say = (stream) => (text) => { try { stream.write(text); } catch { /* a stream that is closed */ } };
    const io = {
        out: say(stdout), err: say(stderr),
        usage(message) { this.err(`http-write-probe: refused: ${message}\n`); return EXIT.USAGE; },
    };
    const args = parseArguments(argv);
    if (args.help) { io.out(HELP); return EXIT.OK; }
    if (args.error !== undefined) {
        io.err(`http-write-probe: ${args.error}\n`);
        io.err('usage: node tools/http-write-probe.mjs --plan-id <id> --from <yuan> --to <yuan> --identity-from <file> [--out <file> --go]\n');
        return EXIT.USAGE;
    }
    if (!args.go) {
        // a dry run reads nothing but the baseline file (to say whether it would do), and writes nothing
        const baseline = readBaseline(args.identityFrom, { repoRoot: deps.repoRoot });
        if (!baseline.ok) return io.usage(baseline.reason);
        if (args.out !== null) {
            try {
                assertNoLock(checkDestination(args.out, { option: '--out', ...(deps.toolRoot ? { toolRoot: deps.toolRoot } : {}) }).path, args.planId);
            } catch (error) { return io.usage(String(error?.message ?? error).replace(/^\[[A-Z_]+\] /, '')); }
        }
        io.out(`${JSON.stringify(describeDryRun(args), null, 1)}\n`);
        return EXIT.OK;
    }
    try {
        return await runProbe(args, deps, io);
    } catch (error) {
        // a bug, or a clock that is not a clock: whatever was sent was recorded by the platform, not by this run — say so, plainly
        io.err(`http-write-probe: unexpected failure (${String(error?.name ?? 'Error')}). If no verdict was printed above, a write request may or may not have been sent: read the plan over the page `
            + `(node bin/dy.mjs qianchuan campaign-detail --id ${args.planId}) before anything else, and do not run this tool again until you have.\n`);
        return EXIT.FAILURE;
    }
}

// (the real path of the script that was started: a link to it still counts as the script being started)
const entry = (() => { try { return fs.realpathSync(process.argv[1]); } catch { return ''; } })();
if (entry !== '' && import.meta.url === pathToFileURL(entry).href) process.exitCode = await main(process.argv.slice(2));
