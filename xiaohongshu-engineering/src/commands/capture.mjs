// `capture`: record the requests a site page sends while someone operates it — the reverse-engineering tool.
//
// By default only names are kept: method, host, path, query parameter names, body field names, request
// header names, HTTP status. Values (full URLs, bodies, answers) are written only with --with-values, and
// only to the --out file, never to the terminal: they can carry seller ids, tokens and business numbers.
//
// Every captured request that carries X-s is also re-signed with src/sign.mjs and the result is counted
// (values stay in memory): a mismatch means the 乘风 app changed its signing and this tool must follow.

import { positiveInt } from '../args.mjs';
import { sleep } from '../cdp.mjs';
import {
    DEFAULT_CLICK_WAIT_MS, MAX_CLICKS, MAX_CLICK_WAIT_MS, installClickGuard, installPageStub, pageStubCounts, parseClickSpec, runClicks, summarizeBlocked,
} from '../capture-click.mjs';
import { usageError } from '../errors.mjs';
import { SIGN_PROFILES, decodeXsCommon, decodeXys, signedBodyText, signedPath, xsCommon, xsSignature, xysInputs } from '../sign.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PageTransport } from '../transport.mjs';
import { transportOptions } from './request-options.mjs';

export const options = {
    site: { type: 'string' },
    seconds: { type: 'string' },
    filter: { type: 'string' },
    reload: { type: 'boolean' },
    url: { type: 'string' },
    'keep-tab': { type: 'boolean' },
    'with-values': { type: 'boolean' },
    'all-types': { type: 'boolean' },
    'no-open': { type: 'boolean' },
    click: { type: 'list' },
    'click-wait': { type: 'string' },
    out: { type: 'string' },
};

export const help = `xhs capture — record what a 千帆 page requests while it is being used

  --site <id>        site whose tab to watch (default ark)
  --seconds <n>      how long to record (default 30)
  --filter <text>    keep only requests whose URL contains this text
  --url <page>       open this page (path or URL on the site, e.g. /app-ad/ad/manage) in a NEW background tab
                     with capture already on, record, then close that tab (recommended: the operator's own
                     tabs are never navigated)
  --reload           reload the existing site tab first (it is the operator's tab: prefer --url)
  --keep-tab         with --url: leave the new tab open afterwards
  --all-types        keep every request type, not only XHR/Fetch
  --with-values      also keep full URLs, request headers, bodies and answers (needs --out; values never go
                     to stdout; keep the file out of any repository)
  --no-open          do not open a background tab when the site has none open
  --click <spec>     with --url: click an element of the page while recording, repeatable (at most ${MAX_CLICKS}), in order. <spec> is text=<the element's visible text>
                     (the deepest visible element with exactly that text) or css=<selector> (the first visible match). The page is the new background tab this run owns,
                     never the operator's. EVERY request the page sends from the first click on is paused in the browser and let through only when it is a read (a GET whose
                     path names no change, or a POST registered in src/read-guard.mjs with its registered body); anything else fails BlockedByClient before it leaves the
                     browser and is listed in "blocked" (method, host, path, reason — never values). confirm()/alert() dialogs are dismissed, WebSocket.send is
                     swallowed and window.open opens nothing. Each endpoint carries "afterClick": the clicks it followed (-1 = before the first click). A click that matches
                     nothing exits 1. Not covered: a frame of another origin and a service worker (their requests are other targets'). A blocked POST read that is not
                     registered is how a new endpoint shows up — its answer is not seen; find out what it is from the page code, then register it.
  --click-wait <ms>  how long to wait after each click for the requests it causes (default ${DEFAULT_CLICK_WAIT_MS}, at most ${MAX_CLICK_WAIT_MS})
  --out <file>       write the JSON result to a file

Default output groups requests by method + host + path and keeps names only. "signature" compares the page's
signing with this tool's for every app with a signing profile: md5-format X-s are re-signed, XYS-format X-s are
decoded and checked except x3 (the page VM's output), X-S-Common is re-encoded and its constants compared. Any
difference is [SIGNATURE_DRIFT] and the command exits 1. Apps without a profile are listed, not judged; requests
the capture did not see are not covered.
`;

const MAX_BODY = 200_000;

/** Field names of a request body, without values. Exported for tests. */
export function bodyKeys(text) {
    if (text === null || text === undefined || text === '') return null;
    try {
        const v = JSON.parse(text);
        if (v && typeof v === 'object' && !Array.isArray(v)) return { kind: 'json', keys: Object.keys(v).sort() };
        return { kind: 'json', keys: [] };
    } catch { /* not JSON */ }
    if (/^[^\s=&]+=[^\s]*(&[^\s=&]+=[^\s]*)*$/.test(text)) {
        return { kind: 'form', keys: [...new Set(new URLSearchParams(text).keys())].sort() };
    }
    return { kind: 'text', bytes: text.length };
}

/** Group captured requests by method + host + path, names only. Exported for tests. */
export function groupCaptured(requests) {
    const groups = new Map();
    for (const r of requests) {
        let u;
        try { u = new URL(r.url); } catch { continue; }
        const key = `${r.method} ${u.host}${u.pathname}`;
        let g = groups.get(key);
        if (!g) {
            g = { method: r.method, host: u.host, path: u.pathname, type: r.type, count: 0, statuses: new Set(), queryKeys: new Set(), bodyKinds: new Set(), bodyKeys: new Set(), headerNames: new Set(), afterClick: new Set(), blocked: 0 };
            groups.set(key, g);
        }
        g.count += 1;
        if (r.status !== undefined) g.statuses.add(r.status);
        if (Number.isInteger(r.afterClick)) g.afterClick.add(r.afterClick);
        if (r.blocked) g.blocked += 1;
        for (const k of u.searchParams.keys()) g.queryKeys.add(k);
        for (const h of Object.keys(r.headers ?? {})) g.headerNames.add(h.toLowerCase());
        const b = bodyKeys(r.postData);
        if (b) {
            g.bodyKinds.add(b.kind);
            for (const k of b.keys ?? []) g.bodyKeys.add(k);
        }
    }
    const sorted = (s) => [...s].sort();
    return [...groups.values()].map((g) => ({
        method: g.method, host: g.host, path: g.path, type: g.type, count: g.count,
        statuses: sorted(g.statuses), queryKeys: sorted(g.queryKeys), bodyKinds: sorted(g.bodyKinds),
        bodyKeys: sorted(g.bodyKeys), headerNames: sorted(g.headerNames),
        ...(g.afterClick.size ? { afterClick: [...g.afterClick].sort((a, b) => a - b) } : {}),
        ...(g.blocked ? { blocked: g.blocked } : {}),
    }));
}

/** The X-S-Common keys a launcher writes, in order: 4.1.x stops at x11, 4.4.x adds x12. */
const XSC_KEYS = ['s0', 's1', 'x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x10'];

/**
 * Compare the page's own signing with this tool's, request by request (values stay in memory), for every app
 * that has a signing profile (SIGN_PROFILES). Apps without one are listed, not judged.
 *
 *   X-s "md5"    re-signed; any difference is drift.
 *   X-s "XYS_"   decoded; version, app, body type and x5 = md5(path + body) are compared (a profile whose launcher has no x5 — biz-finance, 4.3.1 — must have none). x3 is the page VM's
 *                output (window.mnsv2) and cannot be recomputed offline: it is counted as not checked.
 *   X-S-Common   re-encoded from its own fields with the app's profile; the constants (x1, x4, x11), the key
 *                set / order, or the bytes differing is drift.
 *
 * What it cannot see: requests this capture did not observe (writes nobody clicked, other modules, other hosts),
 * x3 of XYS signatures, and whether the server checks a signature at all. Exported for tests.
 */
export function signatureDrift(requests) {
    const md5 = { checked: 0, reproduced: 0 };
    const xys = { checked: 0, structureOk: 0, x3NotChecked: 0 };
    const mismatched = [];
    const common = { checked: 0, reproduced: 0 };
    const reasons = new Set();
    const apps = new Map();
    const other = new Map();
    const where = (r) => {
        try { const u = new URL(r.url); return `${r.method} ${u.host}${u.pathname}`; } catch { return `${r.method} ?`; }
    };
    const count = (appId) => {
        const a = apps.get(appId) ?? { appId, requests: 0 };
        a.requests += 1;
        apps.set(appId, a);
    };
    for (const r of requests) {
        const h = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
        const req = { url: r.url, body: r.postData ?? null, bodyType: r.postData ? 'json' : null };
        if (h['x-s'] && h['x-s'].startsWith('XYS_')) {
            let j = null;
            try { j = decodeXys(h['x-s']); } catch { reasons.add(`an XYS X-s could not be decoded (${where(r)})`); }
            const p = j ? SIGN_PROFILES[j.x1] : null;
            if (j && p) {
                xys.checked += 1;
                xys.x3NotChecked += 1;
                const inputs = xysInputs(req);
                const bad = [];
                if (j.x0 !== p.signVersion) bad.push(`version ${j.x0} (profile ${p.signVersion})`);
                if (p.xysX5 === false) { if ('x5' in j) bad.push('x5 present (this launcher has none)'); } else if (j.x5 !== inputs.b) bad.push('x5 is not md5(path + body)');
                if ((j.x4 ?? '') !== inputs.bodyTypeof) bad.push(`body type ${j.x4} (tool ${inputs.bodyTypeof})`);
                if (bad.length === 0) xys.structureOk += 1;
                else reasons.add(`${p.appId} XYS X-s: ${bad.join(', ')} (${where(r)})`);
            } else if (j) {
                const o = other.get(j.x1) ?? { appId: j.x1, format: 'xys', signVersion: j.x0, count: 0 };
                o.count += 1;
                other.set(j.x1, o);
            }
        } else if (h['x-s'] && h['x-t']) {
            md5.checked += 1;
            const mine = xsSignature({ t: h['x-t'], path: signedPath(r.url), bodyText: signedBodyText(r.postData, req.bodyType) });
            if (mine === h['x-s']) md5.reproduced += 1;
            else if (mismatched.length < 10) mismatched.push(where(r));
        }
        if (!h['x-s-common']) continue;
        let j;
        try {
            j = decodeXsCommon(h['x-s-common']);
        } catch {
            reasons.add(`an X-S-Common could not be decoded (${where(r)})`);
            continue;
        }
        const p = SIGN_PROFILES[j.x3];
        if (p && p.format === 'unsigned') {
            // The launcher is not reversed and this tool never emits this X-S-Common: record, do not judge.
            const o = other.get(j.x3) ?? { appId: j.x3, format: 'unsigned (not reversed)', signVersion: j.x1, appVersion: j.x4, count: 0 };
            o.count += 1; other.set(j.x3, o);
            continue;
        }
        if (p && p.common === false) {
            // The profile sends no X-S-Common because the app's business requests on the ark host carry none. One that
            // does now is drift; the same launcher's X-S-Common on another host (the security SDK's report) is not ours.
            let onArkApi = false;
            try { const u = new URL(r.url); onArkApi = u.host === 'ark.xiaohongshu.com' && u.pathname.startsWith('/api/edith/'); } catch { /* where() copes */ }
            if (onArkApi) reasons.add(`${p.appId} business request now carries an X-S-Common, the profile sends none (${where(r)})`);
            else {
                const o = other.get(`${j.x3}|sdk`) ?? { appId: j.x3, format: 'X-S-Common on a non-business request, not sent by this tool', signVersion: j.x1, appVersion: j.x4, count: 0 };
                o.count += 1; other.set(`${j.x3}|sdk`, o);
            }
            continue;
        }
        if (!p) {
            const key = `${j.x3}|${j.x1}|${j.x4}`;
            const o = other.get(key) ?? { appId: j.x3 ?? null, signVersion: j.x1 ?? null, appVersion: j.x4 ?? null, keys: Object.keys(j), count: 0 };
            o.count += 1;
            other.set(key, o);
            continue;
        }
        count(p.appId);
        common.checked += 1;
        const before = reasons.size;
        if (j.x1 !== p.signVersion) reasons.add(`${p.appId} sign version is ${j.x1}, the profile has ${p.signVersion}`);
        if (j.x4 !== p.appVersion) reasons.add(`${p.appId} app version is ${j.x4}, the profile has ${p.appVersion}`);
        if (j.x11 !== p.mode) reasons.add(`${p.appId} x11 is ${j.x11}, the profile has ${p.mode}`);
        const keys = Object.keys(j);
        const expected = [...XSC_KEYS, ...(p.mode !== null && p.mode !== undefined ? ['x11'] : []), ...(p.format === 'xys' ? ['x12'] : [])].filter((k) => k !== 'x5' || 'x5' in j);
        if (JSON.stringify(keys) !== JSON.stringify(expected)) reasons.add(`${p.appId} X-S-Common keys are ${keys.join(',')}`);
        const [dsllt, dsl] = j.x12 !== undefined ? String(j.x12).split(';') : [null, undefined];
        const again = xsCommon({
            profile: p, platform: j.x2, a1: j.x5, b1: j.x8, b1b1: j.x0 === '1' ? null : j.x0, signCount: j.x10,
            dsllt: dsllt === 'null' ? null : dsllt, dsl: dsl === 'undefined' ? undefined : dsl,
        });
        if (again !== h['x-s-common']) reasons.add(`re-encoding a ${p.appId} X-S-Common from its own fields gives a different header (${where(r)})`);
        if (reasons.size === before) common.reproduced += 1;
    }
    const all = [...reasons];
    if (md5.checked > md5.reproduced) all.unshift(`this tool reproduced ${md5.reproduced} of ${md5.checked} captured md5-format X-s headers`);
    return {
        checked: md5.checked,
        reproduced: md5.reproduced,
        mismatched,
        xys,
        xsCommon: { checked: common.checked, reproduced: common.reproduced, apps: [...apps.values()], otherApps: [...other.values()] },
        drift: all.length > 0,
        reasons: all,
        scope: 'only the requests this capture observed, for apps with a signing profile; XYS x3 (page VM output) is not checked; other apps are listed, not judged; whether the server checks signatures is not tested here',
    };
}

export async function run(opts, ctx) {
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const seconds = positiveInt(opts, 'seconds', 30);
    const withValues = Boolean(opts['with-values']);
    if (withValues && !opts.out) throw usageError('--with-values keeps values only in a file: add --out <file>');
    // clicks are only ever made in the tab this run opened: the operator's own tab is not clicked, not even by mistake
    const clicks = (opts.click ?? []).map(parseClickSpec);
    if (clicks.length > MAX_CLICKS) throw usageError(`--click: at most ${MAX_CLICKS} clicks in one capture (got ${clicks.length})`);
    if (clicks.length > 0 && !opts.url) throw usageError('--click needs --url <page>: it clicks in the new background tab this run opens, never in the operator\'s own tab');
    if (clicks.length > 0 && opts.reload) throw usageError('--click and --reload are for different tabs: --reload is the operator\'s tab');
    const clickWaitMs = Math.min(positiveInt(opts, 'click-wait', DEFAULT_CLICK_WAIT_MS), MAX_CLICK_WAIT_MS);
    // (ctx.captureTransport and ctx.sleep are the test seams: a stand-in for the browser, and waits that do not take time)
    const t = (ctx.captureTransport ?? ((o) => new PageTransport(o)))({ site, ...transportOptions(opts, ctx) });
    const wait = ctx.sleep ?? sleep;
    const reqs = new Map();
    const blocked = [];
    const dialogs = [];
    let currentClick = -1;
    const attach = async (conn) => {
        conn.on('Network.requestWillBeSent', (p) => {
            if (!opts['all-types'] && p.type !== 'XHR' && p.type !== 'Fetch') return;
            const url = p.request?.url;
            if (typeof url !== 'string' || (opts.filter && !url.includes(opts.filter))) return;
            reqs.set(p.requestId, {
                requestId: p.requestId, type: p.type, method: p.request.method, url,
                headers: p.request.headers ?? {}, postData: p.request.postData ?? null,
                hasPostData: Boolean(p.request.hasPostData),
                ...(clicks.length ? { afterClick: currentClick } : {}),
            });
        });
        conn.on('Network.responseReceived', (p) => {
            const r = reqs.get(p.requestId);
            if (r) { r.status = p.response?.status; r.mimeType = p.response?.mimeType; }
        });
        conn.on('Network.loadingFinished', (p) => {
            const r = reqs.get(p.requestId);
            if (r) r.finished = true;
        });
        await conn.send('Network.enable', { maxPostDataSize: 1 << 20 });
        if (clicks.length > 0) await installPageStub(conn);
    };
    let landing = null;
    try {
        if (opts.url) {
            const pageUrl = /^https?:\/\//i.test(opts.url) ? opts.url : new URL(opts.url, site.origin).toString();
            landing = await t.openFresh(pageUrl, { beforeNavigate: attach });
            ctx.note(`opened ${landing.page} in a background tab${landing.onLoginPage ? ' — it landed on a LOGIN page' : ''}`
                + `${landing.onCaptchaPage ? ' — it landed on a CAPTCHA page' : ''}; recording ${seconds}s more`);
        } else {
            await t.connect();
            await attach(t.conn);
            if (opts.reload) await t.conn.send('Page.reload', {});
            ctx.note(`recording ${seconds}s of ${opts['all-types'] ? 'all' : 'XHR/Fetch'} requests on the ${site.label} tab`
                + `${opts.reload ? ' (reloaded)' : ''}; operate the page now`);
        }
        const conn = t.conn;
        let clickResults = null;
        let guard = null;
        let stubCounts = { webSocketSends: null, popups: null };
        if (clicks.length > 0 && !landing.onLoginPage && !landing.onCaptchaPage) {
            // the guard goes on BEFORE the first click and stays until the recording ends
            guard = await installClickGuard(conn, {
                onBlocked: (b) => { blocked.push(b); const r = reqs.get(b.networkId); if (r) r.blocked = b.reason; },
                onDialog: (d) => dialogs.push(d),
            });
            ctx.note(`clicking ${clicks.length} time(s); every request that is not a registered read is blocked in the browser before it is sent`);
            clickResults = await runClicks(conn, clicks, { waitMs: clickWaitMs, sleepFn: wait, onClick: (i) => { currentClick = i; } });
            for (const c of clickResults) if (!c.matched) ctx.note(`[CLICK_NOT_FOUND] --click ${c.kind}=${c.value} matched no visible element`);
            if (opts.seconds !== undefined) await wait(seconds * 1000);
            stubCounts = await pageStubCounts(conn);
            await guard.stop();
            guard = null;
        } else if (clicks.length > 0) {
            ctx.note('the page landed on a login or captcha page: no click was made');
        } else {
            await wait(seconds * 1000);
        }

        const captured = [...reqs.values()];
        for (const r of captured) {
            if (r.hasPostData && r.postData === null) {
                try { r.postData = (await conn.send('Network.getRequestPostData', { requestId: r.requestId })).postData ?? null; } catch { /* gone */ }
            }
            if (withValues && r.finished) {
                try {
                    const b = await conn.send('Network.getResponseBody', { requestId: r.requestId });
                    const text = b.base64Encoded ? `[base64 ${b.body.length} chars]` : b.body;
                    r.responseBody = text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}…[truncated ${text.length - MAX_BODY} chars]` : text;
                } catch { /* evicted */ }
            }
        }
        await conn.send('Network.disable').catch(() => {});

        const signature = signatureDrift(captured);
        if (signature.drift) {
            ctx.note(`[SIGNATURE_DRIFT] ${signature.reasons.join('; ')}. The signing this tool sends may no longer match the `
                + 'page (docs/REVERSE-ENGINEERING.md §二 "发版后怎么核对").');
        } else if (signature.checked === 0 && signature.xys.checked === 0 && signature.xsCommon.checked === 0) {
            ctx.note('no signed request was captured, so the signing was not checked');
        }
        const result = {
            site: site.id, seconds, filter: opts.filter ?? null,
            ...(landing ? { landing } : {}),
            requests: captured.length, signature, endpoints: groupCaptured(captured),
            ...(clicks.length ? {
                clicks: clickResults ?? [], clickWaitMs,
                blocked: summarizeBlocked(blocked), dialogsDismissed: dialogs.length, webSocketSendsBlocked: stubCounts.webSocketSends, popupsBlocked: stubCounts.popups,
            } : {}),
        };
        if (withValues) {
            result.raw = captured.map((r) => ({
                type: r.type, method: r.method, url: r.url, status: r.status ?? null, requestHeaders: r.headers,
                requestBody: r.postData, responseBody: r.responseBody ?? null,
            }));
            ctx.note(`${opts.out} holds full URLs, headers (including Authorization), bodies and answers: keep it out of any repository`);
        }
        const loginWall = landing?.onLoginPage && site.needsLogin;
        if (loginWall) ctx.note('[NOT_LOGGED_IN] the page landed on a login page; what was recorded is the login wall');
        const missed = (clickResults ?? []).some((c) => !c.matched);
        return { result, sensitive: withValues, exitCode: loginWall ? 77 : landing?.onCaptchaPage || signature.drift || missed ? 1 : 0 };
    } finally {
        if (opts.url && !opts['keep-tab']) await t.closeCreatedTab();
        else t.close();
    }
}
