// HTTP transport: the request leaves this process directly, carrying the cookies of a saved or freshly read session.
//
// It has the interface of the page transport (transport.mjs) so that every command, the answer checks and the
// paging run unchanged on top of it. What it does not have is the page: no security SDK runs, so nothing adds
// a_bogus / verifyFp / fp to the request. An endpoint that enforces that signature answers this transport with a
// refusal or, at 百应, an empty 200; those answers are reported as they are, never read as "no data".
//
// Rules that keep it safe to run unattended:
//   - Cookies go only to the site's own origins, matched by domain, path and Secure like a browser would.
//   - Redirects are not followed. A redirect to a login page is a login problem; any other redirect is reported.
//   - Nothing is retried and nothing falls back to the page transport. One request in, one answer out.
//   - A cookie value appears only in the Cookie request header; no error, note or result carries one.
//   - A verification / rate-limit wall (risk.mjs) is the caller's cue to stop; this transport only reports it.
//
// What was sent is decided by facts, not by the shape of an error:
//   - No Response: sent:false only when the request was refused here before fetch (localRefusal, and a Request built
//     exactly as fetch would build it) or the connection could not be made (NOT_DELIVERED codes). Anything else fetch
//     throws may have failed after dispatch: sent:true, outcome unknown.
//   - A Response exists: the request reached the platform and the platform answered. A body that then cannot be read is
//     an incomplete answer (result.incomplete) — sent:true, counted, recorded — never "not sent".
//   - A non-GET request first takes the anti-forgery token. If that step stops the request, the result says the request
//     itself was not sent (sent:false, stage:'csrf-handshake') and carries the token request's own result under
//     `handshake`; the token request's status is never the request's status.

import { CookieJar } from './cookies.mjs';
import { DyError, authRequired, usageError } from './errors.mjs';
import { unverifiedIdentity } from './identity.mjs';
import { riskSignal } from './risk.mjs';
import { describeEntry } from './session.mjs';
import { pathOnly } from './sites.mjs';

export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_MIN_INTERVAL_MS = 300;
/** The longest minimum interval between requests (ms): setTimeout turns anything above 2^31 - 1 into 1 ms, i.e. silently switches the pacing off. */
export const MAX_MIN_INTERVAL_MS = 60000;
const SAFE_METHODS = new Set(['GET', 'HEAD']);
// Headers the transport owns: the session is the only source of cookies, and framing is the client's business.
const OWNED_HEADERS = new Set(['cookie', 'host', 'content-length', 'connection', 'transfer-encoding', 'upgrade']);
// The connection failed before any byte of the request could have been delivered.
const NOT_DELIVERED = new Set([
    'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ERR_INVALID_URL',
    'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The error's code as a string (ECONNRESET, UND_ERR_SOCKET, Z_DATA_ERROR…). A DOMException's numeric code is not one. */
function networkCode(err) {
    const cause = err?.cause;
    const code = cause?.code ?? cause?.errors?.[0]?.code ?? err?.code ?? null;
    return typeof code === 'string' ? code : null;
}

/** The token part of an `x-ware-csrf-token` header: "0,<token>,<ttl>,…" → "<token>". */
export function csrfTokenFrom(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const parts = value.split(',');
    if (parts.length >= 2 && /^\d+$/.test(parts[0].trim())) return parts[1].trim() || null;
    return value.trim();
}

/**
 * Read an answer's body, counting the bytes as they arrive in `progress.bytes`. An error thrown while reading goes to
 * the caller, who knows by then that the headers arrived.
 */
async function readBody(res, maxBytes, progress) {
    if (!res.body) return { text: '' };
    const reader = res.body.getReader();
    const chunks = [];
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        progress.bytes += value.byteLength;
        if (progress.bytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return { tooLarge: true };
        }
        chunks.push(value);
    }
    return { text: Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '') };
}

/** Why reading a body stopped, from the error's name and code alone (its message is never repeated). */
function incompleteFrom(err, progress) {
    const code = networkCode(err);
    let reason = 'unreadable';
    if (err?.name === 'TimeoutError') reason = 'timed-out';
    else if (err?.name === 'AbortError') reason = 'aborted';
    else if (code?.startsWith('Z_')) reason = 'undecodable';
    else if (code) reason = 'connection-lost';
    return { reason, ...(code ? { errorText: code } : {}), bytesRead: progress.bytes };
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Something fetch would reject before dispatching anything: a header name or value it cannot carry, a body on a GET or
 * HEAD. Judged here, before fetch is called, so that "not sent" is known rather than inferred from an error's shape.
 * Names the part, never a value.
 */
export function localRefusal(method, headers, body) {
    if ((method === 'GET' || method === 'HEAD') && body !== null && body !== undefined) return `a body on a ${method}`;
    for (const [name, value] of Object.entries(headers)) {
        if (!HEADER_NAME.test(name)) return 'an invalid header name';
        if (typeof value !== 'string') return `a value that is not a string in the ${name} header`;
        if (/[\0\r\n]/.test(value) || [...value].some((c) => c.codePointAt(0) > 255)) {
            return `an invalid character in the value of the ${name} header`;
        }
    }
    return null;
}

export class HttpTransport {
    /**
     * @param {object} p
     * @param {object} p.site       a SITES entry
     * @param {object} p.entry      the session entry for that site (session.mjs): cookies, userAgent, context, …
     * @param {string} p.source     'file' | 'chrome' — where the entry came from, reported in results
     * @param {string} [p.file]     the session file, when source is 'file'
     */
    constructor({
        site, entry, source, file = null, fetchImpl = globalThis.fetch, now = Date.now, note = () => {}, ledger = null,
        minIntervalMs = DEFAULT_MIN_INTERVAL_MS, maxBytes = DEFAULT_MAX_BYTES,
    }) {
        this.kind = 'http';
        this.site = site;
        this.entry = entry;
        this.source = source;
        this.file = file;
        // A whole number of milliseconds, and not more than a minute: this goes to setTimeout, which turns a value above 2^31 - 1 into
        // 1 ms (the pacing silently off) and would make a big one a day-long wait; a BigInt or text would fail inside the queue.
        if (!Number.isInteger(minIntervalMs) || minIntervalMs < 0 || minIntervalMs > MAX_MIN_INTERVAL_MS) {
            throw usageError(`minIntervalMs must be a whole number of milliseconds from 0 to ${MAX_MIN_INTERVAL_MS} (got ${typeof minIntervalMs === 'bigint' || typeof minIntervalMs === 'number' ? String(minIntervalMs) : typeof minIntervalMs})`);
        }
        this.fetchImpl = fetchImpl;
        this.now = now;
        this.note = note;
        this.ledger = ledger;
        this.minIntervalMs = minIntervalMs;
        this.maxBytes = maxBytes;
        this.jar = new CookieJar(entry.cookies, { now });
        this.requests = 0;
        this.handshakes = 0; // of `requests`, the anti-forgery token requests
        this.state = null; // the page transport's page state; there is no page here
        this.csrf = new Map();
        this.csrfPending = new Map(); // origin -> the token request in flight, shared by the requests that started meanwhile
        this.notes = [];
        this.lastSentAt = -Infinity; // performance.now() when the last turn went; nothing has gone yet
        this.paceQueue = Promise.resolve(); // the callers waiting for their turn to send (#pace)
        this.stopped = null; // why nothing more is sent (halt()); null while requests may go
    }

    /**
     * A read that has failed (a wall, a login answer, a refusal, a page the reader would not take) calls this: the requests that already wait for their turn in the pacing queue are NOT
     * sent — the reader that started them cannot take them back, and a wall has to be the last thing this transport sends — and they do not wait out their turns either. They, and every
     * request made afterwards, answer { sent: false }. A request already on its way is not touched. Idempotent, the first reason is kept; it only ever stops, never restarts.
     */
    halt(reason) {
        this.stopped ??= String(reason);
    }

    /** The answer of a request that a halted transport did not send. It is not counted: it never reached the platform. */
    #haltedAnswer() {
        return { result: { sent: false, error: `the transport was halted — ${this.stopped}`, signing: this.#signing() }, headers: null };
    }

    /** The page transport connects lazily; nothing to open here. */
    async connect() {
        return this;
    }

    close() {}

    /** There is no page to run code in. */
    async evaluate() {
        throw new DyError('HTTP_NO_PAGE', 'this step needs the site page, which the HTTP transport does not have',
            { hint: 'Run it with --transport page.' });
    }

    /** What the page context would have given (千川 account and front-end version), from the session. */
    storedContext() {
        return { aavid: this.entry.context?.aavid ?? null, gfversion: this.entry.context?.gfversion ?? null };
    }

    /** For results: where the login came from and how much was sent. Never a value. */
    describe() {
        const d = describeEntry(this.entry, this.now());
        return {
            kind: 'http',
            pageSignature: false,
            session: {
                // source: how this run loaded it (file | chrome); origin: how the content was first obtained (chrome-cdp
                // export, file-import of someone else's cookie list, …).
                source: this.source, origin: this.entry.source, ...(this.file ? { file: this.file } : {}),
                exportedAt: d.exportedAt, ageMinutes: d.ageMinutes, cookies: d.cookies, expired: d.expired,
            },
            platformRequests: this.requests,
            csrfHandshakes: this.handshakes,
            // An ordinary run: who the platform says this session is was not asked. A saved aavid is a claim. A run that
            // was given an expectation asked (identity-guard.mjs sets identityCheck); `session identity` sets identityAsked.
            ...(this.identityAsked ? {} : {
                identity: this.identityCheck ?? unverifiedIdentity({ source: this.source, origin: this.entry.source, exportedAt: d.exportedAt, ageMinutes: d.ageMinutes, context: this.entry.context }),
            }),
            ...(this.notes.length ? { notes: this.notes } : {}),
        };
    }

    #checkedUrl(href) {
        const url = new URL(href);
        if (url.username || url.password) throw usageError('the URL carries credentials; the session is the only login this transport sends');
        const allowed = [this.site.origin, ...this.site.extraOrigins];
        if (!allowed.includes(url.origin)) {
            throw usageError(`${url.origin} is not an origin the ${this.site.id} session covers`, `Allowed: ${allowed.join(', ')}.`);
        }
        return url;
    }

    #headers(url, method, extra = []) {
        const h = {
            'user-agent': this.entry.userAgent || DEFAULT_USER_AGENT,
            accept: 'application/json, text/plain, */*',
            'accept-language': 'zh-CN,zh;q=0.9',
            referer: `${url.origin}/`,
        };
        if (!SAFE_METHODS.has(method)) h.origin = url.origin;
        for (const [k, v] of extra) {
            const name = String(k).toLowerCase();
            if (OWNED_HEADERS.has(name)) {
                throw usageError(`the ${k} header is set by the HTTP transport and cannot be given`,
                    name === 'cookie' ? 'The session is the only source of cookies.' : '');
            }
            h[name] = String(v);
        }
        return h;
    }

    /**
     * Space the requests by the minimum interval, however many callers ask at once. Each caller takes its turn in a queue that is
     * extended synchronously (before anything is awaited), so callers that start together go one after the other in the order they
     * asked; a turn waits until one interval has passed since the turn before it actually went, and stamps the time it actually goes —
     * so a late timer delays the next request instead of squeezing it against the last. Before, every concurrent caller measured the
     * same gap, slept the same time and sent together. The interval is measured on the monotonic clock and looked at again after every
     * sleep: a timer's due time is counted from the event loop's last tick, so under load it can fire well before the interval has
     * passed, and one interval is what the setting promises between two requests. Once the transport is halted nothing is sent, so the
     * turns still in the queue do not wait for their time (the one that is already sleeping finishes its sleep: one interval at most).
     */
    #pace() {
        const turn = this.paceQueue.then(async () => {
            for (let wait = this.lastSentAt + this.minIntervalMs - performance.now(); wait > 0 && this.stopped === null; wait = this.lastSentAt + this.minIntervalMs - performance.now()) {
                await sleep(Math.ceil(wait));
            }
            this.lastSentAt = performance.now();
        });
        // What the next turn waits for is this turn's END, not its failure: a turn that throws must not fail every request behind it.
        this.paceQueue = turn.catch(() => {});
        return turn;
    }

    #noCookies(url) {
        return authRequired('NOT_LOGGED_IN',
            `the session holds no usable ${this.site.label} (${this.site.id}) cookies for ${url.host}; nothing was requested`,
            this.source === 'file'
                ? `Export a fresh session from the logged-in Chrome-Debug: node bin/dy.mjs session export --site ${this.site.id}`
                : `Log in to ${this.site.label} in Chrome-Debug, then re-run.`);
    }

    /**
     * One exchange. Resolves { result, headers }: `result` is the page transport's result shape; `headers` are the
     * answer's headers (null when there was no Response).
     */
    async #exchange(url, { method, headers, body }, timeoutMs, purpose) {
        // Looked up before the wait: a request that will be refused for want of a cookie does not sleep first, and the
        // jar is asked once. (Pacing uses the real clock on purpose; only the cookie expiry clock is injectable.)
        const cookie = this.jar.header(url.href);
        if (!cookie) throw this.#noCookies(url);
        const outgoing = { ...headers, cookie };
        const refusal = localRefusal(method, outgoing, body) ?? this.#wouldFetchRefuse(url, method, outgoing, body);
        if (refusal) {
            return { result: { sent: false, error: `the request was refused locally before sending (${refusal})`, signing: this.#signing() }, headers: null };
        }
        await this.#pace();
        // The turn came — at once, for a halted transport: its turns do not wait — but the transport was halted while this request waited for it (the read it belongs to has failed), or
        // before it was made: it is not sent.
        if (this.stopped !== null) return this.#haltedAnswer();
        // Counted and recorded once it may have reached the platform; a connection that could not be made counts for nothing.
        const record = (status, answered, extra = {}) => {
            this.requests += 1;
            if (purpose === 'csrf-handshake') this.handshakes += 1;
            this.ledger?.({ transport: 'http', site: this.site.id, method, url: url.href, status, answered, purpose, ...extra });
        };
        let res;
        try {
            res = await this.fetchImpl(url.href, {
                method, headers: outgoing, body: body ?? undefined, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (err) {
            // No Response: there is no answer, and whether the request left is judged by #failure.
            const result = this.#failure(err);
            if (result.sent) record(null, false);
            return { result, headers: null };
        }
        // A Response exists: the request reached the platform and the platform answered. From here on nothing that
        // happens to the body can make it "not sent". So it is counted and recorded NOW, before the body is read: a run
        // interrupted while the body is still coming has still sent it. Cookies set in the headers are the answer too.
        record(res.status, true);
        this.jar.store(res.headers.getSetCookie?.() ?? [], url.href);
        let redirect = null;
        let responseURL = res.url || url.href;
        const location = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && location) {
            let to = null;
            try { to = new URL(location, url).href; } catch { /* an unusable Location is reported as none */ }
            redirect = { status: res.status, to, location: to ? pathOnly(to) : null };
            responseURL = to ?? responseURL;
        }
        const progress = { bytes: 0 };
        let read;
        if (redirect) {
            // A redirect is judged from its headers. Its body is released unread: it could stall, and nothing needs it.
            await res.body?.cancel().catch(() => {});
            read = { text: '' };
        } else {
            try {
                read = await readBody(res, this.maxBytes, progress);
            } catch (err) {
                read = { incomplete: incompleteFrom(err, progress) };
            }
            if (read.tooLarge) read = { incomplete: { reason: 'too-large', bytesRead: progress.bytes, limit: this.maxBytes } };
        }
        // The request is already on record; a body that could not be read is a note beside it, not another request.
        if (read.incomplete) {
            this.ledger?.({
                transport: 'http', site: this.site.id, method, url: url.href, status: res.status, answered: false, purpose,
                event: 'body-incomplete', reason: read.incomplete.reason,
            });
        }
        return {
            result: {
                sent: true, status: res.status, responseURL, contentType: res.headers.get('content-type'),
                ...(read.incomplete ? { incomplete: read.incomplete } : { text: read.text }),
                // The same key the page transport's result has: the value of the answer's x-tt-logid header (the platform's trace id of this request), or null.
                logId: res.headers.get('x-tt-logid') || null,
                headerNames: [...res.headers.keys()], redirect, signing: this.#signing(), iframeXhrNative: null,
            },
            headers: res.headers,
        };
    }

    /**
     * Build the Request fetch would build and throw away (Node's fetch builds exactly this Request first, so it is no
     * stricter than the real call). Whatever fetch would reject before dispatching — a header, a body, a method it cannot
     * carry — is rejected here, so "not sent" is a fact about a request that never reached fetch rather than a guess from
     * an error fetch threw later. The reason is not quoted: for a bad header it holds the value.
     */
    #wouldFetchRefuse(url, method, headers, body) {
        try {
            new Request(url.href, { method, headers, body: body ?? undefined, redirect: 'manual' });
            return null;
        } catch {
            return 'the Request could not be built';
        }
    }

    #signing() {
        return { observed: false, http: true, note: 'sent by the HTTP transport: no page signature (a_bogus, verifyFp, fp) was added' };
    }

    /**
     * fetch itself failed, so there is no Response. "Not sent" only where that is a fact: the connection could not be
     * made. A timeout, an abort or any other failure may have come after the request left: sent, outcome unknown.
     */
    #failure(err) {
        if (err?.name === 'TimeoutError') return { sent: true, timedOut: true, signing: this.#signing() };
        if (err?.name === 'AbortError') return { sent: true, aborted: true, signing: this.#signing() };
        const code = networkCode(err);
        if (code && NOT_DELIVERED.has(code)) return { sent: false, error: `${code}: the connection could not be made`, signing: this.#signing() };
        return { sent: true, networkError: true, networkFailure: { errorText: code ?? 'fetch failed' }, signing: this.#signing() };
    }

    /**
     * The anti-forgery token the page's security SDK attaches to non-GET requests: a HEAD to /getSecsdkCsrfToken with
     * the SDK's two request headers answers it in `x-ware-csrf-token`. Asked once per origin per run. When the
     * site does not answer it, the request goes without a token and the note says so.
     * Resolves { token, summary } to go on, or { stopped } — a result for the caller that says the request itself was
     * not sent and carries the token request's own result.
     */
    async #csrfToken(url, timeoutMs) {
        if (this.csrf.has(url.origin)) return { token: this.csrf.get(url.origin), summary: null };
        // Requests started together (a write command reads its targets a few at a time, some of them POSTs) share ONE token request:
        // the first asks, the others wait for its answer — and share its failure. Only the first reports the token step (`summary`).
        const pending = this.csrfPending.get(url.origin);
        if (pending) {
            const step = await pending;
            return step.stopped ? step : { token: step.token, summary: null };
        }
        const asking = this.#askCsrfToken(url, timeoutMs).finally(() => this.csrfPending.delete(url.origin));
        this.csrfPending.set(url.origin, asking);
        return asking;
    }

    async #askCsrfToken(url, timeoutMs) {
        const probe = new URL('/getSecsdkCsrfToken', url.origin);
        const { result, headers } = await this.#exchange(probe, {
            method: 'HEAD',
            headers: { ...this.#headers(probe, 'HEAD'), 'x-secsdk-csrf-request': '1', 'x-secsdk-csrf-version': '1.2.10' },
        }, timeoutMs, 'csrf-handshake');
        // A token request that was not sent, lost its answer, was redirected (a login page) or met a wall ends the
        // request here, and the command reads that as the answer it is. Only "this site does not issue a token" (an
        // ordinary error status) goes on without one.
        if (!result.sent || result.networkError || result.timedOut || result.aborted || result.redirect
            || riskSignal({ status: result.status, headerNames: result.headerNames })) {
            return {
                stopped: {
                    sent: false, stage: 'csrf-handshake',
                    error: 'the anti-forgery token step did not complete, so the request itself was not sent',
                    handshake: result, signing: this.#signing(),
                },
            };
        }
        const token = result.status >= 200 && result.status < 300 ? csrfTokenFrom(headers?.get('x-ware-csrf-token')) : null;
        if (token === null) {
            this.notes.push(`${url.origin}: no anti-forgery token was issued (HTTP ${result.status}); non-GET requests went without one`);
        }
        this.csrf.set(url.origin, token);
        return { token, summary: { status: result.status, tokenIssued: token !== null } };
    }

    /**
     * Send one request. Resolves the page transport's result shape ({ sent, status, responseURL, contentType, text,
     * … }) plus `headerNames`, `redirect`, `incomplete` (a body that could not be read) and, when this call took the
     * anti-forgery token, `handshake` ({ status, tokenIssued }). Throws only for things that stopped it before sending.
     */
    async request(req, { timeoutMs = 30000, unsigned = false, purpose = 'request' } = {}) {
        if (unsigned) {
            throw new DyError('HTTP_NO_UNSIGNED_MODE', 'the signed-versus-unsigned comparison runs inside a page; it has no HTTP form',
                { exitCode: 2 });
        }
        const url = this.#checkedUrl(req.url);
        const method = String(req.method).toUpperCase();
        const headers = this.#headers(url, method, req.headers ?? []);
        if (!this.jar.header(url.href)) throw this.#noCookies(url);
        let handshake = null;
        if (!SAFE_METHODS.has(method) && !('x-secsdk-csrf-token' in headers)) {
            const step = await this.#csrfToken(url, timeoutMs);
            if (step.stopped) return step.stopped;
            if (step.token) headers['x-secsdk-csrf-token'] = step.token;
            handshake = step.summary;
        }
        // `purpose` is only the ledger's label ("identity-precheck" for the identity request that runs before a command's own).
        const { result } = await this.#exchange(url, { method, headers, body: req.body }, timeoutMs, purpose);
        return handshake ? { ...result, handshake } : result;
    }
}
