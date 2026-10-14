// AWS Signature Version 4, in Node — the signing the 千川 素材 uploader's VOD client does in the page for its two ByteDance VOD API calls (ApplyUploadInner and CommitUploadInner), done here instead
// (decision D2 of the media-upload build: the temporary credentials never go into the page; only finished headers do).
//
// WHAT THE PAGE'S CLIENT DOES (media-spec-A 3.5, saved page code C435 @14099-17930; the spec was read from the saved page code, nothing was run):
//   * algorithm AWS4-HMAC-SHA256; scope `<yyyymmdd>/<region>/<service>/aws4_request` with region `cn` and service `vod`;
//   * X-Amz-Date = the ISO-8601 UTC time without separators or milliseconds (`20261013T071530Z`);
//   * the canonical request is `METHOD \n pathname \n canonicalQuery \n canonicalHeaders+"\n" \n signedHeaders \n hex(sha256(body))`; the query is sorted by key, key and value encoded as RFC 3986
//     (`encodeURIComponent`, then `!'()*` as %XX); the headers are every header of the request except the ones the client never signs (authorization, content-type, content-length, user-agent,
//     presigned-expires, expect, x-amzn-trace-id), lower-cased, trimmed, runs of whitespace made one space, sorted — so `host` is not in it (it is not in the client's header map) and the signed
//     list of the Apply GET is `x-amz-date;x-amz-security-token`, of the Commit POST `x-amz-content-sha256;x-amz-date;x-amz-security-token`;
//   * the signing key is the HMAC chain "AWS4"+secret -> date -> region -> service -> "aws4_request".
//
// This module is the GENERIC part: it signs exactly the headers it is given (so it can be held to AWS's own published test cases, which sign `host` and `content-type`); which headers the VOD calls
// sign, and the VOD constants, are in commands/qianchuan/vod-protocol.mjs. Pure: no I/O, no clock (the instant is passed in). It returns the Authorization value, the signature and the signed-header
// list — never the signing key, the canonical request or any header value, so nothing a caller prints can carry the credentials.

import crypto from 'node:crypto';

export const ALGORITHM = 'AWS4-HMAC-SHA256';
const TERMINATOR = 'aws4_request';

const text = (what, v) => {
    if (typeof v !== 'string') throw new TypeError(`sigv4: ${what} is text`);
    return v;
};

/** The SHA-256 of text (taken as UTF-8) or of bytes, as lower-case hex. */
export function sha256Hex(data) {
    if (typeof data !== 'string' && !(data instanceof Uint8Array)) throw new TypeError('sha256Hex takes text or bytes');
    return crypto.createHash('sha256').update(data).digest('hex');
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();

/** The X-Amz-Date of an instant (a Date or a number of milliseconds): `YYYYMMDDTHHMMSSZ`, UTC, no milliseconds. */
export function amzDateOf(when) {
    if (!(when instanceof Date) && typeof when !== 'number') throw new TypeError('amzDateOf takes a Date or a number of milliseconds');
    const date = when instanceof Date ? when : new Date(when);
    if (Number.isNaN(date.getTime())) throw new TypeError('amzDateOf: not a valid instant');
    return date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[:-]/g, '');
}

/**
 * RFC 3986 percent-encoding as the page's signer does it (encodeURIComponent, then the characters it leaves alone — !'()* — as %XX in upper-case hex): everything but A-Z a-z 0-9 - _ . ~ is
 * encoded. The page's version turns a failure (a lone surrogate) into an empty string; this one refuses, so that nothing is signed that was not meant.
 */
export function encodeRfc3986(value) {
    return encodeURIComponent(text('the text to encode', value)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

const entriesOf = (params) => (Array.isArray(params) ? params : Object.entries(params ?? {}));

/**
 * The canonical query string: keys (and the values of a key that is given a list) sorted, every key and value encoded, numbers and booleans as their text, `null` and `undefined` left out.
 * @param {Array<[string, *]>|Object} params
 */
export function canonicalQueryString(params) {
    const pairs = [];
    for (const [key, value] of entriesOf(params)) {
        if (value === null || value === undefined) continue;
        const k = encodeRfc3986(text('a query key', key));
        if (k === '') continue;
        const values = Array.isArray(value) ? value : [value];
        for (const v of values.map((x) => encodeRfc3986(String(x))).sort()) pairs.push([k, v]);
    }
    // by key (code unit order: upper-case before lower-case), a key's values already in order
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The canonical header block and the signed-header list of exactly the headers given: lower-case names sorted, values trimmed with runs of whitespace made one space, one `name:value\n` per
 * header. A name given twice (by any spelling), a name or a value that cannot be a header, or no headers at all is refused.
 * @param {Array<[string, string]>|Object} headers
 * @returns {{block: string, signed: string}}
 */
export function canonicalHeaders(headers) {
    const byName = new Map();
    for (const [name, value] of entriesOf(headers)) {
        if (typeof name !== 'string' || !HEADER_NAME.test(name)) throw new TypeError('sigv4: a header name is a token (letters, digits and -_.~!#$%&\'*+^`|)');
        if (typeof value !== 'string' || /[\r\n]/.test(value)) throw new TypeError(`sigv4: the value of header ${name.toLowerCase()} is a single line of text`);
        const lower = name.toLowerCase();
        if (byName.has(lower)) throw new TypeError(`sigv4: header ${lower} is given twice`);
        byName.set(lower, value.trim().replace(/\s+/g, ' '));
    }
    if (byName.size === 0) throw new TypeError('sigv4: a signed request has at least one signed header');
    const names = [...byName.keys()].sort();
    return { block: names.map((n) => `${n}:${byName.get(n)}\n`).join(''), signed: names.join(';') };
}

const HEX64 = /^[0-9a-f]{64}$/;

/** The canonical request text: method, path, canonical query, the header block, the signed list and the body hash (64 lower-case hex digits), joined by newlines. */
export function canonicalRequest({ method, pathname = '/', query = [], headers, bodyHash = sha256Hex('') }) {
    if (typeof method !== 'string' || !/^[A-Za-z]+$/.test(method)) throw new TypeError('sigv4: the method is letters');
    if (typeof pathname !== 'string' || !pathname.startsWith('/')) throw new TypeError('sigv4: the path starts with /');
    if (typeof bodyHash !== 'string' || !HEX64.test(bodyHash)) throw new TypeError('sigv4: the body hash is 64 lower-case hex digits');
    const { block, signed } = canonicalHeaders(headers);
    return [method.toUpperCase(), pathname, canonicalQueryString(query), block, signed, bodyHash].join('\n');
}

const SCOPE_PART = /^[A-Za-z0-9._-]+$/;
const DATE_STAMP = /^\d{8}$/;
const AMZ_DATE = /^\d{8}T\d{6}Z$/;

function scopePart(what, v) {
    if (typeof v !== 'string' || !SCOPE_PART.test(v)) throw new TypeError(`sigv4: the ${what} is a plain token`);
    return v;
}

/** The signing key: the HMAC chain of the secret over the date, the region, the service and `aws4_request`. */
export function signingKey(secretAccessKey, dateStamp, region, service) {
    if (typeof secretAccessKey !== 'string' || secretAccessKey === '') throw new TypeError('sigv4: the secret access key is text that says something');
    if (typeof dateStamp !== 'string' || !DATE_STAMP.test(dateStamp)) throw new TypeError('sigv4: the date stamp is yyyymmdd');
    const dateKey = hmac(`AWS4${secretAccessKey}`, dateStamp);
    return hmac(hmac(hmac(dateKey, scopePart('region', region)), scopePart('service', service)), TERMINATOR);
}

/** The string to sign: the algorithm, the date, the scope and the SHA-256 of the canonical request, one to a line. */
export function stringToSign({ amzDate, region, service, canonicalRequestText }) {
    if (typeof amzDate !== 'string' || !AMZ_DATE.test(amzDate)) throw new TypeError('sigv4: the date is yyyymmddThhmmssZ');
    return [ALGORITHM, amzDate, `${amzDate.slice(0, 8)}/${scopePart('region', region)}/${scopePart('service', service)}/${TERMINATOR}`, sha256Hex(text('the canonical request', canonicalRequestText))].join('\n');
}

/**
 * Signs a request and returns the `Authorization` value, the signature and the signed-header list — and nothing else (no key, no canonical request, no header value).
 * `headers` is exactly the set that is signed, so the caller must also SEND every one of them with the value it signed (the page's client adds X-Amz-Date, x-amz-security-token and, with a body,
 * X-Amz-Content-Sha256 to the request before it computes the signature).
 * @param {object} p
 * @param {string} p.method
 * @param {string} [p.pathname]
 * @param {Array<[string, *]>|Object} [p.query]
 * @param {Array<[string, string]>|Object} p.headers
 * @param {string} [p.bodyHash]  hex SHA-256 of the body (of the empty text when there is none)
 * @param {string} p.accessKeyId
 * @param {string} p.secretAccessKey
 * @param {string} p.region
 * @param {string} p.service
 * @param {string} p.amzDate     yyyymmddThhmmssZ
 */
export function signV4({ method, pathname = '/', query = [], headers, bodyHash = sha256Hex(''), accessKeyId, secretAccessKey, region, service, amzDate }) {
    if (typeof accessKeyId !== 'string' || !/^[^\s/,]+$/.test(accessKeyId)) throw new TypeError('sigv4: the access key id is text without spaces, slashes or commas');
    if (typeof amzDate !== 'string' || !AMZ_DATE.test(amzDate)) throw new TypeError('sigv4: the date is yyyymmddThhmmssZ');
    const request = canonicalRequest({ method, pathname, query, headers, bodyHash });
    const { signed } = canonicalHeaders(headers);
    const toSign = stringToSign({ amzDate, region, service, canonicalRequestText: request });
    const signature = crypto.createHmac('sha256', signingKey(secretAccessKey, amzDate.slice(0, 8), region, service)).update(toSign, 'utf8').digest('hex');
    const scope = `${amzDate.slice(0, 8)}/${region}/${service}/${TERMINATOR}`;
    return { authorization: `${ALGORITHM} Credential=${accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`, signature, signedHeaders: signed };
}
