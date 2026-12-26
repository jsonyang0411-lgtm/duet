// Masking credential-looking substrings in text that may reach stderr, logs or a result. A safety net: the tool
// already keeps values out of output (wire is header NAMES only), but any error message, hint or note passes
// through redactString so a cookie, access token or fingerprint can never leak by accident.
//
// Two layers, because a list of patterns alone is a list of names someone thought of:
//   1. patterns for the shapes we know (AT- tokens, named cookies, signing headers);
//   2. exact values: every credential the process has loaded (the session's cookie values, a1, b1, token …) is
//      registered when it is read, and masked wherever it appears — under any cookie name, in any message.

const PATTERNS = [
    // access tokens: AT-… (keep the AT- prefix so the shape is still recognisable)
    [/\bAT-[A-Za-z0-9._-]{4,}/g, 'AT-…'],
    // named session cookies/values: name=<long value> → name=…
    [/\b(a1|webId|web_session|gid|access-token[A-Za-z0-9._-]*|customer-sso-sid|customer-sso-sid[A-Za-z0-9._-]*|websectiga|x-user-id[A-Za-z0-9._-]*|sec_poison_id|acw_tc)=[^;,\s"']{6,}/gi, '$1=…'],
    // a whole Cookie header value
    [/\b([Cc]ookie:\s*)[^\n]+/g, '$1…'],
    // X-s / X-S-Common / Authorization header values in "name: value" form
    [/\b(X-s|X-S-Common|Authorization|X-t|Sc-T)(["']?\s*[:=]\s*["']?)[A-Za-z0-9+/=._-]{8,}/gi, '$1$2…'],
];

/** Shorter values are not credential-grade and would mangle ordinary text ("ark", "1"). */
const MIN_SECRET_LENGTH = 8;
const SECRETS = new Set();

/** Session fields that hold a credential or a device fingerprint (src/session.mjs SESSION_FIELDS). */
const SECRET_FIELDS = ['a1', 'b1', 'b1b1', 'dsllt', 'accessToken'];

function addSecret(v) {
    if (typeof v === 'string' && v.length >= MIN_SECRET_LENGTH) SECRETS.add(v);
}

/**
 * Remember the credentials of a session (or a page sign context) so redactString masks them wherever they appear.
 * Takes the cookie header string and the secret fields; every cookie VALUE is registered, not just the ones named.
 */
export function registerSessionSecrets(session) {
    if (!session || typeof session !== 'object') return;
    for (const f of SECRET_FIELDS) addSecret(session[f]);
    if (typeof session.cookie === 'string') {
        for (const part of session.cookie.split(';')) {
            const eq = part.indexOf('=');
            if (eq < 0) continue;
            const value = part.slice(eq + 1).trim();
            addSecret(value);
            try { addSecret(decodeURIComponent(value)); } catch { /* not URI-encoded */ }
        }
    }
}

/** Mask credential-looking substrings. Returns non-strings unchanged. */
export function redactString(value) {
    if (typeof value !== 'string') return value;
    let out = value;
    for (const [re, repl] of PATTERNS) out = out.replace(re, repl);
    // longest first, so a value that contains another registered value is masked whole
    for (const s of [...SECRETS].sort((a, b) => b.length - a.length)) {
        if (out.includes(s)) out = out.split(s).join('…');
    }
    return out;
}
