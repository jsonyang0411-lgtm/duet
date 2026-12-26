// Plumbing shared by the named commands: one transport per run, one line of read budget on stderr.

import { positiveInt } from '../args.mjs';
import { cdpEndpoint } from '../cdp.mjs';
import { usageError, XhsError } from '../errors.mjs';
import { HttpTransport } from '../http.mjs';
import { readNumberedPages, reportedTotal } from '../paging.mjs';
import { buildRequest } from '../request.mjs';
import { normalizeSession, sessionFromEnv, sessionFromFile } from '../session.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PageTransport } from '../transport.mjs';
import { getProfile, profileForPath } from '../sign.mjs';
import { httpWriteGate, writeEntry } from '../write-guard.mjs';
import { transportOptions } from './request-options.mjs';

export const PAGE_OPTIONS = {
    site: { type: 'string' },
    timeout: { type: 'string' },
    transport: { type: 'string' },
    'session-file': { type: 'string' },
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const PAGE_HELP = `  --transport <t>      page (default: request sent from a 千帆 tab) | http (sent by this process)
  --session-file <f>   http only: a session JSON (xhs session-export) instead of reading the running browser
  --timeout <ms>       per-request timeout (default 30000)
  --no-open            page only: do not open a background tab when the site has none open
  --out <file>         write the JSON result to a file instead of stdout
`;

/** The options a command that can write adds to PAGE_OPTIONS: the flag of a write's HTTP acceptance run (requireWriteTransport). */
export const WRITE_OPTIONS = { 'http-acceptance': { type: 'boolean' } };

/** The same options for a command that can write: the page transport, unless the write has been accepted over HTTP (requireWriteTransport). */
export const WRITE_PAGE_HELP = `  --transport page     the transport of a write: it is sent from a 千帆 tab. --transport http and XHS_TRANSPORT=http are refused before anything is sent
                       unless the write has been accepted over HTTP (src/write-guard.mjs \`http\`: seventeen writes so far — seven of 乘风's plan writes: status, budget, ROI, time type, name, simple create, standard create; the three 乘风 batch writes: budget, ROI, pause; and the seven 定向计划 writes) or this is its acceptance run (--http-acceptance),
                       and an app whose signature needs the page's own script (XYS: 商品, 首页) only as that acceptance run, sent UNSIGNED (the platform may refuse it)
  --http-acceptance    with --transport http: the ACCEPTANCE run of this write over direct HTTP (one send; an XYS app's goes unsigned); record the outcome in docs/VALIDATION.md
  --timeout <ms>       per-request timeout (default 30000)
  --no-open            do not open a background tab when the site has none open
  --out <file>         write the JSON result to a file instead of stdout
`;

/** Build a request on the run's site. `path` may use the "ad:/" prefix. */
export function req(site, path, { method, query, body, headers } = {}) {
    return buildRequest({ site, path, method: method ?? (body === undefined ? 'GET' : 'POST'), query: query ?? {}, body, headers: headers ?? [] });
}

/**
 * Load the HTTP session (docs/ARCHITECTURE.md §六): a --session-file, else XHS_COOKIE env, else read the
 * running browser over the debug port (cdp). Returns { session, kind }.
 */
export async function loadHttpSession(opts, ctx, site) {
    if (opts['session-file']) return { session: sessionFromFile(opts['session-file']), kind: `file ${opts['session-file']}` };
    const fromEnv = sessionFromEnv(ctx.env);
    if (fromEnv) return { session: fromEnv, kind: 'env (XHS_COOKIE)' };
    const pt = new PageTransport({ site, endpoint: cdpEndpoint(ctx.env), openIfMissing: !opts['no-open'], note: ctx.note });
    try {
        return { session: normalizeSession(await pt.exportSession()), kind: 'cdp' };
    } finally {
        pt.close();
    }
}

/** The transport a run asked for: --transport, else XHS_TRANSPORT, else page. */
export function requestedTransport(opts, ctx) {
    return opts.transport ?? ctx.env?.XHS_TRANSPORT ?? 'page';
}

/**
 * The transport of a registered write (src/write-guard.mjs `httpWriteGate`): the page transport as ever; direct HTTP only for a write of an md5 app that the registry records as
 * accepted over HTTP, or — for the one acceptance run, which the operator asks for with --http-acceptance — a write that is not yet. An XYS app never. Checked before anything is
 * announced, read or sent; also when HTTP comes from XHS_TRANSPORT rather than the flag. Returns { transport, acceptanceRun }.
 */
export function requireWriteTransport(opts, ctx, { write, app } = {}) {
    const transport = requestedTransport(opts, ctx);
    const acceptance = opts['http-acceptance'] === true;
    if (transport === 'page') {
        if (acceptance) throw usageError('--http-acceptance asks for the acceptance run of a write over direct HTTP: it needs --transport http; nothing was sent');
        return { transport, acceptanceRun: false };
    }
    if (transport !== 'http') throw usageError(`--transport must be page or http (got "${transport}")`);
    const entry = write ? writeEntry(write) : null;
    const profile = entry ? getProfile(app ?? profileForPath(entry.path.replace(/\*/g, 'x')).appId) : null;
    const gate = httpWriteGate({ entry, profile, acceptance });
    if (!gate.ok) {
        throw usageError(`this write cannot go over direct HTTP (asked for "http"): ${gate.reason}; nothing was sent`,
            'Use --transport page (the default) and unset XHS_TRANSPORT if it is set. A write is accepted over HTTP one by one (docs/VALIDATION.md).');
    }
    return { transport, acceptanceRun: gate.acceptanceRun, unsigned: gate.unsigned };
}

/** The announcement of a write that goes over direct HTTP: one text for every write command (its acceptance run, or a write the registry records as accepted). */
export function httpWriteNote(write, acceptanceRun, unsigned = false) {
    return `[HTTP-WRITE] ${acceptanceRun ? `the ACCEPTANCE run of ${write} over direct HTTP: one send, then record the outcome in docs/VALIDATION.md` : `${write} is recorded as accepted over HTTP`}; `
        + (unsigned ? '[UNSIGNED] its app signs with XYS, which only the page\'s own script can compute: the request goes without X-s / X-t / X-S-Common and the platform may refuse it (HTTP 406 — nothing is done then); ' : '')
        + 'a request that gets no answer is an unknown outcome — read the object back before anything is sent again';
}

/**
 * A command that can change the platform goes through the page transport only: direct HTTP has been checked for reads
 * and never for a write (docs/VALIDATION.md), so a write asked to use it is refused before anything is sent — also
 * when the transport comes from XHS_TRANSPORT rather than the flag. Write commands call this before they announce
 * anything; withPage(…, { writes: true }) checks again.
 */
export function requirePageTransport(opts, ctx) {
    const transport = requestedTransport(opts, ctx);
    if (transport !== 'page') {
        throw usageError(`this command can write to the platform, and writes go through the page transport only (asked for "${transport}"); nothing was sent`,
            'Direct HTTP has only been checked for reads. Use --transport page (the default) and unset XHS_TRANSPORT if it is set.');
    }
}

/**
 * Run `fn({ site, t, timeoutMs, transport })` with a connected transport, closing it afterwards.
 * `--transport http` sends from this process; the default `page` sends from a 千帆 tab. `writes: true` marks a
 * command that can change the platform: it is held to the page transport (requirePageTransport) — unless it names its registered `write`
 * (and the `app` that signs it), in which case requireWriteTransport decides, and HTTP stays closed unless the registry and the flags open it.
 */
export async function withPage(opts, ctx, fn, { writes = false, write, app } = {}) {
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const timeoutMs = positiveInt(opts, 'timeout', 30000);
    if (writes) {
        if (write) requireWriteTransport(opts, ctx, { write, app });
        else requirePageTransport(opts, ctx);
    }
    const transport = requestedTransport(opts, ctx);
    if (ctx.transportFactory) {
        // Test seam: lets a command run offline against an injected transport (e.g. an HttpTransport with a fake sender).
        const t = ctx.transportFactory({ site, transport });
        try {
            return await fn({ site, t, timeoutMs, transport });
        } finally {
            t.close?.();
        }
    }
    if (transport === 'page') {
        const t = new PageTransport({ site, ...transportOptions(opts, ctx) });
        try {
            return await fn({ site, t, timeoutMs, transport });
        } finally {
            t.close();
        }
    }
    if (transport === 'http') {
        const { session, kind } = await loadHttpSession(opts, ctx, site);
        ctx.note(`[HTTP] request sent by this process; session source: ${kind}${kind === 'cdp' ? ' (read from the running browser — not independent of it)' : ''}`);
        // ctx.httpSend is a test seam: it replaces only the network send, so the session loading above is the real thing.
        const t = new HttpTransport({ session, note: ctx.note, send: ctx.httpSend });
        try {
            return await fn({ site, t, timeoutMs, transport });
        } finally {
            t.close();
        }
    }
    throw usageError(`--transport must be page or http (got "${transport}")`);
}

/**
 * A text quoted for a POSIX shell (single quotes; a quote inside is closed, escaped and reopened), for the commands the hints print: `$`, backticks and quotes in a title or a name stay
 * text when the operator pastes the hint (JSON quoting leaves `$HOME` and backticks live in a shell).
 */
export function shellQuote(text) {
    return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

/** A comma-separated or repeated list option, trimmed, empties dropped. */
export function listOption(value) {
    return (value ?? []).flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean);
}

/** Pick allowed keys from an object (never a secret-bearing one). */
export function pick(obj, keys) {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
    return out;
}

export const PAGING_OPTIONS = {
    'page-size': { type: 'string' },
    pages: { type: 'string' },
    all: { type: 'boolean' },
    'max-pages': { type: 'string' },
};

export const PAGING_HELP = `  --page-size <n>      rows per request (default 20)
  --pages <n>          how many pages to read (default 1)
  --all                read every page, up to --max-pages (default 50); "complete" says whether it got there
`;

/** Page size and page cap from the paging options. */
export function pagingOptions(opts, { defaultSize = 20, maxSize = 100 } = {}) {
    const pageSize = positiveInt(opts, 'page-size', defaultSize);
    if (pageSize > maxSize) throw usageError(`--page-size must be at most ${maxSize}`);
    if (opts.all && opts.pages !== undefined) throw usageError('give --pages or --all, not both');
    const maxPages = opts.all ? positiveInt(opts, 'max-pages', 50) : positiveInt(opts, 'pages', 1);
    return { pageSize, maxPages };
}

/**
 * Read numbered pages; the result says how many rows the platform reported, how many were read, whether the
 * read is complete (src/paging.mjs rules) and, when it is not, why. `rowKey` names a row for the repeat check.
 *
 * Every listing read so far reports a row total (checked live, docs/VALIDATION.md), and "complete" leans on it. A page
 * that comes back without a usable one — field missing, null, negative, not a number — is a changed answer, so it is
 * refused here (SCHEMA_MISMATCH) instead of falling back to the rule for a listing with no total, which would call a
 * short or empty page "complete". Pass `totalless: true` only for a listing CONFIRMED to report none; it then keeps
 * the other rule (the read ends on a short or empty page).
 */
export async function readPages({ name, pageSize, maxPages, readPage, rowKey = null, totalless = false, firstPage = 1 }) {
    const guarded = totalless ? readPage : async (pageNumber) => {
        const page = await readPage(pageNumber);
        if (reportedTotal(page?.total) === null) {
            const got = page?.total === undefined ? 'no total field' : page.total === null ? 'null' : typeof page.total === 'number' ? 'a number that is not a row count' : `a ${typeof page.total}`;
            throw new XhsError('SCHEMA_MISMATCH', `${name} page ${pageNumber} reports no usable row total (${got}); this listing is known to report one, so a missing total is a changed answer, not an unbounded listing`,
                { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
        }
        return page;
    };
    const r = await readNumberedPages({ name, pageSize, maxPages, readPage: guarded, rowKey, firstPage });
    return { total: r.total, read: r.rows.length, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, rows: r.rows };
}

/**
 * The array under `data[field]`, or a SCHEMA_MISMATCH when it is absent — so a response whose shape changed is
 * flagged, not silently reported as an empty result. An empty array that is present is a real empty result.
 */
export function listField(data, field, name) {
    if (data === null || data === undefined || typeof data !== 'object') {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without a data object; nothing was returned`,
            { hint: 'The response shape may have changed — capture the page and compare.' });
    }
    const v = data[field];
    if (v === undefined || v === null) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no "${field}" field; a missing list is not an empty result`,
            { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
    }
    if (!Array.isArray(v)) throw new XhsError('SCHEMA_MISMATCH', `${name} "${field}" is not a list (got ${typeof v})`);
    return v;
}

/** A numeric field of an answer; absent or not a number is SCHEMA_MISMATCH, never 0. */
export function numberField(data, field, name) {
    const v = data?.[field];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no numeric "${field}"; a missing count is not zero`,
            { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
    }
    return v;
}

/** An integer option (digits only), or the fallback when it is not given. */
export function intOption(opts, name, fallback) {
    const v = opts[name];
    if (v === undefined) return fallback;
    if (!/^\d+$/.test(String(v))) throw usageError(`--${name} must be a non-negative integer (got "${v}")`);
    return Number(v);
}

/** Warn on stderr when a read is not complete, so a caller reading only the rows still hears it. */
export function noteIncomplete(ctx, name, r) {
    if (r.complete) return;
    const why = r.problems.length ? r.problems.join('; ') : r.stop === 'page-cap' ? 'the page limit was reached (use --all or more --pages)' : r.stop;
    ctx.note(`[INCOMPLETE] ${name}: read ${r.read}${r.total !== null ? ` of ${r.total}` : ''} rows — ${why}`);
}

export function rawWarning(ctx, what) {
    ctx.note(`[RAW] the platform's answer is returned as is: it carries ${what}. Keep it out of any repository or shared log.`);
}
