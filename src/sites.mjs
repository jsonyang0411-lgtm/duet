// The five Douyin sites this tool layer covers, one per module of the 阿明查查 feature map.
//
// `home` is where a new background tab is opened when no tab on the site exists. The home paths are
// best guesses until each site has been seen logged in (homeVerified). Opening the wrong path on the right
// origin is harmless: requests only need a page on the origin, where the site's security SDK is loaded.

import { usageError } from './errors.mjs';

// `contextProbe`: an expression run in the site tab to read what the page knows and its requests carry.
// `loginOrigins`: the origins of the site's own single-sign-on pages, where a tab of the site lands when its session has expired (a tab there is a login tab of the site).
function site(def) {
    return Object.freeze({ extraOrigins: [], loginOrigins: [], homeVerified: false, contextProbe: null, ...def });
}

export const SITES = Object.freeze({
    qianchuan: site({
        id: 'qianchuan', label: '巨量千川', module: 'dy-ztc',
        origin: 'https://qianchuan.jinritemai.com', home: 'https://qianchuan.jinritemai.com/',
        needsLogin: true,
        // aavid comes from the operator's tab URL, gfversion from the page global the site's own request code reads.
        contextProbe: '(() => ({ aavid: new URLSearchParams(location.search).get("aavid"), '
            + 'gfversion: (window.gfdatav1 && window.gfdatav1.ver) || null }))()',
    }),
    compass: site({
        id: 'compass', label: '抖音电商罗盘', module: 'dy-vue',
        origin: 'https://compass.jinritemai.com', home: 'https://compass.jinritemai.com/shop',
        needsLogin: true,
    }),
    fxg: site({
        id: 'fxg', label: '抖店', module: 'dy-doudian',
        origin: 'https://fxg.jinritemai.com', home: 'https://fxg.jinritemai.com/ffa/mshop/homepage/index',
        // seen 2026-09-28: the page that logs the session out POSTed fxg-sso and doudian-sso /aff/logout/, and a session that has expired lands on fxg-sso
        loginOrigins: ['https://fxg-sso.jinritemai.com', 'https://doudian-sso.jinritemai.com'],
        needsLogin: true,
    }),
    buyin: site({
        id: 'buyin', label: '巨量百应', module: 'dy-buyin',
        origin: 'https://buyin.jinritemai.com', home: 'https://buyin.jinritemai.com/dashboard',
        needsLogin: true,
    }),
    haohuo: site({
        id: 'haohuo', label: '抖音好货', module: 'dy-haohuo',
        origin: 'https://haohuo.jinritemai.com',
        home: 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html',
        // The product page itself calls these two hosts (阿明 dy-haohuo does the same from this page).
        extraOrigins: ['https://ec.snssdk.com', 'https://ecom.ecombdapi.com'],
        needsLogin: false,
    }),
});

export const SITE_IDS = Object.freeze(Object.keys(SITES));

/**
 * Pages seen to log the session out when opened. Opening one costs the operator a fresh login, so page
 * commands refuse them unless told otherwise.
 */
export const LOGOUT_PAGES = Object.freeze([
    {
        // 2026-09-28: opened in a fresh background tab, it POSTed fxg-sso and doudian-sso /aff/logout/ and
        // GET /ecomauth/loginv1/logout before its own requests; every fxg call after that answered 10008.
        site: 'fxg', path: '/ffa/govern-order-report/order_entry', label: '订单报备',
    },
]);

export function logoutPage(siteId, href) {
    let p;
    try {
        p = new URL(href).pathname;
    } catch {
        return null;
    }
    return LOGOUT_PAGES.find((x) => x.site === siteId && (p === x.path || p.startsWith(`${x.path}/`))) ?? null;
}

export function getSite(id) {
    const s = SITES[id];
    if (!s) throw usageError(`unknown site "${id}"`, `Known sites: ${SITE_IDS.join(', ')}.`);
    return s;
}

/**
 * Does this URL look like a login page? Host names of the ByteDance single-sign-on services
 * (fxg-sso, doudian-sso, sso.*, passport.*) and a path segment that is exactly "login" (optionally with an
 * extension). API paths such as /ecomauth/loginv1/sso_mode are not login pages.
 */
export function isLoginUrl(href) {
    let u;
    try {
        u = new URL(href);
    } catch {
        return false;
    }
    if (/(^|[.-])sso[.-]/i.test(u.hostname) || /(^|\.)passport\./i.test(u.hostname)) return true;
    return /\/login(\.[a-z]+)?(\/|$)/i.test(u.pathname);
}

/** Origin + path of a URL, never its query (queries can carry account ids such as aavid). */
export function pathOnly(href) {
    try {
        const u = new URL(href);
        return u.origin + u.pathname;
    } catch {
        return String(href).split('?')[0];
    }
}

/**
 * Pick the tab to use for a site: the first tab on the site's origin that is not a login page (`ready`),
 * and, separately, the first one that is (`login`).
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
            // a tab on the site's own SSO host is its login tab (an expired session lands there): neither ready nor invisible
            if (s.loginOrigins.includes(u.origin)) login ??= p;
            continue;
        }
        if (isLoginUrl(p.url)) login ??= p;
        else ready ??= p;
    }
    return { ready, login };
}

/** Every usable tab of the site — on its origin and not on a login page — in the order the browser lists them; pickTab takes the first. */
export function readyTabs(pages, s) {
    return pages.filter((p) => {
        try {
            const u = new URL(p.url);
            return u.origin === s.origin && !isLoginUrl(p.url);
        } catch {
            return false;
        }
    });
}

/**
 * How open the choice of tab is, as counts only — never a value: how many usable tabs the site has, and where the URL names the account (千川: `?aavid=`) on how
 * many different accounts (a tab whose URL names none is no account). Other sites keep the account in the login, which all their tabs share: `accounts` is null.
 */
export function tabSummary(tabs, s) {
    if (s.id !== 'qianchuan') return { candidates: tabs.length, accounts: null };
    const accounts = new Set();
    for (const p of tabs) {
        try {
            const aavid = new URL(p.url).searchParams.get('aavid');
            if (aavid) accounts.add(aavid);
        } catch { /* a tab that is not a URL names no account */ }
    }
    return { candidates: tabs.length, accounts: accounts.size };
}

/**
 * The absolute URL a request goes to. A bare path goes to the site's origin; an absolute URL must be on
 * the site's origin or one of the origins its pages are known to call.
 */
export function resolveRequestUrl(s, pathOrUrl) {
    const text = String(pathOrUrl ?? '').trim();
    if (!text) throw usageError('--path is required');
    let u;
    if (/^https?:\/\//i.test(text)) {
        u = new URL(text);
    } else {
        if (!text.startsWith('/')) throw usageError(`--path must start with "/" or be an absolute URL (got "${text}")`);
        // A path that starts with // or /\ is not a path: URL parsing reads it as a host (and strips a tab or a newline, so it can hide in one). Whatever it resolves to is
        // held to the same origins as an absolute URL, checked AFTER it has been resolved.
        u = new URL(text, s.origin);
    }
    const allowed = [s.origin, ...s.extraOrigins];
    if (!allowed.includes(u.origin)) {
        throw usageError(`${u.origin} is not an origin the ${s.id} page calls`,
            `Allowed for ${s.id}: ${allowed.join(', ')}. Use the site whose page makes this request.`);
    }
    return u;
}
