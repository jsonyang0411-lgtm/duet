// The Xiaohongshu sites this tool layer covers.
//
// `ark` is 千帆 (the merchant backend): about 20 micro-frontends (商品 /app-item, 订单 /app-order, 数据中心
// /app-datacenter, 乘风 /app-ad …) calling /api/edith/* on the same origin; the 乘风 app's own prefix is
// /api/edith/ad. The same ads app also runs
// standalone on arkad.xiaohongshu.com / chengfeng.xiaohongshu.com with base /api/wind (bundle module 84282);
// that host is not covered until someone logs in there and a capture shows it answers the same way.
//
// `home` is where a background tab is opened when no tab on the origin exists. Any page on the origin works:
// the tool signs requests itself and only needs the origin's cookies and localStorage.

import { usageError } from './errors.mjs';

function site(def) {
    return Object.freeze({ extraOrigins: [], homeVerified: false, apiBases: {}, ...def });
}

export const SITES = Object.freeze({
    ark: site({
        id: 'ark', label: '小红书千帆', module: '千帆: 商品 · 订单 · 数据中心 · 乘风推广 …',
        origin: 'https://ark.xiaohongshu.com',
        // Seen logged in 2026-09-28; the page loads the security SDK's mnsv2, which the XYS-signed apps need.
        home: 'https://ark.xiaohongshu.com/app-system/home',
        homeVerified: true,
        needsLogin: true,
        apiBases: { ad: '/api/edith/ad', edith: '/api/edith', ark: '/api/ark' },
    }),
});

export const SITE_IDS = Object.freeze(Object.keys(SITES));
export const DEFAULT_SITE = 'ark';

export function getSite(id = DEFAULT_SITE) {
    const s = SITES[id];
    if (!s) throw usageError(`unknown site "${id}"`, `Known sites: ${SITE_IDS.join(', ')}.`);
    return s;
}

/**
 * Does this URL look like a login page? From the launcher and ark code: a 301 verify answer sends the page
 * to //<host>/login?redirectPath=…, ark has /support-login, and the account SSO lives on customer.xiaohongshu.com.
 * API paths are never login pages.
 */
export function isLoginUrl(href) {
    let u;
    try {
        u = new URL(href);
    } catch {
        return false;
    }
    if (u.pathname.startsWith('/api/')) return false;
    if (/^customer\.xiaohongshu\.com$/i.test(u.hostname) && /\/login/i.test(u.pathname)) return true;
    if (/\/website-login\/(?!captcha)/i.test(u.pathname)) return true;
    return /\/(support-)?login(\/|$)/i.test(u.pathname);
}

/** The anti-spam captcha pages the launcher redirects to after an HTTP 461. */
export function isCaptchaUrl(href) {
    try {
        return /\/(web|website)-login\/captcha/i.test(new URL(href).pathname);
    } catch {
        return false;
    }
}

/** Origin + path of a URL, never its query (queries can carry seller ids). */
export function pathOnly(href) {
    try {
        const u = new URL(href);
        return u.origin + u.pathname;
    } catch {
        return String(href).split('?')[0];
    }
}

/**
 * Pick the tab to use for a site: the first tab on the site's origin that is not a login or captcha page
 * (`ready`), and, separately, the first one that is (`login`). The login page of a site that needs a login lives on another host
 * (customer.xiaohongshu.com/login): a tab left there by an earlier run is the `login` tab too, so a machine that is not logged in yet does not collect one new tab per run.
 */
export function pickTab(pages, s) {
    let ready = null;
    let login = null;
    for (const p of pages) {
        let u;
        try {
            u = new URL(p.url);
        } catch {
            continue;
        }
        if (u.origin !== s.origin) {
            if (s.needsLogin && /^customer\.xiaohongshu\.com$/i.test(u.hostname) && isLoginUrl(p.url)) login ??= p;
            continue;
        }
        if (isLoginUrl(p.url) || isCaptchaUrl(p.url)) login ??= p;
        else ready ??= p;
    }
    return { ready, login };
}

/**
 * The other open tabs of the site a run may move to (in the debugger's order), the one in use left out: on the site's origin, not on a login or captcha page. A run moves
 * only to sign — when the tab in use cannot (some 千帆 pages do not load the security SDK); tabs of one origin share its cookies and storage, so the session is the same.
 */
export function otherSiteTabs(pages, s, currentId) {
    return pages.filter((p) => {
        if (p.id === currentId) return false;
        try {
            return new URL(p.url).origin === s.origin && !isLoginUrl(p.url) && !isCaptchaUrl(p.url);
        } catch {
            return false;
        }
    });
}

/** Whether a tab's state (pageStateProbe) can sign an XYS request for the site: on the site, not on a login or captcha page, with the security SDK's mnsv2 loaded. */
export function canSignXys(state, s) {
    try {
        return Boolean(state?.sdk?.mnsv2) && new URL(state.href).origin === s.origin && !isLoginUrl(state.href) && !isCaptchaUrl(state.href);
    } catch {
        return false;
    }
}

/**
 * The absolute URL a request goes to. A bare path goes to the site's origin; "ad:/x" is short for the ads
 * app base (/api/edith/ad/x on ark); an absolute URL must be on the site's origin or one its pages call.
 */
export function resolveRequestUrl(s, pathOrUrl) {
    const text = String(pathOrUrl ?? '').trim();
    if (!text) throw usageError('--path is required');
    // The URL parser quietly turns "\" into "/" and drops tabs and newlines, so "/\host/x" and "/<tab>/host/x" are "//host/x": another origin. Nothing of the kind is a path.
    if (/[\\\u0000-\u001f\u007f]/.test(text)) throw usageError('--path must not contain a backslash or a control character');
    const allowed = [s.origin, ...s.extraOrigins];
    // Whatever the way a request is written, the origin it ends up on must be one the site's pages call: its cookies and signing headers go there.
    const onSite = (u) => {
        if (!allowed.includes(u.origin)) {
            throw usageError(`${u.origin} is not an origin the ${s.id} page calls`,
                `Allowed for ${s.id}: ${allowed.join(', ')}. A path that starts with "//" is a host, not a path.`);
        }
        return u;
    };
    if (/^https?:\/\//i.test(text)) return onSite(new URL(text));
    const alias = text.match(/^([a-z]+):(\/.*)$/);
    if (alias) {
        const base = s.apiBases[alias[1]];
        if (!base) throw usageError(`unknown path prefix "${alias[1]}:"`, `Known for ${s.id}: ${Object.keys(s.apiBases).map((k) => `${k}:`).join(', ')}.`);
        return onSite(new URL(base + alias[2], s.origin));
    }
    if (!text.startsWith('/')) throw usageError(`--path must start with "/", a prefix such as "ad:/", or be an absolute URL (got "${text}")`);
    return onSite(new URL(text, s.origin));
}

/** Every origin a site's pages call (the origins a request of this tool may go to). */
export function siteOrigins() {
    return new Set(Object.values(SITES).flatMap((s) => [s.origin, ...s.extraOrigins]));
}

/** Is this URL on an origin of a covered site? Anything else — another host, a relative text — is not somewhere cookies or signing headers may go. */
export function isSiteUrl(href) {
    try {
        return siteOrigins().has(new URL(href).origin);
    } catch {
        return false;
    }
}
