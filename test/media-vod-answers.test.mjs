import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    UploadTarget, answerShape, normalizeUploadHeaders, readApplyAnswer, readCommitAnswer, readFinishAnswer, readInitAnswer, readStoreAnswer,
} from '../src/commands/qianchuan/vod-protocol.mjs';

// How the answers of the VOD API and of the store are read — only in the shapes the uploader SDK reads (media-spec-A 3.5-3.8, C435 @258570-260159 and @310237; spec B 3.4-3.8). No real answer
// is saved: every answer here is MADE UP from those readings, so a real one may carry more keys (the reader ignores them) or differ (the reader then says which part of the shape is wrong, by
// path and kind, never by value). Nothing a reader returns for printing holds a secret: the target keeps the store's Auth and the session key out of sight.

const AUTH = 'FAKE-STORE-AUTH-STRING-0001';
const SESSION_KEY = 'FAKE-SESSION-KEY-0001';
const node = (over = {}) => ({
    SessionKey: SESSION_KEY, UploadHost: 'tos-hl-x.snssdk.com', UploadHeader: [], Cloud: 'x',
    StoreInfos: [{ StoreUri: 'tos-cn-v-0000/9a8b7c6d5e4f0001', Auth: AUTH, UploadID: 'FAKE-APPLY-UPLOAD-ID-0001' }], ...over,
});
const apply = (nodes = [node()], extra = {}) => ({ ResponseMetadata: { RequestId: 'r', Action: 'ApplyUploadInner' }, Result: { InnerUploadAddress: { UploadNodes: nodes }, RequestId: 'r', ...extra } });

test('the apply answer: the first node\'s host, store URI, Auth, session key and UploadHeader become the target; the other nodes are counted, not used', () => {
    const r = readApplyAnswer(apply([node(), node({ UploadHost: 'tos-lf-x.snssdk.com' })]));
    assert.equal(r.ok, true);
    assert.ok(r.target instanceof UploadTarget);
    assert.deepEqual([r.target.host, r.target.storeUri, r.target.uploadId, r.nodeCount], ['tos-hl-x.snssdk.com', 'tos-cn-v-0000/9a8b7c6d5e4f0001', null, 2]);
    assert.deepEqual(r.target.secretValues().sort(), [AUTH, SESSION_KEY].sort());
    assert.ok(!JSON.stringify(r).includes(AUTH) && !JSON.stringify(r).includes(SESSION_KEY), 'neither the Auth nor the session key is in anything printable');
    assert.equal(r.target.uploadId, null, 'the UploadID of the apply answer is not the multipart upload id (that comes from the init answer): it is not kept');
});

test('UploadHeader as the SDK resolves it (C435 @227293): a list of { Key, Value } is lower-cased by key and drops entries without both; an object is kept as it is; nothing is none', () => {
    assert.deepEqual(normalizeUploadHeaders([{ Key: 'X-Storage-Mode', Value: 'gateway' }, { Key: 'X-Other', Value: 'v' }, { Key: '', Value: 'no key' }, { Key: 'X-No-Value', Value: '' }, { Value: 'orphan' }]),
        { ok: true, headers: [['x-storage-mode', 'gateway'], ['x-other', 'v']] });
    assert.deepEqual(normalizeUploadHeaders({ 'X-Storage-Mode': 'gateway', 'x-two': 'b' }), { ok: true, headers: [['X-Storage-Mode', 'gateway'], ['x-two', 'b']] });
    for (const none of [undefined, null, [], {}]) assert.deepEqual(normalizeUploadHeaders(none), { ok: true, headers: [] }, String(none));
    for (const [label, bad] of [
        ['a header the tool sets itself', [{ Key: 'Authorization', Value: 'x' }]], ['the CRC header', { 'Content-CRC32': '0' }], ['the user header', [{ Key: 'x-storage-u', Value: 'x' }]], ['a cookie', { Cookie: 'a=b' }],
        ['the same header twice', [{ Key: 'X-A', Value: '1' }, { Key: 'x-a', Value: '2' }]], ['a value that is not text', { 'X-A': 5 }], ['text', 'X-A: 1'], ['a number', 5],
        ['too many', Array.from({ length: 33 }, (_, i) => ({ Key: `X-H${i}`, Value: '1' }))],
    ]) {
        const r = normalizeUploadHeaders(bad);
        assert.equal(r.ok, false, label);
        assert.ok(r.problems.length >= 1 && r.problems.every((p) => typeof p === 'string'), label);
        assert.ok(!JSON.stringify(r.problems).includes('a=b'), 'a value is not quoted');
    }
});

test('the apply answer is refused with the platform\'s own code and words when it carries ResponseMetadata.Error', () => {
    const r = readApplyAnswer({ ResponseMetadata: { RequestId: 'r', Error: { CodeN: 100026, Code: 'InvalidParameter', Message: 'the key id AKFAKE0001 is not allowed' } } });
    assert.deepEqual(r, { ok: false, kind: 'refused', error: { codeN: 100026, code: 'InvalidParameter', message: 'the key id AKFAKE0001 is not allowed' } });
    const bare = readApplyAnswer({ ResponseMetadata: { Error: { CodeN: '100028' } } });
    assert.deepEqual([bare.ok, bare.kind, bare.error.codeN, bare.error.code, bare.error.message], [false, 'refused', '100028', null, null]);
    const long = readApplyAnswer({ ResponseMetadata: { Error: { Code: 'X', Message: 'm'.repeat(1000) } } });
    assert.equal(long.error.message.length, 1000, 'the platform\'s words are handed on WHOLE (review finding S-01): the cut for the eye is made after the scrub, by whoever shows them');
});

test('the apply answer in a shape the SDK does not read is a SHAPE problem that names the path and the kind, never a value', () => {
    const shape = (json) => { const r = readApplyAnswer(json); assert.equal(r.ok, false); assert.equal(r.kind, 'shape'); return r.problems.join('; '); };
    assert.match(shape(null), /answer is not an object/);
    assert.match(shape([]), /answer is not an object/);
    assert.match(shape({}), /Result is missing/);
    assert.match(shape({ Result: 'x' }), /Result is a string/);
    assert.match(shape({ Result: {} }), /InnerUploadAddress is missing/);
    assert.match(shape({ Result: { InnerUploadAddress: {} } }), /UploadNodes is missing/);
    assert.match(shape(apply([])), /UploadNodes is empty/);
    assert.match(shape(apply([null])), /UploadNodes\[0\] is null/);
    assert.match(shape(apply([node({ SessionKey: undefined })])), /SessionKey is missing/);
    assert.match(shape(apply([node({ SessionKey: 12 })])), /SessionKey is a number/);
    assert.match(shape(apply([node({ UploadHost: undefined })])), /UploadHost is missing/);
    assert.match(shape(apply([node({ StoreInfos: [] })])), /StoreInfos is empty/);
    assert.match(shape(apply([node({ StoreInfos: [{ Auth: AUTH }] })])), /StoreUri is missing/);
    assert.match(shape(apply([node({ StoreInfos: [{ StoreUri: 'a/b' }] })])), /Auth is missing/);
    assert.match(shape(apply([node({ UploadHeader: 'x' })])), /UploadHeader/);
    assert.match(shape(apply([node({ UploadHeader: [{ Key: 'Authorization', Value: 'x' }] })])), /UploadHeader.*authorization/);
    // problems add up: every one is listed
    const many = shape(apply([node({ SessionKey: undefined, UploadHost: undefined })]));
    assert.match(many, /SessionKey is missing/);
    assert.match(many, /UploadHost is missing/);
    // and no problem quotes a value
    const quoted = shape(apply([node({ SessionKey: 12, StoreInfos: [{ StoreUri: 'bad uri with space', Auth: AUTH }] })]));
    assert.ok(!quoted.includes(AUTH) && !quoted.includes('bad uri with space'), quoted);
});

test('a host that is not an allowed upload host, and a store URI that cannot go in a URL, are shape problems of the apply answer: nothing is sent to them', () => {
    const r = readApplyAnswer(apply([node({ UploadHost: 'evil.example.com' })]));
    assert.deepEqual([r.ok, r.kind], [false, 'shape']);
    // the one value a problem does quote: the store host's NAME (not a secret, not an account) — the first real run needs it to learn which suffix the list lacks
    assert.match(r.problems.join(), /UploadHost evil\.example\.com is not an allowed upload host/);
    assert.match(readApplyAnswer(apply([node({ StoreInfos: [{ StoreUri: 'a/../b', Auth: AUTH }] })])).problems.join(), /StoreUri/);
    assert.match(readApplyAnswer(apply([node({ StoreInfos: [{ StoreUri: 'a?b', Auth: AUTH }] })])).problems.join(), /StoreUri/);
    assert.match(readApplyAnswer(apply([node({ StoreInfos: [{ StoreUri: 'a/b', Auth: 'line\nbreak' }] })])).problems.join(), /Auth/);
});

test('the init answer: code 2000 and data.uploadid; another code is the store\'s refusal with its words; a missing or unusable id is a shape problem', () => {
    assert.deepEqual(readInitAnswer({ code: 2000, data: { uploadid: 'FAKE-UPLOAD-ID-0001' } }), { ok: true, uploadId: 'FAKE-UPLOAD-ID-0001' });
    assert.deepEqual(readInitAnswer({ code: 4007, message: 'network proxy' }), { ok: false, kind: 'refused', code: 4007, message: 'network proxy' });
    assert.deepEqual(readInitAnswer({ code: 4007 }), { ok: false, kind: 'refused', code: 4007, message: null });
    assert.equal(readInitAnswer({ code: 2000, data: {} }).kind, 'shape');
    assert.equal(readInitAnswer({ code: 2000 }).kind, 'shape');
    assert.equal(readInitAnswer({ code: 2000, data: { uploadid: 'a&b=c' } }).kind, 'shape', 'an id that would change the next URL');
    assert.equal(readInitAnswer({ code: 2000, data: { uploadid: '' } }).kind, 'shape');
    assert.equal(readInitAnswer({ data: { uploadid: 'x1' } }).kind, 'shape', 'no code');
    assert.equal(readInitAnswer(null).kind, 'shape');
    assert.equal(readInitAnswer('ok').kind, 'shape');
    assert.equal(readInitAnswer({ code: '2000', data: { uploadid: 'x1' } }).kind, 'shape', 'a code that is text is not the 2000 the SDK compares with ===');
});

test('a data answer (direct upload or part): code 2000 is success, the rest of the body is not looked at; any other code is the store\'s refusal', () => {
    assert.deepEqual(readStoreAnswer({ code: 2000, data: { anything: 1 } }), { ok: true });
    assert.deepEqual(readStoreAnswer({ code: 2000 }), { ok: true });
    assert.deepEqual(readStoreAnswer({ code: 4024, message: 'illegal upload' }), { ok: false, kind: 'refused', code: 4024, message: 'illegal upload' });
    assert.deepEqual(readStoreAnswer({ code: 5000, msg: 'internal' }), { ok: false, kind: 'refused', code: 5000, message: 'internal' });
    for (const bad of [{}, { code: '2000' }, { code: null }, null, 'ok', [], 2000]) assert.equal(readStoreAnswer(bad).kind, 'shape', JSON.stringify(bad));
});

test('the finish answer: code 2000 AND data.key (the SDK fails without it)', () => {
    assert.deepEqual(readFinishAnswer({ code: 2000, data: { key: 'k' } }), { ok: true });
    assert.equal(readFinishAnswer({ code: 2000, data: {} }).kind, 'shape');
    assert.equal(readFinishAnswer({ code: 2000 }).kind, 'shape');
    assert.equal(readFinishAnswer({ code: 2000, data: { key: '' } }).kind, 'shape');
    assert.deepEqual(readFinishAnswer({ code: 4008 }), { ok: false, kind: 'refused', code: 4008, message: null });
});

const commit = (over = {}, meta = {}) => ({
    ResponseMetadata: { RequestId: 'r' },
    Result: { Results: [{ Vid: 'v0d00fg10000FAKEVID0001', VideoMeta: { Width: 1920, Height: 1080, Duration: 12.5, Size: 4000000, Bitrate: 2560000, ...meta }, IsDuplicate: false, ...over }], RequestId: 'r' },
});

test('the commit answer: the Vid, the platform\'s measure of the video (VideoMeta) and IsDuplicate', () => {
    assert.deepEqual(readCommitAnswer(commit()), {
        ok: true, vid: 'v0d00fg10000FAKEVID0001', meta: { width: 1920, height: 1080, duration: 12.5, size: 4000000, bitrate: 2560000 }, isDuplicate: false,
    });
    assert.equal(readCommitAnswer(commit({ IsDuplicate: true })).isDuplicate, true);
    assert.equal(readCommitAnswer(commit({ IsDuplicate: undefined })).isDuplicate, null);
    // numbers that arrive as text are numbers; a missing VideoMeta is null (audio has none the tool uses); a partly missing one keeps the keys it has as null
    assert.deepEqual(readCommitAnswer(commit({}, { Width: '1280', Duration: '4.5' })).meta, { width: 1280, height: 1080, duration: 4.5, size: 4000000, bitrate: 2560000 });
    assert.equal(readCommitAnswer(commit({ VideoMeta: undefined })).meta, null);
    assert.deepEqual(readCommitAnswer(commit({}, { Bitrate: undefined })).meta, { width: 1920, height: 1080, duration: 12.5, size: 4000000, bitrate: null });
    assert.deepEqual(readCommitAnswer(commit({}, { Width: 'wide' })).meta.width, null, 'a measure that is not a number is no measure');
});

test('the commit answer in a shape the SDK does not read, or without a usable Vid, is a shape problem; ResponseMetadata.Error is the platform\'s refusal', () => {
    assert.deepEqual(readCommitAnswer({ ResponseMetadata: { Error: { CodeN: 100026, Code: 'X', Message: 'm' } } }), { ok: false, kind: 'refused', error: { codeN: 100026, code: 'X', message: 'm' } });
    const kinds = [{}, { Result: {} }, { Result: { Results: [] } }, { Result: { Results: [null] } }, { Result: { Results: [{}] } }, { Result: { Results: [{ Vid: '' }] } }, { Result: { Results: [{ Vid: 12 }] } },
        { Result: { Results: [{ Vid: 'a b' }] } }, { Result: { Results: [{ Vid: 'a\nb' }] } }, { Result: { Results: [{ Vid: 'x'.repeat(200) }] } }, null, 'ok'];
    for (const bad of kinds) {
        const r = readCommitAnswer(bad);
        assert.deepEqual([r.ok, r.kind], [false, 'shape'], JSON.stringify(bad));
        assert.ok(r.problems.length >= 1);
    }
});

test('answerShape: the structure of an answer by the protocol\'s own key names, types and list lengths — a key that is not one of those is <key>, and no value is ever shown', () => {
    const shape = answerShape(apply([node(), node()], { Extra: { a: 1 } }));
    const text = JSON.stringify(shape);
    for (const secret of [AUTH, SESSION_KEY, 'tos-hl-x.snssdk.com', 'tos-cn-v-0000', 'FAKE-APPLY-UPLOAD-ID-0001']) assert.ok(!text.includes(secret), `a value in the shape: ${secret}`);
    assert.ok(text.includes('InnerUploadAddress') && text.includes('UploadNodes') && text.includes('StoreInfos') && text.includes('SessionKey') && text.includes('StoreUri') && text.includes('Auth'));
    assert.ok(text.includes('"<key>"'), 'the unknown key Extra is hidden');
    assert.ok(!text.includes('Extra'));
    assert.equal(answerShape(null), 'null');
    assert.equal(answerShape('text'), 'text(4)');
    assert.deepEqual(answerShape({ code: 2000, data: { uploadid: 'abc' } }), { code: 'int', data: { uploadid: 'text(3)' } });
    assert.deepEqual(answerShape(commit()).Result.Results, { list: 1, of: { Vid: 'text(23)', VideoMeta: { Width: 'int', Height: 'int', Duration: 'number', Size: 'int', Bitrate: 'int' }, IsDuplicate: 'boolean' } });
});

test('an UploadHost in capitals is accepted and kept in lower case (review finding S-09); a hostile name in capitals is refused as before', () => {
    const answer = (host) => ({ Result: { InnerUploadAddress: { UploadNodes: [{ SessionKey: 'FAKE-SESSION-KEY-0001', UploadHost: host, UploadHeader: [], StoreInfos: [{ StoreUri: 'tos-cn-v-0000/9a8b7c6d5e4f0001', Auth: 'FAKE-STORE-AUTH-STRING-0001' }] }] } } });
    const ok = readApplyAnswer(answer('TOS-HL-X.SNSSDK.COM'));
    assert.equal(ok.ok, true);
    assert.equal(ok.target.host, 'tos-hl-x.snssdk.com');
    for (const bad of ['EVILSNSSDK.COM', 'TOS.EVIL.EXAMPLE', 'TOS-HL-X.SNSSDK.COM:8443']) assert.equal(readApplyAnswer(answer(bad)).ok, false, bad);
});
