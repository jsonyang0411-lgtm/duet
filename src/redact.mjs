// What `capture` keeps of a request's credentials: names stay, values go. The interception layer sees the Cookie header (page-level capture
// never does) and full URLs, so anything that looks like a credential is replaced by its length before it is kept. A request BODY is
// recorded as Chrome hands it over (it is what capture exists to learn): the --out file is created 0600 and is never printed.
//
// The rule (the same words are in `dy capture --help`): a header or query-parameter NAME is split into words — at every character that is not a letter or
// a digit, and inside camelCase — and it is a credential name when
//   - a word CONTAINS token, csrf, xsrf, cookie, secret, signature, passport, password, passwd or sessionid (so csrftoken, mstoken, x-secsdk-csrf-token and jsessionid match; tokens does too),
//   - a word IS authorization, oauth, pwd, ticket, jwt, bearer or apikey (or the words joined again are: OAuth),
//   - two words in a row are api key, session id, auth key or auth code,
//   - or the whole name is a_bogus, verifyFp or fp.
// `auth` alone is NOT a credential word: author_id, needSingleVideoAuth and onlyNeedSystemAuthCancelTotal are business names and keep their values (so does the
// qc-auth header, a request signature). Not covered: any other name (sid, session, s_v_web_id, X-Sign …), a value nested in another URL, everything in the body.
// The password of a URL's user:password@ part is dropped as well. Parameters are separated by & and by ;; after a credential name the rest of that &-part is dropped.

const STEMS = Object.freeze(['token', 'csrf', 'xsrf', 'cookie', 'secret', 'signature', 'passport', 'password', 'passwd', 'sessionid']);
const WORDS = Object.freeze(['authorization', 'oauth', 'pwd', 'ticket', 'jwt', 'bearer', 'apikey']);
const PAIRS = Object.freeze([['api', 'key'], ['session', 'id'], ['auth', 'key'], ['auth', 'code']]);
const EXACT_NAMES = Object.freeze(['a_bogus', 'verifyfp', 'fp']);

const isUpper = (c) => c >= 'A' && c <= 'Z';
const isLowerOrDigit = (c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');

/**
 * The lower-case words of a name: split at anything that is not a letter or digit and inside camelCase (msToken → ms, token; OAuth → o, auth). Exported for tests.
 * One pass over the name. The first version was two regular expressions, `([a-z0-9])([A-Z])` and `([A-Z]+)([A-Z][a-z])`; the second backtracks from every start of a run of capitals
 * that is not followed by a lower-case letter, so a 100 kB name of capitals took 6 s (200 kB: 26 s) in the handler that answers paused requests. What they did to a run of capitals:
 * a space before it when a lower-case letter or digit comes before it, and — when it is at least two long and a lower-case letter follows it — a space before its last capital.
 */
export function wordsOf(name) {
    const text = String(name ?? '');
    const parts = [];
    let i = 0;
    while (i < text.length) {
        if (!isUpper(text[i])) { parts.push(text[i]); i += 1; continue; }
        let end = i + 1;
        while (end < text.length && isUpper(text[end])) end += 1;
        if (i > 0 && isLowerOrDigit(text[i - 1])) parts.push(' ');
        if (end - i >= 2 && end < text.length && text[end] >= 'a' && text[end] <= 'z') parts.push(text.slice(i, end - 1), ' ', text[end - 1]);
        else parts.push(text.slice(i, end));
        i = end;
    }
    return parts.join('').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function isCredentialName(name) {
    if (EXACT_NAMES.includes(String(name ?? '').toLowerCase())) return true;
    const words = wordsOf(name);
    // (the words joined again: OAuth splits into o + auth, and is oauth all the same)
    if (WORDS.includes(words.join('')) || words.some((w) => WORDS.includes(w) || STEMS.some((stem) => w.includes(stem)))) return true;
    return PAIRS.some(([a, b]) => words.some((w, i) => w === a && words[i + 1] === b));
}

/** The stand-in for a dropped value: only its length is kept. */
export const dropped = (value) => `<dropped, ${String(value).length} chars>`;

/**
 * A URL with the VALUES of credential-named query parameters dropped (names, the other parameters, path and fragment untouched), and the password of a user:password@ part.
 * Parameters are separated by & — and by ; (the old separator): a name is judged in each ;-part; once a credential name has been met in an &-part, what follows it in that
 * part (up to the next &) is dropped as well, because a value may itself contain a ; (a cookie string). Exported for tests.
 */
export function redactUrl(href) {
    const text = String(href ?? '').replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#@:]*):([^/?#@]*)@/i, (_m, scheme, user, pass) => `${scheme}${user}:${dropped(pass)}@`);
    const q = text.indexOf('?');
    if (q < 0) return text;
    const hash = text.indexOf('#', q);
    const query = text.slice(q + 1, hash < 0 ? text.length : hash);
    const kept = query.split('&').map((part) => {
        let dropping = false;
        return part.split(';').map((seg) => {
            const eq = seg.indexOf('=');
            if (eq < 0) return dropping ? dropped(seg) : seg;
            const raw = seg.slice(0, eq);
            const value = seg.slice(eq + 1);
            if (dropping) return `${raw}=${dropped(value)}`;
            let name = raw;
            try { name = decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { /* keep the raw name */ }
            if (!isCredentialName(name)) return seg;
            dropping = true;
            return `${raw}=${dropped(value)}`;
        }).join(';');
    }).join('&');
    return `${text.slice(0, q)}?${kept}${hash < 0 ? '' : text.slice(hash)}`;
}

/** Headers with the values of credential-named ones replaced by their length; a Referer keeps its address, minus credential query values. Exported for tests. */
export function withoutCredentials(headers) {
    const out = {};
    for (const [k, v] of Object.entries(headers ?? {})) {
        if (isCredentialName(k)) out[k] = dropped(v);
        else out[k] = k.toLowerCase() === 'referer' ? redactUrl(v) : v;
    }
    return out;
}
