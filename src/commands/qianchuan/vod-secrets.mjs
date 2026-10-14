// The temporary credentials of the 千川 素材 uploader, and the removal of every secret from words that are about to be shown (decision D2 of the media-upload build).
//
// WHAT THEY ARE (media-spec-A 2.3, saved page code C435 @248747 / @253371): the answer of GET /ad/api/creation/material/auth-key is { status_code, data: { result: { AccessKeyId (or
// AccessKeyID), SecretAccessKey, SessionToken, CurrentTime } } } — STS credentials the page's VOD client signs ApplyUploadInner and CommitUploadInner with. All three are secrets. They live in
// memory for the length of ONE command and are never printed, logged, stored, returned in a result or put in an error message.
//
// HOW THAT IS KEPT:
//   * a `Credentials` holds them in private fields: JSON, util.inspect, string conversion, spread, Object.keys and structuredClone all show a placeholder or nothing. It signs (`sign`) and hands
//     back only finished headers: the session token is among them — it is a header of the request, as the protocol has it — the secret access key never is.
//   * a `Redactor` takes the secret values (the three above, and the opaque strings the platform hands out for one upload: the storage `Auth`, the `SessionKey`) and removes them from any text the
//     platform said (an error message may well quote the key id it refused) before that text goes into a result or a message.
// The spec was read from saved page code; nothing here has met the real platform.

import { amzDateOf, sha256Hex, signV4 } from '../../sigv4.mjs';

const INSPECT = Symbol.for('nodejs.util.inspect.custom');
const MAX_SECRET_CHARS = 4096;
/** A secret shorter than this is not added to a Redactor: it would eat ordinary words. */
const MIN_REDACTED_CHARS = 8;
const PLACEHOLDER = '<credential>';
/** How much of the platform's words a result shows (Redactor.words). */
const DEFAULT_WORDS = 300;

const singleLine = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_SECRET_CHARS && !/[\u0000-\u001f\u007f]/.test(v);

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

export class Credentials {
    #accessKeyId;

    #secretAccessKey;

    #sessionToken;

    constructor({ accessKeyId, secretAccessKey, sessionToken }) {
        if (![accessKeyId, secretAccessKey, sessionToken].every(singleLine)) throw new TypeError('Credentials: the key id, the secret key and the session token are single-line text');
        this.#accessKeyId = accessKeyId;
        this.#secretAccessKey = secretAccessKey;
        this.#sessionToken = sessionToken;
    }

    /**
     * The credentials in `data.result` of the auth-key answer, or the problems with it — which name fields and kinds, never a value.
     * @returns {{ok: true, credentials: Credentials}|{ok: false, problems: string[]}}
     */
    static fromTokenResult(result) {
        if (result === null || typeof result !== 'object' || Array.isArray(result)) return { ok: false, problems: [`data.result is ${kindOf(result)}, not an object`] };
        const keyId = result.AccessKeyId ?? result.AccessKeyID;
        const problems = [];
        if (!singleLine(keyId)) problems.push('AccessKeyId (or AccessKeyID) is missing or is not single-line text');
        if (!singleLine(result.SecretAccessKey)) problems.push('SecretAccessKey is missing or is not single-line text');
        if (!singleLine(result.SessionToken)) problems.push('SessionToken is missing or is not single-line text');
        if (problems.length > 0) return { ok: false, problems };
        return { ok: true, credentials: new Credentials({ accessKeyId: keyId, secretAccessKey: result.SecretAccessKey, sessionToken: result.SessionToken }) };
    }

    /**
     * The headers of a signed VOD request, as the page's client adds them: X-Amz-Date, x-amz-security-token, X-Amz-Content-Sha256 (only when there is a body) and Authorization last.
     * `body` is the very text that will be sent. `now` is the instant (a Date or milliseconds): the machine clock, as in the page.
     * @returns {Array<[string, string]>}
     */
    sign({ method, pathname = '/', query = [], body, now, region, service }) {
        const amzDate = amzDateOf(now);
        const hasBody = body !== undefined && body !== null;
        const bodyHash = sha256Hex(hasBody ? body : '');
        const signed = [['X-Amz-Date', amzDate], ['x-amz-security-token', this.#sessionToken], ...(hasBody ? [['X-Amz-Content-Sha256', bodyHash]] : [])];
        const { authorization } = signV4({
            method, pathname, query, headers: signed, bodyHash, accessKeyId: this.#accessKeyId, secretAccessKey: this.#secretAccessKey, region, service, amzDate,
        });
        return [...signed, ['Authorization', authorization]];
    }

    /** The secret values, for a Redactor and for nothing else. */
    secretValues() {
        return [this.#accessKeyId, this.#secretAccessKey, this.#sessionToken];
    }

    toJSON() {
        return '[credentials]';
    }

    toString() {
        return '[credentials]';
    }

    [INSPECT]() {
        return '[credentials]';
    }
}

/**
 * Every spelling a platform might quote a secret in, besides the secret itself (review finding S-02): URL-encoded (also with the slashes left as they are, the way some servers write it), base64 of its
 * UTF-8 bytes (padded or not, and the URL-safe alphabet), and JSON-escaped (also with the slashes escaped and every non-ASCII character as \uXXXX). The case does not matter: the Redactor matches
 * without regard to it. Only spellings of at least MIN_REDACTED_CHARS characters are kept.
 */
function spellingsOf(secret) {
    const out = new Set([secret]);
    const keep = (form) => { if (typeof form === 'string' && form.length >= MIN_REDACTED_CHARS) out.add(form); };
    try {
        const uri = encodeURIComponent(secret);
        keep(uri);
        keep(uri.replace(/%2F/gi, '/'));
    } catch { /* a lone surrogate cannot be URL-encoded; the other spellings still stand */ }
    const b64 = Buffer.from(secret, 'utf8').toString('base64');
    const b64url = b64.replace(/\+/g, '-').replace(/\//g, '_');
    for (const form of [b64, b64url]) { keep(form); keep(form.replace(/=+$/, '')); }
    const json = JSON.stringify(secret).slice(1, -1);
    keep(json);
    keep(json.replace(/\//g, '\\/'));
    keep(json.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
    return out;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** A run of 24 or more characters of the base64 and hex alphabets that has a digit, a plus or an equals sign in it is taken for a secret in a spelling nobody listed; a long word of letters (an error code) is not. */
const LONG_RUN = /[A-Za-z0-9+/=_-]{24,}/g;
export const maskLongRuns = (text) => text.replace(LONG_RUN, (run) => (/[0-9+=]/.test(run) ? '<token>' : run));

/** Removes secret values from text. Holds them privately; shows nothing of them however it is printed. */
export class Redactor {
    #secrets = new Set();

    #forms = new Set();

    #pattern = null;

    /** Adds secret values (text of at least 8 characters; anything else is ignored), each with the other spellings a platform might quote it in. */
    add(...values) {
        for (const v of values) {
            if (typeof v !== 'string' || v.length < MIN_REDACTED_CHARS) continue;
            this.#secrets.add(v);
            for (const form of spellingsOf(v)) this.#forms.add(form);
        }
        this.#pattern = null;
        return this;
    }

    /**
     * Learns what a signed request carries that is secret: its Authorization header whole, and the 64-hex signature in it (a SigV4 header). The signature is bound to one request and a short
     * clock window, but a platform that quotes it is quoting a credential all the same.
     */
    learnHeaders(headers) {
        for (const [name, value] of Array.isArray(headers) ? headers : []) {
            if (String(name).toLowerCase() !== 'authorization' || typeof value !== 'string') continue;
            this.add(value);
            const signature = /Signature=([0-9a-fA-F]{64})/.exec(value);
            if (signature) this.add(signature[1]);
        }
        return this;
    }

    get size() {
        return this.#secrets.size;
    }

    /** `text` with every secret, in every spelling it knows and in any case, replaced by `<credential>` — the longest first, so that nothing of a longer secret is left behind. */
    scrub(text) {
        const out = text === undefined || text === null ? '' : String(text);
        if (this.#forms.size === 0) return out;
        this.#pattern ??= new RegExp([...this.#forms].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'), 'gi');
        return out.replace(this.#pattern, PLACEHOLDER);
    }

    /**
     * The platform's words as they may be shown: SCRUBBED WHOLE first (every secret in them replaced, in every spelling it knows, wherever it sits, however long the text), a long run of base64 or
     * hex characters masked (a secret in a spelling nobody listed), then folded onto one line, a run of six digits or more masked (it could be an account), and only then cut to `max` characters. Scrub first, cut after: a secret that sits where the cut would fall must be found whole, not as the prefix
     * that is left of it once the text is cut.
     */
    words(text, max = DEFAULT_WORDS) {
        const flat = maskLongRuns(this.scrub(text)).replace(/\s+/g, ' ').trim().replace(/\d{6,}/g, '<digits>');
        return flat.length > max ? `${flat.slice(0, max)}…` : flat;
    }

    /** A copy of `value` in which every string, and every key, is scrubbed (plain objects and lists; any other value is passed on as it is). */
    scrubDeep(value, depth = 0) {
        if (typeof value === 'string') return this.scrub(value);
        if (value === null || typeof value !== 'object' || depth > 32) return value;
        if (Array.isArray(value)) return value.map((x) => this.scrubDeep(x, depth + 1));
        if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return value;
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [this.scrub(k), this.scrubDeep(v, depth + 1)]));
    }

    toJSON() {
        return '[redactor]';
    }

    toString() {
        return '[redactor]';
    }

    [INSPECT]() {
        return '[redactor]';
    }
}
