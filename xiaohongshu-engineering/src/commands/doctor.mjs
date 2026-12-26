// `doctor`: is the debugged Chrome reachable, and is there a site tab that is logged in?
//
// It opens no tab and sends no platform request. It reads each existing site tab's URL, whether the access
// token and the a1 cookie are present (yes/no, never their values) and whether the page's security SDK is
// loaded. A tab that is not on a login page is not proof of a live session: only an answered request is
// (`xhs account --execute`).

import { browserInfo, cdpEndpoint, CdpConnection, evaluate, listPages } from '../cdp.mjs';
import { SITE_IDS, getSite, isCaptchaUrl, isLoginUrl, pathOnly, pickTab } from '../sites.mjs';
import { pageStateProbe } from '../transport.mjs';

export const options = { site: { type: 'string' }, out: { type: 'string' } };

export const help = `xhs doctor — check the debugged Chrome and the site tabs

  --site <ids>   comma-separated site ids (default: all)
  --out <file>   write the JSON result to a file

Opens no tab and sends no platform request. "on-site" means a tab on the site that is not a login or
captcha page; it is not proof that the session works — an answered request is (xhs account --execute).
`;

async function inspect(page) {
    let conn;
    try {
        conn = await CdpConnection.open(page.webSocketDebuggerUrl, { timeoutMs: 5000 });
        const state = await evaluate(conn, `(${pageStateProbe.toString()})()`, { timeoutMs: 5000 });
        return { page: pathOnly(state.href), onLoginPage: isLoginUrl(state.href), onCaptchaPage: isCaptchaUrl(state.href), title: state.title, session: state.session, sdk: state.sdk };
    } catch (err) {
        return { page: pathOnly(page.url), onLoginPage: isLoginUrl(page.url), onCaptchaPage: isCaptchaUrl(page.url), session: null, sdk: null, inspectError: err.message };
    } finally {
        conn?.close();
    }
}

export async function run(opts, ctx) {
    const endpoint = cdpEndpoint(ctx.env);
    const info = await browserInfo(endpoint);
    const pages = await listPages(endpoint);
    const ids = opts.site ? opts.site.split(',').map((s) => s.trim()).filter(Boolean) : SITE_IDS;
    const sites = [];
    for (const id of ids) {
        const s = getSite(id);
        const { ready, login } = pickTab(pages, s);
        const row = { site: s.id, label: s.label, needsLogin: s.needsLogin, tab: 'none', page: null, session: null, sdk: null };
        const page = ready ?? login;
        if (page) {
            const seen = await inspect(page);
            row.tab = seen.onCaptchaPage ? 'captcha-page' : seen.onLoginPage ? 'login-page' : 'on-site';
            row.page = seen.page;
            row.title = seen.title ?? null;
            row.session = seen.session;
            row.sdk = seen.sdk;
            if (seen.inspectError) row.inspectError = seen.inspectError;
            if (row.tab === 'on-site' && seen.session && !seen.session.accessToken) {
                row.warning = 'no ark-access-token in localStorage: requests to /api/edith/* will go without Authorization';
            }
        }
        sites.push(row);
    }
    return { result: { endpoint, browser: info.Browser ?? null, sites } };
}
