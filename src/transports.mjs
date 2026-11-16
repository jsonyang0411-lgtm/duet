// Which way a request travels: --transport page | http, and where an HTTP run gets its login.
//
//   page  (default) the request is made inside a logged-in site tab of Chrome-Debug; the page's security SDK signs it.
//   http  the request is sent by this process with the cookies of a session. The session comes from a file
//         (--session-file, DY_SESSION_FILE, or ~/.douyin-engineering/session.json) — after that a run needs no browser —
//         or is read from Chrome-Debug at the start of the run (--session-from chrome) — then the browser is still needed.
//
// The choice is never made for the caller and never changes mid-run: an HTTP run that fails is reported as it is, and
// nothing retries it over the page transport. DY_TRANSPORT=http sets the default for the named read commands only;
// `api` (which can send anything) needs the flag on its own command line.

import path from 'node:path';
import { cdpEndpoint } from './cdp.mjs';
import { authRequired, usageError } from './errors.mjs';
import { HttpTransport, MAX_MIN_INTERVAL_MS } from './http-transport.mjs';
import { EXPECT_OPTIONS, PRECHECK_HELP, planIdentityCheck, runIdentityCheck } from './identity-guard.mjs';
import { requestLedger } from './ledger.mjs';
import { defaultSessionPath, describeEntry, entryFor, readSessionFile } from './session.mjs';
import { readChromeSession } from './session-chrome.mjs';
import { PageTransport } from './transport.mjs';

export const TRANSPORTS = Object.freeze(['page', 'http']);
const STALE_AFTER_MINUTES = 24 * 60;

export const TRANSPORT_OPTIONS = {
    transport: { type: 'string' },
    'session-file': { type: 'string' },
    'session-from': { type: 'string' },
    // The identity precheck (identity-guard.mjs): every command that takes a transport takes these.
    ...EXPECT_OPTIONS,
};

export const TRANSPORT_HELP_BASE = `  --transport <t>      page (default) — the request is made inside a logged-in site tab of Chrome-Debug, signed by the page
                       http — sent by this process with the cookies of a session, no page signature
  --session-file <f>   with http: the session file (default: DY_SESSION_FILE, else ~/.douyin-engineering/session.json);
                       with a file, the run needs no browser at all
  --session-from chrome  with http: take the site's cookies from Chrome-Debug now, in memory only (the browser is needed)
`;

export const TRANSPORT_HELP = TRANSPORT_HELP_BASE + PRECHECK_HELP;

/**
 * Commands that have no HTTP form, keyed "<site> <command>", each with the reason (and where it was seen). A named
 * command listed here is refused with --transport http before anything is sent; `api` is not restricted.
 */
// Live sampling 2026-09-29, each command once on the page (answered) and once over HTTP with the session cookies (refused with the
// platform's own risk words, one observation each): the request needs the page's signature / environment. `api --transport http`
// still sends such a request if you want to look.
const NEEDS_PAGE = (what) => `${what} refused a request without the page's signature or environment (2026-09-29, one observation) `
    + 'while the same command through the page transport was answered: use the page transport. `api --transport http` still sends it if you want to look.';
const RISK = '当前环境存在风险，请稍后重试';
const NETWORK = 'code 11001, 当前网络不稳定，请稍后再试';
export const HTTP_UNSUPPORTED = Object.freeze({
    'qianchuan auto-rule-targets': 'native Tools signed object search needs the page CSRF SDK; no HTTP form has been verified',
    'buyin promotions': '百应 enforces the page signature: /api/promotion/getList answers HTTP 200 with an empty JSON body to a '
        + 'request without it — from inside the page (2026-09-28) and from this process over HTTP with the session cookies '
        + '(2026-09-29). `api --transport http` still sends it if you want to look.',
    'buyin authors-rank': NEEDS_PAGE(`百应 (${RISK})`),
    'buyin crm-authors': NEEDS_PAGE(`百应 (${RISK})`),
    'buyin delivered-products': NEEDS_PAGE(`百应 (${RISK})`),
    'buyin im-inbox': 'it reads the 百应 chat page\'s own store in the open 精选联盟私信 tab (the messages come over the page\'s IM websocket, not a request); only its contact card read is a request',
    'buyin institutions': NEEDS_PAGE(`百应 (${RISK})`),
    'buyin peer-shops': NEEDS_PAGE(`百应 (${RISK})`),
    'compass content': NEEDS_PAGE(`罗盘 (${RISK})`),
    'compass rank-talent': NEEDS_PAGE(`罗盘 (${RISK})`),
    'compass rank-video': NEEDS_PAGE(`罗盘 (${RISK})`),
    'compass settlement-summary': NEEDS_PAGE(`罗盘 (${RISK})`),
    'compass trade': NEEDS_PAGE(`罗盘 (${RISK})`),
    'compass trend': NEEDS_PAGE(`罗盘 (${RISK})`),
    'compass card-rank': NEEDS_PAGE(`罗盘 (${NETWORK})`),
    'compass search-terms': NEEDS_PAGE(`罗盘 (${NETWORK})`),
    'qianchuan campaign-detail': NEEDS_PAGE('千川 (HTTP 200 with a 0-byte body)'),
    'qianchuan shop-plan-excluded': 'its plan detail request is the one of qianchuan campaign-detail (ad-detail-plus), which 千川 answered with HTTP 200 and a 0-byte body to a request without the page signature (2026-09-29, one observation), and it asks list-optional, which answered the same way (2026-09-29; qianchuan uni-campaigns does not ask it over HTTP); the command also refuses --transport http by itself',
});

/** The transport options every page command takes from its flags. */
export function transportOptions(opts, ctx) {
    return {
        endpoint: cdpEndpoint(ctx.env),
        openIfMissing: !opts['no-open'],
        allowLoginPage: Boolean(opts['login-page']),
        note: ctx.note,
    };
}

/** page | http for this run: the flag, then DY_TRANSPORT (read commands only), then page. */
export function transportKind(opts, env, { read }) {
    const kind = opts.transport ?? (read && env.DY_TRANSPORT ? env.DY_TRANSPORT : 'page');
    if (!TRANSPORTS.includes(kind)) throw usageError(`--transport must be one of: ${TRANSPORTS.join(', ')} (got "${kind}")`);
    return kind;
}

function checkFlags(kind, opts) {
    if (kind === 'http') {
        for (const f of ['no-open', 'login-page']) {
            if (opts[f]) throw usageError(`--${f} applies to the page transport only`, 'An HTTP run opens no tab.');
        }
        if (opts.credentials !== undefined) {
            throw usageError('--credentials applies to the page transport only', 'An HTTP run sends the session\'s cookies to the site\'s own origin.');
        }
        if (opts['session-file'] !== undefined && opts['session-from'] !== undefined) {
            throw usageError('give --session-file or --session-from, not both');
        }
        if (opts['session-from'] !== undefined && opts['session-from'] !== 'chrome') {
            throw usageError(`--session-from takes "chrome" (got "${opts['session-from']}")`);
        }
    } else {
        for (const f of ['session-file', 'session-from']) {
            if (opts[f] !== undefined) throw usageError(`--${f} applies to --transport http only`);
        }
    }
}

function minIntervalMs(env) {
    const raw = env.DY_HTTP_MIN_INTERVAL_MS;
    if (raw === undefined || raw === '') return undefined;
    if (!/^\d+$/.test(raw)) throw usageError(`DY_HTTP_MIN_INTERVAL_MS must be a whole number of milliseconds (got "${raw.slice(0, 40)}${raw.length > 40 ? '…' : ''}")`);
    // setTimeout turns anything above 2^31 - 1 ms into 1 ms — the pacing silently off — and a big value is a wait of days: a minute is the most.
    if (Number(raw) > MAX_MIN_INTERVAL_MS) {
        throw usageError(`DY_HTTP_MIN_INTERVAL_MS must be at most ${MAX_MIN_INTERVAL_MS} milliseconds (got "${raw.slice(0, 40)}${raw.length > 40 ? '…' : ''}")`);
    }
    return Number(raw);
}

/** The session entry for a site: from the file, or from Chrome-Debug right now. */
async function httpSession(site, opts, ctx) {
    if (opts['session-from'] === 'chrome') {
        const read = ctx.readChromeSession ?? readChromeSession;
        const { entry } = await read(site, { endpoint: cdpEndpoint(ctx.env), now: ctx.now });
        return { entry, source: 'chrome', file: null };
    }
    const file = opts['session-file'] ? path.resolve(opts['session-file']) : defaultSessionPath(ctx.env);
    const session = readSessionFile(file);
    for (const w of session.warnings) ctx.note(`session file: ${w}`);
    const entry = entryFor(session, site);
    if (!entry || entry.cookies.length === 0) {
        throw authRequired('NOT_LOGGED_IN', `the session file has no ${site.label} (${site.id}) cookies; nothing was requested`,
            `Export it from the logged-in Chrome-Debug: node bin/dy.mjs session export --site ${site.id}`);
    }
    const age = describeEntry(entry, (ctx.now ?? Date.now)()).ageMinutes;
    if (age !== null && age > STALE_AFTER_MINUTES) {
        ctx.note(`note: the ${site.id} session was taken ${Math.round(age / 60)} hours ago; only a platform answer shows whether it still works`);
    }
    return { entry, source: 'file', file };
}

/**
 * Which transport this run uses, validated: the flags that do not go with it are a usage error, and so is an HTTP run of
 * a command that has no HTTP form. Pure — no file is read, nothing is opened — so a preview can call it too.
 * @param {{read?: boolean}} [how] read: false for `api`, whose requests may be anything (DY_TRANSPORT does not apply)
 */
export function chooseTransport(opts, ctx, { read = true } = {}) {
    const kind = transportKind(opts, ctx.env, { read });
    checkFlags(kind, opts);
    const why = kind === 'http' ? (ctx.httpUnsupported ?? HTTP_UNSUPPORTED)[ctx.command] : undefined;
    if (why) throw usageError(`${ctx.command} has no HTTP form yet: ${why}`, 'Run it with --transport page.');
    return kind;
}

/**
 * The transport for this run. `ctx` carries env, note, the command name and (tests) makeTransport / fetch / now.
 * When the caller gave an expectation this site can check (--expect-*, DY_EXPECT_*), the identity precheck runs here,
 * before the transport is handed to the command: whatever the command sends next has passed it, and a failed check
 * closes the transport and throws, so the command never gets to send (identity-guard.mjs).
 * @param {{read?: boolean, guard?: boolean}} [how] guard: false only for `session identity`, which IS the identity request
 */
export async function makeTransport(site, opts, ctx, { read = true, guard = true } = {}) {
    const kind = chooseTransport(opts, ctx, { read });
    // Parsed before anything is opened: a malformed or impossible --expect-* is a usage error with nothing sent.
    const plan = guard ? planIdentityCheck(site, opts, ctx) : null;
    const track = (t) => {
        ctx.transports?.push(t);
        return t;
    };
    let t;
    if (typeof ctx.makeTransport === 'function') {
        t = track(ctx.makeTransport(site, opts));
    } else {
        const ledger = requestLedger(ctx.env, { command: ctx.command });
        if (kind === 'page') {
            t = track(new PageTransport({ site, ...transportOptions(opts, ctx), ledger }));
        } else {
            const { entry, source, file } = await httpSession(site, opts, ctx);
            t = track(new HttpTransport({
                site, entry, source, file, fetchImpl: ctx.fetch ?? globalThis.fetch, now: ctx.now ?? Date.now, note: ctx.note, ledger,
                ...(minIntervalMs(ctx.env) !== undefined ? { minIntervalMs: minIntervalMs(ctx.env) } : {}),
            }));
        }
    }
    if (plan) {
        try {
            await runIdentityCheck(t, site, plan, opts, ctx);
        } catch (err) {
            t.close?.();
            throw err;
        }
    }
    return t;
}
