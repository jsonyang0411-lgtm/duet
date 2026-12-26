// Session sources for the HTTP transport: where the login state (cookies + signing inputs) comes from.
//
// Two authorized sources (docs/ARCHITECTURE.md §六):
//   - cdp    : read the RUNNING browser's cookies over the debug port (Network.getCookies) plus a1/b1/token
//              from localStorage. Not independent of the browser; does NOT decrypt anything on disk.
//   - inline : the operator supplies the cookie header and signing inputs (a file or XHS_* env vars). Fully
//              independent — works with Chrome closed. The operator exports these; the tool does not harvest them.
//
// Auto-reading and decrypting Chrome's on-disk profile (the Cookies SQLite DB + the OS keychain key) is NOT a
// source here: it is credential exfiltration and is deliberately not implemented. See docs/ARCHITECTURE.md §六.

import fs from 'node:fs';
import { XhsError, usageError } from './errors.mjs';
import { registerSessionSecrets } from './redact.mjs';
import { platformFromUserAgent } from './sign.mjs';

/** A recent desktop Chrome UA, used only when a session does not carry its own. */
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';

/** The fields a session carries. `cookie` is the only required one; the rest let the HTTP transport sign. */
export const SESSION_FIELDS = Object.freeze(['cookie', 'a1', 'b1', 'b1b1', 'dsllt', 'dsl', 'accessToken', 'signCount', 'userAgent', 'xsecplatform', 'platform']);

/** Validate and fill a raw session object. Throws SESSION_INVALID when it cannot be used. */
export function normalizeSession(raw) {
    if (!raw || typeof raw !== 'object') throw new XhsError('SESSION_INVALID', 'the session is not an object');
    if (typeof raw.cookie !== 'string' || raw.cookie.trim() === '') {
        throw new XhsError('SESSION_INVALID', 'the session has no cookie string', { hint: 'Provide the site cookie (xhs session-export, or XHS_COOKIE / a --session-file).' });
    }
    registerSessionSecrets(raw);
    const userAgent = typeof raw.userAgent === 'string' && raw.userAgent ? raw.userAgent : DEFAULT_USER_AGENT;
    return {
        cookie: raw.cookie.trim(),
        a1: raw.a1 ?? undefined,
        b1: raw.b1 ?? null,
        b1b1: raw.b1b1 ?? null,
        dsllt: raw.dsllt ?? null,
        dsl: raw.dsl,
        accessToken: raw.accessToken ?? null,
        signCount: Number.isFinite(Number(raw.signCount)) ? Number(raw.signCount) : 0,
        userAgent,
        xsecplatform: raw.xsecplatform,
        platform: raw.platform ?? platformFromUserAgent(userAgent),
    };
}

/** A session from XHS_* environment variables, or null when XHS_COOKIE is not set. */
export function sessionFromEnv(env = process.env) {
    if (!env.XHS_COOKIE) return null;
    return normalizeSession({
        cookie: env.XHS_COOKIE, a1: env.XHS_A1, b1: env.XHS_B1, b1b1: env.XHS_B1B1, dsllt: env.XHS_DSLLT,
        accessToken: env.XHS_ACCESS_TOKEN, userAgent: env.XHS_USER_AGENT, xsecplatform: env.XHS_XSECPLATFORM,
    });
}

/** A session from a JSON file the operator wrote (e.g. via `xhs session-export`). */
export function sessionFromFile(path) {
    let text;
    try {
        text = fs.readFileSync(path, 'utf8');
    } catch (err) {
        throw usageError(`cannot read --session-file ${path} (${err.code || err.message})`);
    }
    let raw;
    try {
        raw = JSON.parse(text);
    } catch {
        // JSON.parse's own message quotes a fragment of the text, and this file is credentials: say nothing of its content.
        throw usageError(`--session-file ${path} is not valid JSON`, 'Re-export it with: xhs session-export --file <path>.');
    }
    if (raw === null || typeof raw !== 'object') throw usageError(`--session-file ${path} does not hold a JSON object`);
    return normalizeSession(raw.session ?? raw);
}

/** The session object as an `xhs session-export` file writes it (session under a `session` key, plus a note). */
export function sessionFileContent(session) {
    return {
        _warning: 'This file holds the login cookie and access token for 千帆. Keep it out of any repository or shared location; anyone with it can act as this account until it expires.',
        exportedAt: new Date().toISOString(),
        session,
    };
}
