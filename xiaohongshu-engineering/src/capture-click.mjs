// `capture --click`: operate the page a little while recording, with the NETWORK LAYER as the guard.
//
// Why it is safe to click at all: the click is a stranger's — a page can hang anything on a button — so nothing here relies on picking the right button. Every request the page sends
// while the clicks run is paused in the browser (CDP Fetch) and let through only when it is a read: a GET whose path does not name a change, or a POST registered in
// src/read-guard.mjs with the body it was registered with. Anything else is failed with BlockedByClient BEFORE it leaves the browser and is listed by name in the result — that list is
// also how a new endpoint is found: the page asked for it, nothing sent it. A decision that cannot be made (a body that cannot be read, a URL that does not parse) is a block.
// Channels that are not requests are closed too: a JavaScript dialog (confirm / alert) is dismissed, WebSocket.send is replaced by a counter, and window.open returns nothing.
// Checked against the real browser (VALIDATION F56): a POST, a keepalive fetch, a sendBeacon and a Worker's fetch were each paused and failed BlockedByClient before leaving.
//
// What it does not do: it never runs in a tab the operator opened (the command refuses without --url), and it types nothing — a click is a click on the element whose text or
// selector was given. The element's own text is not returned (it can be a business number); the tag and how many elements matched are. Not covered, said in the help: a frame of
// another origin (its requests are another target's), a service worker, and a popup the browser itself blocks anyway (a script's click carries no user activation).

import { evaluate, sleep } from './cdp.mjs';
import { usageError } from './errors.mjs';
import { isReadRequest } from './read-guard.mjs';
import { isSiteUrl } from './sites.mjs';

/** How long the page gets after a click to send what the click makes it send. */
export const DEFAULT_CLICK_WAIT_MS = 2500;
export const MAX_CLICK_WAIT_MS = 30_000;
/** At most this many clicks in one capture: it is a probe of a page, not a script. */
export const MAX_CLICKS = 12;

/**
 * `text=近30天` (the deepest visible element whose text is exactly that) or `css=.pager .next` (the first visible match of a selector).
 * @returns {{ kind: 'text'|'css', value: string }}
 */
export function parseClickSpec(text) {
    const m = /^(text|css)=([\s\S]+)$/.exec(String(text ?? ''));
    const value = m ? (m[1] === 'text' ? m[2].replace(/\s+/g, ' ').trim() : m[2].trim()) : '';
    if (!m || value === '') throw usageError(`--click ${JSON.stringify(String(text ?? ''))}: write text=<the element's visible text> or css=<a selector>`);
    return { kind: m[1], value };
}

/**
 * The function that runs INSIDE the page: find the element and click it. It is stringified and evaluated there, so it uses only what a page has.
 * Returns { matched, count, tag }.
 */
export function pageFindAndClick(kind, value) {
    const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
    let found = [];
    if (kind === 'css') {
        found = [...document.querySelectorAll(value)].filter(visible);
    } else {
        // the deepest elements: one whose child already has the same text is not it — the click goes to the innermost, and bubbles up to whatever listens
        found = [...document.querySelectorAll('body *')].filter((el) => visible(el) && norm(el.textContent) === value && ![...el.children].some((c) => norm(c.textContent) === value));
    }
    if (found.length === 0) return { matched: false, count: 0, tag: null };
    const el = found[0];
    el.scrollIntoView({ block: 'center' });
    el.click();
    return { matched: true, count: found.length, tag: String(el.tagName).toLowerCase() };
}

/**
 * May this request, paused in the browser, go on? Pure.
 *   · not http(s) (data:, blob:)               → yes, it is not a network request
 *   · GET / HEAD / OPTIONS                      → yes, unless it is a covered site's path that names a change (create_x, delete_x, export_x …)
 *   · POST to a covered site                    → yes only when it is a registered read query with exactly its registered body
 *   · anything else (PUT, PATCH, DELETE, a POST to another host, a body that could not be read) → no
 * @returns {{ allow: boolean, reason?: string }}
 */
export function guardDecision(request) {
    const method = String(request?.method ?? 'GET').toUpperCase();
    let u;
    try { u = new URL(request?.url); } catch { return { allow: false, reason: 'the URL does not parse' }; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { allow: true };
    const own = isSiteUrl(request.url);
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
        if (own && method === 'GET' && !isReadRequest('GET', u.pathname, null, u.search)) return { allow: false, reason: 'a GET whose path names a change' };
        return { allow: true };
    }
    if (own && method === 'POST' && isReadRequest('POST', u.pathname, request.postData ?? null, u.search)) return { allow: true };
    if (!own) return { allow: false, reason: `${method} to a host that is not a covered site` };
    return { allow: false, reason: `${method} that is not a registered read query` };
}

/**
 * The script that runs in the page before anything else, for the channels that are not HTTP requests: WebSocket.send counts and sends nothing (a click must not be able to
 * write over a socket), and window.open opens nothing (a click must not open a second tab this run does not watch).
 */
export const PAGE_STUB = '(() => { '
    + 'try { window.__xhsWsSendsBlocked = 0; WebSocket.prototype.send = function () { window.__xhsWsSendsBlocked += 1; }; } catch (e) { /* no WebSocket here */ } '
    + 'try { window.__xhsPopupsBlocked = 0; window.open = function () { window.__xhsPopupsBlocked += 1; return null; }; } catch (e) { /* no window here */ } '
    + '})();';

/**
 * Install the stub for every document this tab loads from now on. Call before navigating. Page.enable comes first: on a tab this run just created the script registration is
 * accepted without it and then never runs (seen on the real browser, VALIDATION F56) — which is why the counts are read back and reported null when they cannot be.
 */
export async function installPageStub(conn) {
    await conn.send('Page.enable');
    await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_STUB });
}

/** How many sends and popups the stub swallowed in the current document: { webSocketSends, popups }, each null when the page could not say. */
export async function pageStubCounts(conn, evalFn = evaluate) {
    try {
        const v = await evalFn(conn, '({ ws: window.__xhsWsSendsBlocked ?? null, popups: window.__xhsPopupsBlocked ?? null })', { timeoutMs: 5000 });
        const num = (n) => (typeof n === 'number' ? n : null);
        return { webSocketSends: num(v?.ws), popups: num(v?.popups) };
    } catch { return { webSocketSends: null, popups: null }; }
}

/**
 * Start pausing every request of this tab and deciding it with `decide`. A throw anywhere is a block: the request does not go.
 * @param {{ send: Function, on: Function }} conn
 * @param {{ onBlocked?: Function, onDialog?: Function, decide?: Function }} [hooks]
 * @returns {Promise<{ stop: () => Promise<void> }>}
 */
export async function installClickGuard(conn, { onBlocked = null, onDialog = null, decide = guardDecision } = {}) {
    const fail = async (requestId) => { try { await conn.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); } catch { /* the page is gone */ } };
    const offPaused = conn.on('Fetch.requestPaused', (p) => {
        void (async () => {
            const requestId = p?.requestId;
            if (typeof requestId !== 'string') return;
            try {
                const request = { method: p.request?.method, url: p.request?.url, postData: p.request?.postData ?? null };
                if (request.postData === null && p.request?.hasPostData && typeof p.networkId === 'string') {
                    try { request.postData = (await conn.send('Network.getRequestPostData', { requestId: p.networkId })).postData ?? null; } catch { /* a body nobody can read is not a registered read: decided below */ }
                }
                const d = decide(request);
                if (d.allow) { await conn.send('Fetch.continueRequest', { requestId }); return; }
                if (onBlocked) onBlocked({ networkId: p.networkId ?? null, method: String(request.method ?? '').toUpperCase(), url: request.url, type: p.resourceType ?? null, reason: d.reason ?? 'not a read' });
                await fail(requestId);
            } catch {
                await fail(requestId);
            }
        })();
    });
    // a confirm() or alert() that a click opens would stop the page and could be a "are you sure" in front of a write: it is dismissed, not accepted
    const offDialog = conn.on('Page.javascriptDialogOpening', (p) => {
        if (onDialog) onDialog({ type: p?.type ?? null });
        void conn.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });
    await conn.send('Page.enable').catch(() => {});
    await conn.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    return {
        stop: async () => {
            offPaused();
            offDialog();
            await conn.send('Fetch.disable').catch(() => {});
        },
    };
}

/**
 * Click each spec in order, waiting after each so the requests it causes are recorded before the next one. `onClick(i)` is called just before click i (so a request
 * seen from then on can be attributed to it).
 * @returns {Promise<{ index: number, kind: string, value: string, matched: boolean, count: number, tag: string|null }[]>}
 */
export async function runClicks(conn, specs, { waitMs = DEFAULT_CLICK_WAIT_MS, onClick = null, evalFn = evaluate, sleepFn = sleep } = {}) {
    const out = [];
    for (let i = 0; i < specs.length; i += 1) {
        const spec = specs[i];
        if (onClick) onClick(i);
        const r = await evalFn(conn, `(${pageFindAndClick.toString()})(${JSON.stringify(spec.kind)}, ${JSON.stringify(spec.value)})`, { timeoutMs: 10_000 });
        out.push({ index: i, kind: spec.kind, value: spec.value, matched: Boolean(r?.matched), count: Number.isInteger(r?.count) ? r.count : 0, tag: typeof r?.tag === 'string' ? r.tag : null });
        await sleepFn(waitMs);
    }
    return out;
}

/** The blocked requests as the result lists them: method, host, path, type, reason and how many — names only, never a query string or a body. */
export function summarizeBlocked(blocked) {
    const groups = new Map();
    for (const b of blocked) {
        let host = '?';
        let path = '?';
        try { const u = new URL(b.url); host = u.host; path = u.pathname; } catch { /* keep the placeholders */ }
        const key = `${b.method} ${host}${path} ${b.reason}`;
        const g = groups.get(key) ?? { method: b.method, host, path, type: b.type, reason: b.reason, count: 0 };
        g.count += 1;
        groups.set(key, g);
    }
    return [...groups.values()];
}
