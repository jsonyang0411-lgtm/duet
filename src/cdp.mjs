// Minimal Chrome DevTools Protocol client over Node's built-in fetch and WebSocket (Node 22+). No dependencies.
//
// It talks to an already-running Chrome started with --remote-debugging-port (the operator's Chrome-Debug
// profile). It never reads the Cookie store: requests are made inside site pages, so the login stays in the
// browser and this process only ever sees the answers.
//
// Browser-socket mode (DY_CDP_ENDPOINT=ws://<host>:<port>/devtools/browser): Chrome's own switch at chrome://inspect/#remote-debugging, on the
// operator's everyday profile, opens ONLY the browser's DevTools socket — /json/version and /json/list answer HTTP 404, and a tab's own socket
// (/devtools/page/<id>) refuses the upgrade. Measured 2026-10-10 on Chrome 154 (macOS): the browser socket opens on any path under /devtools/browser
// (no id needed), and a tab is reached with Target.attachToTarget (flatten) over it — Runtime.evaluate answered. EVERY new browser socket makes Chrome ask
// the operator "Allow remote debugging?" (by design, no "always allow"; the 1.5–2.8 s each opening took that day was the operator clicking Allow): run
// tools/cdp-relay.mjs, which asks once and lets every run share its connection, and point DY_CDP_ENDPOINT at it. In this mode the tab list comes from
// Target.getTargets, and a tab's "socket" is a session on ONE browser socket the process shares (TargetSession below): the rest of the tool keeps calling
// CdpConnection.open(page.webSocketDebuggerUrl) as before.

import { DyError } from './errors.mjs';
import { RawWebSocket } from './ws-client.mjs';

export const DEFAULT_ENDPOINT = 'http://127.0.0.1:9222';

export function cdpEndpoint(env = process.env) {
    return String(env.DY_CDP_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/+$/, '');
}

/** DY_CDP_ENDPOINT names the browser's own socket (ws://…), not the HTTP debugging endpoint: browser-socket mode. */
export function isBrowserSocket(endpoint) {
    return /^ws:\/\//i.test(String(endpoint));
}

const UNREACHABLE_HINT = 'Start Chrome-Debug with --remote-debugging-port=9222 (and --remote-allow-origins=*), '
    + 'or point DY_CDP_ENDPOINT at its debugging endpoint.';
const BROWSER_SOCKET_HINT = 'Through the relay (node tools/cdp-relay.mjs --status): is it running and connected? Straight to Chrome: remote debugging must be on at '
    + 'chrome://inspect/#remote-debugging, and Chrome asks to allow every new connection — look for its dialog.';
// A Chrome whose remote debugging was switched on at chrome://inspect answers 404 for /json/*: say how to reach it.
const notFoundHint = (url) => `${UNREACHABLE_HINT} A Chrome whose remote debugging was switched on at chrome://inspect/#remote-debugging answers 404 here: `
    + `set DY_CDP_ENDPOINT=ws://${new URL(url).host}/devtools/browser`;

async function getJson(url, timeoutMs) {
    let res;
    try {
        res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
        const why = err?.cause?.code || err?.name || String(err);
        throw new DyError('CDP_UNREACHABLE', `cannot reach the Chrome debugging endpoint ${new URL(url).origin} (${why})`,
            { hint: UNREACHABLE_HINT });
    }
    if (!res.ok) {
        throw new DyError('CDP_UNREACHABLE', `the debugging endpoint answered HTTP ${res.status} for ${new URL(url).pathname}`,
            { hint: res.status === 404 ? notFoundHint(url) : UNREACHABLE_HINT });
    }
    return res.json();
}

/** Open tabs (type "page") of the debugged Chrome. */
export async function listPages(endpoint, { timeoutMs = 5000 } = {}) {
    if (isBrowserSocket(endpoint)) {
        const { targetInfos } = await onSharedBrowser(endpoint, timeoutMs, (conn) => conn.send('Target.getTargets', {}, { timeoutMs }));
        return (Array.isArray(targetInfos) ? targetInfos : []).filter((t) => t.type === 'page')
            .map((t) => ({ id: t.targetId, type: 'page', url: t.url, title: t.title, webSocketDebuggerUrl: sharedAddress(endpoint, t.targetId) }));
    }
    const list = await getJson(`${endpoint}/json/list`, timeoutMs);
    return Array.isArray(list) ? list.filter((t) => t.type === 'page') : [];
}

export async function browserInfo(endpoint, { timeoutMs = 5000 } = {}) {
    if (isBrowserSocket(endpoint)) {
        const v = await onSharedBrowser(endpoint, timeoutMs, (conn) => conn.send('Browser.getVersion', {}, { timeoutMs }));
        return { Browser: v.product, 'Protocol-Version': v.protocolVersion, webSocketDebuggerUrl: sharedAddress(endpoint, null) };
    }
    return getJson(`${endpoint}/json/version`, timeoutMs);
}

export function pageWsUrl(endpoint, targetId) {
    if (isBrowserSocket(endpoint)) return sharedAddress(endpoint, targetId);
    return `ws://${new URL(endpoint).host}/devtools/page/${targetId}`;
}

// --- Browser-socket mode: the shared socket ---------------------------------------------------------------------------------------------------------------
// The "address" of the shared browser (`#dy-shared`) or of one of its tabs (`#dy-shared-target=<id>`): what listPages / browserInfo / pageWsUrl hand out in
// browser-socket mode, and what CdpConnection.open turns into a handle on the shared socket. A fragment is never sent in a WebSocket handshake.
const SHARED_MARK = '#dy-shared';
const TARGET_MARK = `${SHARED_MARK}-target=`;
function sharedAddress(endpoint, targetId) {
    return targetId === null ? `${endpoint}${SHARED_MARK}` : `${endpoint}${TARGET_MARK}${encodeURIComponent(targetId)}`;
}
function parseSharedAddress(url) {
    const at = url.indexOf(SHARED_MARK);
    if (at < 0) return null;
    const rest = url.slice(at);
    if (rest === SHARED_MARK) return { browser: url.slice(0, at), targetId: null };
    if (rest.startsWith(TARGET_MARK)) return { browser: url.slice(0, at), targetId: decodeURIComponent(rest.slice(TARGET_MARK.length)) };
    return null;
}

const OPEN_MS = 10000; // (straight to Chrome an opening waits for the operator's Allow; through the relay it is immediate)
const shared = new Map(); // browser socket url → { conn: Promise<CdpConnection>, users }

/**
 * A lease on the process's one connection to the browser socket at `url`, opened on first use. The socket keeps the process alive only while somebody holds
 * a lease: when the last one is released it is unref'd, not closed — the next lease of the same run reuses it instead of paying for another opening — and a
 * run that has nothing left to do ends as it did before. A socket that closes is forgotten; the next lease opens a new one.
 */
async function leaseBrowser(url, timeoutMs) {
    let entry = shared.get(url);
    if (!entry) {
        entry = { users: 0, conn: null };
        const mine = entry;
        entry.conn = CdpConnection.open(url, { timeoutMs: Math.max(timeoutMs, OPEN_MS), raw: true, hint: BROWSER_SOCKET_HINT }).then((conn) => {
            conn.ws.addEventListener('close', () => { if (shared.get(url) === mine) shared.delete(url); });
            return conn;
        }, (err) => {
            if (shared.get(url) === mine) shared.delete(url);
            throw err;
        });
        shared.set(url, entry);
    }
    entry.users += 1;
    let conn;
    try {
        conn = await entry.conn;
    } catch (err) {
        entry.users -= 1;
        throw err;
    }
    conn.ws.ref?.();
    let released = false;
    return {
        conn,
        release() {
            if (released) return;
            released = true;
            entry.users -= 1;
            if (entry.users === 0) conn.ws.unref?.();
        },
    };
}

async function onSharedBrowser(url, timeoutMs, fn) {
    const lease = await leaseBrowser(url, timeoutMs);
    try {
        return await fn(lease.conn);
    } finally {
        lease.release();
    }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

export class CdpConnection {
    /**
     * `raw`: use the client of src/ws-client.mjs instead of Node's built-in WebSocket, which drops the connection when one message is larger than 128 MiB — the message
     * Chrome sends when it pauses a request with a big body can be (a run that intercepts requests must not lose the interception to it).
     */
    static async open(wsUrl, { timeoutMs = 10000, raw = false, hint = UNREACHABLE_HINT } = {}) {
        // An address handed out in browser-socket mode: a handle on the shared browser socket (the browser itself, or a session on one of its tabs).
        const onShared = parseSharedAddress(wsUrl);
        if (onShared) return onShared.targetId === null ? SharedBrowser.open(onShared.browser, timeoutMs) : TargetSession.open(onShared.browser, onShared.targetId, timeoutMs);
        const shown = wsUrl.replace(/\/devtools\/.*/, '/devtools/…');
        let ws;
        try {
            ws = raw ? new RawWebSocket(wsUrl) : new WebSocket(wsUrl);
        } catch (err) { // (an address the client cannot open — wss:, not a URL — is one more reason the socket cannot be opened)
            throw new DyError('CDP_UNREACHABLE', `cannot open the DevTools socket ${shown} (${err.message})`, { hint });
        }
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                try { ws.close(); } catch { /* ignore */ }
                reject(new DyError('CDP_UNREACHABLE', `timed out opening the DevTools socket ${shown}`, { hint }));
            }, timeoutMs);
            ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
            ws.addEventListener('error', () => {
                clearTimeout(timer);
                reject(new DyError('CDP_UNREACHABLE', `could not open the DevTools socket ${shown}`, { hint }));
            }, { once: true });
        });
        return new CdpConnection(ws);
    }

    constructor(ws) {
        this.ws = ws;
        this.nextId = 1;
        this.pending = new Map();
        this.handlers = new Map();
        this.closed = false;
        ws.addEventListener('message', (ev) => this.#onMessage(ev));
        ws.addEventListener('close', () => {
            this.closed = true;
            for (const p of this.pending.values()) {
                clearTimeout(p.timer);
                p.reject(new DyError('CDP_CLOSED', `the DevTools connection closed before ${p.method} answered`));
            }
            this.pending.clear();
        });
    }

    #onMessage(ev) {
        let msg;
        try {
            msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
        } catch (err) {
            // Chrome sends JSON only: a message that cannot be read (too big to parse, cut) may have been an answer or an event a run depends on — a paused request that would be
            // left waiting with nobody the wiser. The connection is not trusted any more: it is closed, so that every command waiting for an answer and a run that intercepts
            // requests say so ([CONNECTION_LOST]) instead of going on without it.
            this.unreadable = err;
            try { this.ws.close(); } catch { /* ignore */ }
            return;
        }
        if (msg.id !== undefined) {
            const p = this.pending.get(msg.id);
            if (!p) return;
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new DyError('CDP_ERROR', `${p.method}: ${msg.error.message}`));
            else p.resolve(msg.result ?? {});
            return;
        }
        const set = this.handlers.get(msg.method);
        // An event of a child target (Target.setAutoAttach with flatten) carries its sessionId; a handler that cares takes it as the second argument.
        if (set) for (const fn of [...set]) fn(msg.params ?? {}, msg.sessionId);
    }

    /** `sessionId`: send the command to a child target attached with flatten (the page's own connection has none). */
    send(method, params = {}, { timeoutMs = 30000, sessionId } = {}) {
        if (this.closed) return Promise.reject(new DyError('CDP_CLOSED', `the DevTools connection is closed (${method})`));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new DyError('CDP_TIMEOUT', `${method} did not answer within ${timeoutMs} ms`, { timedOut: true }));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer, method, sessionId });
            try {
                this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
            } catch {
                // The client of its own (src/ws-client.mjs) refuses a send once the peer has sent its close frame, although TCP is not closed yet; the built-in client discards the data
                // and the command ends at its time limit. Nothing was sent: it ends as a closed connection, at once, and leaves neither a pending entry nor the timer.
                clearTimeout(timer);
                this.pending.delete(id);
                reject(new DyError('CDP_CLOSED', `the DevTools connection is closing (${method}); nothing was sent`));
            }
        });
    }

    /** Subscribe to a CDP event (of the page and of every child target; the handler's second argument is the child's sessionId); returns the unsubscribe function. */
    on(method, fn) {
        if (!this.handlers.has(method)) this.handlers.set(method, new Set());
        this.handlers.get(method).add(fn);
        return () => this.handlers.get(method)?.delete(fn);
    }

    /** The commands in flight for these sessions end now, as on a closed connection, with their timers (browser-socket mode: their session ended). */
    dropSessions(ids) {
        for (const [id, p] of this.pending) {
            if (p.sessionId === undefined || !ids.has(p.sessionId)) continue;
            this.pending.delete(id);
            clearTimeout(p.timer);
            p.reject(new DyError('CDP_CLOSED', `the DevTools connection closed before ${p.method} answered`));
        }
    }

    close() {
        if (this.closed) return;
        try { this.ws.close(); } catch { /* ignore */ }
    }
}

/**
 * Browser-socket mode: the browser itself, as `CdpConnection.open(browserInfo().webSocketDebuggerUrl)` hands it out — the shared socket, under a lease.
 * Commands go to the browser (or to the session a caller names); events reach it as on the browser's own connection. close() gives the lease back: the
 * socket stays for the rest of the run (see leaseBrowser), and a command still in flight is answered to nobody.
 */
class SharedBrowser {
    static async open(url, timeoutMs) {
        return new SharedBrowser(await leaseBrowser(url, timeoutMs));
    }

    constructor(lease) {
        this.lease = lease;
        this.conn = lease.conn;
        this.released = false;
        this.offs = [];
    }

    get closed() { return this.released || this.conn.closed; }

    get unreadable() { return this.conn.unreadable; }

    send(method, params = {}, options = {}) {
        if (this.released) return Promise.reject(new DyError('CDP_CLOSED', `the DevTools connection is closed (${method})`));
        return this.conn.send(method, params, options);
    }

    on(method, fn) {
        const off = this.conn.on(method, (params, sessionId) => { if (!this.released) fn(params, sessionId); });
        this.offs.push(off);
        return off;
    }

    close() {
        if (this.released) return;
        this.released = true;
        for (const off of this.offs) off();
        this.lease.release();
    }
}

/**
 * Browser-socket mode: one tab, as a session (Target.attachToTarget, flatten) on the shared browser socket — what a tab's own socket is in the other mode,
 * with the same face: send / on / close / closed / unreadable, and `ws`, whose 'close' fires when the session ends.
 *
 * - Commands go with the session's id (or the id of a child the caller names); an event of the session reaches a handler with no session id (as on a tab's
 *   own socket), an event of a child target the session auto-attached reaches it with the child's id, and nothing else does (the other sessions of the
 *   socket, the browser's own events).
 * - The session ends when close() is called (Target.detachFromTarget; the lease is given back once Chrome answered), when Chrome detaches it (the tab was
 *   closed) or when the browser socket closes. Then the commands in flight end as on a closed connection (CDP_CLOSED), no further event is delivered, and
 *   `ws` says 'close'. Detaching lets go what the session paused (Fetch), as closing a tab's own socket does.
 */
class TargetSession {
    static async open(url, targetId, timeoutMs) {
        const lease = await leaseBrowser(url, timeoutMs);
        let sessionId;
        try {
            ({ sessionId } = await lease.conn.send('Target.attachToTarget', { targetId, flatten: true }, { timeoutMs }));
        } catch (err) {
            lease.release();
            if (err.code !== 'CDP_ERROR') throw err;
            throw new DyError('CDP_UNREACHABLE', `could not attach to the tab ${String(targetId).slice(0, 8)} over the browser socket (${err.message})`,
                { hint: BROWSER_SOCKET_HINT });
        }
        return new TargetSession(lease, sessionId);
    }

    constructor(lease, sessionId) {
        this.lease = lease;
        this.conn = lease.conn;
        this.sessionId = sessionId;
        this.children = new Set();
        this.closed = false;
        this.ws = new EventTarget();
        // (registered before any handler of the caller: a child is known before its first event, and before the caller hears of its attaching)
        this.offs = [
            this.conn.on('Target.attachedToTarget', (params, sid) => { if (this.#mine(sid)) this.children.add(params.sessionId); }),
            this.conn.on('Target.detachedFromTarget', (params, sid) => {
                if (sid === undefined && params.sessionId === this.sessionId) this.#end(false);
                else if (this.#mine(sid)) this.children.delete(params.sessionId);
            }),
        ];
        this.onSocketClose = () => this.#end(false);
        this.conn.ws.addEventListener('close', this.onSocketClose);
    }

    #mine(sid) {
        return sid !== undefined && (sid === this.sessionId || this.children.has(sid));
    }

    get unreadable() { return this.conn.unreadable; }

    send(method, params = {}, { timeoutMs = 30000, sessionId } = {}) {
        if (this.closed) return Promise.reject(new DyError('CDP_CLOSED', `the DevTools connection is closed (${method})`));
        return this.conn.send(method, params, { timeoutMs, sessionId: sessionId ?? this.sessionId });
    }

    on(method, fn) {
        return this.conn.on(method, (params, sid) => {
            if (this.closed) return;
            if (sid === this.sessionId) fn(params, undefined);
            else if (sid !== undefined && this.children.has(sid)) fn(params, sid);
        });
    }

    close() {
        this.#end(true);
    }

    #end(detach) {
        if (this.closed) return;
        this.closed = true;
        for (const off of this.offs) off();
        this.conn.ws.removeEventListener('close', this.onSocketClose);
        this.conn.dropSessions(new Set([this.sessionId, ...this.children]));
        setImmediate(() => this.ws.dispatchEvent(new Event('close'))); // (as a socket says it: after the call that closed it has returned)
        if (!detach || this.conn.closed) {
            this.lease.release();
            return;
        }
        this.conn.send('Target.detachFromTarget', { sessionId: this.sessionId }, { timeoutMs: 5000 })
            .catch(() => { /* the tab is gone, or the socket: the session is over either way */ })
            .finally(() => this.lease.release());
    }
}

/**
 * Evaluate an expression in the page and return its value. A thrown page exception becomes PAGE_EXCEPTION.
 * `awaitPromise` is on, so an async expression resolves before this returns.
 */
export async function evaluate(conn, expression, { timeoutMs = 30000 } = {}) {
    const res = await conn.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
    }, { timeoutMs });
    if (res.exceptionDetails) {
        const d = res.exceptionDetails;
        const text = d.exception?.description?.split('\n')[0] || d.text || 'the page expression threw';
        throw new DyError('PAGE_EXCEPTION', text);
    }
    return res.result?.value;
}
