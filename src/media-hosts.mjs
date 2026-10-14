// What a MEDIA request may be: the narrow second way the page transport sends (decision D5 of the media-upload build). The 千川 素材 uploader's data goes to hosts that are not the 千川 site — the
// two ByteDance VOD API hosts and the store host that the ApplyUploadInner answer names — in cookie-less requests with a raw-bytes body. The page transport's ordinary request() is held to the
// site's own origins and carries text and forms only; this module is what the second kind (PageTransport.requestMedia) is held to, BEFORE anything is handed to the page:
//   * https only, no user info, no port, no fragment in the URL;
//   * the origin is one of VOD_ORIGINS, or the one store host the caller NAMES and which passes isAllowedUploadHost (a plain DNS name that is a proper subdomain of one of UPLOAD_HOST_SUFFIXES);
//   * the method is GET or POST, a GET has no body; headers are tokens that are neither the browser's own nor the cookie nor the 千川 page's (X-CSRFToken, qc-*, App), values single lines;
//   * the body is none, an empty form, a bounded text, or bytes up to MEDIA_MAX_BODY_BYTES (the largest part of the largest file).
// The suffix list started as a FIRST GUESS (no real ApplyUploadInner answer was saved, media-spec-A 7.4.2); the first real runs (2026-10-14) were refused, one after the other, at the store host the
// apply named — a tos-… name under douyin.com, and in the next apply a tos-… name under bytedancevod.com (the platform names a different store host from one apply to the next) — and each suffix
// was added when it was seen: the list is the guess plus what the real answers showed, nothing else. It is deliberately short and
// ByteDance's: a host outside it stops a run right after the apply, with nothing sent to that host, and a real run that meets a new host decides what to add. Pure: no I/O.

export const VOD_ORIGINS = Object.freeze(['https://vod.bytedanceapi.com', 'https://open.bytedanceapi.com']);
export const UPLOAD_HOST_SUFFIXES = Object.freeze([
    'snssdk.com', 'bytedance.com', 'bytedanceapi.com', 'ibytedtos.com', 'volces.com', 'volcvod.com', 'volcengineapi.com', 'byteimg.com',
    // seen in real ApplyUploadInner answers (2026-10-14): the store host of two consecutive applies was a tos-… name under douyin.com, then one under bytedancevod.com
    'douyin.com', 'bytedancevod.com',
]);
/** The largest body: the last part of a 1000 MiB file (20 MiB, see vod-protocol.mjs MAX_PART_BYTES). */
export const MEDIA_MAX_BODY_BYTES = 20 * 1024 * 1024;
/** The largest text body (the commit's JSON, the merge's `1:<crc>,…`): a 99-part merge text is about 900 bytes. */
export const MEDIA_MAX_TEXT_BYTES = 65536;
const MAX_HEADERS = 64;
const MAX_HEADER_NAME = 64;
const MAX_HEADER_VALUE = 8192;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const DNS_NAME = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);
const IPV4 = /^\d+(?:\.\d+){3}$/;

/**
 * Whether `host` is a plain DNS name that is a proper subdomain of one of UPLOAD_HOST_SUFFIXES. A host name is case-insensitive: it is lower-cased first (as the URL parser writes it), so a name in
 * capitals is judged as what it is (review finding S-09); no port, no trailing dot, no user info, no address, no punycode.
 */
export function isAllowedUploadHost(name) {
    if (typeof name !== 'string' || name.length === 0 || name.length > 253) return false;
    const host = name.toLowerCase();
    if (!DNS_NAME.test(host) || IPV4.test(host)) return false;
    // punycode labels are look-alike names: none is accepted
    if (host.split('.').some((label) => label.startsWith('xn--'))) return false;
    return UPLOAD_HOST_SUFFIXES.some((suffix) => host.endsWith(`.${suffix}`));
}

/** null when `url` is one a media request may go to, else the reason. `uploadHost` is the store host the apply answer named (or null). */
export function mediaUrlProblem(url, { uploadHost = null } = {}) {
    if (typeof url !== 'string' || url === '') return 'the URL is not text';
    let u;
    try {
        u = new URL(url);
    } catch {
        return 'the URL is not an absolute URL';
    }
    if (u.protocol !== 'https:') return `only https is used for media requests (this one is ${u.protocol.slice(0, 12)})`;
    if (u.username !== '' || u.password !== '') return 'the URL carries credentials (user info)';
    if (u.port !== '') return 'the URL names a port';
    if (u.hash !== '') return 'the URL has a fragment';
    if (VOD_ORIGINS.includes(u.origin)) return null;
    if (uploadHost !== null) {
        if (!isAllowedUploadHost(uploadHost)) return 'the upload host is not allowed: it is not a plain DNS name that is a proper subdomain of one of the allowed suffixes';
        // the URL's host is compared with the host the apply answer NAMED (in lower case, as the URL parser writes a host), not with any host under a suffix
        if (u.hostname === uploadHost.toLowerCase()) return null;
    }
    return `origin ${u.origin.slice(0, 80)} is not one a media request may go to`;
}

/** Headers a media request never carries: the browser's own (it would silently drop or rewrite them), the cookie, and the 千川 page's own request headers. */
const DENIED = new Set([
    'cookie', 'cookie2', 'host', 'origin', 'referer', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'expect', 'via', 'date', 'keep-alive', 'te', 'trailer', 'dnt', 'user-agent',
    'accept-encoding', 'accept-charset', 'set-cookie', 'x-csrftoken', 'app',
]);
const DENIED_PREFIXES = ['sec-', 'proxy-', 'access-control-', 'qc-'];
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** null when `pair` ([name, value]) is a header a media request may carry, else the reason. */
export function mediaHeaderProblem(pair) {
    if (!Array.isArray(pair) || pair.length !== 2) return 'a header is a [name, value] pair';
    const [name, value] = pair;
    if (typeof name !== 'string' || name.length === 0 || name.length > MAX_HEADER_NAME || !TOKEN.test(name)) return 'a header name is a token of at most 64 characters';
    const lower = name.toLowerCase();
    if (DENIED.has(lower) || DENIED_PREFIXES.some((p) => lower.startsWith(p))) return `header ${lower} is not one a media request may carry`;
    if (typeof value !== 'string' || value.length > MAX_HEADER_VALUE || /[\u0000-\u001f\u007f]/.test(value)) return `the value of header ${lower} is a single line of text of at most ${MAX_HEADER_VALUE} characters`;
    return null;
}

/** null when `body` is a body a media request may carry, else the reason. Kinds: none, empty-form, text, bytes. */
export function mediaBodyProblem(body) {
    if (body === null || typeof body !== 'object') return 'the body is an object { kind: … }';
    switch (body.kind) {
        case 'none':
        case 'empty-form':
            return null;
        case 'text':
            if (typeof body.text !== 'string' || body.text === '') return 'a text body is text that says something';
            if (Buffer.byteLength(body.text, 'utf8') > MEDIA_MAX_TEXT_BYTES) return `a text body is at most ${MEDIA_MAX_TEXT_BYTES} bytes`;
            return null;
        case 'bytes':
            if (!(body.bytes instanceof Uint8Array) || body.bytes.length === 0) return 'a bytes body is a Buffer or a Uint8Array with at least one byte';
            if (body.bytes.length > MEDIA_MAX_BODY_BYTES) return `a bytes body is at most ${MEDIA_MAX_BODY_BYTES} bytes (this one is ${body.bytes.length}); the limit is the largest upload part`;
            return null;
        default:
            return `the body kind ${JSON.stringify(String(body.kind).slice(0, 20))} is not one a media request has (none, empty-form, text, bytes)`;
    }
}

/**
 * null when the whole request — { method, url, headers: [[name, value]…], body } — is one a media request may be, else the first reason.
 * @param {object} request
 * @param {{uploadHost?: string|null}} [options]
 */
export function mediaRequestProblem(request, { uploadHost = null } = {}) {
    if (request === null || typeof request !== 'object' || Array.isArray(request)) return 'the request is an object';
    if (request.method !== 'GET' && request.method !== 'POST') return 'the method is GET or POST';
    const url = mediaUrlProblem(request.url, { uploadHost });
    if (url !== null) return url;
    if (!Array.isArray(request.headers) || request.headers.length > MAX_HEADERS) return `headers is a list of at most ${MAX_HEADERS} [name, value] pairs`;
    const seen = new Set();
    for (const pair of request.headers) {
        const problem = mediaHeaderProblem(pair);
        if (problem !== null) return problem;
        const lower = pair[0].toLowerCase();
        if (seen.has(lower)) return `header ${lower} is given more than once`;
        seen.add(lower);
    }
    const body = mediaBodyProblem(request.body);
    if (body !== null) return body;
    if (request.method === 'GET' && request.body.kind !== 'none') return 'a GET request has no body';
    return null;
}
