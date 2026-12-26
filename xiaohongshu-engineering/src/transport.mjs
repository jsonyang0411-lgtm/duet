// Page transport: every request is sent from inside a tab on the site's own origin.
//
// Why a page (docs/ARCHITECTURE.md §二): the request carries the page's cookies, Referer, Origin and sec-fetch-*
// like a native one, and this process never reads Chrome's cookie store. It does read the signer's inputs from
// the tab — the a1 cookie, the b1 fingerprint and the ark-access-token — into its own memory to compute the
// headers; they are used for that request only and never printed or written anywhere.
//
// Unlike the Douyin pages, ark's rewritten XMLHttpRequest does not sign anything: the signing headers are
// added by the app's axios interceptor (checked live 2026-09-28). So this transport reads the few values the
// signer needs from the tab (a1 cookie, b1 fingerprint, access token), computes the headers in Node
// (src/sign.mjs, reproduced byte for byte on 78 captured requests) and hands them to the page's XHR.
//
// A request that has been handed to the page may have reached the platform even when no answer comes back,
// so any failure after that point is marked `outcomeUnknown` — callers must not treat it as "not sent".

import { CdpConnection, browserInfo, cdpEndpoint, evaluate, listPages, pageWsUrl, sleep } from './cdp.mjs';
import { XhsError, authRequired, riskControl } from './errors.mjs';
import { registerSessionSecrets } from './redact.mjs';
import { getProfile, platformFromUserAgent, profileForPath, signHeaders, wireSigning, xysInputs } from './sign.mjs';
import { canSignXys, isCaptchaUrl, isLoginUrl, otherSiteTabs, pathOnly, pickTab } from './sites.mjs';

const defaultNote = (m) => process.stderr.write(`${m}\n`);

/** How long a tab that has no access token is given to arrive at the login page (the launcher decides after the document has loaded and the URL had settled). */
export const LOGIN_REDIRECT_GRACE_MS = 8000;

/**
 * A 千帆 tab with no access token may still be on its way to the login page: the SPA redirects a few seconds after "load", so a tab that looked settled on the site's own page
 * is on customer.xiaohongshu.com/login by the time the first request is sent — and that request fails as a CORS error nobody can read (seen on a fresh Chrome profile,
 * 2026-10-15: OUTCOME_UNKNOWN instead of NOT_LOGGED_IN). Waiting a few seconds and judging by where the tab ended up is the project's rule for a login (explicit evidence: the
 * login page). Only a tab WITHOUT a token is waited for; a logged-in tab, and a site that needs no login, return at once. Returns the last state read.
 */
export async function awaitLoginRedirect(state, { needsLogin, readState, sleepFn = sleep, now = Date.now, graceMs = LOGIN_REDIRECT_GRACE_MS, pollMs = 400 }) {
    if (!needsLogin || state?.session?.accessToken !== false) return state;
    const deadline = now() + graceMs;
    let current = state;
    while (!isLoginUrl(current?.href ?? '') && !isCaptchaUrl(current?.href ?? '') && now() < deadline) {
        await sleepFn(pollMs);
        try { current = (await readState()) ?? current; } catch { /* the page is navigating: look again */ }
    }
    return current;
}

function notLoggedIn(site, href, created) {
    return authRequired('NOT_LOGGED_IN',
        `the ${site.label} (${site.id}) tab is on a login page (${pathOnly(href)}); nothing was requested`,
        `Log in to ${site.label} in Chrome-Debug${created ? ' — the tab this run opened is left open for that' : ''}, then re-run.`);
}

/** Runs inside the page. Must stay self-contained: it is sent as source text. No values leave the page. */
export function pageStateProbe() {
    const isNative = (f) => {
        try { return Function.prototype.toString.call(f).includes('[native code]'); } catch (e) { return false; }
    };
    let token = false;
    try { token = Boolean(localStorage.getItem('ark-access-token')); } catch (e) { /* storage blocked */ }
    return {
        href: location.href,
        ready: document.readyState,
        title: document.title,
        session: { accessToken: token, a1: /(?:^|;\s*)a1=/.test(document.cookie) },
        sdk: {
            mnsv2: typeof window.mnsv2 === 'function',
            fingerprintV3: typeof window.xhsFingerprintV3 !== 'undefined',
            fetchPatched: !isNative(window.fetch),
        },
    };
}

/** Runs inside the page: the values the signer needs. They are used in this process and never printed. */
export function pageSignContext() {
    const cookie = (name) => {
        const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
        return m ? decodeURIComponent(m[1]) : undefined;
    };
    const ls = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    let sc = 0;
    try { sc = Number(sessionStorage.getItem('sc')) || 0; } catch (e) { /* storage blocked */ }
    return {
        a1: cookie('a1'),
        b1: ls('b1'),
        b1b1: ls('b1b1'),
        dsllt: ls('dsllt'),
        dsl: typeof window._dsl === 'undefined' ? undefined : String(window._dsl),
        xsecplatform: typeof window.xsecplatform === 'string' ? window.xsecplatform : undefined,
        accessToken: ls('ark-access-token'),
        signCount: sc,
        userAgent: navigator.userAgent,
        mnsv2: typeof window.mnsv2 === 'function',
    };
}

export const MNSV2_MISSING = 'window.mnsv2 is not loaded in this tab';

/** Runs inside the page: the security SDK's own mnsv2 for an "xys" signature. Returns a string or an error. */
export function pageMnsv2(p) {
    try {
        if (typeof window.mnsv2 !== 'function') return { error: 'window.mnsv2 is not loaded in this tab' };
        const v = window.mnsv2(p.a, p.b, p.d);
        return typeof v === 'string' && v ? { x3: v } : { error: 'window.mnsv2 returned ' + typeof v };
    } catch (e) {
        return { error: String((e && e.message) || e) };
    }
}

/** Runs inside the page. Sends one XMLHttpRequest and resolves with what came back; never rejects. */
export function pageRequest(p) {
    return new Promise((resolve) => {
        let settled = false;
        const done = (r) => {
            if (settled) return;
            settled = true;
            resolve(r);
        };
        let x;
        try {
            x = new XMLHttpRequest();
            x.open(p.method, p.url, true);
            x.withCredentials = p.withCredentials === true;
            x.timeout = p.timeoutMs;
            for (const [k, v] of p.headers) x.setRequestHeader(k, v);
        } catch (e) {
            done({ sent: false, error: String((e && e.message) || e) });
            return;
        }
        x.onload = () => done({
            sent: true, status: x.status, responseURL: x.responseURL,
            contentType: x.getResponseHeader('content-type'),
            verify: {
                type: x.getResponseHeader('verifytype'),
                uuid: x.getResponseHeader('verifyuuid') ? true : null,
                biz: x.getResponseHeader('x-biz'),
            },
            text: x.responseText,
        });
        x.onerror = () => done({ sent: true, networkError: true, status: x.status });
        x.ontimeout = () => done({ sent: true, timedOut: true });
        x.onabort = () => done({ sent: true, aborted: true });
        try {
            x.send(p.body === null || p.body === undefined ? null : p.body);
        } catch (e) {
            done({ sent: false, error: String((e && e.message) || e) });
        }
    });
}

/**
 * What went on the wire for our request, from the DevTools network events: the request header names and
 * whether the signing headers are among them. Names only — values are never kept.
 */
export function describeWire(observed, sentUrl, method, profile) {
    const matches = observed.filter((o) => o.method === method && o.url === sentUrl);
    if (matches.length === 0) return { observed: false, candidates: observed.length };
    const o = matches[matches.length - 1];
    const names = [...new Set(o.headerNames.map((h) => h.toLowerCase()))].filter((h) => !h.startsWith(':')).sort();
    return {
        observed: true,
        ambiguous: matches.length > 1,
        headerNames: names,
        ...wireSigning(names, profile),   // `signed` is relative to the app's profile: promotionark sends no X-S-Common
        authorization: names.includes('authorization'),
        ...(o.requestId !== undefined ? { requestId: o.requestId } : {}),
    };
}

export class PageTransport {
    /**
     * @param {object} p
     * @param {object} p.site           a SITES entry
     * @param {string} [p.endpoint]     CDP endpoint (XHS_CDP_ENDPOINT, default http://127.0.0.1:9222)
     * @param {boolean} [p.openIfMissing] open a background tab on site.home when none is open (default true)
     */
    constructor({ site, endpoint = cdpEndpoint(), openIfMissing = true, loadTimeoutMs = 30000, note = defaultNote }) {
        this.site = site;
        this.endpoint = endpoint;
        this.openIfMissing = openIfMissing;
        this.loadTimeoutMs = loadTimeoutMs;
        this.note = note;
        this.conn = null;
        this.tab = null;
        this.state = null;
    }

    async connect() {
        if (this.conn) return this;
        const pages = await listPages(this.endpoint);
        const { ready, login } = pickTab(pages, this.site);
        if (ready) {
            this.conn = await CdpConnection.open(ready.webSocketDebuggerUrl);
            this.tab = { targetId: ready.id, created: false };
            this.#accept(await awaitLoginRedirect(await this.pageState(), this.#loginWait()));
            return this;
        }
        if (login && this.site.needsLogin) {
            if (isCaptchaUrl(login.url)) throw riskControl(`the ${this.site.id} tab is on a captcha page (${pathOnly(login.url)}); nothing was requested`);
            throw notLoggedIn(this.site, login.url, false);
        }
        if (!this.openIfMissing) {
            throw new XhsError('NO_SITE_TAB', `no ${this.site.label} (${this.site.id}) tab is open in the debugged Chrome`,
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
        this.conn = await CdpConnection.open(pageWsUrl(this.endpoint, targetId));
        this.#accept(await awaitLoginRedirect(await this.#waitLoaded(), this.#loginWait()));
        return this;
    }

    /**
     * Open a NEW background tab at `url` (on the site's origin), run `beforeNavigate(conn)` on it first —
     * so network capture sees the page's very first request — then navigate and wait until it settles.
     * The tab is this run's own: closeCreatedTab() closes it. A login page is reported, not thrown, so a
     * capture can still record what the login wall sent.
     */
    async openFresh(url, { beforeNavigate = null } = {}) {
        if (this.conn) throw new XhsError('INTERNAL', 'openFresh on a transport that is already connected');
        if (new URL(url).origin !== this.site.origin) {
            throw new XhsError('USAGE', `${url} is not on ${this.site.origin}`, { exitCode: 2 });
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
        this.conn = await CdpConnection.open(pageWsUrl(this.endpoint, targetId));
        if (beforeNavigate) await beforeNavigate(this.conn);
        await this.conn.send('Page.navigate', { url });
        const state = await awaitLoginRedirect(await this.#waitLoaded(), this.#loginWait());
        this.state = state;
        return { onLoginPage: isLoginUrl(state.href), onCaptchaPage: isCaptchaUrl(state.href), page: pathOnly(state.href), sdk: state.sdk };
    }

    /** Close the tab openFresh() created. Never touches a tab the operator opened. */
    async closeCreatedTab() {
        if (!this.tab?.closeAfter) return;
        this.close();
        try {
            const info = await browserInfo(this.endpoint);
            const browser = await CdpConnection.open(info.webSocketDebuggerUrl);
            try {
                await browser.send('Target.closeTarget', { targetId: this.tab.targetId });
            } finally {
                browser.close();
            }
        } catch (err) {
            this.note(`could not close the tab this run opened: ${err.message}`);
        }
        this.tab = null;
    }

    async pageState() {
        return evaluate(this.conn, `(${pageStateProbe.toString()})()`, { timeoutMs: 10000 });
    }

    /** The signer's inputs, read fresh before every signed request (the token and sign count can change). */
    async signContext() {
        const raw = await evaluate(this.conn, `(${pageSignContext.toString()})()`, { timeoutMs: 10000 });
        registerSessionSecrets(raw);
        return { ...raw, platform: platformFromUserAgent(raw?.userAgent) };
    }

    /**
     * Read the login state for the HTTP transport: the site-origin cookies (via the debug port, from the
     * running browser — nothing on disk is decrypted) plus the signing inputs from localStorage. The result
     * carries the cookie and the access token: it is credential material, kept in memory by the caller.
     */
    async exportSession() {
        await this.connect();
        const ctx = await this.signContext();
        const { cookies } = await this.conn.send('Network.getCookies', { urls: [`${this.site.origin}/`] }, { timeoutMs: 10000 });
        const cookie = (Array.isArray(cookies) ? cookies : []).map((c) => `${c.name}=${c.value}`).join('; ');
        registerSessionSecrets({ cookie });
        return { ...ctx, cookie };
    }

    /** What awaitLoginRedirect needs from this transport. */
    #loginWait() {
        return { needsLogin: this.site.needsLogin, readState: () => this.pageState() };
    }

    #accept(state) {
        if (!state?.href) throw new XhsError('PAGE_UNREADABLE', `could not read the state of the ${this.site.id} tab`);
        if (isCaptchaUrl(state.href)) throw riskControl(`the ${this.site.id} tab is on a captcha page (${pathOnly(state.href)}); nothing was requested`);
        if (isLoginUrl(state.href)) {
            if (this.site.needsLogin) throw notLoggedIn(this.site, state.href, this.tab?.created);
        } else if (new URL(state.href).origin !== this.site.origin) {
            throw new XhsError('OFF_SITE', `the ${this.site.id} tab is now on ${pathOnly(state.href)}, not ${this.site.origin}`,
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
                } else if (Date.now() - stableSince >= 2000) {
                    return state;
                }
            } else {
                last = null;
            }
            await sleep(300);
        }
        throw new XhsError('PAGE_LOAD_TIMEOUT', `the ${this.site.id} tab did not settle within ${this.loadTimeoutMs} ms`);
    }

    /**
     * x3 of an "xys" signature, computed by the page's own mnsv2. Some 千帆 pages do not load the security SDK: then the run moves to another open tab of the site that has
     * it (#useTabWithMnsv2). Throws when no open tab can.
     */
    async mnsv2(req) {
        const { a, b, d } = xysInputs(req);
        const compute = () => evaluate(this.conn, `(${pageMnsv2.toString()})(${JSON.stringify({ a, b, d })})`, { timeoutMs: 10000 });
        let r = await compute();
        if (!r?.x3 && r?.error === MNSV2_MISSING && await this.#useTabWithMnsv2()) r = await compute();
        if (!r?.x3) throw new XhsError('SIGN_UNAVAILABLE', `could not compute the page signature: ${r?.error ?? 'no answer'}`,
            { hint: 'Reload the 千帆 tab (the security SDK loads mnsv2), or open a 千帆 page in Chrome-Debug, then re-run.' });
        return r.x3;
    }

    /**
     * Move this run to another open tab of the site whose security SDK is loaded. The tabs of one origin share its cookies and storage, so the session is the same; nothing is
     * navigated, opened or closed — the tab left is only no longer used by this run. Returns whether one was found.
     */
    async #useTabWithMnsv2() {
        for (const p of otherSiteTabs(await listPages(this.endpoint), this.site, this.tab?.targetId)) {
            let conn = null;
            try {
                conn = await CdpConnection.open(p.webSocketDebuggerUrl);
                const state = await evaluate(conn, `(${pageStateProbe.toString()})()`, { timeoutMs: 10000 });
                if (!canSignXys(state, this.site)) { conn.close(); continue; }
                const from = this.state?.href ? pathOnly(this.state.href) : 'the tab in use';
                this.conn.close();
                this.conn = conn;
                this.tab = { targetId: p.id, created: false };
                this.state = state;
                this.note(`${from} has no security SDK (mnsv2): signing and sending from another open 千帆 tab, ${pathOnly(state.href)} (nothing was navigated or closed)`);
                return true;
            } catch {
                conn?.close();
            }
        }
        return false;
    }

    /**
     * Send one request from the page. Resolves with { sent, status, responseURL, text, verify, …, wire, signedWith }.
     * With `sign` (the default) the signing headers of `app` (a SIGN_PROFILES key, default 乘风) are added
     * first. A CDP failure after the request was handed over is thrown with outcomeUnknown = true.
     */
    async request(req, { sign = true, app, timeoutMs = 30000, credentials = 'same-origin' } = {}) {
        let headers = req.headers;
        let signedWith = null;
        let profile = null;   // the app's profile when we sign; the wire check is relative to it
        try {
            await this.connect();
            if (sign) {
                profile = getProfile(app ?? profileForPath(new URL(req.url).pathname).appId);
                // x3 first: it may move the run to a tab that can sign, and the rest of the signature is read from the tab that sends
                const x3 = profile.format === 'xys' ? await this.mnsv2(req) : undefined;
                const ctx = await this.signContext();
                headers = [...req.headers, ...signHeaders(req, ctx, { profile, x3 })];
                signedWith = { app: profile.appId, format: profile.format, accessToken: Boolean(ctx.accessToken), a1: Boolean(ctx.a1), b1: Boolean(ctx.b1), platform: ctx.platform };
                if (!ctx.accessToken) this.note('no ark-access-token in the tab\'s localStorage: the request goes without Authorization');
            }
        } catch (err) {
            // Nothing has been handed to the page yet: a login page, a missing tab or an unreadable tab here
            // means the request was never sent, and a write flow must not read it as an unknown outcome.
            err.requestNotSent = true;
            throw err;
        }
        const observed = [];
        const failures = new Map();
        const offSent = this.conn.on('Network.requestWillBeSent', (p) => {
            if (p.request?.url !== req.url) return;
            observed.push({ requestId: p.requestId, url: p.request.url, method: p.request.method, headerNames: Object.keys(p.request.headers ?? {}) });
        });
        const offExtra = this.conn.on('Network.requestWillBeSentExtraInfo', (p) => {
            const o = observed.find((x) => x.requestId === p.requestId);
            if (o) o.headerNames = [...new Set([...o.headerNames, ...Object.keys(p.headers ?? {})])];
        });
        const offFail = this.conn.on('Network.loadingFailed', (p) => {
            failures.set(p.requestId, {
                errorText: p.errorText ?? null,
                ...(p.blockedReason ? { blockedReason: p.blockedReason } : {}),
                ...(p.corsErrorStatus ? { corsError: p.corsErrorStatus.corsError } : {}),
            });
        });
        let networkOn = false;
        try {
            await this.conn.send('Network.enable', {}, { timeoutMs: 10000 });
            networkOn = true;
        } catch (err) {
            this.note(`network capture unavailable, the wire headers will not be reported: ${err.message}`);
        }
        const payload = {
            method: req.method, url: req.url, headers, body: req.body, timeoutMs,
            withCredentials: credentials === 'include',
        };
        let result;
        try {
            result = await evaluate(this.conn, `(${pageRequest.toString()})(${JSON.stringify(payload)})`,
                { timeoutMs: timeoutMs + 5000 });
            // ExtraInfo and loadingFailed can arrive just after the XHR's own events.
            await sleep(150);
        } catch (err) {
            err.outcomeUnknown = true;
            throw err;
        } finally {
            offSent();
            offExtra();
            offFail();
            if (networkOn) await this.conn.send('Network.disable', {}, { timeoutMs: 5000 }).catch(() => {});
        }
        result.wire = networkOn ? describeWire(observed, req.url, req.method, profile) : { observed: false, captureOff: true };
        result.signedWith = signedWith;
        if (result.wire.requestId !== undefined && failures.has(result.wire.requestId)) {
            result.networkFailure = failures.get(result.wire.requestId);
        }
        return result;
    }

    close() {
        this.conn?.close();
        this.conn = null;
    }
}
