// Taking a site's login out of Chrome-Debug, over the debugging port.
//
// Only the cookies a browser would send to the site itself are asked for: Network.getCookies with the site's own URLs.
// The browser's whole cookie store is never requested, the Cookie database on disk is never opened, and no other
// site's cookie enters this process. The values go into the entry this returns and nowhere else: not to the terminal,
// not to a log.

import * as realCdp from './cdp.mjs';
import { DyError, authRequired } from './errors.mjs';
import { cookieRecord } from './cookies.mjs';
import { pathOnly, pickTab } from './sites.mjs';

/**
 * The session entry of one site from its logged-in tab. Throws NOT_LOGGED_IN (77) when the tab is on a login page or
 * holds no cookie for the site, NO_SITE_TAB when there is no tab on the site; it opens nothing and navigates nothing.
 */
export async function readChromeSession(site, { endpoint, now = Date.now, cdp = realCdp } = {}) {
    const { CdpConnection, browserInfo, evaluate, listPages } = cdp;
    const pages = await listPages(endpoint);
    const { ready, login } = pickTab(pages, site);
    if (!ready) {
        if (login) {
            throw authRequired('NOT_LOGGED_IN', `the ${site.label} (${site.id}) tab is on a login page (${pathOnly(login.url)}); no session was taken`,
                `Log in to ${site.label} in Chrome-Debug, then re-run.`);
        }
        throw new DyError('NO_SITE_TAB', `no ${site.label} (${site.id}) tab is open in the debugged Chrome`,
            { hint: `Open ${site.label} in Chrome-Debug and log in; this command reads the tab, it opens none.` });
    }
    const conn = await CdpConnection.open(ready.webSocketDebuggerUrl);
    try {
        const tabUrl = ready.url.split('#')[0];
        const urls = [...new Set([`${site.origin}/`, tabUrl, ...site.extraOrigins.map((o) => `${o}/`)])];
        const { cookies } = await conn.send('Network.getCookies', { urls }, { timeoutMs: 10000 });
        if (!Array.isArray(cookies) || cookies.length === 0) {
            throw authRequired('NOT_LOGGED_IN', `Chrome holds no cookie for ${site.label} (${site.id}); no session was taken`,
                `Log in to ${site.label} in Chrome-Debug, then re-run.`);
        }
        const userAgent = await evaluate(conn, 'navigator.userAgent', { timeoutMs: 5000 });
        const context = site.contextProbe ? await evaluate(conn, site.contextProbe, { timeoutMs: 5000 }) : {};
        const info = await browserInfo(endpoint);
        return {
            tab: pathOnly(ready.url),
            entry: {
                source: 'chrome-cdp',
                exportedAt: new Date(now()).toISOString(),
                browser: info.Browser ?? null,
                userAgent: typeof userAgent === 'string' && userAgent ? userAgent : null,
                context: {
                    ...(typeof context?.aavid === 'string' && /^\d{1,32}$/.test(context.aavid) ? { aavid: context.aavid } : {}),
                    ...(typeof context?.gfversion === 'string' && /^[\w.-]{1,40}$/.test(context.gfversion) ? { gfversion: context.gfversion } : {}),
                },
                cookies: cookies.map((c) => cookieRecord({
                    name: c.name, value: c.value, domain: c.domain, path: c.path,
                    hostOnly: !String(c.domain).startsWith('.'), secure: c.secure, httpOnly: c.httpOnly,
                    sameSite: c.sameSite ?? null, expires: c.session ? null : c.expires,
                })),
            },
        };
    } finally {
        conn.close();
    }
}
