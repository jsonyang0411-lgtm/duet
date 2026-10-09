// Minimal Chrome DevTools Protocol client over Node's built-in fetch and WebSocket (Node 22+). No dependencies.
//
// It talks to an already-running Chrome started with --remote-debugging-port (the operator's Chrome-Debug
// profile). It never reads the Cookie store: requests are made inside site pages, so the login stays in the
// browser and this process only ever sees the answers.

import { DyError } from './errors.mjs';
import { RawWebSocket } from './ws-client.mjs';

export const DEFAULT_ENDPOINT = 'http://127.0.0.1:9222';

export function cdpEndpoint(env = process.env) {
    return String(env.DY_CDP_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/+$/, '');
}

const UNREACHABLE_HINT = 'Start Chrome-Debug with --remote-debugging-port=9222 (and --remote-allow-origins=*), '
    + 'or point DY_CDP_ENDPOINT at its debugging endpoint.';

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
            { hint: UNREACHABLE_HINT });
    }
    return res.json();
}

/** Open tabs (type "page") of the debugged Chrome. */
export async function listPages(endpoint, { timeoutMs = 5000 } = {}) {
    const list = await getJson(`${endpoint}/json/list`, timeoutMs);
    return Array.isArray(list) ? list.filter((t) => t.type === 'page') : [];
}

export async function browserInfo(endpoint, { timeoutMs = 5000 } = {}) {
    return getJson(`${endpoint}/json/version`, timeoutMs);
}

export function pageWsUrl(endpoint, targetId) {
    return `ws://${new URL(endpoint).host}/devtools/page/${targetId}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

export class CdpConnection {
    /**
     * `raw`: use the client of src/ws-client.mjs instead of Node's built-in WebSocket, which drops the connection when one message is larger than 128 MiB — the message
     * Chrome sends when it pauses a request with a big body can be (a run that intercepts requests must not lose the interception to it).
     */
    static async open(wsUrl, { timeoutMs = 10000, raw = false } = {}) {
        const shown = wsUrl.replace(/\/devtools\/.*/, '/devtools/…');
        let ws;
        try {
            ws = raw ? new RawWebSocket(wsUrl) : new WebSocket(wsUrl);
        } catch (err) { // (an address the client cannot open — wss:, not a URL — is one more reason the socket cannot be opened)
            throw new DyError('CDP_UNREACHABLE', `cannot open the DevTools socket ${shown} (${err.message})`, { hint: UNREACHABLE_HINT });
        }
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                try { ws.close(); } catch { /* ignore */ }
                reject(new DyError('CDP_UNREACHABLE', `timed out opening the DevTools socket ${shown}`, { hint: UNREACHABLE_HINT }));
            }, timeoutMs);
            ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
            ws.addEventListener('error', () => {
                clearTimeout(timer);
                reject(new DyError('CDP_UNREACHABLE', `could not open the DevTools socket ${shown}`, { hint: UNREACHABLE_HINT }));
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
            this.pending.set(id, { resolve, reject, timer, method });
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

    close() {
        if (this.closed) return;
        try { this.ws.close(); } catch { /* ignore */ }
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
