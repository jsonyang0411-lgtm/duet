// Minimal Chrome DevTools Protocol client over Node's built-in fetch and WebSocket (Node 22+). No dependencies.
//
// It talks to an already-running Chrome started with --remote-debugging-port (the operator's Chrome-Debug
// profile). It never reads the Cookie store: requests are made inside site pages, so the login stays in the
// browser and this process only ever sees the answers.

import { XhsError } from './errors.mjs';

export const DEFAULT_ENDPOINT = 'http://127.0.0.1:9222';

export function cdpEndpoint(env = process.env) {
    return String(env.XHS_CDP_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/+$/, '');
}

const UNREACHABLE_HINT = 'Start Chrome-Debug with --remote-debugging-port=9222 (and --remote-allow-origins=\'*\' — quote the * in zsh), '
    + 'or point XHS_CDP_ENDPOINT at its debugging endpoint.';

async function getJson(url, timeoutMs) {
    let res;
    try {
        res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
        const why = err?.cause?.code || err?.name || String(err);
        throw new XhsError('CDP_UNREACHABLE', `cannot reach the Chrome debugging endpoint ${new URL(url).origin} (${why})`,
            { hint: UNREACHABLE_HINT });
    }
    if (!res.ok) {
        throw new XhsError('CDP_UNREACHABLE', `the debugging endpoint answered HTTP ${res.status} for ${new URL(url).pathname}`,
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
    static async open(wsUrl, { timeoutMs = 10000 } = {}) {
        const shown = wsUrl.replace(/\/devtools\/.*/, '/devtools/…');
        const ws = new WebSocket(wsUrl);
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                try { ws.close(); } catch { /* ignore */ }
                reject(new XhsError('CDP_UNREACHABLE', `timed out opening the DevTools socket ${shown}`, { hint: UNREACHABLE_HINT }));
            }, timeoutMs);
            ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
            ws.addEventListener('error', () => {
                clearTimeout(timer);
                reject(new XhsError('CDP_UNREACHABLE', `could not open the DevTools socket ${shown}`, { hint: UNREACHABLE_HINT }));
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
                p.reject(new XhsError('CDP_CLOSED', `the DevTools connection closed before ${p.method} answered`));
            }
            this.pending.clear();
        });
    }

    #onMessage(ev) {
        let msg;
        try {
            msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
        } catch {
            return;
        }
        if (msg.id !== undefined) {
            const p = this.pending.get(msg.id);
            if (!p) return;
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new XhsError('CDP_ERROR', `${p.method}: ${msg.error.message}`));
            else p.resolve(msg.result ?? {});
            return;
        }
        const set = this.handlers.get(msg.method);
        if (set) for (const fn of [...set]) fn(msg.params ?? {});
    }

    send(method, params = {}, { timeoutMs = 30000 } = {}) {
        if (this.closed) return Promise.reject(new XhsError('CDP_CLOSED', `the DevTools connection is closed (${method})`));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new XhsError('CDP_TIMEOUT', `${method} did not answer within ${timeoutMs} ms`, { timedOut: true }));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer, method });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    /** Subscribe to a CDP event; returns the unsubscribe function. */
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
        throw new XhsError('PAGE_EXCEPTION', text);
    }
    return res.result?.value;
}
