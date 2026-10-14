import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { mediaRequestProblem } from '../src/media-hosts.mjs';
import { Credentials } from '../src/commands/qianchuan/vod-secrets.mjs';
import {
    UploadTarget, applyRequest, commitRequest, dataRequest, describeMediaRequest, finishRequest, initRequest,
} from '../src/commands/qianchuan/vod-protocol.mjs';

// The requests of the VOD upload, built exactly as the uploader SDK builds them (media-spec-A 3.5-3.8, saved page code C435): the URL with its query in the SDK's order, the headers, the body, the
// signature. The SIGNATURE is checked by a verifier written in this file from the AWS rules (it parses the request that was built — its URL as written, its headers, its body text — and
// recomputes the signature with the secret), so that a request which is signed over something other than what it sends is found. Every credential, key and host here is made up.

const AK = 'AKFAKEACCESSKEYID0001';
const SK = 'FAKE-SECRET-ACCESS-KEY-FOR-TESTS-ONLY';
const TOKEN = 'FAKE-SESSION-TOKEN-FOR-TESTS-ONLY';
const AUTH = 'FAKE-STORE-AUTH-STRING-0001';
const SESSION_KEY = 'FAKE-SESSION-KEY-0001';
const NOW = Date.UTC(2026, 9, 13, 7, 15, 30, 123);
const USER = '1234567890123456'; // a made-up advertiser id (an identifier: it goes on the wire as X-Storage-U, and nowhere else)
const { credentials } = Credentials.fromTokenResult({ AccessKeyId: AK, SecretAccessKey: SK, SessionToken: TOKEN });

const target = (over = {}) => new UploadTarget({
    host: 'tos-hl-x.snssdk.com', storeUri: 'tos-cn-v-0000/9a8b7c6d5e4f0001', auth: AUTH, sessionKey: SESSION_KEY, uploadId: null, uploadHeaders: [], ...over,
});

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text, 'utf8').digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The verifier: recomputes the SigV4 signature of a built request from what the request SAYS (URL, headers, body text), with the secret. */
function verifySignature(req) {
    const url = new URL(req.url);
    assert.equal(url.pathname, '/');
    const pairs = [...url.searchParams.entries()].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
    const query = pairs.map(([k, v]) => `${k}=${v}`).join('&');
    const header = Object.fromEntries(req.headers.map(([k, v]) => [k.toLowerCase(), v]));
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(header.authorization);
    assert.ok(m, 'the Authorization header has the SigV4 shape');
    const [, accessKeyId, date8, region, service, signed, signature] = m;
    const names = signed.split(';');
    assert.deepEqual(names, [...names].sort(), 'the signed names are sorted');
    const block = names.map((n) => `${n}:${header[n].trim().replace(/\s+/g, ' ')}\n`).join('');
    const bodyText = req.body.kind === 'text' ? req.body.text : '';
    const canonical = [req.method, '/', query, block, signed, sha(bodyText)].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', header['x-amz-date'], `${date8}/${region}/${service}/aws4_request`, sha(canonical)].join('\n');
    const key = hmac(hmac(hmac(hmac(`AWS4${SK}`, date8), region), service), 'aws4_request');
    return { ok: hmac(key, toSign).toString('hex') === signature, accessKeyId, date8, region, service, signed: names, amzDate: header['x-amz-date'] };
}

const names = (req) => req.headers.map(([k]) => k);
const headerOf = (req, name) => req.headers.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

// ---------------------------------------------------------------------------------------------------------------------------------

test('ApplyUploadInner: a GET on the VOD host with the query in the SDK\'s order, signed over x-amz-date and x-amz-security-token only', () => {
    const req = applyRequest({ size: 1234567, credentials, now: NOW, random: () => 0.123456789 });
    const s = (0.123456789).toString(36).slice(2);
    assert.match(s, /^[0-9a-z]+$/);
    assert.equal(req.url, `https://vod.bytedanceapi.com/?Action=ApplyUploadInner&Version=2020-11-19&SpaceName=ecom_markting&FileType=video&IsInner=1&NeedFallback=true&FileSize=1234567&s=${s}`);
    assert.deepEqual([req.stage, req.hostClass, req.method, req.timeoutMs], ['apply', 'vod-api', 'GET', 30000]);
    assert.deepEqual(req.body, { kind: 'none' });
    assert.deepEqual(names(req), ['X-Amz-Date', 'x-amz-security-token', 'Authorization']);
    assert.equal(headerOf(req, 'X-Amz-Date'), '20261013T071530Z', 'the machine clock, to the second, no milliseconds');
    assert.equal(headerOf(req, 'x-amz-security-token'), TOKEN);
    const v = verifySignature(req);
    assert.deepEqual([v.ok, v.accessKeyId, v.date8, v.region, v.service, v.signed], [true, AK, '20261013', 'cn', 'vod', ['x-amz-date', 'x-amz-security-token']]);
    assert.equal(mediaRequestProblem(req), null, 'and it is a request the transport takes');
});

test('ApplyUploadInner: the random cache-buster `s` is a fresh base-36 string each time, never empty; the size must be a positive whole number', () => {
    const seen = new Set();
    for (let i = 0; i < 20; i += 1) seen.add(new URL(applyRequest({ size: 10, credentials, now: NOW }).url).searchParams.get('s'));
    assert.ok(seen.size >= 19, 'a random draw each time');
    for (const value of seen) assert.match(value, /^[0-9a-z]+$/);
    assert.match(new URL(applyRequest({ size: 10, credentials, now: NOW, random: () => 0 }).url).searchParams.get('s'), /^[0-9a-z]+$/, 'a draw of 0 still gives a value');
    for (const bad of [0, -1, 1.5, NaN, '10', null, undefined]) assert.throws(() => applyRequest({ size: bad, credentials, now: NOW }), TypeError, String(bad));
});

test('CommitUploadInner: a POST of the JSON text {SessionKey, Functions}, signed with the hash of exactly that text', () => {
    const req = commitRequest({ target: target(), credentials, now: NOW });
    assert.equal(req.url, 'https://vod.bytedanceapi.com/?Action=CommitUploadInner&Version=2020-11-19&SpaceName=ecom_markting');
    assert.deepEqual([req.stage, req.hostClass, req.method, req.timeoutMs], ['commit', 'vod-api', 'POST', 30000]);
    assert.deepEqual(req.body, { kind: 'text', text: `{"SessionKey":"${SESSION_KEY}","Functions":[{"name":"GetMeta"},{"name":"Snapshot","input":{"SkipBlackDetect":true}}]}` });
    assert.deepEqual(names(req), ['X-Amz-Date', 'x-amz-security-token', 'X-Amz-Content-Sha256', 'Authorization']);
    assert.equal(headerOf(req, 'X-Amz-Content-Sha256'), sha(req.body.text));
    assert.ok(!names(req).some((n) => n.toLowerCase() === 'content-type'), 'no Content-Type: the browser sends text/plain and the page signs none');
    const v = verifySignature(req);
    assert.deepEqual([v.ok, v.signed], [true, ['x-amz-content-sha256', 'x-amz-date', 'x-amz-security-token']]);
    assert.equal(mediaRequestProblem(req), null);
});

test('the signature is over what is SENT: change the URL, a header or the body text after signing and it no longer verifies (the verifier is not vacuous)', () => {
    const apply = applyRequest({ size: 1234567, credentials, now: NOW, random: () => 0.5 });
    assert.equal(verifySignature(apply).ok, true);
    assert.equal(verifySignature({ ...apply, url: apply.url.replace('FileSize=1234567', 'FileSize=1234568') }).ok, false);
    assert.equal(verifySignature({ ...apply, headers: apply.headers.map(([k, v]) => (k === 'x-amz-security-token' ? [k, `${v}x`] : [k, v])) }).ok, false);
    const commit = commitRequest({ target: target(), credentials, now: NOW });
    assert.equal(verifySignature(commit).ok, true);
    assert.equal(verifySignature({ ...commit, body: { kind: 'text', text: `${commit.body.text} ` } }).ok, false);
});

test('a direct upload (a file up to 5 MiB): ONE POST of the bytes to the store, with the store\'s Auth, the CRC-32 of the bytes, the user header, the binary headers the SDK\'s XHR wrapper adds', () => {
    const bytes = crypto.randomBytes(3000);
    const req = dataRequest({ target: target(), userId: USER, bytes, kind: 'direct' });
    assert.equal(req.url, 'https://tos-hl-x.snssdk.com/upload/v1/tos-cn-v-0000/9a8b7c6d5e4f0001');
    assert.deepEqual([req.stage, req.hostClass, req.method, req.timeoutMs], ['upload', 'store', 'POST', 1800000]);
    assert.equal(req.body.kind, 'bytes');
    assert.equal(req.body.bytes, bytes, 'the very bytes, not a copy');
    const crc = (zlib.crc32(bytes) >>> 0).toString(16).padStart(8, '0');
    assert.equal(req.crc, crc, 'the CRC the finish request would list');
    assert.deepEqual(req.headers, [
        ['Authorization', AUTH], ['Content-CRC32', crc], ['X-Storage-U', USER], ['Content-Type', 'application/octet-stream'], ['Content-Disposition', 'attachment; filename="undefined"'],
    ]);
    assert.equal(mediaRequestProblem(req, { uploadHost: 'tos-hl-x.snssdk.com' }), null);
});

test('the user header is encodeURIComponent of the advertiser id, whatever it holds; the UploadHeader entries of the apply answer follow the three, in their order, before the binary headers', () => {
    const t = target({ uploadHeaders: [['x-storage-mode', 'gateway'], ['X-Extra', 'v 1']] });
    const bytes = Buffer.from('abc');
    const req = dataRequest({ target: t, userId: 'a b/c', bytes, kind: 'direct' });
    assert.deepEqual(names(req), ['Authorization', 'Content-CRC32', 'X-Storage-U', 'x-storage-mode', 'X-Extra', 'Content-Type', 'Content-Disposition']);
    assert.equal(headerOf(req, 'X-Storage-U'), 'a%20b%2Fc');
    assert.equal(req.crc, '352441c2', 'the CRC-32 of "abc" (derived with python3)');
});

test('the parts of a multipart upload: init (POST, no body — the SDK sends an empty FormData), one POST per part with ?uploadid=…&part_number=…&phase=transfer and its own CRC-32, then finish with the merge text', () => {
    const t = target({ uploadHeaders: [['x-storage-mode', 'gateway']] });
    const init = initRequest({ target: t, userId: USER });
    assert.equal(init.url, 'https://tos-hl-x.snssdk.com/upload/v1/tos-cn-v-0000/9a8b7c6d5e4f0001?uploadmode=part&phase=init');
    assert.deepEqual([init.stage, init.hostClass, init.method, init.timeoutMs, init.body], ['init', 'store', 'POST', 30000, { kind: 'empty-form' }]);
    assert.deepEqual(init.headers, [['Authorization', AUTH], ['X-Storage-U', USER], ['x-storage-mode', 'gateway']]);
    const withId = t.withUploadId('FAKE-UPLOAD-ID-0001');
    const bytes1 = Buffer.from('123456789');
    const bytes2 = Buffer.from('abc');
    const p1 = dataRequest({ target: withId, userId: USER, bytes: bytes1, kind: 'part', partNumber: 1 });
    const p2 = dataRequest({ target: withId, userId: USER, bytes: bytes2, kind: 'part', partNumber: 2 });
    assert.equal(p1.url, 'https://tos-hl-x.snssdk.com/upload/v1/tos-cn-v-0000/9a8b7c6d5e4f0001?uploadid=FAKE-UPLOAD-ID-0001&part_number=1&phase=transfer');
    assert.equal(p2.url.endsWith('&part_number=2&phase=transfer'), true);
    assert.deepEqual([p1.stage, p1.partNumber, p1.crc, p2.crc], ['part', 1, 'cbf43926', '352441c2']);
    assert.deepEqual(names(p1), ['Authorization', 'Content-CRC32', 'X-Storage-U', 'x-storage-mode', 'Content-Type', 'Content-Disposition']);
    const fin = finishRequest({ target: withId, userId: USER, crcs: [p1.crc, p2.crc] });
    assert.equal(fin.url, 'https://tos-hl-x.snssdk.com/upload/v1/tos-cn-v-0000/9a8b7c6d5e4f0001?uploadmode=part&phase=finish&uploadid=FAKE-UPLOAD-ID-0001');
    assert.deepEqual([fin.stage, fin.method, fin.timeoutMs, fin.body], ['finish', 'POST', 1800000, { kind: 'text', text: '1:cbf43926,2:352441c2' }]);
    assert.deepEqual(fin.headers, [['Authorization', AUTH], ['X-Storage-U', USER], ['x-storage-mode', 'gateway']]);
    for (const r of [init, p1, p2, fin]) assert.equal(mediaRequestProblem(r, { uploadHost: 'tos-hl-x.snssdk.com' }), null, r.stage);
});

test('a part or a finish needs an upload id (from the init answer); a part needs its number; none of them is built from a target that lacks one', () => {
    const t = target();
    assert.throws(() => dataRequest({ target: t, userId: USER, bytes: Buffer.from('x'), kind: 'part', partNumber: 1 }), TypeError, 'no upload id yet');
    assert.throws(() => finishRequest({ target: t, userId: USER, crcs: ['cbf43926'] }), TypeError, 'no upload id yet');
    const withId = t.withUploadId('FAKE-UPLOAD-ID-0001');
    for (const bad of [0, -1, 1.5, '1', undefined]) assert.throws(() => dataRequest({ target: withId, userId: USER, bytes: Buffer.from('x'), kind: 'part', partNumber: bad }), TypeError, String(bad));
    assert.throws(() => dataRequest({ target: withId, userId: USER, bytes: Buffer.alloc(0), kind: 'part', partNumber: 1 }), TypeError, 'a part has bytes');
    assert.throws(() => dataRequest({ target: withId, userId: USER, bytes: 'text', kind: 'part', partNumber: 1 }), TypeError);
    assert.throws(() => dataRequest({ target: withId, userId: USER, bytes: Buffer.from('x'), kind: 'whole' }), TypeError);
    for (const bad of [undefined, '', 12, null]) assert.throws(() => dataRequest({ target: withId, userId: bad, bytes: Buffer.from('x'), kind: 'direct' }), TypeError, `user ${String(bad)}`);
    assert.throws(() => finishRequest({ target: withId, userId: USER, crcs: [] }), TypeError);
    assert.throws(() => initRequest({ target: { host: 'x' }, userId: USER }), TypeError, 'not an UploadTarget');
});

test('an UploadTarget is checked when it is made: the host must pass the allow-list, the store URI and the upload id may not carry anything that changes the URL, the Auth is one line, UploadHeader may not set the headers the tool sets', () => {
    const make = (over) => () => target(over);
    assert.doesNotThrow(make({}));
    for (const over of [
        { host: 'evil.example.com' }, { host: 'tos-hl-x.snssdk.com:8443' }, { host: 'snssdk.com' }, { host: undefined },
        { storeUri: '' }, { storeUri: '/leading-slash' }, { storeUri: 'a/../b' }, { storeUri: 'a/./b' }, { storeUri: 'a?b=c' }, { storeUri: 'a#b' }, { storeUri: 'a b' }, { storeUri: 'a\nb' }, { storeUri: 'a\\b' },
        { storeUri: 'a%2Fb' }, { storeUri: 'ä' }, { storeUri: 'x'.repeat(513) }, { storeUri: undefined },
        { auth: '' }, { auth: 'line\nbreak' }, { auth: 'x'.repeat(4097) }, { auth: undefined }, { sessionKey: '' }, { sessionKey: 'a\nb' }, { sessionKey: undefined },
        { uploadId: 'a&b=c' }, { uploadId: 'a b' }, { uploadId: 'a#b' }, { uploadId: 'a?b' }, { uploadId: '' }, { uploadId: 12 },
        { uploadHeaders: 'x' }, { uploadHeaders: [['Authorization', 'other']] }, { uploadHeaders: [['content-crc32', '00000000']] }, { uploadHeaders: [['X-Storage-U', 'other']] },
        { uploadHeaders: [['Content-Type', 'x']] }, { uploadHeaders: [['Cookie', 'a=b']] }, { uploadHeaders: [['X-A', '1'], ['x-a', '2']] }, { uploadHeaders: [['X-A', 5]] },
        { uploadHeaders: Array.from({ length: 33 }, (_, i) => [`X-H${i}`, '1']) },
    ]) {
        assert.throws(make(over), TypeError, JSON.stringify(over).slice(0, 60));
    }
    assert.doesNotThrow(make({ uploadId: 'FAKE-UPLOAD-ID_0001.a~b:c+d=e/f' }));
    assert.doesNotThrow(make({ storeUri: 'tos-cn-v-0000/9a8b7c6d5e4f0001.mp4' }));
});

test('an UploadTarget shows nothing secret: JSON and inspect give the host, the store URI, the upload id and the NAMES of the UploadHeader entries — never the Auth, the session key or a header value', () => {
    const t = target({ uploadHeaders: [['x-storage-mode', 'gateway-SECRET-VALUE']] }).withUploadId('FAKE-UPLOAD-ID-0001');
    const shown = [JSON.stringify(t), JSON.stringify({ t }), String(JSON.stringify([t]))];
    for (const text of shown) {
        for (const secret of [AUTH, SESSION_KEY, 'gateway-SECRET-VALUE']) assert.ok(!text.includes(secret), `a secret is in: ${text}`);
    }
    assert.deepEqual(JSON.parse(shown[0]), { host: 'tos-hl-x.snssdk.com', storeUri: 'tos-cn-v-0000/9a8b7c6d5e4f0001', uploadId: 'FAKE-UPLOAD-ID-0001', uploadHeaderNames: ['x-storage-mode'] });
    assert.deepEqual(t.secretValues().sort(), [AUTH, SESSION_KEY, 'gateway-SECRET-VALUE', 'FAKE-UPLOAD-ID-0001'].sort(), 'for the redactor: the multipart upload id is among them once there is one (review finding S-02)');
    assert.ok(!target().secretValues().includes(null), 'and no upload id is not a value');
});

test('describeMediaRequest: method, host class, path (the store URI as a placeholder), action, query KEYS, header NAMES, body kind and size, timeout — nothing that is a value of the account or a secret', () => {
    const t = target({ uploadHeaders: [['x-storage-mode', 'gateway']] }).withUploadId('FAKE-UPLOAD-ID-0001');
    const apply = describeMediaRequest(applyRequest({ size: 1234567, credentials, now: NOW, random: () => 0.5 }));
    assert.deepEqual(apply, {
        stage: 'apply', method: 'GET', host: 'vod-api', path: '/', action: 'ApplyUploadInner', queryKeys: ['Action', 'Version', 'SpaceName', 'FileType', 'IsInner', 'NeedFallback', 'FileSize', 's'],
        headerNames: ['X-Amz-Date', 'x-amz-security-token', 'Authorization'], body: { kind: 'none' }, writeLike: true, timeoutMs: 30000,
        queryValues: { Action: 'ApplyUploadInner', Version: '2020-11-19', SpaceName: 'ecom_markting', FileType: 'video', IsInner: '1', NeedFallback: 'true' },
    });
    const part = describeMediaRequest(dataRequest({ target: t, userId: USER, bytes: Buffer.alloc(100), kind: 'part', partNumber: 2 }));
    assert.deepEqual(part, {
        stage: 'part', method: 'POST', host: 'store', path: '/upload/v1/<StoreUri>', queryKeys: ['uploadid', 'part_number', 'phase'],
        headerNames: ['Authorization', 'Content-CRC32', 'X-Storage-U', 'x-storage-mode', 'Content-Type', 'Content-Disposition'], body: { kind: 'bytes', bytes: 100 }, writeLike: true, timeoutMs: 1800000, partNumber: 2,
        queryValues: { part_number: '2', phase: 'transfer' }, headerValues: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="undefined"' },
    });
    const commit = describeMediaRequest(commitRequest({ target: t, credentials, now: NOW }));
    assert.deepEqual(commit.body, { kind: 'text', bytes: Buffer.byteLength(commitRequest({ target: t, credentials, now: NOW }).body.text) });
    assert.equal(commit.action, 'CommitUploadInner');
    assert.deepEqual(commit.queryValues, { Action: 'CommitUploadInner', Version: '2020-11-19', SpaceName: 'ecom_markting' });
    assert.equal(commit.headerValues, undefined, 'the commit sets no Content-Type');
    assert.deepEqual(describeMediaRequest(initRequest({ target: t, userId: USER })).queryValues, { uploadmode: 'part', phase: 'init' });
    assert.deepEqual(describeMediaRequest(finishRequest({ target: t, userId: USER, crcs: ['cbf43926'] })).queryValues, { uploadmode: 'part', phase: 'finish' });
    assert.deepEqual(describeMediaRequest(dataRequest({ target: target(), userId: USER, bytes: Buffer.alloc(10), kind: 'direct' })).queryValues, undefined, 'a direct upload has no query');
    const all = JSON.stringify([apply, part, commit, describeMediaRequest(initRequest({ target: t, userId: USER })), describeMediaRequest(finishRequest({ target: t, userId: USER, crcs: ['cbf43926'] }))]);
    for (const secret of [AK, SK, TOKEN, AUTH, SESSION_KEY, USER, 'FAKE-UPLOAD-ID-0001', 'tos-cn-v-0000', 'gateway']) assert.ok(!all.includes(secret), `a value is in the description: ${secret}`);
});

// ---- REVIEW FINDING F7 (note): the non-secret constants as VALUES ------------------------------------------------------------------------------------------------------------------------------------
// The masked block shows names and sizes; a difference of VALUE in a constant of the protocol (another SpaceName, a Content-Type the page does not send) could not be seen in it, and the first real
// run is meant to be compared with the spec. A small allow-list of values is shown: the query keys Action, Version, SpaceName, FileType, IsInner, NeedFallback, uploadmode, phase and part_number, and the values of
// Content-Type and Content-Disposition. Everything else stays masked: not FileSize, not `s`, not uploadid, not any other header's value.

test('the records carry the values of the allow-listed query keys and headers and no other value: not the size, the cache buster, the upload id, the Authorization, the CRC, the user header or an UploadHeader entry', () => {
    const t = target({ uploadHeaders: [['x-storage-mode', 'gateway-VALUE']] }).withUploadId('FAKE-UPLOAD-ID-0001');
    const records = [
        describeMediaRequest(applyRequest({ size: 1234567, credentials, now: NOW, random: () => 0.5 })), describeMediaRequest(commitRequest({ target: t, credentials, now: NOW })),
        describeMediaRequest(initRequest({ target: t, userId: USER })), describeMediaRequest(dataRequest({ target: t, userId: USER, bytes: Buffer.alloc(100), kind: 'part', partNumber: 1 })),
        describeMediaRequest(finishRequest({ target: t, userId: USER, crcs: ['cbf43926'] })),
    ];
    const printed = JSON.stringify(records);
    for (const value of ['1234567', 'FAKE-UPLOAD-ID-0001', 'gateway-VALUE', AUTH, SESSION_KEY, TOKEN, AK, SK, USER, 'cbf43926']) assert.ok(!printed.includes(value), `a value that is not on the allow-list is in the records: ${value}`);
    for (const record of records) {
        for (const key of Object.keys(record.queryValues ?? {})) assert.ok(['Action', 'Version', 'SpaceName', 'FileType', 'IsInner', 'NeedFallback', 'uploadmode', 'phase', 'part_number'].includes(key), `${record.stage}: ${key}`);
        for (const name of Object.keys(record.headerValues ?? {})) assert.ok(['Content-Type', 'Content-Disposition'].includes(name), `${record.stage}: ${name}`);
    }
});
