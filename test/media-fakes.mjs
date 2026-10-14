// A FAKE VOD API and store for the tests of the 千川 素材 upload (not a test file: no ".test." in the name). It plays the platform's side of the protocol as the saved page code of the uploader
// describes it (media-spec-A 3.5-3.8) and answers only in the shapes that code reads — made up, never seen. It CHECKS what it is sent the way a real platform could be expected to, and
// records every disagreement in `violations` (a test asserts the list is empty): the SigV4 signature of the apply and the commit (recomputed here with the secret, from the request as it
// was written), the store's Authorization, the CRC-32 header against the bytes, the user header, the part numbers, the merge text against the parts, the size announced at the apply against
// the size stored, the session key at the commit. It reassembles the file from the parts, so a wrong cut shows as different bytes.
//
// `faults` injects the ways a request can end: refuse (the platform's business refusal), http500, lost (the effect is applied, the answer never comes), empty (200, empty body), garbage (200, not
// JSON), shape (200, JSON in no known shape), timeout, notsent (the transport proves it never left), wall (HTTP 429), redirect (the answer comes from another URL), refuse-echo (a refusal that
// quotes every secret it was sent), refuse-text (a refusal with exactly the words `text`, in the field `field`, `message` by default), refuse-echo-auth (a refusal that quotes the Authorization header it was sent). A fault is
// { stage, mode, part? } — `stage` one of apply, init, upload (the direct request), part, finish, commit; `part` the 1-based number a part fault applies to (default: any part).
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const FAKE = Object.freeze({
    AK: 'AKFAKEACCESSKEYID0001',
    SK: 'FAKE-SECRET-ACCESS-KEY-FOR-TESTS-ONLY',
    TOKEN: 'FAKE-SESSION-TOKEN-FOR-TESTS-ONLY',
    AUTH: 'FAKE-STORE-AUTH-STRING-0001',
    SESSION_KEY: 'FAKE-SESSION-KEY-0001',
    UPLOAD_ID: 'FAKE-UPLOAD-ID-0001',
    USER: '1234567890123456',
    HOST: 'tos-hl-x.snssdk.com',
    STORE_URI: 'tos-cn-v-0000/9a8b7c6d5e4f0001',
    VID: 'v0d00fg10000FAKEVID0001',
});

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text, 'utf8').digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const crcHex = (bytes) => (zlib.crc32(bytes) >>> 0).toString(16).padStart(8, '0');

/** Recomputes the SigV4 signature of a VOD request from what it says; returns the reasons it does not verify (empty when it does). */
function signatureProblems(req, { sk, token, now, skewMs }) {
    const url = new URL(req.url);
    const pairs = [...url.searchParams.entries()].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
    const query = pairs.map(([k, v]) => `${k}=${v}`).join('&');
    const header = Object.fromEntries(req.headers.map(([k, v]) => [k.toLowerCase(), v]));
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(header.authorization ?? '');
    if (!m) return ['the Authorization header is not a SigV4 one'];
    const [, , date8, region, service, signed, signature] = m;
    const problems = [];
    if (region !== 'cn' || service !== 'vod') problems.push(`the scope is ${region}/${service}, not cn/vod`);
    if (header['x-amz-security-token'] !== token) problems.push('x-amz-security-token is not the token that was issued');
    const amzDate = header['x-amz-date'] ?? '';
    const parsed = Date.parse(`${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`);
    if (!Number.isFinite(parsed) || Math.abs(parsed - now) > skewMs) problems.push('the signing time is not the time now');
    if (amzDate.slice(0, 8) !== date8) problems.push('the date in the scope is not the date of x-amz-date');
    const names = signed.split(';');
    const bodyText = req.body.kind === 'text' ? req.body.text : '';
    if (req.body.kind === 'text' && header['x-amz-content-sha256'] !== sha(bodyText)) problems.push('x-amz-content-sha256 is not the hash of the body');
    const block = names.map((n) => `${n}:${(header[n] ?? '').trim().replace(/\s+/g, ' ')}\n`).join('');
    const canonical = [req.method, url.pathname, query, block, signed, sha(bodyText)].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', amzDate, `${date8}/${region}/${service}/aws4_request`, sha(canonical)].join('\n');
    const key = hmac(hmac(hmac(hmac(`AWS4${sk}`, date8), region), service), 'aws4_request');
    if (hmac(key, toSign).toString('hex') !== signature) problems.push('the signature does not verify');
    const expectedSigned = req.method === 'POST' ? 'x-amz-content-sha256;x-amz-date;x-amz-security-token' : 'x-amz-date;x-amz-security-token';
    if (signed !== expectedSigned) problems.push(`the signed headers are ${signed}`);
    return problems;
}

/**
 * @param {object} [o]
 * @param {Array<{stage: string, mode: string, part?: number}>} [o.faults]
 * @param {{sk: string, token: string}|null} [o.commitCredentials]  the credentials the COMMIT must be signed with, when they are not those of the apply
 * @param {object|null} [o.meta]  what the commit's GetMeta "measured" (VOD's keys); null: the commit answer carries no VideoMeta at all; a meta without a Size key gets the stored length, one with `Size: undefined` has none
 * @param {string|null} [o.vid]
 * @param {number} [o.nodes]       how many upload nodes the apply answer lists
 * @param {*} [o.uploadHeader]     the UploadHeader of the apply answer (list or object)
 * @param {string} [o.host]
 * @param {function} [o.now]       the fake's own clock (ms)
 */
export function fakeVodStore({
    faults = [], meta = { Width: 1920, Height: 1080, Duration: 12.5, Size: 4000000, Bitrate: 2560000 }, vid = FAKE.VID, nodes = 1, uploadHeader = [], host = FAKE.HOST, now = () => Date.now(),
    credentials = { sk: FAKE.SK, token: FAKE.TOKEN }, commitCredentials = null, auth = FAKE.AUTH, sessionKey = FAKE.SESSION_KEY, uploadId = FAKE.UPLOAD_ID, user = FAKE.USER, storeUri = FAKE.STORE_URI, isDuplicate = false,
} = {}) {
    const state = {
        requests: [], violations: [], announcedSize: null, parts: new Map(), directBytes: null, assembled: null, merged: false, committed: false, applied: 0, commitBodies: [], uploadIds: 0,
    };
    const violate = (text) => state.violations.push(text);
    const faultFor = (stage, part) => faults.find((f) => f.stage === stage && (f.part === undefined || f.part === part));

    const json = (body, status = 200) => ({ sent: true, status, contentType: 'application/json', text: JSON.stringify(body), headerNames: ['content-type'] });
    const refuse = (stage) => (stage === 'apply' || stage === 'commit'
        ? json({ ResponseMetadata: { RequestId: 'r', Error: { CodeN: 100026, Code: 'InvalidParameter', Message: `refused at ${stage}` } } }, 400)
        : json({ code: 4024, message: `refused at ${stage}` }, 400));

    /** The answer a fault replaces the real one with (null: the real one is given). `applied` says the effect has been applied already. */
    function faulty(fault, request) {
        switch (fault.mode) {
            case 'refuse': return refuse(request.stage);
            case 'refuse-echo': {
                // a refusal that quotes everything it was sent: the key id, the secret, the token, the store's Auth, the session key, the advertiser id
                // (only what the client holds at that stage: it has not been given the store's Auth or the session key before the apply answer)
                const held = request.stage === 'apply' ? [FAKE.AK, FAKE.SK, FAKE.TOKEN] : [FAKE.AK, FAKE.SK, FAKE.TOKEN, auth, sessionKey];
                const echo = `refused; I was sent ${held.join(' / ')} for advertiser ${user} (request 7777777777)`;
                return request.stage === 'apply' || request.stage === 'commit'
                    ? json({ ResponseMetadata: { RequestId: 'r', Error: { CodeN: 100026, Code: 'InvalidParameter', Message: echo } } }, 400)
                    : json({ code: 4024, message: echo }, 400);
            }
            case 'refuse-text': {
                // a refusal whose words are exactly `fault.text` (in the field `fault.field`, `message` by default: the store may call it `msg`)
                const field = fault.field ?? 'message';
                return request.stage === 'apply' || request.stage === 'commit'
                    ? json({ ResponseMetadata: { RequestId: 'r', Error: { CodeN: 100026, Code: 'InvalidParameter', Message: fault.text } } }, 400)
                    : json({ code: 4024, [field]: fault.text }, 400);
            }
            case 'refuse-echo-auth': {
                // a SignatureDoesNotMatch-style refusal that quotes the Authorization header of the request it refuses
                const header = Object.fromEntries(request.headers.map(([k, v]) => [k.toLowerCase(), v])).authorization;
                const text = `SignatureDoesNotMatch: the request signature we calculated does not match the signature you provided. Authorization: ${header}`;
                return request.stage === 'apply' || request.stage === 'commit'
                    ? json({ ResponseMetadata: { RequestId: 'r', Error: { CodeN: 100028, Code: 'SignatureDoesNotMatch', Message: text } } }, 403)
                    : json({ code: 4024, message: text }, 403);
            }
            case 'http500': return json({ code: 5000, message: 'internal' }, 500);
            case 'lost': return { sent: true, networkError: true };
            case 'timeout': return { sent: true, timedOut: true };
            case 'empty': return { sent: true, status: 200, contentType: 'application/json', text: '', headerNames: [] };
            case 'garbage': return { sent: true, status: 200, contentType: 'text/html', text: '<html>not json</html>', headerNames: [] };
            case 'shape': return json({ unexpected: true });
            case 'wall': return { sent: true, status: 429, contentType: 'application/json', text: '{}', headerNames: [] };
            case 'redirect': return { sent: true, status: 200, contentType: 'application/json', text: '{"code":2000}', responseURL: 'https://example.invalid/elsewhere', headerNames: [] };
            default: throw new Error(`unknown fault mode ${fault.mode}`);
        }
    }

    function storeChecks(request, header, url) {
        if (header.authorization !== auth) violate(`${request.stage}: the Authorization header is not the Auth of the apply answer`);
        if (header['x-storage-u'] !== encodeURIComponent(user)) violate(`${request.stage}: X-Storage-U is not the advertiser id`);
        if (url.hostname !== host.toLowerCase()) violate(`${request.stage}: sent to ${url.hostname}, not the upload host`);
        if (!url.pathname.startsWith(`/upload/v1/${storeUri}`)) violate(`${request.stage}: the path is not /upload/v1/<StoreUri>`);
    }

    function handleStore(request, header, url) {
        storeChecks(request, header, url);
        const stage = request.stage;
        const fault = faultFor(stage, request.partNumber);
        let reply = null;
        if (stage === 'init') {
            if (url.searchParams.get('uploadmode') !== 'part' || url.searchParams.get('phase') !== 'init') violate('init: the query is not uploadmode=part&phase=init');
            if (request.body.kind !== 'empty-form') violate('init: the body is not an empty form');
            state.uploadIds += 1;
            reply = json({ code: 2000, data: { uploadid: uploadId } });
        } else if (stage === 'part' || stage === 'upload') {
            const bytes = request.body.kind === 'bytes' ? request.body.bytes : null;
            if (bytes === null) { violate(`${stage}: the body is not bytes`); return refuse(stage); }
            if (header['content-crc32'] !== crcHex(bytes)) violate(`${stage}: Content-CRC32 is not the CRC-32 of the body`);
            if (header['content-type'] !== 'application/octet-stream') violate(`${stage}: Content-Type is not application/octet-stream`);
            if (header['content-disposition'] !== 'attachment; filename="undefined"') violate(`${stage}: Content-Disposition is not what the SDK sends`);
            if (stage === 'part') {
                const number = Number(url.searchParams.get('part_number'));
                if (url.searchParams.get('uploadid') !== uploadId) violate('part: the upload id is not the one the init answer gave');
                if (url.searchParams.get('phase') !== 'transfer') violate('part: phase is not transfer');
                if (state.parts.has(number)) violate(`part ${number} was sent twice`);
                state.parts.set(number, { bytes: Buffer.from(bytes), crc: header['content-crc32'] });
            } else {
                if (url.search !== '') violate('upload: a direct upload has no query');
                state.directBytes = Buffer.from(bytes);
            }
            reply = json({ code: 2000, data: { crc32: crcHex(bytes) } });
        } else if (stage === 'finish') {
            if (url.searchParams.get('uploadmode') !== 'part' || url.searchParams.get('phase') !== 'finish' || url.searchParams.get('uploadid') !== uploadId) violate('finish: the query is not uploadmode=part&phase=finish&uploadid=<id>');
            const numbers = [...state.parts.keys()].sort((a, b) => a - b);
            const expected = numbers.map((n) => `${n}:${state.parts.get(n).crc}`).join(',');
            if (request.body.kind !== 'text' || request.body.text !== expected) violate('finish: the merge text is not 1:<crc>,2:<crc>,… of the parts that were sent, in order');
            if (numbers.some((n, i) => n !== i + 1)) violate('finish: the part numbers are not 1..N');
            state.assembled = Buffer.concat(numbers.map((n) => state.parts.get(n).bytes));
            state.merged = true;
            reply = json({ code: 2000, data: { key: 'FAKE-KEY' } });
        }
        return fault ? { applied: true, answer: faulty(fault, request) } : { applied: true, answer: reply };
    }

    function handleVod(request, header, url) {
        const action = url.searchParams.get('Action');
        if (!request.url.startsWith('https://vod.bytedanceapi.com/?') && !request.url.startsWith('https://open.bytedanceapi.com/?')) violate(`${request.stage}: not sent to a VOD host`);
        // the commit may be required to be signed with other credentials than the apply (the token was fetched again before it)
        const signer = request.stage === 'commit' && commitCredentials !== null ? commitCredentials : credentials;
        for (const problem of signatureProblems(request, { sk: signer.sk, token: signer.token, now: now(), skewMs: 120000 })) violate(`${request.stage}: ${problem}`);
        if (url.searchParams.get('Version') !== '2020-11-19' || url.searchParams.get('SpaceName') !== 'ecom_markting') violate(`${request.stage}: Version or SpaceName is not the page's`);
        const fault = faultFor(request.stage);
        let reply;
        if (action === 'ApplyUploadInner') {
            state.applied += 1;
            const q = Object.fromEntries(url.searchParams);
            if (q.FileType !== 'video' || q.IsInner !== '1' || q.NeedFallback !== 'true') violate('apply: FileType, IsInner or NeedFallback is not the page\'s');
            if (!/^[0-9a-z]+$/.test(q.s ?? '')) violate('apply: s is not a base-36 string');
            state.announcedSize = Number(q.FileSize);
            const node = (n) => ({
                SessionKey: n === 0 ? sessionKey : `${sessionKey}-N${n}`, UploadHost: n === 0 ? host : `tos-lf-x${n}.snssdk.com`, UploadHeader: uploadHeader, Cloud: 'x',
                StoreInfos: [{ StoreUri: n === 0 ? storeUri : `${storeUri}-n${n}`, Auth: n === 0 ? auth : `${auth}-N${n}`, UploadID: 'FAKE-APPLY-UPLOAD-ID-0001' }],
            });
            reply = json({ ResponseMetadata: { RequestId: 'r', Action: 'ApplyUploadInner' }, Result: { InnerUploadAddress: { UploadNodes: Array.from({ length: nodes }, (_, n) => node(n)) }, RequestId: 'r' } });
        } else if (action === 'CommitUploadInner') {
            if (request.method !== 'POST' || request.body.kind !== 'text') violate('commit: not a POST of a text body');
            let body = null;
            try { body = JSON.parse(request.body.text); } catch { violate('commit: the body is not JSON'); }
            state.commitBodies.push(body);
            if (body?.SessionKey !== sessionKey) violate('commit: the SessionKey is not the one of the apply answer');
            if (JSON.stringify(body?.Functions) !== '[{"name":"GetMeta"},{"name":"Snapshot","input":{"SkipBlackDetect":true}}]') violate('commit: Functions is not the page\'s');
            const stored = state.directBytes ?? state.assembled;
            if (stored === null) violate('commit: nothing was uploaded');
            else if (state.announcedSize !== stored.length) violate(`commit: ${stored.length} bytes were stored, ${state.announcedSize} announced`);
            state.committed = true;
            reply = json({ ResponseMetadata: { RequestId: 'r' }, Result: { Results: [{ Vid: vid, ...(meta === null ? {} : { VideoMeta: { ...meta, Size: Object.hasOwn(meta, 'Size') ? meta.Size : stored?.length } }), ...(isDuplicate === null ? {} : { IsDuplicate: isDuplicate }) }], RequestId: 'r' } });
        } else {
            violate(`unknown VOD action ${action}`);
            return refuse('apply');
        }
        return fault ? { applied: true, answer: faulty(fault, request) } : { applied: true, answer: reply };
    }

    /** The stage of a request that does not say (one rebuilt from what reached the page): from the host, the Action and the query. */
    function stageOf(url) {
        if (url.hostname === 'vod.bytedanceapi.com' || url.hostname === 'open.bytedanceapi.com') return url.searchParams.get('Action') === 'ApplyUploadInner' ? 'apply' : 'commit';
        const phase = url.searchParams.get('phase');
        return phase === 'init' ? 'init' : phase === 'transfer' ? 'part' : phase === 'finish' ? 'finish' : 'upload';
    }

    /** The platform's side: gets a media request (method, url, headers, body[, stage]) and returns the transport's result for it. */
    function handle(given) {
        const url0 = new URL(given.url);
        const request = { ...given, stage: given.stage ?? stageOf(url0), partNumber: given.partNumber ?? (url0.searchParams.has('part_number') ? Number(url0.searchParams.get('part_number')) : undefined) };
        const url = new URL(request.url);
        const header = Object.fromEntries(request.headers.map(([k, v]) => [k.toLowerCase(), v]));
        state.requests.push({ stage: request.stage, method: request.method, url: request.url, partNumber: request.partNumber ?? null });
        const fault = faultFor(request.stage, request.partNumber);
        if (fault?.mode === 'notsent') return { sent: false, error: 'the request was refused before it left' };
        const out = url.hostname === 'vod.bytedanceapi.com' || url.hostname === 'open.bytedanceapi.com' ? handleVod(request, header, url) : handleStore(request, header, url);
        const result = out.answer;
        if (result.responseURL === undefined && result.sent && !result.networkError && !result.timedOut) return { ...result, responseURL: request.url };
        return result;
    }

    return { handle, state, violations: state.violations };
}
