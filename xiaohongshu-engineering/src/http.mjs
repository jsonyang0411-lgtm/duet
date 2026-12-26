// HTTP transport: the request is sent by this process (node:https), not from a browser page.
//
// This is the "--transport http" path. It carries the session's cookie and, for the md5-signing apps
// (乘风 / 订单 / 数据中心), the signing headers computed locally in src/sign.mjs. The XYS-signing apps
// (商品 / 首页) cannot be signed here — x3 comes from the page's window.mnsv2 — so their requests go out
// UNSIGNED and `signedWith` says so; the 5 read endpoints checked (docs/VALIDATION.md) accept that, and an
// endpoint that enforces XYS would need the page (that is "HTTP send, browser-assisted signing", not built here).
//
// The result object matches PageTransport.request(), so src/platform.mjs and the commands do not care which
// transport ran: { sent, status, responseURL, contentType, verify, text, wire, signedWith } (or a failure).

import https from 'node:https';
import { usageError } from './errors.mjs';
import { getProfile, needsAuthorization, profileForPath, signHeaders, wireSigning } from './sign.mjs';
import { isSiteUrl } from './sites.mjs';

const SEC_CH_UA = '"Google Chrome";v="153", "Not.A/Brand";v="8", "Chromium";v="153"';

/**
 * The headers this transport puts on the wire for one request. Pure; exported for tests.
 * @returns {{ headers: Record<string,string>, signedWith: object }}
 */
export function buildHttpHeaders(req, session, { profile, sign = true, now, asWrite = false } = {}) {
    const origin = new URL(req.url).origin;
    const headers = {};
    for (const [k, v] of req.headers) headers[k.toLowerCase()] = v; // content-type from buildRequest
    Object.assign(headers, {
        'user-agent': session.userAgent,
        accept: 'application/json, text/plain, */*',
        'accept-language': 'zh-CN,zh;q=0.9',
        referer: `${origin}/`,
        origin,
        'sec-ch-ua': SEC_CH_UA,
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"macOS"',
        'sec-fetch-dest': 'empty',
        'sec-fetch-mode': 'cors',
        'sec-fetch-site': 'same-origin',
        cookie: session.cookie,
    });
    let signedWith;
    if (sign && profile.format === 'md5') {
        for (const [k, v] of signHeaders(req, session, { profile, now })) headers[k.toLowerCase()] = v;
        signedWith = { app: profile.appId, format: 'md5', signedLocally: true, authorization: 'authorization' in headers, accessToken: Boolean(session.accessToken) };
    } else {
        // XYS: x3 needs the page's window.mnsv2. 'unsigned': the launcher is not reversed. Either way, send
        // unsigned over HTTP (the read endpoints checked accept cookie-only).
        // A WRITE (the acceptance run of an XYS app's write, authorized 2026-10-19) is the page's request minus only the signature: the page's interceptor puts the access token in
        // Authorization on /api/edith/* and /edith/*, so it is put there too — otherwise a refusal could be that header's absence and the run would learn nothing about the signature.
        if (asWrite && session.accessToken && needsAuthorization(new URL(req.url).pathname)) headers.authorization = session.accessToken;
        signedWith = { app: profile.appId, format: profile.format, signedLocally: false, unsigned: true, needsBrowserForSignature: profile.format === 'xys', ...(asWrite ? { authorization: 'authorization' in headers } : {}) };
    }
    return { headers, signedWith };
}

/**
 * Shape a raw response (or a transport failure) into the PageTransport.request() result. Pure; for tests.
 * A network-level failure is reported sent:true + networkError (outcome unknown), never "not sent": a request
 * that left this process may have reached the platform.
 */
export function httpResult({ requestUrl, sentHeaders, res, signedWith, profile }) {
    const names = Object.keys(sentHeaders).map((h) => h.toLowerCase());
    const wire = {
        observed: true,
        http: true,
        ...wireSigning(names, profile),   // `signed` is relative to the app's profile: promotionark sends no X-S-Common
        authorization: names.includes('authorization'),
        headerNames: [...names].sort(),
    };
    if (res.timedOut) return { sent: true, timedOut: true, wire, signedWith };
    if (res.error) return { sent: true, networkError: true, networkFailure: { errorText: res.error }, wire, signedWith };
    const loc = res.headers.location;
    const responseURL = loc ? new URL(loc, requestUrl).toString() : requestUrl;
    return {
        sent: true,
        status: res.statusCode,
        responseURL,
        contentType: res.headers['content-type'] ?? null,
        verify: { type: res.headers.verifytype ?? null, uuid: res.headers.verifyuuid ? true : null, biz: res.headers['x-biz'] ?? null },
        text: res.body,
        wire,
        signedWith,
    };
}

/** Send one request with node:https. Resolves { statusCode, headers, body } or { error } / { timedOut }; never rejects. */
function nodeSend({ method, url, headers, body, timeoutMs }) {
    return new Promise((resolve) => {
        let settled = false;
        const done = (r) => { if (!settled) { settled = true; resolve(r); } };
        const u = new URL(url);
        const reqOpts = { method, hostname: u.hostname, path: u.pathname + u.search, headers, port: u.port || 443 };
        const request = https.request(reqOpts, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => done({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
        });
        request.setTimeout(timeoutMs, () => { request.destroy(); done({ timedOut: true }); });
        request.on('error', (e) => done({ error: String(e?.message || e) }));
        if (body !== null && body !== undefined) request.write(body);
        request.end();
    });
}

export class HttpTransport {
    /**
     * @param {object} p
     * @param {object} p.session  a normalized session (src/session.mjs)
     * @param {Function} [p.note]
     * @param {Function} [p.send]  injectable sender for tests; defaults to node:https
     */
    constructor({ session, note = () => {}, send = nodeSend }) {
        this.session = session;
        this.note = note;
        this.send = send;
        // Enough of PageTransport.state for the commands/doctor that read it.
        this.state = { transport: 'http', sdk: null };
    }

    /** Same contract as PageTransport.request(). `sign` false sends without any signing headers. */
    async request(req, { sign = true, app, timeoutMs = 30000, asWrite = false } = {}) {
        // The session cookie and the signing headers are put on whatever URL arrives here: only a covered site's own origin may receive them (whatever guard sat above).
        if (!isSiteUrl(req.url)) throw usageError('refusing to send the session to an origin that is not a covered site; nothing was sent', 'Requests go to the site\'s own origin only (src/sites.mjs).');
        const profile = getProfile(app ?? profileForPath(new URL(req.url).pathname).appId);
        const { headers, signedWith } = buildHttpHeaders(req, this.session, { profile, sign, asWrite });
        if (signedWith.unsigned) {
            const why = profile.format === 'xys' ? 'XYS signing (x3 from the page)' : 'a launcher this tool has not reversed';
            this.note(`[HTTP] ${profile.appId} uses ${why}; this request is sent UNSIGNED over HTTP (reads accept cookie-only)`);
        }
        const res = await this.send({ method: req.method, url: req.url, headers, body: req.body, timeoutMs });
        return httpResult({ requestUrl: req.url, sentHeaders: headers, res, signedWith, profile });
    }

    close() { /* nothing to close: no socket is kept open */ }
}
