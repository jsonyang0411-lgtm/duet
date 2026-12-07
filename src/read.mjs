// Shared pieces of the named read commands: one checked JSON read, paged listing, dates, output shape.

import { positiveInt } from './args.mjs';
import { DyError, authRequired, riskStop, usageError } from './errors.mjs';
import { readEnvelope } from './envelope.mjs';
import { LIST_OUTPUT, LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from './list-output.mjs';
import { MAX_CONCURRENCY, readNumberedPages, reportedTotal } from './paging.mjs';
import { currentReadRetries, retryRead } from './read-retry.mjs';
import { redirectedTo, riskSignal } from './risk.mjs';
import { isLoginUrl, pathOnly } from './sites.mjs';

/** Where to log in again: the login lives in Chrome-Debug; an HTTP run must also be given a fresh session. */
export function reloginHint(t, site) {
    return t?.kind === 'http'
        ? `Log in to ${site.label} in Chrome-Debug, export a fresh session (node bin/dy.mjs session export --site ${site.id}), then re-run.`
        : `Log in to ${site.label} in Chrome-Debug, then re-run.`;
}

/** What an answer whose body could not be read looked like, for a message: the reason, the code, how much arrived. */
export function describeIncomplete(inc) {
    if (inc.reason === 'too-large') return `larger than ${inc.limit} bytes`;
    return `${inc.reason}${inc.errorText ? ` (${inc.errorText})` : ''}, ${inc.bytesRead} bytes read`;
}

const TOKEN_STEP = 'anti-forgery token step; the request itself was not sent';

/**
 * How a request that stopped at the anti-forgery token step ended, judged once for every caller (readJson turns it into
 * an error, `api` into a result). `h` is the token request's own result (r.handshake); `tokenUrl` the URL it asked.
 * kind: not-sent | no-answer | wall | login | redirect | status.
 */
export function tokenStopKind(h, tokenUrl) {
    if (!h.sent) return { kind: 'not-sent', error: h.error };
    if (h.networkError || h.timedOut || h.aborted) return { kind: 'no-answer' };
    const wall = riskSignal({ status: h.status, headerNames: h.headerNames, redirectTo: h.redirect?.to ?? null });
    if (wall) return { kind: 'wall', wall };
    if (h.responseURL && pathOnly(h.responseURL) !== pathOnly(tokenUrl) && isLoginUrl(h.responseURL)) {
        return { kind: 'login', at: pathOnly(h.responseURL) };
    }
    if (h.redirect) return { kind: 'redirect', location: h.redirect.location };
    return { kind: 'status', status: h.status };
}

/** The error for a request the token step stopped. Every message says the request itself was not sent. */
function tokenStopError(t, site, what, r, request) {
    const h = r.handshake;
    const stop = tokenStopKind(h, new URL('/getSecsdkCsrfToken', request.url).href);
    const label = `${what} (${TOKEN_STEP})`;
    switch (stop.kind) {
        case 'not-sent':
            return new DyError('NOT_SENT', `${what}: the anti-forgery token request could not be sent (${stop.error}); the request itself was not sent either`);
        case 'no-answer': {
            const f = h.networkFailure;
            const why = h.timedOut ? 'timed out' : h.aborted ? 'aborted' : 'network error';
            return new DyError('NO_ANSWER', `${label}: no answer (${why}${f ? `; ${[f.errorText, f.corsError].filter(Boolean).join('; ')}` : ''})`);
        }
        case 'wall':
            return riskStop(`${label}: ${stop.wall.kind} — ${stop.wall.evidence}`);
        case 'login':
            return authRequired('SESSION_EXPIRED', `${label}: the answer came from a login page (${stop.at})`, reloginHint(t, site));
        case 'redirect':
            return new DyError('UNEXPECTED_REDIRECT', `${label}: HTTP ${h.status} redirecting to ${stop.location ?? '(no usable location)'}; redirects are not followed`);
        default:
            return new DyError('NOT_SENT', `${what}: the anti-forgery token step ended with HTTP ${stop.status}; the request itself was not sent`);
    }
}

/**
 * Send one read and return the answer's JSON, or throw a typed error:
 * NOT_SENT / NO_ANSWER (1); RISK_CONTROL (76) on a verification or rate-limit wall — the caller stops;
 * ANSWER_INCOMPLETE (1) when the platform answered but the body could not be read: the request reached the platform;
 * SESSION_EXPIRED (77) on a login redirect or the platform's own words (a bare HTTP 401/403 is not that: it is
 * HTTP_STATUS, the status and the platform's word reported as they are); UNEXPECTED_REDIRECT (1);
 * SCHEMA_MISMATCH (1) when the answer is not JSON (百应 answers an unsigned request with an empty body),
 * PLATFORM_ERROR (1) with the platform's own code and message when the business code is not 0.
 * HTTP 200, an empty body and missing fields are never success.
 * `nested` and `okCodes` change how ONE endpoint's envelope is read (see readEnvelope): a gateway that keeps its code inside
 * `data`, or that answers success with a code other than 0. Both default to nothing. `returnCodes` lists business codes whose
 * answer is handed back AS IT IS instead of thrown (the caller reads the code and decides): for an endpoint whose page reads the
 * data whatever the code says (千川 roi2-goal/batch-get-suggestion answers 3001 together with its outputs). Default: none.
 *
 * A request that stopped at the anti-forgery token step (r.stage 'csrf-handshake') was NOT sent: the token request's own
 * result (r.handshake) is judged by tokenStopKind, and its status is never taken for the request's.
 */
export function readJson(t, site, request, opts = {}) {
    // inside a read-retry scope (src/read-retry.mjs: a bulk run of creates asks for one) a read that fails with the platform's own stumble is asked again; anywhere else this is exactly one read
    const policy = currentReadRetries();
    return policy === null ? readJsonOnce(t, site, request, opts) : retryRead(() => readJsonOnce(t, site, request, opts), policy, opts.what);
}

async function readJsonOnce(t, site, request, { what, timeoutMs = 30000, nested = null, okCodes = [], returnCodes = [] } = {}) {
    const r = await t.request(request, { timeoutMs });
    if (r.stage === 'csrf-handshake' && r.handshake) throw tokenStopError(t, site, what, r, request);
    if (!r.sent) throw new DyError('NOT_SENT', `${what}: the request could not be sent (${r.error})`);
    if (r.networkError || r.timedOut || r.aborted) {
        const f = r.networkFailure;
        const why = r.timedOut ? 'timed out' : r.aborted ? 'aborted' : 'network error';
        throw new DyError('NO_ANSWER', `${what}: no answer (${why}${f ? `; ${[f.errorText, f.corsError].filter(Boolean).join('; ')}` : ''})`);
    }
    const env = r.incomplete ? null : readEnvelope(r.text, { httpStatus: r.status, siteId: site.id, nested, okCodes });
    // A wall is read from the status, the headers and the redirect, so it is still a wall when the body was cut.
    const wall = riskSignal({ status: r.status, headerNames: r.headerNames, redirectTo: redirectedTo(r, request.url), env });
    if (wall) throw riskStop(`${what}: ${wall.kind} — ${wall.evidence}`);
    if (r.incomplete) {
        throw new DyError('ANSWER_INCOMPLETE',
            `${what}: the platform answered HTTP ${r.status} but the answer could not be read completely (${describeIncomplete(r.incomplete)}); the request reached the platform`,
            { hint: `Nothing was concluded from this answer${currentReadRetries() === null ? ' and nothing was retried' : ' (inside a read-retry scope it was asked again as often as the scope allows, and the last answer is this one)'}. If the request could have changed anything, read the object back before sending it again.` });
    }
    if (r.responseURL && pathOnly(r.responseURL) !== pathOnly(request.url) && isLoginUrl(r.responseURL)) {
        throw authRequired('SESSION_EXPIRED', `${what}: the answer came from a login page (${pathOnly(r.responseURL)})`, reloginHint(t, site));
    }
    if (r.redirect) {
        throw new DyError('UNEXPECTED_REDIRECT',
            `${what}: HTTP ${r.status} redirecting to ${r.redirect.location ?? '(no usable location)'}; redirects are not followed`);
    }
    if (env.login) {
        throw authRequired('SESSION_EXPIRED', `${what}: the platform said: ${env.message || `code ${env.code}`}`, reloginHint(t, site));
    }
    if (!env.parsed && r.status >= 400) {
        // An error status with a body that is not JSON: the status is the fact, and a short plain-text body is the
        // platform's own word for it. HTML and long bodies are not quoted.
        const text = typeof r.text === 'string' ? r.text.trim() : '';
        const said = text && text.length <= 120 && !/[<>]/.test(text) ? ` — "${text}"` : '';
        throw new DyError('HTTP_STATUS', `${what}: HTTP ${r.status}${said}; the body is not JSON (${(r.text ?? '').length} bytes)`,
            t?.kind === 'http'
                ? { httpStatus: r.status, hint: 'A refusal like this can mean the session was not accepted. Export a fresh session, or run the same command with --transport page to compare.' }
                : { httpStatus: r.status });
    }
    if (!env.parsed) {
        const n = typeof r.text === 'string' ? r.text.length : 0;
        const empty = site.id === 'buyin'
            ? '; an empty 200 is how 百应 answers a request without the page signature'
            : '; an empty body is not an answer';
        // (`emptyBody`: what a read-retry scope may repeat — an empty body of a 千川 / 抖店 / 罗盘 answer; the empty 200 of 百应 is its way of saying the page signature is missing, which no repeat cures)
        const emptyBody = n === 0 && site.id !== 'buyin';
        throw new DyError('SCHEMA_MISMATCH', `${what}: the answer is not JSON (HTTP ${r.status}, ${n} bytes)${n === 0 ? empty : ''}`,
            t?.kind === 'http'
                ? { emptyBody, hint: 'Over HTTP no page signature is sent. Run the same command with --transport page: if that answers, this endpoint needs the page, or the session was not accepted.' }
                : { emptyBody });
    }
    if (r.status >= 400 && env.ok !== false) {
        // An error status whose JSON body has no failing business code to report (none at all, or a success code).
        throw new DyError('HTTP_STATUS', `${what}: HTTP ${r.status}${env.ok === true ? `, although the body says ${env.codeField} ${env.code}` : ' with no business code in the body'}`, { httpStatus: r.status });
    }
    if (env.ok !== true && r.status < 400 && env.json !== null && returnCodes.includes(env.code)) return env.json;
    if (env.ok !== true) {
        const hint = refusedDatesHint(site, env);
        throw new DyError('PLATFORM_ERROR',
            `${what}: ${env.codeField ?? 'code'} ${env.code ?? '(none)'}${env.message ? ` — ${env.message}` : ''}`,
            { platformCode: env.code, platformMessage: typeof env.message === 'string' ? env.message : '', ...(hint ? { hint } : {}) });
    }
    return env.json;
}

/**
 * 罗盘 answers st 100008 「日期校验失败」 to a window it has no data for. Seen live (2026-10-10 02:38, read only, page transport): in the early hours the platform's last day with data was the
 * day before yesterday, and 48 of the 107 罗盘 read commands, each asking for a window ending yesterday, got this answer; the same requests are answered in the daytime, and a command that
 * takes its window from its page's date picker (compass/picker-window.mjs) was answered the same night. The hint says so and where that last day can be read. It changes nothing about the
 * error (code, exit code, the platform's own words) and is given for this site and this code only: the same number from another site is that site's own code.
 */
const COMPASS_DATES_REFUSED = '100008';
function refusedDatesHint(site, env) {
    if (site?.id !== 'compass' || String(env.code) !== COMPASS_DATES_REFUSED) return '';
    return 'The platform refused the dates of this request. In the early hours it has no data for yesterday yet, and a window that ends after its last day with data is refused '
        + '(seen 2026-10-10): `dy compass date-windows --biz <the page\'s date picker>` shows that last day. Try again later in the day, or give an earlier day where the command takes one. '
        + 'Nothing was retried.';
}

// Answer contracts. Each list command checks its answer against the shape the endpoint has been seen to send,
// so that a changed answer is reported as SCHEMA_MISMATCH instead of being read as "the account has no data".

function kindOf(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    return typeof v === 'object' ? 'an object' : `a ${typeof v}`;
}

export function schemaMismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/** The object at `field` of `obj`; anything else (missing, null, a list) is SCHEMA_MISMATCH. */
export function objectField(obj, field, what) {
    const v = obj?.[field];
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw schemaMismatch(what, `"${field}" is ${kindOf(v)}, not an object`);
    return v;
}

/**
 * The rows at `field` of `obj`. Every listing seen so far answers an empty result with []; a missing field,
 * null, an object or anything else is SCHEMA_MISMATCH. With `id` (a field name, or names tried in order),
 * every row must be an object carrying a non-empty value there.
 */
export function rowsField(obj, field, what, { id = null } = {}) {
    const v = obj?.[field];
    if (!Array.isArray(v)) throw schemaMismatch(what, `"${field}" is ${kindOf(v)}, not a list`);
    if (id) {
        const names = Array.isArray(id) ? id : [id];
        const bad = v.findIndex((r) => !r || typeof r !== 'object' || !names.some((n) => r[n] !== undefined && r[n] !== null && r[n] !== ''));
        if (bad >= 0) throw schemaMismatch(what, `row ${bad} of "${field}" has no ${names.join(' or ')}`);
    }
    return v;
}

/**
 * The row total at `field` of `obj`, as a number. With `required`, anything but a non-negative integer (or a
 * string of digits) is SCHEMA_MISMATCH; without it, a missing field answers null and a malformed one still fails.
 */
export function totalField(obj, field, what, { required = true } = {}) {
    const v = obj?.[field];
    if (v === undefined && !required) return null;
    const n = reportedTotal(v);
    if (n === null) throw schemaMismatch(what, `"${field}" is ${kindOf(v)}${typeof v === 'number' || typeof v === 'string' ? ` (${JSON.stringify(v)})` : ''}, not a row count`);
    return n;
}

/** Paging options every list command takes, and the two that shape its rows on the way out (--fields, --format: list-output.mjs). */
export const LIST_OPTIONS = {
    'page-size': { type: 'string' },
    limit: { type: 'string' },
    'max-pages': { type: 'string' },
    raw: { type: 'boolean' },
    ...LIST_OUTPUT_OPTIONS,
};

export const LIST_HELP = `  --page-size <n>      rows per request
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}`;

/**
 * `--concurrency <n>`, validated: a positive whole number of at most `max` (and never more than the reader's own MAX_CONCURRENCY). `fallback` is the
 * value when the option is not given. A command that reads its pages a few at a time offers the option; the shared LIST_OPTIONS does not.
 */
export function concurrencyOption(opts, { max, fallback = 1 }) {
    if (!Number.isInteger(max) || max < 1 || max > MAX_CONCURRENCY) throw new TypeError(`concurrencyOption: max must be a whole number from 1 to ${MAX_CONCURRENCY}`);
    const n = positiveInt(opts, 'concurrency', fallback);
    if (n > max) throw usageError(`--concurrency must be at most ${max}`);
    return n;
}

/**
 * The paging of a list command: { pageSize, limit, maxPages }. Commands spread it into readList. A command that reads its pages a few at a time passes
 * `concurrency: { max, fallback }` and gets `concurrency` as well (the option itself must be in its `options`); every other command gets exactly what it always got.
 * With `--format ndjson` it also carries (under a symbol key, so no JSON, no key listing and no deepEqual of the three numbers sees it) the stream that writes the rows as their pages are read
 * (list-output.mjs); readList takes it from there.
 */
export function listOptions(opts, { defaultPageSize, maxPageSize, concurrency = null }) {
    const pageSize = positiveInt(opts, 'page-size', defaultPageSize);
    if (pageSize > maxPageSize) throw usageError(`--page-size must be at most ${maxPageSize}`);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const maxPages = positiveInt(opts, 'max-pages', 50);
    const paging = { pageSize, limit, maxPages: limit ? Math.min(maxPages, Math.ceil(limit / pageSize)) : maxPages };
    const sized = concurrency ? { ...paging, concurrency: concurrencyOption(opts, concurrency) } : paging;
    if (opts[LIST_OUTPUT]) sized[LIST_OUTPUT] = opts[LIST_OUTPUT];
    return sized;
}

/**
 * The `onHalt` of a command that reads its pages a few at a time (readList): when a page of the read fails, the transport it reads on is told to send no more of the requests that wait
 * in its own queue (HttpTransport.halt; the page transport has no queue and no `halt`, so nothing happens there).
 */
export const haltOn = (t) => () => t.halt?.('a page of this read failed');

/**
 * Read a numbered listing through readNumberedPages and shape the command result.
 * `readPage(pageNumber, pageSize)` answers { list, total } with the platform's rows. `rowKey(row)` names a
 * row's id: the same id on two pages means the listing shifted while it was read (a row was probably skipped
 * too), so the result lists those ids and is not complete; more rows than the answer's own total is not complete either
 * (`totalExceeded`). `project` shapes each returned row (none: as sent).
 *
 * `concurrency` (default 1: one request after another) is the most page requests in flight at once. The read is the same read for any value: the rows, the total,
 * `complete`, `pages` and the reasons it is not complete come out as the one-after-another read gives them (paging.mjs readConcurrently has the rule), only
 * sooner — and a few more requests than that read would send may be asked for when it ends early. `readPage` is then called for several pages before the first of them has
 * answered, in page order but not in the order the answers come back: it must not depend on the page before it, and what it keeps for itself it keeps per page
 * (pageWasTaken says which pages the read used — `pages` of the result — and which only came back after it was over).
 * `onHalt` (none by default; see readNumberedPages) is called once when a read with requests in flight fails, so that a transport that queues them (the HTTP transport) can drop the queued ones.
 * `confirmEnd` (false by default; rule 5 of paging.mjs) asks for one more page when a FULL page brings the rows to the total: the plan tables of 千川 are read that way, because their total lags after a write.
 *
 * `--format ndjson` (list-output.mjs): when the paging carries the stream (listOptions), each page's rows are projected and written as soon as the page is accepted, up to `limit`,
 * and the rows returned are those very rows (`project` is called once for each, as Array.map would call it) — the result of the read is the same as without the stream. The pages are
 * handed to the stream in PAGE order, one at a time, whatever `concurrency` is (paging.mjs: `onPage` is awaited, so a reader of stdout that is slow holds the pool back, and a write
 * it refuses ends the read like a refused page). A command that reads several listings in one run names each with `listing`, so their rows can be told apart in the one stream.
 */
export async function readList({ name, pageSize, limit, maxPages, firstPage = 1, readPage, rowKey = null, project = null, listing = null, concurrency = 1, onHalt = null, confirmEnd = false, [LIST_OUTPUT]: output = null }) {
    const stream = output ? output.begin({ name, listing, firstPage, limit, project }) : null;
    const res = await readNumberedPages({
        name, pageSize, maxPages, firstPage, concurrency, onHalt, confirmEnd, readPage: (n) => readPage(n, pageSize),
        ...(stream ? { onPage: ({ pageNumber, list }) => stream.page(pageNumber, list) } : {}),
    });
    const seen = new Set();
    const duplicates = [];
    if (rowKey) {
        for (const row of res.rows) {
            const k = String(rowKey(row));
            if (seen.has(k)) duplicates.push(k);
            seen.add(k);
        }
    }
    const rows = limit ? res.rows.slice(0, limit) : res.rows;
    // More rows than the answer's own total is a contradiction, not a complete read: the total cannot vouch for the rows.
    const overTotal = res.total !== null && res.rows.length > res.total;
    const complete = res.complete && duplicates.length === 0
        && (res.total === null || rows.length === res.total) && rows.length === res.rows.length;
    return {
        total: res.total, returned: rows.length, complete, pages: res.pages,
        ...(duplicates.length ? { duplicateIds: duplicates } : {}),
        ...(overTotal ? { totalExceeded: { reported: res.total, returned: res.rows.length } } : {}),
        rows: stream ? stream.finish(rows.length) : project ? rows.map(project) : rows,
    };
}

/** Today (or offset days) as YYYY-MM-DD in Beijing time, the platforms' own time zone. */
export function beijingDate(offsetDays = 0, now = Date.now()) {
    return new Date(now + 8 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
}

export function dateOption(opts, name, fallback) {
    const v = opts[name];
    if (v === undefined) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))
        || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
        throw usageError(`--${name} must be a date like 2026-09-28 (got "${v}")`);
    }
    return v;
}

/** Unix seconds as "YYYY-MM-DD HH:mm:ss" Beijing time; null for 0 or missing. */
export function beijingTime(seconds) {
    const n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n * 1000 + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19);
}
