import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyKeys, bodyOf, groupCaptured } from '../src/commands/capture.mjs';
import { URL_, runCapture } from './capture-helpers.mjs';

// Measured in Chrome 154 (tools/capture-e2e.mjs, case fetch-binary): for a 256-byte body (0..255) Fetch.requestPaused carries `postData`
// as a 128-character string and `postDataEntries[0].bytes` as all 256 bytes. JSON, multipart FormData (with a file), 1 MB and 6 MB bodies
// arrive whole in `postData`.
const bytes256 = Buffer.from(Array.from({ length: 256 }, (_, i) => i));

test('bodyOf: the bytes win over the lossy string; UTF-8 stays text, anything else is base64; without entries the string is the body', () => {
    assert.deepEqual(bodyOf({ postData: '{"a":1}' }), { postData: '{"a":1}' });
    assert.deepEqual(bodyOf({}), { postData: null });
    assert.deepEqual(bodyOf(undefined), { postData: null });
    assert.deepEqual(bodyOf({ postData: 'lossy', postDataEntries: [{ bytes: Buffer.from('{"sku":1,').toString('base64') }, { bytes: Buffer.from('"n":2}').toString('base64') }] }),
        { postData: '{"sku":1,"n":2}', postDataBytes: 15 });
    assert.deepEqual(bodyOf({ postData: 'x'.repeat(128), postDataEntries: [{ bytes: bytes256.toString('base64') }] }),
        { postData: null, postDataBase64: bytes256.toString('base64'), postDataBytes: 256 });
    // R-02: a part Chrome did not hand over (a file chosen with <input type=file> inside a multipart body, a stream) is marked — never silently dropped
    assert.deepEqual(bodyOf({ postData: 'kept', postDataEntries: [{ file: '/tmp/x' }, {}] }), { postData: 'kept', postDataMissing: true, postDataPartsMissing: 2 }, 'entries without bytes are counted and marked, the string is what Chrome gave');
    assert.deepEqual(bodyOf({ postDataEntries: [{ bytes: Buffer.from('--b\r\nfield').toString('base64') }, { blobUUID: 'u-1' }, { bytes: Buffer.from('\r\n--b--').toString('base64') }] }),
        { postData: '--b\r\nfield\r\n--b--', postDataBytes: 17, postDataMissing: true, postDataPartsMissing: 1 }, 'the recorded bytes are the ones Chrome handed over; postDataBytes says how many, and the marker says the body was more');
    assert.deepEqual(bodyOf({ postDataEntries: [{ bytes: Buffer.from('ok').toString('base64') }] }), { postData: 'ok', postDataBytes: 2 }, 'a whole body carries no marker');
    assert.deepEqual(bodyOf({ hasPostData: true }), { postData: null, postDataMissing: true }, 'a body Chrome did not hand over is marked, not recorded as empty');
    assert.deepEqual(bodyOf({ hasPostData: true, postData: '' }), { postData: '' });
    assert.deepEqual(bodyOf({ hasPostData: true, postData: 'x' }), { postData: 'x' });
    assert.deepEqual(bodyOf({ hasPostData: false }), { postData: null });
    assert.deepEqual(bodyOf({}), { postData: null });
    assert.deepEqual(bodyOf({ postDataEntries: [{ bytes: Buffer.from('héllo — 你好').toString('base64') }] }), { postData: 'héllo — 你好', postDataBytes: 17 });
});

test('a binary body is recorded from postDataEntries: all 256 bytes, no lossy text next to them', async () => {
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [
        async () => {},
        async (page) => {
            page.pageSends('bin', 'POST', URL_('/upload'), { extra: { postData: bytes256.toString('utf8').slice(0, 128), postDataEntries: [{ bytes: bytes256.toString('base64') }] } });
            await page.wait(30);
        },
    ]);
    const b = r.result.blockedRaw[0];
    assert.equal(Buffer.from(b.postDataBase64, 'base64').equals(bytes256), true, 'all 256 bytes are kept');
    assert.equal(b.postData, null);
    assert.equal(b.postDataBytes, 256);
});

test('a text body is recorded as sent, and the endpoint groups still name its fields', async () => {
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [
        async () => {},
        async (page) => { page.pageSends('j', 'POST', URL_('/a/save'), { extra: { postData: '{"sku":1,"stock":25}' } }); await page.wait(30); },
    ]);
    assert.equal(r.result.blockedRaw[0].postData, '{"sku":1,"stock":25}');
    assert.deepEqual(r.result.blocked[0].bodyKeys, ['sku', 'stock']);
});

test('a multipart body with a file part: the part Chrome did not hand over is marked in the recording, and the bytes that were handed over are kept', async () => {
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [
        async () => {},
        async (page) => {
            page.pageSends('mp', 'POST', URL_('/upload'), { extra: { hasPostData: true, postDataEntries: [{ bytes: Buffer.from('--b\r\nContent-Disposition: form-data; name="title"\r\n\r\nT\r\n').toString('base64') }, { file: 'picked.png' }, { bytes: Buffer.from('--b--').toString('base64') }] } });
            await page.wait(30);
        },
    ]);
    const b = r.result.blockedRaw[0];
    assert.equal(b.postDataMissing, true);
    assert.equal(b.postDataPartsMissing, 1);
    assert.match(b.postData, /name="title"/);
    assert.equal(b.postDataBytes, Buffer.byteLength(b.postData), 'postDataBytes is what was recorded, not the length of the whole body');
    assert.match(r.result.blockWrites.note, /postDataMissing marks a request whose body Chrome did not hand over whole/);
});

test('the form-body check takes linear time: 200 name=value pairs followed by a space (which makes the match fail) do not hang the run', () => {
    const body = `${Array.from({ length: 200 }, (_, i) => `k${i}=v${i}`).join('&')} tail`;
    const t0 = Date.now();
    assert.deepEqual(bodyKeys(body), { kind: 'text', bytes: body.length });
    assert.equal(bodyKeys(`${body.replace(' tail', '')}`).kind, 'form', 'the same pairs without the space are a form body');
    assert.deepEqual(bodyKeys('a=1&b=2&a=3').keys, ['a', 'b']);
    assert.deepEqual(bodyKeys('a=1\nb=2'), { kind: 'text', bytes: 7 }, 'a newline inside is not a form body');
    assert.equal(groupCaptured([{ method: 'POST', url: 'https://h.example/x', postData: body }])[0].bodyKinds[0], 'text');
    assert.ok(Date.now() - t0 < 2000, `it took ${Date.now() - t0} ms`);
});

test('a body that starts with a UTF-8 byte order mark keeps it: the text is what the bytes say, and postDataBytes counts them', () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"a":1}')]);
    const b = bodyOf({ postDataEntries: [{ bytes: bytes.toString('base64') }] });
    assert.equal(b.postDataBytes, 10);
    assert.equal(b.postData, '\ufeff{"a":1}');
});
