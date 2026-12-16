// Page transport: every request is sent from inside a tab on the site's own origin.
//
// Why (docs/ARCHITECTURE.md §二): the Douyin-family pages load ByteDance's security SDK (bdms), which rewrites
// the page's fetch/XHR and appends a_bogus / verifyFp / fp to requests it cares about. That signature cannot
// be reproduced outside the page. A request made with the page's own XMLHttpRequest gets whatever the page's
// own requests get, and the login never leaves the browser.
//
// A request that has been handed to the page may have reached the platform even when no answer comes back,
// so any failure after that point is marked `outcomeUnknown` — callers must not treat it as "not sent".

import { CdpConnection, browserInfo, cdpEndpoint, evaluate, listPages, pageWsUrl, sleep } from './cdp.mjs';
import { DyError, authRequired } from './errors.mjs';
import { unverifiedIdentity } from './identity.mjs';
import { mediaRequestProblem } from './media-hosts.mjs';
import { isLoginUrl, pathOnly, pickTab, readyTabs, tabSummary } from './sites.mjs';
import { markWriteMayHaveLeft } from './write-plan.mjs';
import { writeBrandOf } from './write-transports.mjs';

const defaultNote = (m) => process.stderr.write(`${m}\n`);

function sameOrigin(href, origin) {
    try { return new URL(href).origin === origin; } catch { return false; }
}

function notLoggedIn(site, href, created) {
    return authRequired('NOT_LOGGED_IN',
        `the ${site.label} (${site.id}) tab is on a login page (${pathOnly(href)}); nothing was requested`,
        `Log in to ${site.label} in Chrome-Debug${created ? ' — the tab this run opened is left open for that' : ''}, then re-run.`);
}

/** Runs inside the page. Must stay self-contained: it is sent as source text. */
export function pageStateProbe() {
    const isNative = (f) => {
        try { return Function.prototype.toString.call(f).includes('[native code]'); } catch (e) { return false; }
    };
    return {
        href: location.href,
        ready: document.readyState,
        sdk: {
            bdms: typeof window.bdms !== 'undefined',
            glue: typeof window._SdkGlueInit !== 'undefined',
            fetchPatched: !isNative(window.fetch),
        },
    };
}

/**
 * Runs inside the page. Sends one XMLHttpRequest and resolves with what came back; never rejects.
 * With `unsigned`, the request is made with the XMLHttpRequest of a fresh same-origin about:blank iframe,
 * which the page SDK has not rewritten: same cookies, no signature. Used only by sign-check.
 * An answered request also resolves `logId`: the VALUE of the answer's `x-tt-logid` header, or null when there is none (or it is empty). It is the platform's
 * trace id of that one request, not an account identifier; 抖店's goods page binds a batch write to the trace id of its latest list answer (fxg sku-list
 * readJsonWithLogId, fxg stock-set). It is the only header value handed out besides the content type: `headerNames` stays names only. A request that was not
 * answered (error, timeout, abort, not sent) has no `logId` key.
 */
export function pageRequest(p) {
    return new Promise((resolve) => {
        const isNative = (f) => {
            try { return Function.prototype.toString.call(f).includes('[native code]'); } catch (e) { return false; }
        };
        let XHR = XMLHttpRequest;
        let frame = null;
        let iframeXhrNative = null;
        if (p.unsigned) {
            try {
                frame = document.createElement('iframe');
                frame.style.display = 'none';
                document.documentElement.appendChild(frame);
                XHR = frame.contentWindow.XMLHttpRequest;
                iframeXhrNative = isNative(XHR.prototype.open) && isNative(XHR.prototype.send);
            } catch (e) {
                if (frame) frame.remove();
                resolve({ sent: false, error: 'could not create the unsigned request context: ' + ((e && e.message) || e) });
                return;
            }
        }
        let settled = false;
        const done = (r) => {
            if (settled) return;
            settled = true;
            if (frame) frame.remove();
            r.iframeXhrNative = iframeXhrNative;
            resolve(r);
        };
        let x;
        try {
            x = new XHR();
            x.open(p.method, p.url, true);
            // Same rule as fetch's default "same-origin": cookies always go to the tab's own origin; a
            // cross-origin request carries them only when asked (the servers answer credentialed CORS differently).
            x.withCredentials = p.withCredentials === true;
            x.timeout = p.timeoutMs;
            // A file upload (p.multipart) lets the browser write the multipart Content-Type with its boundary: one offered here would break it.
            for (const [k, v] of p.headers) {
                if (p.multipart && String(k).toLowerCase() === 'content-type') continue;
                x.setRequestHeader(k, v);
            }
        } catch (e) {
            done({ sent: false, error: String((e && e.message) || e) });
            return;
        }
        x.onload = () => done({
            sent: true, status: x.status, responseURL: x.responseURL,
            contentType: x.getResponseHeader('content-type'), text: x.responseText,
            logId: x.getResponseHeader('x-tt-logid') || null,
            // Names only: the caller looks for the platform's verification header, never at a value.
            headerNames: x.getAllResponseHeaders().split(/\r?\n/).map((l) => l.split(':')[0].trim().toLowerCase()).filter(Boolean),
        });
        x.onerror = () => done({ sent: true, networkError: true, status: x.status });
        x.ontimeout = () => done({ sent: true, timedOut: true });
        x.onabort = () => done({ sent: true, aborted: true });
        try {
            let payload = p.body === null || p.body === undefined ? null : p.body;
            if (p.multipart) {
                // A file upload: the page builds the FormData the way its own upload code does (the fields in order, the file as a File with its own name and
                // type); the browser writes the multipart body and its Content-Type. Failing to build it means nothing was handed to the network: sent false.
                const form = new FormData();
                for (const part of p.multipart.parts) {
                    if (part.file) {
                        const bin = atob(part.file.base64);
                        const bytes = new Uint8Array(bin.length);
                        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                        form.append(part.name, new File([bytes], part.file.name, { type: part.file.type }));
                    } else {
                        form.append(part.name, part.value);
                    }
                }
                payload = form;
            }
            x.send(payload);
        } catch (e) {
            done({ sent: false, error: String((e && e.message) || e) });
        }
    });
}

/**
 * Runs inside the page. Sends ONE media request — the upload of a file to the VOD API hosts or to the store host their answer names (see media-hosts.mjs for what such a request may be) —
 * with the native XMLHttpRequest of a fresh same-origin about:blank iframe, which the page's security SDK has not rewritten, and resolves with what came back; never rejects. The
 * request is made without credentials, always: there is no payload field that could ask for them. The body is built before anything is opened, so a body that cannot be built is a request
 * that never started (`sent: false`). The answer's text is cut at 256 KiB (`truncated` says so). Must stay self-contained: it is sent as source text.
 * The payload: { method, url, headers: [[name, value]], timeoutMs, text, base64, emptyForm } — at most one of the three body fields is given.
 */
export function mediaRequest(p) {
    return new Promise((resolve) => {
        const isNative = (f) => {
            try { return Function.prototype.toString.call(f).includes('[native code]'); } catch (e) { return false; }
        };
        let frame = null;
        let iframeXhrNative = null;
        let settled = false;
        const done = (r) => {
            if (settled) return;
            settled = true;
            if (frame) frame.remove();
            r.iframeXhrNative = iframeXhrNative;
            resolve(r);
        };
        let body = null;
        try {
            if ((p.text !== null && typeof p.text !== 'string') || (p.base64 !== null && typeof p.base64 !== 'string')) throw new Error('the body is not text');
            if ([p.text !== null, p.base64 !== null, p.emptyForm === true].filter(Boolean).length > 1) throw new Error('more than one body');
            if (p.base64 !== null) {
                const bin = atob(p.base64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                body = bytes;
            } else if (p.emptyForm === true) {
                body = new FormData();
            } else if (p.text !== null) {
                body = p.text;
            }
        } catch (e) {
            done({ sent: false, error: 'could not build the body: ' + ((e && e.message) || e) });
            return;
        }
        let x;
        try {
            frame = document.createElement('iframe');
            frame.style.display = 'none';
            document.documentElement.appendChild(frame);
            const XHR = frame.contentWindow.XMLHttpRequest;
            iframeXhrNative = isNative(XHR.prototype.open) && isNative(XHR.prototype.send);
            x = new XHR();
            x.open(p.method, p.url, true);
            x.withCredentials = false;
            x.timeout = p.timeoutMs;
            for (const [k, v] of p.headers) x.setRequestHeader(k, v);
        } catch (e) {
            done({ sent: false, error: String((e && e.message) || e) });
            return;
        }
        x.onload = () => {
            const text = x.responseText;
            done({
                sent: true, status: x.status, responseURL: x.responseURL, contentType: x.getResponseHeader('content-type'), text: text.slice(0, 262144), truncated: text.length > 262144,
                headerNames: x.getAllResponseHeaders().split(/\r?\n/).map((l) => l.split(':')[0].trim().toLowerCase()).filter(Boolean),
            });
        };
        x.onerror = () => done({ sent: true, networkError: true, status: x.status });
        x.ontimeout = () => done({ sent: true, timedOut: true });
        x.onabort = () => done({ sent: true, aborted: true });
        try {
            x.send(body);
        } catch (e) {
            done({ sent: false, error: String((e && e.message) || e) });
        }
    });
}

/**
 * What the page actually put on the wire for our request, from the DevTools network events: which query
 * parameters were added beyond the ones we sent (a_bogus, verifyFp, …) and the request header names.
 * Names only — values are never kept.
 */
export function describeSigning(observed, sentUrl, method) {
    const sent = new URL(sentUrl);
    const sentParams = [...sent.searchParams.entries()];
    const sentKeys = new Set(sentParams.map(([k]) => k));
    const matches = observed.filter((o) => {
        if (o.method !== method) return false;
        let u;
        try { u = new URL(o.url); } catch { return false; }
        if (u.origin + u.pathname !== sent.origin + sent.pathname) return false;
        return sentParams.every(([k, v]) => u.searchParams.getAll(k).includes(v));
    });
    if (matches.length === 0) return { observed: false, candidates: observed.length };
    const o = matches[matches.length - 1];
    const u = new URL(o.url);
    const addedParams = [...new Set([...u.searchParams.keys()].filter((k) => !sentKeys.has(k)))];
    return {
        observed: true,
        ambiguous: matches.length > 1,
        addedParams,
        aBogus: addedParams.includes('a_bogus'),
        headerNames: [...o.headerNames].sort(),
        ...(o.requestId !== undefined ? { requestId: o.requestId } : {}),
    };
}

export class PageTransport {
    /**
     * @param {object} p
     * @param {object} p.site           a SITES entry
     * @param {string} [p.endpoint]     CDP endpoint (DY_CDP_ENDPOINT, default http://127.0.0.1:9222)
     * @param {boolean} [p.openIfMissing] open a background tab on site.home when none is open (default true)
     * @param {number} [p.stateTimeoutMs] how long a read of the tab's own address may take (default 10000): a tab Chrome has frozen never answers it
     */
    constructor({ site, endpoint = cdpEndpoint(), openIfMissing = true, allowLoginPage = false, loadTimeoutMs = 30000, settleMs = 2000, stateTimeoutMs = 10000, note = defaultNote, ledger = null, bigMessages = false }) {
        this.kind = 'page';
        // The DevTools messages of a run that intercepts requests can be huge (a paused request carries its body twice): it takes the client without Node's 128 MiB message limit.
        this.bigMessages = bigMessages;
        this.ledger = ledger;
        this.requests = 0;
        this.site = site;
        this.endpoint = endpoint;
        this.openIfMissing = openIfMissing;
        // Use a tab that sits on the site's login page. Only for the public endpoints a login page itself calls.
        this.allowLoginPage = allowLoginPage;
        this.loadTimeoutMs = loadTimeoutMs;
        this.stateTimeoutMs = stateTimeoutMs;
        this.settleMs = settleMs; // how long a freshly opened tab's URL must stay put before it counts as loaded
        this.note = note;
        this.conn = null;
        this.connecting = null; // the connection attempt in flight, shared by everyone who asks meanwhile (connect())
        this.attempt = null; // the token of the attempt in flight: close() takes it away, and an attempt that finds it gone closes what it opened
        this.captureUsers = 0; // the requests in flight that use the network capture (Network.enable): the first turns it on, the last turns it off
        this.captureReady = null; // whether the capture that is on now could be turned on (what every request in flight waits for)
        this.tab = null;
        this.state = null;
        // How many usable tabs of the site were open when this transport connected to one, and on how many advertiser accounts (counts only, see tabSummary):
        // the first tab the browser lists is the one used, and for 千川 it decides which account a run acts as.
        this.tabInfo = null;
    }

    async connect() {
        if (this.conn) return this;
        // A transport whose identity was checked (identity-guard.mjs sets identityCheck) and was then closed is not the transport that was checked: a new connection goes
        // through pickTab again and could be another tab, another login, with the old MATCH still on it. It is refused, before anything is connected to or sent.
        if (this.identityClosed) {
            throw new DyError('CDP_CLOSED', 'this transport\'s identity check was made on a connection that is closed; a new connection could be another tab or another login, which was not checked; nothing was sent',
                { hint: 'Run the command again: it makes its own transport and checks it.' });
        }
        // Requests started together on a fresh transport (a write command reads its targets a few at a time) all come here: they share
        // ONE attempt — one connection, at most one background tab. A failed attempt is shared by those who were waiting for it and is
        // not remembered: the next call tries again — and what it left behind is dropped: a tab that was refused AFTER the socket opened (its page is a login page, or
        // another site) must not stay connected, or the next request would be sent from the tab that was just refused.
        this.connecting ??= this.#connect().catch((err) => {
            this.conn?.close();
            this.conn = null;
            this.tab = null;
            this.state = null;
            this.tabInfo = null;
            throw err;
        }).finally(() => { this.connecting = null; });
        await this.connecting;
        return this;
    }

    /** close() was called while this attempt was in flight: what it opened is closed, and the request that asked for it is refused (nothing was sent). */
    #stillWanted(attempt) {
        if (this.attempt === attempt) return;
        this.conn?.close();
        this.conn = null;
        throw new DyError('CDP_CLOSED', 'the transport was closed while its connection to the tab was being made; nothing was sent');
    }

    async #connect() {
        const attempt = {};
        this.attempt = attempt;
        // A tab another DevTools client is attached to has no webSocketDebuggerUrl: it cannot be connected to, and is not a tab of this run (the next one is, or none).
        const listed = await listPages(this.endpoint);
        const pages = listed.filter((p) => typeof p.webSocketDebuggerUrl === 'string' && p.webSocketDebuggerUrl !== '');
        const { ready, login } = pickTab(pages, this.site);
        // A login tab is used (for the public endpoints a login page itself calls) only when it is on the site's own origin: one on its SSO host is reported, never used.
        const usable = ready ?? (this.allowLoginPage && login && new URL(login.url).origin === this.site.origin ? login : null);
        if (usable) {
            // How many OTHER tabs of the site are open: `capture` tells the operator which tab it watches and that these are not covered. A tab another client holds is one of them (it is
            // a tab of the site whose requests this run does not see), so it is counted from the whole list, not only from the tabs this run could connect to.
            this.siblings = listed.filter((p) => p !== usable && sameOrigin(p.url, this.site.origin)).length;
            this.conn = await CdpConnection.open(usable.webSocketDebuggerUrl, { raw: this.bigMessages });
            this.#stillWanted(attempt);
            this.tab = { targetId: usable.id, created: false };
            this.#noteTabs(ready === null ? [] : readyTabs(pages, this.site));
            this.#accept(await this.#readOpenTab(usable));
            return this;
        }
        if (login && this.site.needsLogin) throw notLoggedIn(this.site, login.url, false);
        if (!this.openIfMissing) {
            throw new DyError('NO_SITE_TAB', `no ${this.site.label} (${this.site.id}) tab is open in the debugged Chrome`,
                { hint: 'Open the site in Chrome-Debug, or drop --no-open to let the tool open a background tab.' });
        }
        const info = await browserInfo(this.endpoint);
        const browser = await CdpConnection.open(info.webSocketDebuggerUrl);
        let targetId;
        try {
            ({ targetId } = await browser.send('Target.createTarget', { url: this.site.home, background: true, newWindow: false }));
        } finally {
            browser.close();
        }
        this.tab = { targetId, created: true };
        this.note(`opened a background tab on ${this.site.home} (left open for reuse)`);
        this.conn = await CdpConnection.open(pageWsUrl(this.endpoint, targetId), { raw: this.bigMessages });
        this.#stillWanted(attempt);
        this.#accept(await this.#waitLoaded());
        return this;
    }

    /**
     * Says how many usable tabs the site has open — and, for 千川, on how many different advertiser accounts — in `describe()` (only when there is more than one tab)
     * and, when the accounts differ, once on stderr: the tab the browser lists first is the one this transport uses, and for 千川 it decides which account a run
     * acts as, unless --aavid names one. Counts only: an account id is never printed.
     */
    #noteTabs(tabs) {
        this.tabInfo = tabs.length === 0 ? null : tabSummary(tabs, this.site);
        if (this.tabInfo?.accounts > 1) {
            this.note(`note: ${this.tabInfo.candidates} 千川 tabs are open, on ${this.tabInfo.accounts} different advertiser accounts; a run acts as the account of the tab the `
                + 'browser lists first unless --aavid names one (a write refuses to guess). Close the tabs of the other accounts, or pass --aavid.');
        }
    }

    /**
     * Open a NEW background tab at `url` (on the site's origin), run `beforeNavigate(conn)` on it first —
     * so network capture sees the page's very first request — then navigate and wait until it settles.
     * The tab is this run's own: closeCreatedTab() closes it. A login page is reported, not thrown, so a
     * capture can still record what the login wall sent.
     */
    async openFresh(url, { beforeNavigate = null } = {}) {
        if (this.conn) throw new DyError('INTERNAL', 'openFresh on a transport that is already connected');
        this.closingTab = null; // (a tab of an earlier openFresh has been closed or given up)
        if (new URL(url).origin !== this.site.origin) {
            throw new DyError('USAGE', `${url} is not on ${this.site.origin}`, { exitCode: 2 });
        }
        const info = await browserInfo(this.endpoint);
        const browser = await CdpConnection.open(info.webSocketDebuggerUrl);
        let targetId;
        try {
            ({ targetId } = await browser.send('Target.createTarget', { url: 'about:blank', background: true, newWindow: false }));
        } finally {
            browser.close();
        }
        this.tab = { targetId, created: true, closeAfter: true };
        this.conn = await CdpConnection.open(pageWsUrl(this.endpoint, targetId), { raw: this.bigMessages });
        if (beforeNavigate) await beforeNavigate(this.conn);
        await this.conn.send('Page.navigate', { url });
        const state = await this.#waitLoaded();
        this.state = state;
        return { onLoginPage: isLoginUrl(state.href), page: pathOnly(state.href), sdk: state.sdk };
    }

    /**
     * Close the tab openFresh() created. Never touches a tab the operator opened. The tab is closed over the browser's own connection BEFORE the page connection is dropped:
     * Chrome lets what is paused on a page connection go when that connection closes (measured: a write that was paused and never answered reached the server when the
     * connection was dropped first — although the tab was closed right after — and did not when the tab was closed first). One attempt, however many ask (the end of a run and an
     * interrupt can both). Resolves true when Chrome closed the tab, false when it could not (said, with the tab's id: it is still open), null when this transport opened none.
     */
    closeCreatedTab() {
        if (!this.tab?.closeAfter) return Promise.resolve(null);
        this.closingTab ??= (async () => {
            const { targetId } = this.tab;
            let closed = false;
            try {
                const info = await browserInfo(this.endpoint);
                const browser = await CdpConnection.open(info.webSocketDebuggerUrl);
                try {
                    await browser.send('Target.closeTarget', { targetId });
                    closed = true;
                } finally {
                    browser.close();
                }
            } catch (err) {
                this.note(`could not close the tab this run opened (target ${String(targetId).slice(0, 8)}): ${err.message}; it is still open`);
            }
            this.close();
            this.tab = null;
            return closed;
        })();
        return this.closingTab;
    }

    async pageState() {
        return evaluate(this.conn, `(${pageStateProbe.toString()})()`, { timeoutMs: this.stateTimeoutMs });
    }

    /**
     * The state of a tab that was ALREADY open. Chrome freezes a background tab that stays idle: a frozen tab holds every Runtime.evaluate without an answer, so the read of
     * its address runs into the timeout. That is said as what it is, not as a bare CDP timeout; the tab is not touched (not woken, not closed, not navigated), no other open
     * tab is used in its place and no tab is opened instead (the operator chooses: wake it, close it, or read over HTTP), and nothing was sent.
     */
    async #readOpenTab(tab) {
        try {
            return await this.pageState();
        } catch (err) {
            if (err?.code !== 'CDP_TIMEOUT') throw err;
            this.conn?.close();
            this.conn = null;
            this.tab = null;
            throw new DyError('TAB_UNRESPONSIVE', `the open ${this.site.label} (${this.site.id}) tab ${String(tab.id).slice(0, 8)} did not answer a read of its own address within ${this.stateTimeoutMs} ms `
                + '(Chrome freezes background tabs that stay idle); nothing was sent',
            { hint: 'Bring that tab to the front once so Chrome wakes it, or close it so the tool opens its own background tab; or read with --transport http (saved session, reads only). The tool does not wake, close or replace the tab itself.' });
        }
    }

    /** Evaluate a read-only expression in the site tab (connecting first), e.g. to read the account id from its URL. */
    async evaluate(expression, { timeoutMs = 10000 } = {}) {
        await this.connect();
        return evaluate(this.conn, expression, { timeoutMs });
    }

    #accept(state) {
        if (!state?.href) throw new DyError('PAGE_UNREADABLE', `could not read the state of the ${this.site.id} tab`);
        if (isLoginUrl(state.href)) {
            if (this.site.needsLogin && !this.allowLoginPage) throw notLoggedIn(this.site, state.href, this.tab?.created);
        } else if (new URL(state.href).origin !== this.site.origin) {
            throw new DyError('OFF_SITE', `the ${this.site.id} tab is now on ${pathOnly(state.href)}, not ${this.site.origin}`,
                { hint: 'Navigate it back to the site, or close it and re-run to let the tool open one.' });
        }
        this.state = state;
    }

    /** Wait until a freshly opened tab has finished loading and its URL has stopped changing (SPA redirects). */
    async #waitLoaded() {
        const deadline = Date.now() + this.loadTimeoutMs;
        let last = null;
        let stableSince = 0;
        while (Date.now() < deadline) {
            let state = null;
            try {
                state = await this.pageState();
            } catch {
                // navigating: the execution context was replaced mid-call
            }
            if (state && state.ready === 'complete') {
                if (state.href !== last) {
                    last = state.href;
                    stableSince = Date.now();
                } else if (Date.now() - stableSince >= this.settleMs) {
                    return state;
                }
            } else {
                last = null;
            }
            await sleep(300);
        }
        throw new DyError('PAGE_LOAD_TIMEOUT', `the ${this.site.id} tab did not settle within ${this.loadTimeoutMs} ms`);
    }

    /**
     * The network capture for one request. Requests started together (a write command reads its targets a few at a time) share it: the first turns
     * it on, the others wait for that, and the last one to finish turns it off — a request that finishes first must not blind the ones still going.
     * Resolves with whether the capture is on; one that cannot be turned on is said once and the next request tries again.
     */
    async #captureOn() {
        this.captureUsers += 1;
        if (this.captureUsers === 1) {
            this.captureReady = this.conn.send('Network.enable', {}, { timeoutMs: 10000 }).then(() => true, (err) => {
                this.note(`network capture unavailable, signing will not be reported: ${err.message}`);
                return false;
            });
        }
        return this.captureReady;
    }

    async #captureOff(wasOn) {
        this.captureUsers -= 1;
        if (this.captureUsers === 0 && wasOn) await this.conn?.send('Network.disable', {}, { timeoutMs: 5000 }).catch(() => {});
    }

    /**
     * Send one request from the page. Resolves with { sent, status, responseURL, text, …, signing }.
     * A CDP failure after the request was handed over is thrown with outcomeUnknown = true.
     */
    async request(req, { unsigned = false, timeoutMs = 30000, credentials = 'same-origin', purpose = 'request' } = {}) {
        // The page of this site makes the request, for this site: a URL on another origin (a hand-built request, a `//host/x` that resolved to a host) is not something this
        // transport sends — the same origins --path is held to (sites.mjs resolveRequestUrl). Nothing is connected to, nothing is handed to the page, nothing is counted.
        const origin = new URL(req.url).origin;
        const allowed = [this.site.origin, ...(this.site.extraOrigins ?? [])];
        if (!allowed.includes(origin)) {
            throw new DyError('USAGE', `${origin} is not an origin the ${this.site.id} page calls; nothing was sent`, { exitCode: 2, hint: `Allowed for ${this.site.id}: ${allowed.join(', ')}.` });
        }
        await this.connect();
        // The browser closed the connection (the tab went away, DevTools was detached) before this request was handed over: nothing can have been
        // sent, and that is said as it is — not as "handed over, outcome unknown" (the request is not counted, so a write reads as not sent, with
        // proof). No reconnect: the identity check and the account this run reads were made on THIS tab.
        if (this.conn.closed) {
            throw new DyError('CDP_CLOSED', 'the DevTools connection to the tab was closed before the request was handed over; nothing was sent',
                { hint: 'The tab was closed or DevTools was detached; re-run.' });
        }
        // Counted and recorded once it was handed to the network: null is a lost connection to the page after the
        // hand-over (it may have gone out); a result that was never sent counts for nothing. `purpose` is only the
        // ledger's label ("identity-precheck" for the identity request that runs before a command's own request).
        const record = (r) => {
            // Only a result that says `sent: false` (the page could not start the request) counts for nothing; one that says nothing may have left.
            if (r !== null && r.sent === false) return;
            this.requests += 1;
            this.ledger?.({
                transport: 'page', site: this.site.id, method: req.method, url: req.url, status: r?.status ?? null,
                answered: Boolean(r?.sent && !r.networkError && !r.timedOut && !r.aborted), purpose: unsigned ? 'unsigned-request' : purpose,
            });
        };
        const target = new URL(req.url);
        const base = target.origin + target.pathname;
        const observed = [];
        const failures = new Map();
        const off = this.conn.on('Network.requestWillBeSent', (p) => {
            const u = p.request?.url;
            if (typeof u !== 'string' || !u.startsWith(base)) return;
            observed.push({ requestId: p.requestId, url: u, method: p.request.method, headerNames: Object.keys(p.request.headers ?? {}) });
        });
        const offFail = this.conn.on('Network.loadingFailed', (p) => {
            failures.set(p.requestId, {
                errorText: p.errorText ?? null,
                ...(p.blockedReason ? { blockedReason: p.blockedReason } : {}),
                ...(p.corsErrorStatus ? { corsError: p.corsErrorStatus.corsError } : {}),
            });
        });
        const networkOn = await this.#captureOn();
        const payload = {
            method: req.method, url: req.url, headers: req.headers, body: req.body, timeoutMs, unsigned,
            withCredentials: credentials === 'include',
            ...(req.multipart ? { multipart: req.multipart } : {}),
        };
        let result;
        try {
            result = await evaluate(this.conn, `(${pageRequest.toString()})(${JSON.stringify(payload)})`,
                { timeoutMs: timeoutMs + 5000 });
            // loadingFailed can arrive just after the XHR's own error event.
            if (result?.networkError) await sleep(200);
        } catch (err) {
            record(null);
            err.outcomeUnknown = true;
            throw err;
        } finally {
            off();
            offFail();
            await this.#captureOff(networkOn);
        }
        // The page answered with nothing usable: the request was handed over, so it counts and its outcome is unknown. (A write's proof
        // of "not sent" is that this count did not move, so a request that may have left must never fall out of it.)
        if (result === null || typeof result !== 'object') {
            record(null);
            throw Object.assign(new DyError('PAGE_NO_RESULT', 'the page returned no result for the request; whether it reached the platform is unknown'), { outcomeUnknown: true });
        }
        result.signing = networkOn ? describeSigning(observed, req.url, req.method) : { observed: false, captureOff: true };
        if (result.signing.requestId !== undefined && failures.has(result.signing.requestId)) {
            result.networkFailure = failures.get(result.signing.requestId);
        }
        // The page says it never started the request, but the network events show it going out (the page's own SDK wraps XMLHttpRequest, and
        // send() may throw after the dispatch): the request may have left. The page's word does not stand against what the network saw.
        if (result.sent === false && result.signing.observed === true) {
            Object.assign(result, {
                sent: true, networkError: true, contradictedNotSent: 'the page reported sent:false, but the DevTools network events show the request',
            });
        }
        record(result);
        return result;
    }

    /**
     * True: a request that carries `multipart` — { parts: [{ name, value } | { name, file: { name, type, base64 } }] } — is sent from the page as a FormData (see
     * pageRequest). A command that uploads a file checks this before it sends; a transport without it sends a POST with no body.
     */
    get supportsMultipart() {
        return true;
    }

    /**
     * True: requestMedia() can send a media request — a raw-bytes, text or empty-form body to the VOD hosts or the store host their answer names. A command that uploads video or audio checks
     * this before it sends; a transport without it (HTTP) makes the target BLOCKED and nothing is sent.
     */
    get supportsBinary() {
        return true;
    }

    /**
     * The second way this transport sends (decision D1/D5 of the media-upload build): ONE media request, cookie-less, from the native XMLHttpRequest of a fresh iframe of the tab, with no
     * network capture. It is held to media-hosts.mjs BEFORE anything is handed to the page: https only, the two VOD hosts or the store host the caller names (`uploadHost`, which must pass the
     * host pattern), headers that are neither the browser's nor the 千川 page's own, a body of a known kind up to 20 MiB, GET or POST. It sends only through a write transport made for a run
     * started with --execute (makeWriteTransport): a read command's transport refuses it. request() is not widened — a VOD origin is still not an origin the 千川 page calls.
     * Counted and recorded once it was handed over, as request() does; a failure after that is `outcomeUnknown`.
     * @param {{method: 'GET'|'POST', url: string, headers: Array<[string, string]>, body: {kind: 'none'|'empty-form'|'text'|'bytes', text?: string, bytes?: Uint8Array}}} req
     * @param {{timeoutMs?: number, purpose?: string, uploadHost?: string|null}} [options]
     */
    async requestMedia(req, { timeoutMs = 30000, purpose = 'media', uploadHost = null } = {}) {
        const refuse = (why, hint = '') => new DyError('USAGE', `${why}; nothing was sent`, { exitCode: 2, ...(hint ? { hint } : {}) });
        if (writeBrandOf(this)?.execute !== true) {
            throw refuse('a media request is sent only through a write transport made for a run started with --execute (a command takes it from makeWriteTransport)');
        }
        const problem = mediaRequestProblem(req, { uploadHost });
        if (problem !== null) throw refuse(problem, 'A media request goes to the VOD API hosts or to the store host the apply answer named, over https, and nowhere else.');
        if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1 - 5000) {
            throw refuse(`the timeout is a whole number of milliseconds from 1 to ${2 ** 31 - 1 - 5000} (what a timer can hold, less the 5 seconds the page transport adds)`);
        }
        await this.connect();
        if (this.conn.closed) {
            throw new DyError('CDP_CLOSED', 'the DevTools connection to the tab was closed before the request was handed over; nothing was sent',
                { hint: 'The tab was closed or DevTools was detached; re-run.' });
        }
        const record = (r) => {
            if (r !== null && r.sent === false) return;
            this.requests += 1;
            this.ledger?.({
                transport: 'page', site: this.site.id, method: req.method, url: new URL(req.url).href, status: r?.status ?? null,
                answered: Boolean(r?.sent && !r.networkError && !r.timedOut && !r.aborted), purpose,
            });
        };
        const { body } = req;
        // what was validated is what is sent: the normalised href of the URL that passed, not the caller's string (a host in capitals, a character the parser would rewrite)
        const href = new URL(req.url).href;
        const payload = {
            method: req.method, url: href, headers: req.headers.map(([k, v]) => [k, v]), timeoutMs,
            text: body.kind === 'text' ? body.text : null,
            base64: body.kind === 'bytes' ? Buffer.from(body.bytes.buffer, body.bytes.byteOffset, body.bytes.byteLength).toString('base64') : null,
            emptyForm: body.kind === 'empty-form',
        };
        let result;
        // a POST that is handed to the page may leave, whether or not its answer ever comes back: a crash after it must still say that a write may have reached the platform (review finding S-03)
        if (req.method === 'POST') markWriteMayHaveLeft(this);
        try {
            result = await evaluate(this.conn, `(${mediaRequest.toString()})(${JSON.stringify(payload)})`, { timeoutMs: timeoutMs + 5000 });
        } catch (err) {
            record(null);
            err.outcomeUnknown = true;
            throw err;
        }
        if (result === null || typeof result !== 'object') {
            record(null);
            throw Object.assign(new DyError('PAGE_NO_RESULT', 'the page returned no result for the request; whether it reached the platform is unknown'), { outcomeUnknown: true });
        }
        record(result);
        return result;
    }

    /** For results: which transport answered and how many requests it sent (page loads the tab made itself are not counted). */
    describe() {
        return {
            kind: 'page', pageSignature: true, platformRequests: this.requests,
            ...(this.tabInfo !== null && this.tabInfo.candidates > 1 ? { tabs: this.tabInfo } : {}),
            // The account is whatever the operator's tab is logged in as. Unless this run asked the platform who that is
            // (identity-guard.mjs sets identityCheck; `session identity` sets identityAsked), it was not asked.
            ...(this.identityAsked ? {} : { identity: this.identityCheck ?? unverifiedIdentity({ source: 'page tab' }) }),
        };
    }

    close() {
        this.attempt = null;
        // What an identity check vouched for was the connection it was made on (see connect()).
        if (this.identityCheck) this.identityClosed = true;
        this.conn?.close();
        this.conn = null;
    }
}
