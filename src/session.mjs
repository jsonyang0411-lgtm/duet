// The session file: the login state an HTTP-transport run sends, kept outside the repository and readable by this
// user only.
//
// What it holds: per site the cookies a browser would send to that site, the User-Agent of the browser they came
// from, when they were taken, and (千川) the advertiser account and front-end version the page context carries.
// What it never does here: print a value. Summaries list counts, cookie names and expiry times, not values.
//
// Three shapes are read: this project's own (`format: "dy-session/1"`), a bare list of cookie objects, and
// `{ "cookies": [...] }` (browser cookie exports, Playwright's storage state). The last two carry no user agent
// or context; their cookies are assigned to every site whose host they would be sent to.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cookieRecord, domainMatches, isExpired } from './cookies.mjs';
import { DyError, EXIT } from './errors.mjs';
import { SITES } from './sites.mjs';

export const SESSION_FORMAT = 'dy-session/1';

export function defaultSessionPath(env = process.env) {
    return env.DY_SESSION_FILE ? path.resolve(env.DY_SESSION_FILE) : path.join(os.homedir(), '.douyin-engineering', 'session.json');
}

function refuse(code, message, hint = '') {
    return new DyError(code, message, { exitCode: EXIT.USAGE, hint });
}

function checkStat(file, st) {
    if (!st.isFile()) {
        throw refuse('SESSION_FILE_UNSAFE', `${file} is not a regular file; the session file must be a plain file`);
    }
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
        throw refuse('SESSION_FILE_UNSAFE', `${file} belongs to another user`);
    }
    if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
        throw refuse('SESSION_FILE_PERMISSIONS',
            `${file} can be opened by other users (mode ${(st.mode & 0o777).toString(8)}); a session file holds logins`,
            `Run: chmod 600 ${file}`);
    }
}

/**
 * Open the file for reading and check the descriptor itself, so what is checked is what is read: a symbolic link is
 * refused at open (O_NOFOLLOW), and the type, owner and mode come from fstat. Returns { fd, st }, or null when there is
 * no such file. The caller closes fd.
 */
function openChecked(file) {
    let fd;
    try {
        fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    } catch (err) {
        if (err.code === 'ENOENT') return null;
        if (err.code === 'ELOOP') throw refuse('SESSION_FILE_UNSAFE', `${file} is a symbolic link; the session file must be a plain file`);
        throw refuse('SESSION_FILE_UNREADABLE', `cannot open the session file ${file} (${err.code})`);
    }
    try {
        const st = fs.fstatSync(fd);
        checkStat(file, st);
        return { fd, st };
    } catch (err) {
        fs.closeSync(fd);
        throw err;
    }
}

/**
 * Inspect the file without reading it. Returns the stat, or null when there is no such file. Refuses a symbolic
 * link, anything that is not a regular file, a file another user owns, and a file that group or others can open.
 */
export function checkSessionFile(file) {
    const opened = openChecked(file);
    if (!opened) return null;
    fs.closeSync(opened.fd);
    return opened.st;
}

function isoOrNull(v) {
    return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
}

function sameSiteOf(v) {
    if (typeof v !== 'string') return null;
    const s = v.toLowerCase();
    if (s === 'lax') return 'Lax';
    if (s === 'strict') return 'Strict';
    if (s === 'none' || s === 'no_restriction') return 'None';
    return null;
}

/** One cookie from any of the supported shapes, or null when it lacks a name, a value or a domain. */
function readCookie(c) {
    if (!c || typeof c !== 'object') return null;
    if (typeof c.name !== 'string' || !c.name || typeof c.value !== 'string') return null;
    const domain = typeof c.domain === 'string' && c.domain ? c.domain : null;
    if (!domain) return null;
    let expires = Number(c.expires ?? c.expirationDate ?? c.expiry ?? NaN);
    if (c.session === true || !(expires > 0)) expires = null;
    else if (expires > 1e11) expires /= 1000; // milliseconds
    return cookieRecord({
        name: c.name, value: c.value, domain, path: c.path,
        hostOnly: typeof c.hostOnly === 'boolean' ? c.hostOnly : undefined,
        secure: c.secure === true, httpOnly: c.httpOnly === true, sameSite: sameSiteOf(c.sameSite), expires,
    });
}

/** Only the context keys the tool uses, and only in a form that is safe to put in a URL or a request body. */
function readContext(ctx) {
    const out = {};
    if (ctx && typeof ctx === 'object') {
        if (typeof ctx.aavid === 'string' && /^\d{1,32}$/.test(ctx.aavid)) out.aavid = ctx.aavid;
        if (typeof ctx.gfversion === 'string' && /^[\w.-]{1,40}$/.test(ctx.gfversion)) out.gfversion = ctx.gfversion;
    }
    return out;
}

function hostsOf(site) {
    return [site.origin, ...site.extraOrigins].map((o) => new URL(o).hostname);
}

/** Parsed JSON of any supported shape → { sites: { id: entry }, warnings }. */
export function normalizeSession(json) {
    const sites = {};
    const warnings = [];
    if (json && typeof json === 'object' && !Array.isArray(json) && json.format === SESSION_FORMAT) {
        const listed = json.sites ?? {};
        if (!listed || typeof listed !== 'object' || Array.isArray(listed)) {
            throw refuse('SESSION_FILE_INVALID', 'the session file\'s "sites" is not an object keyed by site id');
        }
        for (const [id, e] of Object.entries(listed)) {
            if (!SITES[id]) {
                warnings.push(`ignored an entry for the unknown site "${id}"`);
                continue;
            }
            if (!e || typeof e !== 'object' || Array.isArray(e)) {
                warnings.push(`${id}: the entry is not an object and was dropped`);
                continue;
            }
            const raw = Array.isArray(e?.cookies) ? e.cookies : [];
            const cookies = raw.map(readCookie).filter(Boolean);
            if (cookies.length !== raw.length) warnings.push(`${id}: ${raw.length - cookies.length} malformed cookie entries were dropped`);
            sites[id] = {
                source: typeof e.source === 'string' ? e.source : 'file',
                exportedAt: isoOrNull(e.exportedAt),
                browser: typeof e.browser === 'string' ? e.browser : null,
                userAgent: typeof e.userAgent === 'string' && e.userAgent ? e.userAgent : null,
                context: readContext(e.context),
                cookies,
            };
        }
        return { sites, warnings };
    }
    const list = Array.isArray(json) ? json : (json && Array.isArray(json.cookies) ? json.cookies : null);
    if (!list) {
        throw refuse('SESSION_FILE_INVALID',
            'unrecognised session file: expected a dy-session/1 file, a list of cookie objects, or {"cookies": [...]}');
    }
    const cookies = list.map(readCookie).filter(Boolean);
    if (cookies.length !== list.length) warnings.push(`${list.length - cookies.length} malformed cookie entries were dropped`);
    for (const site of Object.values(SITES)) {
        const hosts = hostsOf(site);
        const mine = cookies.filter((c) => hosts.some((h) => domainMatches(h, c)));
        if (mine.length) sites[site.id] = { source: 'file-import', exportedAt: null, browser: null, userAgent: null, context: {}, cookies: mine };
    }
    return { sites, warnings };
}

/** Read what an opened, checked descriptor holds. Nothing about the content goes into an error message. */
function load(file, opened) {
    let text;
    try {
        text = fs.readFileSync(opened.fd, 'utf8');
    } catch (err) {
        throw refuse('SESSION_FILE_UNREADABLE', `cannot read the session file ${file} (${err.code})`);
    } finally {
        fs.closeSync(opened.fd);
    }
    let json;
    try {
        json = JSON.parse(text);
    } catch {
        // The parser's own message quotes the text around the error; here that text is cookie values.
        throw refuse('SESSION_FILE_INVALID', `the session file ${file} is not valid JSON`);
    }
    return { file, exists: true, mode: opened.st.mode & 0o777, ...normalizeSession(json) };
}

/** Read and validate a session file. */
export function readSessionFile(file) {
    const opened = openChecked(file);
    if (!opened) {
        throw refuse('NO_SESSION_FILE', `no session file at ${file}`,
            'Export one from the logged-in Chrome-Debug: node bin/dy.mjs session export — or pass --session-file, or --session-from chrome.');
    }
    return load(file, opened);
}

/** The file's parsed content ({ exists: true, mode, sites, warnings }), or { exists: false } with no sites when there is none. */
export function readSessionFileIfPresent(file) {
    const opened = openChecked(file);
    return opened ? load(file, opened) : { file, exists: false, mode: null, sites: {}, warnings: [] };
}

/**
 * Write the session: a new file in the same directory (created 0600), then a rename over the target. The directory
 * is created 0700 when missing. An existing symbolic link or non-file at the target is refused, never followed.
 */
export function writeSessionFile(file, session) {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let existing = null;
    try {
        existing = fs.lstatSync(file);
    } catch (err) {
        if (err.code !== 'ENOENT') throw refuse('SESSION_FILE_UNREADABLE', `cannot inspect ${file} (${err.code})`);
    }
    if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
        throw refuse('SESSION_FILE_UNSAFE', `${file} exists and is not a regular file; it is not overwritten`);
    }
    const payload = { format: SESSION_FORMAT, sites: {} };
    for (const [id, e] of Object.entries(session.sites)) {
        payload.sites[id] = {
            source: e.source, exportedAt: e.exportedAt, browser: e.browser, userAgent: e.userAgent, context: e.context,
            cookies: e.cookies.map(({ name, value, domain, path: p, hostOnly, secure, httpOnly, sameSite, expires }) => (
                { name, value, domain, path: p, hostOnly, secure, httpOnly, sameSite, expires })),
        };
    }
    const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    let fd;
    try {
        fd = fs.openSync(tmp, 'wx', 0o600);
        fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}\n`);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, file);
    } catch (err) {
        if (fd !== undefined) fs.closeSync(fd);
        fs.rmSync(tmp, { force: true });
        throw err;
    }
}

export function entryFor(session, site) {
    return session.sites[site.id] ?? null;
}

/** What a site's entry holds, without any value: counts, when it was taken, when its cookies end. */
export function describeEntry(entry, now = Date.now()) {
    const seconds = now / 1000;
    const live = entry.cookies.filter((c) => !isExpired(c, seconds));
    const timed = live.filter((c) => c.expires !== null);
    const earliest = timed.length ? Math.min(...timed.map((c) => c.expires)) : null;
    return {
        source: entry.source,
        browser: entry.browser,
        exportedAt: entry.exportedAt,
        ageMinutes: entry.exportedAt ? Math.max(0, Math.round((now - Date.parse(entry.exportedAt)) / 60000)) : null,
        cookies: entry.cookies.length,
        expired: entry.cookies.length - live.length,
        sessionCookies: live.filter((c) => c.expires === null).length,
        timedCookies: timed.length,
        earliestExpiry: earliest === null ? null : new Date(earliest * 1000).toISOString(),
        userAgent: Boolean(entry.userAgent),
        contextKeys: Object.keys(entry.context ?? {}),
    };
}
