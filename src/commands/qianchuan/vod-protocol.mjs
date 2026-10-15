// The protocol of the 千川 素材 uploader for VIDEO and AUDIO — ByteDance VOD "ApplyUploadInner → the store → CommitUploadInner" — as ONE module of constants and pure builders and readers
// (decision D4 of the media-upload build: every constant of the protocol sits here, with the place in the saved page code and in the specs it comes from).
//
// EVIDENCE GRADE: B, and an old copy at that. Everything below is read from SAVED PAGE CODE by two independent offline readers (media-spec-A and media-spec-B, 2026-10-13; the numbers after "@"
// are character offsets into the minified files, "A§" / "B§" the sections of the two specs): the uploader SDK `sdk_version:"2.1.5"` as it sits in the qc-pmc app (`qc/qc-pmc/static/js/async/
// 435.5802a3a8a0.js`, module 74182, called C435 below) and the 千川 tools app's pages (T96/T100/T101 …). The copy of the SDK that the tools and uni-creation Vue apps really load (chunk 7210 /
// 3146) was NOT saved, so a real run may differ — most likely by what the page's option `enableDuplicationStrategy: true` makes the unsaved build add to the apply or commit request, which the
// old copy does not know. RUN AGAINST THE PLATFORM ON 2026-10-14 (docs/VALIDATION.md section 61): the token, the apply, the data as ONE POST, the commit, set-public, the play info, the bind and the library reads
// were each sent and accepted in the shapes of this module, for a video (in full) and for an audio (up to the commit); the MULTIPART upload (init, three parts, finish) of a 20 MB portrait video on 2026-10-15 (section 62), accepted in the shapes of this module; NOT run: more than three parts, a new token after error 100026. A real
// run still compares the requests it sends (the command's masked `requests` block) with this module.
//
// THE FLOW (A§3.12): 1. GET the STS credentials (QC_PATHS.token, a 千川 API call); 2. ApplyUploadInner (GET on the VOD host, SigV4 signed) -> the store host, the storage URI, an opaque `Auth`,
// a session key; 3. the data to the store: ONE POST of the whole file up to 5 MiB, else init + parts + finish; 4. CommitUploadInner (POST on the VOD host, signed) -> the `Vid`; then the page's own
// steps on the 千川 API host (set-video-status-to-public, get-video-play-info, bind-*-to-owner). AUDIO is the same uploader with the same file type "video".
//
// This tool sends every request ONCE and never retries or falls back (the page retries parts twice, the apply once more and then on the fallback host, the commit-level task twice, and a token
// that VOD refuses with code 100026 is fetched anew): a failure stops the run and says what exists on the platform.

import { crc32Hex } from '../../crc32.mjs';
import { isAllowedUploadHost, mediaHeaderProblem, mediaRequestProblem } from '../../media-hosts.mjs';

export const MIB = 1048576;
/** A file of this size or less is uploaded in one request (A§3.3: the slice length for a file in [2 MiB, 200 MiB] is 5 MiB, and a file that fits in its slice is sent whole). */
export const MAX_DIRECT_BYTES = 5 * MIB;
/**
 * The largest body of any request: the last part of a 1000 MiB file (A§6.2: above 200 MiB the slice is 10 MiB and the last part swallows a remainder of up to 10 MiB). The page transport takes
 * no body above this.
 */
export const MAX_PART_BYTES = 20 * MIB;

const deepFreeze = (value) => {
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const v of Object.values(value)) deepFreeze(v);
    }
    return value;
};

/**
 * The VOD API calls. Production values of the page config (T96 @49784 / T101 @33750: `videoHost`, `videoFallbackHost`, `region`, `videoConfig.spaceName`, `videoConfig.processAction`) and of the SDK
 * (C435 @254937 `Action:"ApplyUploadInner",Version:"2020-11-19",SpaceName:`, @255123 `FileType:this.options.type,IsInner:1`, @254807 `NeedFallback=!0`, @308024 `Action:"CommitUploadInner"`).
 */
export const VOD = deepFreeze({
    host: 'https://vod.bytedanceapi.com',
    // named by the page for a retry after two failures; this tool never falls back, but the name is kept so that nothing "learns" the host by accident
    fallbackHost: 'https://open.bytedanceapi.com',
    region: 'cn',
    service: 'vod',
    spaceName: 'ecom_markting', // sic: the page's own spelling (production; the test environment has "ecom_marketing")
    version: '2020-11-19',
    applyAction: 'ApplyUploadInner',
    commitAction: 'CommitUploadInner',
    fileType: 'video', // also for audio: the page's audio component calls addFile({ type: "video" }) (T59 @42141, A§2.1)
    isInner: 1,
    needFallback: true,
    // the functions VOD runs at the commit: lower-case `name` / `input`, sent verbatim (A§3.8, C435 @308215)
    functions: [{ name: 'GetMeta' }, { name: 'Snapshot', input: { SkipBlackDetect: true } }],
});

/**
 * The store calls (C435 @217813 SDK defaults, @269748 request headers, @270572 success rule, @230203 the binary headers). `successCode` is the `code` the store answers in its JSON; the timeouts
 * are the SDK's `gatewayTimeout` (30 s: apply, commit, init) and `uploadTimeout` (30 min: a data request). The finish (merge) request sets NO timeout in the page (C435 @287077; spec B 6.1, while
 * A's table says 30 s): this tool gives it the data timeout, so that a slow merge that would have succeeded is not abandoned.
 */
export const STORE = deepFreeze({
    successCode: 2000,
    gatewayTimeoutMs: 30000,
    dataTimeoutMs: 1800000,
    headers: { auth: 'Authorization', crc: 'Content-CRC32', user: 'X-Storage-U', contentType: 'Content-Type', disposition: 'Content-Disposition' },
    contentType: 'application/octet-stream',
    // the browser really sends filename="undefined": the SDK never gives its XHR wrapper a file name (A§3.6)
    disposition: 'attachment; filename="undefined"',
});

/** The paths of the 千川 API host the upload flow calls (A§2.1, A§4, A§5.1; all via the tools app's request helper). */
export const QC_PATHS = deepFreeze({
    token: '/ad/api/creation/material/auth-key',
    setPublic: '/ad/api/creation/v1/material/set-video-status-to-public',
    playInfo: '/ad/api/creation/v1/material/get-video-play-info',
    coverInfo: '/ad/api/creation/v1/material/MGetPlayInfosV2',
    bindVideo: '/ad/api/creation/material/bind-video-to-owner',
    bindAudio: '/ad/api/creation/v1/library/bind-audio-to-owner',
    audioList: '/ad/api/creation/v1/library/get-my-audio-list',
});

/**
 * The audio library ("我的音频") and the bind into it (A§4.5, A§5.1; B§4A, B§5A): the list asks for 20 rows a page ([T17 @14830] `limit:20`), a file the user uploaded is `source` 45 (a rendered
 * text-to-speech audio is 147: out of scope) and the bind's `material_platform` is the constant 45 ([T17 @11570]). Nothing of this has met the real platform.
 */
export const AUDIO = deepFreeze({ pageSize: 20, sourceLocal: 45, materialPlatform: 45 });

const isSize = (n) => Number.isSafeInteger(n) && n >= 1;

/**
 * The slice length the SDK cuts a file by (getFileSliceLength, C435 @225614): a file over 200 MiB (0xc800000) in 10 MiB pieces, a file from 2 MiB up to 200 MiB in 5 MiB pieces, a smaller
 * file in one piece of its own size.
 */
export function sliceLength(size) {
    if (!isSize(size)) throw new TypeError('sliceLength: the size is a positive whole number of bytes');
    if (size > 0xc800000) return 0xa00000;
    return size >= 2097152 ? 5242880 : size;
}

/**
 * How a file of `size` bytes is uploaded: `direct` (one request, the whole file; every file up to 5 MiB) or in parts. The parts are the SDK's `sliceFile` (C435 @245940): pieces of the slice
 * length, and a piece swallows what would be left after it when that is at most max(5 MiB, slice) — so the last part can be nearly twice the slice (up to 20 MiB). `number` is the 1-based part
 * number the store is told.
 * @returns {{direct: boolean, sliceBytes: number, parts: Array<{number: number, start: number, end: number, bytes: number}>}}
 */
export function uploadPlan(size) {
    const slice = sliceLength(size);
    if (size <= slice) return { direct: true, sliceBytes: slice, parts: [{ number: 1, start: 0, end: size, bytes: size }] };
    const limit = Math.max(5242880, slice);
    const parts = [];
    let start = 0;
    let cut = 0;
    while (cut < size) {
        cut = Math.min(start + slice, size);
        if (size - cut <= limit) cut = size;
        parts.push({ number: parts.length + 1, start, end: cut, bytes: cut - start });
        start = cut;
    }
    return { direct: false, sliceBytes: slice, parts };
}

const CRC_HEX = /^[0-9a-f]{8}$/;

/** The body of the finish (merge) request: `1:<crc>,2:<crc>,…` in part order, 1-based, no spaces (C435 @285907). */
export function mergeText(crcs) {
    if (!Array.isArray(crcs) || crcs.length === 0 || !crcs.every((c) => typeof c === 'string' && CRC_HEX.test(c))) throw new TypeError('mergeText: a list of CRC-32 values, 8 lower-case hex digits each');
    return crcs.map((crc, i) => `${i + 1}:${crc}`).join(',');
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The upload target: what the apply answer names, kept apart from everything printable

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const oneLine = (v, max) => typeof v === 'string' && v.length >= 1 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);

/** The most UploadHeader entries a target takes (the page's node carries a handful). */
const MAX_UPLOAD_HEADERS = 32;
/** The headers this tool sets itself on every store request: an UploadHeader entry may not name them (the SDK would let it override them). */
const SET_BY_TOOL = new Set(['authorization', 'content-crc32', 'x-storage-u', 'content-type', 'content-disposition']);
const STORE_URI = /^[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/;
const UPLOAD_ID = /^[A-Za-z0-9._~:+=/-]{1,256}$/;

/** null when `storeUri` can be put in the path of a URL as it is (the SDK substitutes it verbatim, C435 @223279), else the reason: segments of unreserved characters only, no empty or dot segment. */
export function storeUriProblem(storeUri) {
    if (typeof storeUri !== 'string' || storeUri.length === 0 || storeUri.length > 512) return 'the store URI is text of 1 to 512 characters';
    if (!STORE_URI.test(storeUri) || storeUri.split('/').some((segment) => segment === '.' || segment === '..')) return 'the store URI has characters or segments this tool will not put in a URL';
    return null;
}

/** null when `id` can be put in a query as it is (the SDK substitutes it verbatim), else the reason. */
export function uploadIdProblem(id) {
    return typeof id === 'string' && UPLOAD_ID.test(id) ? null : 'the upload id is 1 to 256 characters of letters, digits and . _ ~ : + = / -';
}

/**
 * The problems with a list of [name, value] header pairs as UploadHeader entries: more than 32, a header named twice (by any spelling), a header this tool sets itself, one a media request may not
 * carry, a value that is not text. Names only, never a value.
 */
function uploadHeaderProblems(pairs) {
    const problems = [];
    if (pairs.length > MAX_UPLOAD_HEADERS) problems.push(`UploadHeader has more than ${MAX_UPLOAD_HEADERS} entries`);
    const seen = new Set();
    for (const pair of pairs) {
        const lower = String(pair[0]).toLowerCase();
        if (SET_BY_TOOL.has(lower)) { problems.push(`UploadHeader names header ${lower}, which this tool sets itself`); continue; }
        const bad = mediaHeaderProblem(pair);
        if (bad !== null) { problems.push(`UploadHeader: ${bad}`); continue; }
        if (seen.has(lower)) problems.push(`UploadHeader names header ${lower} more than once`);
        seen.add(lower);
    }
    return problems;
}

/**
 * The UploadHeader of the apply answer as the SDK resolves it (C435 @227293): a list of { Key, Value } becomes headers with LOWER-CASED names (an entry without both is dropped); an object is
 * kept as it is. Stricter than the SDK (see uploadHeaderProblems).
 * @returns {{ok: true, headers: Array<[string, string]>}|{ok: false, problems: string[]}}
 */
export function normalizeUploadHeaders(value) {
    if (value === undefined || value === null) return { ok: true, headers: [] };
    const problems = [];
    const pairs = [];
    if (Array.isArray(value)) {
        for (const entry of value) {
            if (!isObject(entry)) { problems.push(`UploadHeader has an entry that is ${kindOf(entry)}, not an object`); continue; }
            if (!entry.Key || !entry.Value) continue; // the SDK: e.Key && e.Value
            if (typeof entry.Key !== 'string' || typeof entry.Value !== 'string') { problems.push('UploadHeader has an entry whose Key or Value is not text'); continue; }
            pairs.push([entry.Key.toLowerCase(), entry.Value]);
        }
    } else if (isObject(value)) {
        for (const [name, v] of Object.entries(value)) {
            if (typeof v !== 'string') { problems.push(`UploadHeader ${name.slice(0, 40).toLowerCase()} is ${kindOf(v)}, not text`); continue; }
            pairs.push([name, v]);
        }
    } else {
        return { ok: false, problems: [`UploadHeader is ${kindOf(value)}, not a list or an object`] };
    }
    problems.push(...uploadHeaderProblems(pairs));
    return problems.length > 0 ? { ok: false, problems } : { ok: true, headers: pairs };
}

const PRIVATE = new WeakMap();
const INSPECT = Symbol.for('nodejs.util.inspect.custom');

/**
 * The store a file goes to, as the apply answer named it: the host (checked against the allow-list), the storage URI, the UploadHeader entries, and — kept out of sight, readable only to the
 * request builders of this module — the opaque `Auth` the store takes as its Authorization header and the `SessionKey` the commit names. `uploadId` is null until the init answer gives one
 * (the multipart upload id; the UploadID of the apply answer is not it). Immutable; withUploadId returns another.
 */
export class UploadTarget {
    constructor({ host, storeUri, auth, sessionKey, uploadId = null, uploadHeaders = [] }) {
        const problems = [];
        if (!isAllowedUploadHost(host)) problems.push('the upload host is not an allowed upload host');
        const uri = storeUriProblem(storeUri);
        if (uri !== null) problems.push(uri);
        if (!oneLine(auth, 4096)) problems.push('the store Auth is single-line text of at most 4096 characters');
        if (!oneLine(sessionKey, 4096)) problems.push('the session key is single-line text of at most 4096 characters');
        if (uploadId !== null && uploadIdProblem(uploadId) !== null) problems.push(uploadIdProblem(uploadId));
        const pairsOk = Array.isArray(uploadHeaders) && uploadHeaders.every((p) => Array.isArray(p) && p.length === 2);
        if (!pairsOk) problems.push('the UploadHeader entries are a list of [name, value]');
        else problems.push(...uploadHeaderProblems(uploadHeaders));
        const headers = pairsOk ? uploadHeaders.map(([name, value]) => Object.freeze([name, value])) : [];
        if (problems.length > 0) throw new TypeError(`UploadTarget: ${problems.join('; ')}`);
        this.host = host.toLowerCase();
        this.storeUri = storeUri;
        this.uploadId = uploadId;
        this.uploadHeaders = Object.freeze(headers);
        PRIVATE.set(this, { auth, sessionKey });
        Object.freeze(this);
    }

    /** The same target with the multipart upload id the init answer gave. */
    withUploadId(uploadId) {
        const { auth, sessionKey } = PRIVATE.get(this);
        return new UploadTarget({ host: this.host, storeUri: this.storeUri, auth, sessionKey, uploadId, uploadHeaders: this.uploadHeaders });
    }

    /** The secret values (the store's Auth and the session key, the values of the UploadHeader entries and the multipart upload id once there is one), for a Redactor and for nothing else. */
    secretValues() {
        const { auth, sessionKey } = PRIVATE.get(this);
        return [auth, sessionKey, ...this.uploadHeaders.map(([, value]) => value), ...(this.uploadId === null ? [] : [this.uploadId])];
    }

    toJSON() {
        return { host: this.host, storeUri: this.storeUri, uploadId: this.uploadId, uploadHeaderNames: this.uploadHeaders.map(([name]) => name) };
    }

    toString() {
        return '[upload target]';
    }

    [INSPECT]() {
        return '[upload target]';
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The requests

const secretsOf = (target) => {
    if (!(target instanceof UploadTarget)) throw new TypeError('the store requests are built from an UploadTarget');
    return PRIVATE.get(target);
};

const checkUser = (userId) => {
    if (typeof userId !== 'string' || userId.length < 1 || userId.length > 64) throw new TypeError('the advertiser id (X-Storage-U) is text of 1 to 64 characters');
    return encodeURIComponent(userId);
};

/** A built request is held to the same rules the transport holds it to: a builder never makes a request the transport would refuse. */
function checked(request, uploadHost = null) {
    const problem = mediaRequestProblem(request, { uploadHost });
    if (problem !== null) throw new TypeError(`the ${request.stage} request is not a media request: ${problem}`);
    return request;
}

const queryText = (pairs) => pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

/** The cache buster the SDK adds: Math.random().toString(36).substring(2) (C435 @253194). A draw of 0 would give nothing: it gives "0". */
const cacheBuster = (random) => random().toString(36).slice(2) || '0';

/**
 * ApplyUploadInner (C435 @254937-255123, @252335-253194): a GET on the VOD host, the query in the SDK's order, signed with the machine clock over x-amz-date and x-amz-security-token (the host is
 * not signed). `random` is for tests.
 */
export function applyRequest({ size, credentials, now, random = Math.random }) {
    if (!isSize(size)) throw new TypeError('applyRequest: the size is a positive whole number of bytes');
    const pairs = [
        ['Action', VOD.applyAction], ['Version', VOD.version], ['SpaceName', VOD.spaceName], ['FileType', VOD.fileType], ['IsInner', VOD.isInner], ['NeedFallback', VOD.needFallback],
        ['FileSize', size], ['s', cacheBuster(random)],
    ];
    const headers = credentials.sign({ method: 'GET', pathname: '/', query: pairs, now, region: VOD.region, service: VOD.service });
    return checked({ stage: 'apply', hostClass: 'vod-api', method: 'GET', url: `${VOD.host}/?${queryText(pairs)}`, headers, body: { kind: 'none' }, timeoutMs: STORE.gatewayTimeoutMs });
}

/**
 * CommitUploadInner (C435 @308024-308477): a POST of the JSON text { SessionKey, Functions } on the VOD host, signed over x-amz-content-sha256 (the hash of that very text), x-amz-date and
 * x-amz-security-token. The page sets no Content-Type for it.
 */
export function commitRequest({ target, credentials, now }) {
    const { sessionKey } = secretsOf(target);
    const pairs = [['Action', VOD.commitAction], ['Version', VOD.version], ['SpaceName', VOD.spaceName]];
    const text = JSON.stringify({ SessionKey: sessionKey, Functions: VOD.functions });
    const headers = credentials.sign({ method: 'POST', pathname: '/', query: pairs, body: text, now, region: VOD.region, service: VOD.service });
    return checked({ stage: 'commit', hostClass: 'vod-api', method: 'POST', url: `${VOD.host}/?${queryText(pairs)}`, headers, body: { kind: 'text', text }, timeoutMs: STORE.gatewayTimeoutMs });
}

const storeBase = (target) => `https://${target.host}/upload/v1/${target.storeUri}`;

/** The headers every store request starts with: the opaque Auth as Authorization, and (the data requests) the CRC-32 of the body, then the user header and the UploadHeader entries. */
function storeHeaders(target, userId, crc = null) {
    const { auth } = secretsOf(target);
    return [[STORE.headers.auth, auth], ...(crc === null ? [] : [[STORE.headers.crc, crc]]), [STORE.headers.user, checkUser(userId)], ...target.uploadHeaders.map(([n, v]) => [n, v])];
}

/**
 * The init request of a multipart upload (C435 @264275-265065): a POST with no data; the SDK's XHR wrapper then sends an EMPTY FormData (so the browser writes a multipart/form-data body with
 * only its closing boundary).
 */
export function initRequest({ target, userId }) {
    const headers = storeHeaders(target, userId);
    return checked({ stage: 'init', hostClass: 'store', method: 'POST', url: `${storeBase(target)}?uploadmode=part&phase=init`, headers, body: { kind: 'empty-form' }, timeoutMs: STORE.gatewayTimeoutMs }, target.host);
}

/**
 * A data request: the whole file of a direct upload (kind "direct", to the store URI itself) or one part of a multipart upload (kind "part", with the upload id and the part number in the
 * query). The body is the raw bytes; the SDK's XHR wrapper adds Content-Type application/octet-stream and a Content-Disposition with filename="undefined" (C435 @230203). The CRC-32 of THESE
 * bytes is computed here and returned as `crc`, for the merge text.
 */
export function dataRequest({ target, userId, bytes, kind, partNumber }) {
    if (kind !== 'direct' && kind !== 'part') throw new TypeError('dataRequest: kind is direct or part');
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new TypeError('dataRequest: the bytes are a Buffer or a Uint8Array with at least one byte');
    let url = storeBase(target);
    if (kind === 'part') {
        if (target.uploadId === null) throw new TypeError('dataRequest: a part needs the upload id of the init answer');
        if (!Number.isSafeInteger(partNumber) || partNumber < 1) throw new TypeError('dataRequest: the part number is a whole number from 1');
        url = `${url}?uploadid=${target.uploadId}&part_number=${partNumber}&phase=transfer`;
    }
    const crc = crc32Hex(bytes);
    const headers = [...storeHeaders(target, userId, crc), [STORE.headers.contentType, STORE.contentType], [STORE.headers.disposition, STORE.disposition]];
    const request = { stage: kind === 'direct' ? 'upload' : 'part', hostClass: 'store', method: 'POST', url, headers, body: { kind: 'bytes', bytes }, timeoutMs: STORE.dataTimeoutMs, crc };
    if (kind === 'part') request.partNumber = partNumber;
    return checked(request, target.host);
}

/**
 * The finish (merge) request of a multipart upload (C435 @285907-287077): a POST whose body is the text `1:<crc>,2:<crc>,…`. The page sets no timeout for it; this tool gives it the data
 * timeout (see STORE).
 */
export function finishRequest({ target, userId, crcs }) {
    if (target instanceof UploadTarget && target.uploadId === null) throw new TypeError('finishRequest: the merge needs the upload id of the init answer');
    const headers = storeHeaders(target, userId);
    const text = mergeText(crcs);
    return checked({
        stage: 'finish', hostClass: 'store', method: 'POST', url: `${storeBase(target)}?uploadmode=part&phase=finish&uploadid=${target.uploadId}`, headers, body: { kind: 'text', text }, timeoutMs: STORE.dataTimeoutMs,
    }, target.host);
}

/**
 * What a result may say about a media request that was built: its stage, method, host CLASS, path (the store URI as a placeholder), the Action of a VOD call, the query KEYS, the header NAMES, the
 * body kind and size, the timeout — and the VALUES of an allow-list of constants (QUERY_VALUE_KEYS, the Content-Type and Content-Disposition), so that a first real run can see a constant of the protocol
 * that differs. No other value: not a header's, not a query's, not the store URI, the upload id, the host, the credentials or the advertiser id. `writeLike`: a POST, and the
 * apply (a GET that opens an upload session on the platform).
 */
/** The query keys whose VALUES a record shows: the constants of the protocol, nothing that is a size, a draw, an id or a secret (review finding F7). */
const QUERY_VALUE_KEYS = Object.freeze(['Action', 'Version', 'SpaceName', 'FileType', 'IsInner', 'NeedFallback', 'uploadmode', 'phase', 'part_number']);
/** The headers whose VALUES a record shows. */
const HEADER_VALUE_NAMES = new Set(['content-type', 'content-disposition']);

export function describeMediaRequest(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get('Action');
    const queryValues = Object.fromEntries(QUERY_VALUE_KEYS.filter((k) => url.searchParams.has(k)).map((k) => [k, url.searchParams.get(k).slice(0, 120)]));
    const headerValues = Object.fromEntries(request.headers.filter(([name]) => HEADER_VALUE_NAMES.has(String(name).toLowerCase())).map(([name, value]) => [name, String(value).slice(0, 120)]));
    const body = request.body.kind === 'bytes' ? { kind: 'bytes', bytes: request.body.bytes.length }
        : request.body.kind === 'text' ? { kind: 'text', bytes: Buffer.byteLength(request.body.text, 'utf8') } : { kind: request.body.kind };
    return {
        stage: request.stage, method: request.method, host: request.hostClass, path: request.hostClass === 'store' ? '/upload/v1/<StoreUri>' : url.pathname,
        ...(action === null ? {} : { action }), queryKeys: [...url.searchParams.keys()], headerNames: request.headers.map(([name]) => name), body,
        writeLike: request.method === 'POST' || request.stage === 'apply', timeoutMs: request.timeoutMs, ...(request.partNumber === undefined ? {} : { partNumber: request.partNumber }),
        ...(Object.keys(queryValues).length === 0 ? {} : { queryValues }), ...(Object.keys(headerValues).length === 0 ? {} : { headerValues }),
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The answers

/**
 * The platform's words as the readers hand them on: WHOLE. They are cut for memory only, far above what a message can be (the answer itself is held to a megabyte); the cut for the eye is made by the
 * one who shows them, AFTER the scrub (Redactor.words) — a secret the platform quotes where a cut for the eye would fall is a prefix no exact match can find (review finding S-01).
 */
const MAX_RAW_WORDS = 262144;
const wordsOf = (v) => (typeof v === 'string' && v.trim() !== '' ? (v.length > MAX_RAW_WORDS ? `${v.slice(0, MAX_RAW_WORDS)}…` : v) : null);

/** The platform's refusal in a VOD answer (ResponseMetadata.Error): { codeN, code, message }, or null when the answer carries none. */
function vodError(json) {
    const meta = json.ResponseMetadata;
    if (!isObject(meta) || !meta.Error) return null;
    const e = isObject(meta.Error) ? meta.Error : {};
    return { codeN: e.CodeN ?? null, code: typeof e.Code === 'string' ? e.Code : null, message: wordsOf(e.Message) };
}

const shape = (problems) => ({ ok: false, kind: 'shape', problems });

/** Where `path` goes wrong in `value`: 'path is missing' / 'path is a string' …, or null when it is an object. */
const needObject = (value, path, problems) => {
    if (!isObject(value)) { problems.push(`${path} is ${kindOf(value)}${value === undefined ? '' : ', not an object'}`); return false; }
    return true;
};

/**
 * The apply answer as the SDK reads it (C435 @258768-260159): Result.InnerUploadAddress.UploadNodes[0] = { SessionKey, UploadHost, UploadHeader, StoreInfos: [{ StoreUri, Auth, UploadID }] }.
 * The other nodes are fallbacks the SDK switches to after a failure; this tool never does, and only counts them.
 * @returns {{ok: true, target: UploadTarget, nodeCount: number}|{ok: false, kind: 'refused', error: object}|{ok: false, kind: 'shape', problems: string[]}}
 */
export function readApplyAnswer(json) {
    if (!isObject(json)) return shape(['the answer is not an object']);
    const error = vodError(json);
    if (error !== null) return { ok: false, kind: 'refused', error };
    const problems = [];
    if (!needObject(json.Result, 'Result', problems)) return shape(problems);
    const address = json.Result.InnerUploadAddress;
    if (!needObject(address, 'Result.InnerUploadAddress', problems)) return shape(problems);
    const nodes = address.UploadNodes;
    if (!Array.isArray(nodes)) return shape([`Result.InnerUploadAddress.UploadNodes is ${kindOf(nodes)}${nodes === undefined ? '' : ', not a list'}`]);
    if (nodes.length === 0) return shape(['Result.InnerUploadAddress.UploadNodes is empty']);
    const at = 'Result.InnerUploadAddress.UploadNodes[0]';
    const first = nodes[0];
    if (!needObject(first, at, problems)) return shape(problems);
    const text = (value, path, max = 4096) => {
        if (!oneLine(value, max)) problems.push(`${path} is ${value === undefined ? 'missing' : `${kindOf(value)}${typeof value === 'string' ? ' (empty, too long or not single-line)' : ', not text'}`}`);
        return value;
    };
    const sessionKey = text(first.SessionKey, `${at}.SessionKey`);
    // a host name is case-insensitive: it is kept in lower case, as the URL parser writes it, so that the transport can compare the URL's host with it (review finding S-09)
    const host = typeof first.UploadHost === 'string' ? first.UploadHost.toLowerCase() : first.UploadHost;
    if (typeof host !== 'string' || host === '') problems.push(`${at}.UploadHost is ${host === undefined ? 'missing' : `${kindOf(host)}, not text`}`);
    else if (!isAllowedUploadHost(host)) problems.push(`UploadHost ${host.slice(0, 80).replace(/[^\x21-\x7e]/g, '?')} is not an allowed upload host (a plain DNS name under one of the allowed suffixes)`);
    const infos = first.StoreInfos;
    let storeUri;
    let auth;
    if (!Array.isArray(infos)) problems.push(`${at}.StoreInfos is ${kindOf(infos)}${infos === undefined ? '' : ', not a list'}`);
    else if (infos.length === 0) problems.push(`${at}.StoreInfos is empty`);
    else if (!needObject(infos[0], `${at}.StoreInfos[0]`, problems)) { /* said above */ } else {
        storeUri = infos[0].StoreUri;
        if (typeof storeUri !== 'string' || storeUri === '') problems.push(`${at}.StoreInfos[0].StoreUri is ${storeUri === undefined ? 'missing' : `${kindOf(storeUri)}, not text`}`);
        else if (storeUriProblem(storeUri) !== null) problems.push(`${at}.StoreInfos[0].StoreUri is not a path this tool will put in a URL`);
        auth = text(infos[0].Auth, `${at}.StoreInfos[0].Auth`);
    }
    const headers = normalizeUploadHeaders(first.UploadHeader);
    if (!headers.ok) problems.push(...headers.problems);
    if (problems.length > 0) return shape(problems);
    return { ok: true, target: new UploadTarget({ host, storeUri, auth, sessionKey, uploadId: null, uploadHeaders: headers.headers }), nodeCount: nodes.length };
}

/** The reading of a store answer's code: success, the store's refusal with its words, or a shape problem. */
function storeCode(json) {
    if (!isObject(json)) return { fail: shape(['the answer is not an object']) };
    if (typeof json.code !== 'number') return { fail: shape([`code is ${kindOf(json.code)}${json.code === undefined ? '' : ', not a number'}`]) };
    if (json.code !== STORE.successCode) return { fail: { ok: false, kind: 'refused', code: json.code, message: wordsOf(json.message) ?? wordsOf(json.msg) } };
    return { json };
}

/** The init answer: code 2000 and data.uploadid (C435 @265547). */
export function readInitAnswer(json) {
    const read = storeCode(json);
    if (read.fail) return read.fail;
    const id = isObject(read.json.data) ? read.json.data.uploadid : undefined;
    if (typeof id !== 'string' || id === '') return shape([`data.uploadid is ${id === undefined ? 'missing' : `${kindOf(id)}, not text`}`]);
    if (uploadIdProblem(id) !== null) return shape(['data.uploadid has characters this tool will not put in a URL']);
    return { ok: true, uploadId: id };
}

/** The answer to a data request (a direct upload or a part): the store's code 2000, nothing else is looked at (C435 @270572). */
export function readStoreAnswer(json) {
    const read = storeCode(json);
    return read.fail ?? { ok: true };
}

/** The finish answer: code 2000 AND data.key, which the SDK fails without (C435 @287409). */
export function readFinishAnswer(json) {
    const read = storeCode(json);
    if (read.fail) return read.fail;
    const key = isObject(read.json.data) ? read.json.data.key : undefined;
    if (typeof key !== 'string' || key === '') return shape([`data.key is ${key === undefined ? 'missing' : `${kindOf(key)}, not text`}`]);
    return { ok: true };
}

const VID = /^[A-Za-z0-9._~:-]{1,128}$/;
const measure = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v)) return Number(v);
    return null;
};

/**
 * The commit answer as the page reads it (C435 @310237, T100 @12642): Result.Results[0] = { Vid, VideoMeta: { Width, Height, Duration (seconds), Size (bytes), Bitrate (bit/s) }, IsDuplicate }.
 * `meta` is null when there is no VideoMeta; a measure that is not a number is null in it.
 */
export function readCommitAnswer(json) {
    if (!isObject(json)) return shape(['the answer is not an object']);
    const error = vodError(json);
    if (error !== null) return { ok: false, kind: 'refused', error };
    const problems = [];
    if (!needObject(json.Result, 'Result', problems)) return shape(problems);
    const results = json.Result.Results;
    if (!Array.isArray(results)) return shape([`Result.Results is ${kindOf(results)}${results === undefined ? '' : ', not a list'}`]);
    if (results.length === 0) return shape(['Result.Results is empty']);
    if (!needObject(results[0], 'Result.Results[0]', problems)) return shape(problems);
    const first = results[0];
    if (typeof first.Vid !== 'string' || !VID.test(first.Vid)) return shape([`Result.Results[0].Vid is ${first.Vid === undefined ? 'missing' : typeof first.Vid === 'string' ? 'text this tool will not use as an id' : `${kindOf(first.Vid)}, not text`}`]);
    const m = first.VideoMeta;
    const meta = isObject(m) ? { width: measure(m.Width), height: measure(m.Height), duration: measure(m.Duration), size: measure(m.Size), bitrate: measure(m.Bitrate) } : null;
    return { ok: true, vid: first.Vid, meta, isDuplicate: typeof first.IsDuplicate === 'boolean' ? first.IsDuplicate : null };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The shape of an answer, for the result's evidence

/** The key names the shape of a VOD or store answer may show: the protocol's own words (C435 and the specs). Any other key is shown as <key>. */
export const ANSWER_SHAPE_KEYS = new Set([
    'ResponseMetadata', 'RequestId', 'Action', 'Version', 'Service', 'Region', 'Error', 'CodeN', 'Code', 'Message', 'Result', 'InnerUploadAddress', 'UploadNodes', 'SessionKey', 'UploadHost',
    'UploadHeader', 'Cloud', 'StoreInfos', 'StoreUri', 'Auth', 'UploadID', 'Key', 'Value', 'SDKParam', 'AdvanceOption', 'EncryptionKey', 'Results', 'Vid', 'VideoMeta', 'Width', 'Height', 'Duration',
    'Size', 'Bitrate', 'IsDuplicate', 'PosterUri', 'Format', 'Codec', 'Fps', 'Md5', 'PluginResult',
    'code', 'data', 'message', 'msg', 'uploadid', 'key', 'status_code', 'status', 'partlist', 'num', 'crc32', 'size',
]);

/**
 * The STRUCTURE of an answer — protocol key names (ANSWER_SHAPE_KEYS), types, list lengths — never a value; any other key is <key>. Depth eight, five list entries, sixteen keys.
 */
export function answerShape(value, depth = 0) {
    if (value === null) return 'null';
    if (Array.isArray(value)) {
        if (value.length === 0) return 'list(0)';
        if (depth >= 8) return `list(${value.length})`;
        const kinds = [...new Set(value.slice(0, 5).map((x) => JSON.stringify(answerShape(x, depth + 1))))].map((k) => JSON.parse(k));
        return { list: value.length, of: kinds.length === 1 ? kinds[0] : kinds };
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        if (depth >= 8) return `object(${entries.length} keys)`;
        const out = Object.fromEntries(entries.slice(0, 16).map(([k, v]) => [ANSWER_SHAPE_KEYS.has(k) ? k : '<key>', answerShape(v, depth + 1)]));
        if (entries.length > 16) out['…'] = `${entries.length - 16} more keys`;
        return out;
    }
    if (typeof value === 'string') return `text(${value.length})`;
    if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'number';
    return typeof value;
}
