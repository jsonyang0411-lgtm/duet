import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as imageUpload from '../src/commands/fxg/create-image-upload.mjs';
import {
    EXTRA, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MULTIPART_MISSING, PATH, describeUpload, makeParseUpload, readImageFiles, sniffFormat, uploadRequest,
} from '../src/commands/fxg/create-image-upload.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    LOGIN_ANSWER, MULTIPART_TEST_TYPE, OTHER_SHOP, SHOP, answered, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-create-helpers.mjs';

// fxg product-image-upload: the publish page's picture upload (POST /product/img/batchupload?_bid=ffa_goods, multipart: image[0] … then extra) — the whole matrix of
// test/write-reference.test.mjs for a CREATE command that has no read-back, through the real dispatch, a real PageTransport over a fake DevTools connection, and a fake platform that
// answers only in the shape the page's code reads (a list with one URL per file, in the files' order). This build's transport cannot send a file body (shared change SC-1), so the
// fake page sits behind a stand-in for it (fxg-create-helpers.mjs MultipartPageTransport: the parts reach the fake as JSON text) — and the plain transport is used to show what a
// build without SC-1 does. Every name, byte and URL is made up.

const COMMANDS = { fxg: { 'product-image-upload': imageUpload } };
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const WRITE = 'POST /product/img/batchupload';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-image-upload-'));
// the big-file cases write tens of MiB: they are removed when the file's tests are done
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const jpeg = (tag) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`made-up jpeg payload ${tag}`)]);
const png = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`made-up png payload ${tag}`)]);
const webp = (tag) => Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from(`made-up webp payload ${tag}`)]);
let serial = 0;
const put = (name, bytes) => {
    serial += 1;
    const folder = path.join(dir, `f${serial}`);
    fs.mkdirSync(folder);
    const file = path.join(folder, name);
    fs.writeFileSync(file, bytes);
    return file;
};
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// three files that differ in every fact: name, type, content, size
const BYTES = [jpeg('one'), png('two two'), webp('three three three')];
const FILES = [put('测试图甲.jpg', BYTES[0]), put('测试图乙.png', BYTES[1]), put('测试图丙.webp', BYTES[2])];
const NAMES = ['测试图甲.jpg', '测试图乙.png', '测试图丙.webp'];
const MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const fileArgs = (...files) => files.flatMap((f) => ['--file', f]);
const urlOf = (bytes) => `https://img.test.invalid/obj/ecom-shop-material/${sha(bytes).slice(0, 16)}`;

const fresh = (write = 'ok', extra = {}) => ({ write, writes: [], multipart: true, ...extra });

/** The fake platform: the shop identity, and the batch upload, whose URLs are derived from the CONTENT it received (so a swapped attribution shows). */
function uploadPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === PATH) {
            const parts = JSON.parse(body).parts;
            state.writes.push({ url: url.href, query: [...url.searchParams], headers, parts });
            const urls = parts.filter((p) => p.file).map((p) => urlOf(Buffer.from(p.file.base64, 'base64')));
            switch (state.write) {
                case 'ok': return answered(url.href, { code: 0, msg: 'success', data: urls });
                case 'fewer': return answered(url.href, { code: 0, msg: 'success', data: urls.slice(0, -1) });
                case 'more': return answered(url.href, { code: 0, msg: 'success', data: [...urls, 'https://img.test.invalid/obj/ecom-shop-material/stranger'] });
                case 'object': return answered(url.href, { code: 0, msg: 'success', data: { list: urls } });
                case 'null-data': return answered(url.href, { code: 0, msg: 'success', data: null });
                case 'no-data': return answered(url.href, { code: 0, msg: 'success' });
                case 'string-data': return answered(url.href, { code: 0, msg: 'success', data: urls[0] });
                case 'number-entry': return answered(url.href, { code: 0, msg: 'success', data: [7, ...urls.slice(1)] });
                case 'empty-entry': return answered(url.href, { code: 0, msg: 'success', data: ['', ...urls.slice(1)] });
                case 'control-entry': return answered(url.href, { code: 0, msg: 'success', data: [`${urls[0]}\n`, ...urls.slice(1)] });
                case 'twice': return answered(url.href, { code: 0, msg: 'success', data: [urls[0], urls[0], ...urls.slice(2)] });
                case 'object-entry': return answered(url.href, { code: 0, msg: 'success', data: [{ url: urls[0] }, ...urls.slice(1)] });
                case 'code-text': return answered(url.href, { code: '0', msg: 'success', data: urls });
                case 'refuse': return answered(url.href, { code: 40001, msg: `图片格式不支持 ${state.shop ?? SHOP}` });
                case 'library-full': return answered(url.href, { code: '500001', msg: '商品素材-素材库容量不足，请先清理' });
                case 'lost': return loseConnection();
                case 'empty': return answered(url.href, null, { text: '' });
                case 'not-json': return answered(url.href, null, { text: '<html>busy</html>' });
                case 'wall': return answered(url.href, {}, { status: 429 });
                case 'login': return answered(url.href, LOGIN_ANSWER);
                case 'verify': return answered(url.href, { code: 400012, msg: '请完成验证', data: { need_verify: true, verify_uuid: 'verify-uuid-made-up' } });
                case 'server-error': return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
                case 'not-started': return refusedBeforeStart;
                case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
                case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
                default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
            }
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    }, { multipart: state.multipart });
}
const go = async (argv, state = fresh(), { env } = {}) => {
    const p = uploadPlatform(state);
    const r = await runCli(['fxg', 'product-image-upload', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = '1') => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noBytes = (r) => {
    for (const bytes of BYTES) assert.doesNotMatch(r.out + r.err, new RegExp(bytes.toString('base64').slice(0, 20).replace(/[+/]/g, '.')), 'a file\'s bytes are never printed');
};

test('fixtures tell their fields apart: three files that differ in name, type, content, size and the URL the platform would answer', () => {
    assert.equal(new Set(NAMES).size, 3);
    assert.equal(new Set(MIMES).size, 3);
    assert.equal(new Set(BYTES.map(sha)).size, 3);
    assert.equal(new Set(BYTES.map((b) => b.length)).size, 3);
    assert.equal(new Set(BYTES.map(urlOf)).size, 3);
    assert.notEqual(SHOP, OTHER_SHOP);
});

test('a preview reads nothing and sends nothing: the request\'s outline, each file\'s facts (no directory, no bytes), one target per file, exit 0', async () => {
    const { r, p, state } = await go(fileArgs(...FILES));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [], 'no read at all: there is no state to read before an upload');
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.currentValue, it.desiredValue, it.outcome]), [1, 2, 3].map((n) => ['image', String(n), '(not uploaded)', 'uploaded', 'PREVIEW']));
    assert.match(item(r).detail, /^upload 测试图甲\.jpg \(0\.0 KiB, image\/jpeg\) as image\[0\] of one multipart request$/);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/product/img/batchupload');
    assert.deepEqual(res.request.query, { _bid: 'ffa_goods' });
    assert.deepEqual(res.request.body, {
        form: 'multipart/form-data',
        'image[0]': { file: NAMES[0], type: MIMES[0], bytes: BYTES[0].length },
        'image[1]': { file: NAMES[1], type: MIMES[1], bytes: BYTES[1].length },
        'image[2]': { file: NAMES[2], type: MIMES[2], bytes: BYTES[2].length },
        extra: '{"request_source":"pc"}',
    });
    assert.deepEqual(res.upload.files.map((f) => [f.index, f.name, f.type, f.format, f.bytes, f.sha256, f.url]), FILES.map((_, i) => [i, NAMES[i], MIMES[i], ['jpeg', 'png', 'webp'][i], BYTES[i].length, sha(BYTES[i]), null]));
    assert.deepEqual(res.upload.multipart, { transportCanSend: true, sharedChange: 'SC-1' });
    assert.equal(res.upload.extraField, '{"request_source":"pc"}');
    assert.deepEqual(res.upload.limits, { maxFiles: 10, maxFileBytes: 10485760, maxTotalBytes: 25165824, note: 'this tool\'s guards (the page\'s chunk size and the material library\'s client limit), not platform rules' });
    assert.match(res.upload.readBack, /no independent read-back for an upload/);
    assert.match(res.upload.wayBack, /^none by this tool/);
    assert.match(res.note, /nothing was written; add --execute to write/);
    assert.doesNotMatch(r.out + r.err, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no directory of the operator is printed');
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.doesNotMatch(r.err, /cannot send a file body/, 'a transport that can send a file body gets no warning about it');
    assert.deepEqual(p.ledger, []);
    noBytes(r);
});

test('request fidelity: the upload is, literally, the page\'s batch upload — POST, URL with _bid=ffa_goods and nothing else, the files as image[0].. in order, then extra; no Content-Type of its own', async () => {
    const { r, p, state } = await go([...fileArgs(...FILES), '--execute']);
    assert.equal(r.code, 1, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => new URL(x.url).pathname === PATH);
    assert.equal(sent.method, 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/img/batchupload?_bid=ffa_goods');
    assert.deepEqual(state.writes[0].query, [['_bid', 'ffa_goods']]);
    assert.deepEqual(state.writes[0].parts, [
        { name: 'image[0]', file: { name: NAMES[0], type: MIMES[0], base64: BYTES[0].toString('base64') } },
        { name: 'image[1]', file: { name: NAMES[1], type: MIMES[1], base64: BYTES[1].toString('base64') } },
        { name: 'image[2]', file: { name: NAMES[2], type: MIMES[2], base64: BYTES[2].toString('base64') } },
        { name: 'extra', value: '{"request_source":"pc"}' },
    ]);
    // the only header on the way is the stand-in's marker for the fake page: the command's own request has none
    assert.deepEqual(sent.headers, [['Content-Type', MULTIPART_TEST_TYPE]]);
    for (const added of ['appid', '__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'msToken']) assert.equal(new URL(sent.url).searchParams.has(added), false, added);
    // the same request from the exported builder
    const built = uploadRequest(SITES.fxg, readImageFiles(FILES));
    assert.equal(built.url, sent.url);
    assert.equal(built.method, 'POST');
    assert.deepEqual(built.headers, []);
    assert.equal(built.body, null);
    assert.equal(built.bodyType, 'multipart');
    assert.deepEqual(built.multipart.parts, state.writes[0].parts);
    assert.equal(EXTRA, JSON.stringify({ request_source: 'pc' }));
    assert.equal(PATH, '/product/img/batchupload');
});

test('a real write: identity first, ONE upload for all the files, each file ACCEPTED_UNVERIFIED with its own URL by position — never VERIFIED_SUCCESS, exit 1, and the run says why and that there is no way back', async () => {
    const { r, p, state } = await go([...fileArgs(...FILES), '--execute', '--expect-shop-id', SHOP]);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(paths(p), [IDENTITY, WRITE]);
    assert.equal(state.writes.length, 1);
    const res = r.json();
    assert.equal(res.executed, true);
    assert.equal(res.platformWrites, 1);
    assert.equal(res.overall, 'UNCERTAIN');
    assert.deepEqual(res.items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(item(r).detail, /accepted by the platform; not yet re-read/);
    // attribution by position: entry i is file i's (the fake derives each URL from the content it received)
    assert.deepEqual(res.upload.files.map((f) => f.url), BYTES.map(urlOf));
    assert.deepEqual(res.upload.suggestedPicValue, BYTES.map((b) => ({ url: urlOf(b) })), 'the URLs in the shape a pic node declares, in the files\' order');
    assert.equal(res.upload.answerEntries, null);
    assert.deepEqual(res.restore, [], 'an upload has no restore');
    assert.match(res.notes.join('\n'), /restore is empty on purpose/);
    assert.match(r.err, /\[OUTCOME_UNKNOWN\]/);
    assert.match(res.note, /request: what was sent\./);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'the identity was checked and matched');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /cannot send a file body/, 'a transport that can send a file body gets no warning about it');
    noBytes(r);
});

test('another login: exit 79 and NOTHING else is sent — not the upload', async () => {
    const { r, p, state } = await go([...fileArgs(FILES[0]), '--execute', '--expect-shop-id', OTHER_SHOP]);
    assert.equal(r.code, 79, r.err);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r, p } = await go([...fileArgs(FILES[0]), '--execute']);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(paths(p), [WRITE]);
    assert.equal((r.err.match(/no identity check was requested for this write/g) ?? []).length, 1);
});

test('one file is the same request with image[0] alone; the answer\'s one entry is its URL', async () => {
    const { r, state } = await go([...fileArgs(FILES[1]), '--execute']);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(state.writes[0].parts.map((x) => x.name), ['image[0]', 'extra']);
    assert.equal(r.json().upload.files[0].url, urlOf(BYTES[1]));
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('a code the platform writes as text is still the code ("0"): the page compares it as text, so does this', async () => {
    const { r } = await go([...fileArgs(FILES[0]), '--execute'], fresh('code-text'));
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.json().upload.files[0].url, urlOf(BYTES[0]));
});

test('a build without the shared change SC-1 cannot send a file: the preview says every file is blocked, --execute sends NOTHING (FAILED, notSent, no write counted)', async () => {
    const preview = await go(fileArgs(...FILES), fresh('ok', { multipart: false }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.deepEqual(preview.p.requests, []);
    assert.deepEqual(preview.r.json().items.map((it) => it.blocked), [true, true, true]);
    assert.match(item(preview.r).detail, /^blocked \(the page transport of this build cannot send a file body.*nothing would be sent for it$/);
    assert.match(preview.r.err, /warning: the page transport of this build cannot send a file body/);
    assert.deepEqual(preview.r.json().upload.multipart, { transportCanSend: false, sharedChange: 'SC-1' });
    const run = await go([...fileArgs(...FILES), '--execute'], fresh('ok', { multipart: false }));
    assert.equal(run.r.code, 1);
    assert.deepEqual(run.p.requests, [], 'nothing reached the network, not even the identity read (none was asked for)');
    assert.deepEqual(run.state.writes, []);
    assert.equal(run.r.json().platformWrites, 0);
    assert.deepEqual(run.r.json().items.map((it) => [it.outcome, it.notSent]), [['FAILED', true], ['FAILED', true], ['FAILED', true]]);
    assert.match(item(run.r).detail, /blocked \(the page transport of this build cannot send a file body/);
    assert.match(item(run.r).detail, /nothing was sent for it/);
    assert.equal(MULTIPART_MISSING.includes('SC-1'), true);
});

// Once the shared change SC-1 is in src/transport.mjs the REAL page transport says so and hands the parts to the page: this test then runs with no stand-in at all (until then it is skipped,
// and every other test here runs behind the stand-in). It is the switch the qianchuan asset tests have too: `declares` flips when the change lands.
const declares = Object.getOwnPropertyDescriptor(PageTransport.prototype, 'supportsMultipart') !== undefined;
test('with SC-1 in the real page transport: the parts go to the page as they are built — no stand-in, no Content-Type of ours — and the upload is judged exactly as before', { skip: !declares }, async () => {
    const seen = [];
    const p = makePlatform(({ url, payload }) => {
        if (url.pathname === '/product/img/batchupload') {
            seen.push(payload);
            return answered(url.href, { code: 0, msg: 'success', data: payload.multipart.parts.filter((x) => x.file).map((x) => urlOf(Buffer.from(x.file.base64, 'base64'))) });
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
    const r = await runCli(['fxg', 'product-image-upload', ...fileArgs(FILES[0], FILES[2]), '--execute'], p, COMMANDS);
    assert.equal(p.closed, p.made);
    assert.equal(r.code, 1, r.err);
    assert.equal(seen.length, 1);
    assert.equal(new PageTransport({ site: SITES.fxg, endpoint: 'http://127.0.0.1:9', openIfMissing: false }).supportsMultipart, true);
    assert.deepEqual(seen[0].headers, [], 'the browser writes the Content-Type with its boundary: the request carries none');
    assert.equal(seen[0].body, null);
    assert.deepEqual(seen[0].multipart.parts, [
        { name: 'image[0]', file: { name: NAMES[0], type: MIMES[0], base64: BYTES[0].toString('base64') } },
        { name: 'image[1]', file: { name: NAMES[2], type: MIMES[2], base64: BYTES[2].toString('base64') } },
        { name: 'extra', value: '{"request_source":"pc"}' },
    ]);
    assert.deepEqual(r.json().upload.files.map((f) => f.url), [urlOf(BYTES[0]), urlOf(BYTES[2])]);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
});

test('without SC-1 in the real page transport the stand-in tests above stand for a build that has it, and the plain one above for a build that has not: the real transport says which', () => {
    assert.equal(new PageTransport({ site: SITES.fxg, endpoint: 'http://127.0.0.1:9', openIfMissing: false }).supportsMultipart === true, declares);
});

test('only `supportsMultipart: true` counts: a transport that says something else is treated as one that cannot', async () => {
    for (const claim of [undefined, false, 1, 'yes', null, {}]) {
        const p = uploadPlatform(fresh('ok', { multipart: true }));
        const transport = () => { const t = p.transport(); Object.defineProperty(t, 'supportsMultipart', { value: claim, configurable: true }); return t; };
        const out = [];
        const err = [];
        const { main } = await import('../src/cli.mjs');
        const code = await main(['fxg', 'product-image-upload', ...fileArgs(FILES[0]), '--execute'], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' }, makeTransport: transport, commands: COMMANDS, now: () => 1790000000000,
        });
        assert.equal(code, 1, String(claim));
        assert.deepEqual(p.requests, [], `nothing was sent for supportsMultipart ${String(claim)}`);
        assert.equal(p.closed, p.made);
    }
});

test('the platform refuses: FAILED with its own words (a shop id masked), ONE write, never re-sent; the library-full refusal keeps the library\'s name', async () => {
    const { r, state } = await go([...fileArgs(FILES[0], FILES[1]), '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(state.writes.length, 1);
    for (const id of ['1', '2']) {
        assert.equal(item(r, id).outcome, 'FAILED');
        assert.match(item(r, id).detail, /图片格式不支持 <digits>/);
    }
    assert.equal(r.json().platformWrites, 1);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().upload.files.map((f) => f.url), [null, null]);
    const full = await go([...fileArgs(FILES[0]), '--execute'], fresh('library-full'));
    assert.match(item(full.r).detail, /商品素材-素材库容量不足/);
    assert.equal(item(full.r).outcome, 'FAILED');
});

test('the answer is lost after the platform took the files: INDETERMINATE for every file, exit 1, never re-sent, no URL invented', async () => {
    const { r, state } = await go([...fileArgs(...FILES), '--execute'], fresh('lost'));
    assert.equal(r.code, 1);
    assert.equal(state.writes.length, 1, 'one send, no retry');
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['INDETERMINATE', 'INDETERMINATE', 'INDETERMINATE']);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().upload.files.map((f) => f.url), [null, null, null]);
    assert.equal(r.json().upload.suggestedPicValue, null);
    assert.match(r.err, /\[OUTCOME_UNKNOWN\]/);
});

test('an empty 200, a page that is not JSON, and a server error are no answers: INDETERMINATE for every file', async () => {
    for (const mode of ['empty', 'not-json', 'server-error']) {
        const { r, state } = await go([...fileArgs(FILES[0], FILES[1]), '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(state.writes.length, 1, mode);
        assert.deepEqual(r.json().items.map((it) => it.outcome), ['INDETERMINATE', 'INDETERMINATE'], mode);
        assert.deepEqual(r.json().upload.files.map((f) => f.url), [null, null], mode);
    }
});

test('an answer that is not a list with one text per file is an anomaly: nobody is attributed, every file INDETERMINATE, the entries (when they are all texts) are shown unattributed', async () => {
    const cases = [
        ['fewer', /the answer lists 2 entries for 3 file\(s\)/, true],
        ['more', /the answer lists 4 entries for 3 file\(s\)/, true],
        ['object', /the answer's data is an object, not the list of URLs/, false],
        ['null-data', /the answer's data is null/, false],
        ['no-data', /the answer's data is missing/, false],
        ['string-data', /the answer's data is a string/, false],
        ['number-entry', /entry 1 is not a non-empty text/, false],
        ['empty-entry', /entry 1 is not a non-empty text/, true],
        ['control-entry', /entry 1 is not a non-empty text/, true],
        ['object-entry', /entry 1 is not a non-empty text/, false],
        ['twice', /the answer names one entry twice/, true],
    ];
    for (const [mode, pattern, listed] of cases) {
        const { r, state } = await go([...fileArgs(...FILES), '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(state.writes.length, 1, `${mode}: one send`);
        assert.deepEqual(r.json().items.map((it) => it.outcome), ['INDETERMINATE', 'INDETERMINATE', 'INDETERMINATE'], mode);
        assert.match(item(r).detail, pattern, mode);
        assert.deepEqual(r.json().upload.files.map((f) => f.url), [null, null, null], `${mode}: no URL is attributed`);
        assert.equal(r.json().upload.suggestedPicValue, null, `${mode}: nothing is suggested from an answer nobody could attribute`);
        assert.equal(Array.isArray(r.json().upload.answerEntries), listed, `${mode}: the entries are listed unattributed only when they are all texts`);
    }
});

test('a wall in the answer (429) or a verification challenge (400012): exit 76, INDETERMINATE, nothing re-sent; a login that is gone: 77', async () => {
    for (const mode of ['wall', 'verify']) {
        const { r, state } = await go([...fileArgs(FILES[0]), '--execute'], fresh(mode));
        assert.equal(r.code, 76, mode);
        assert.equal(state.writes.length, 1, mode);
        assert.equal(item(r).outcome, 'INDETERMINATE', mode);
        assert.match(r.err, /\[RISK_CONTROL\]/, mode);
        assert.equal(r.json().stop.kind, 'wall', mode);
    }
    const login = await go([...fileArgs(FILES[0]), '--execute'], fresh('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.state.writes.length, 1);
    assert.equal(item(login.r).outcome, 'INDETERMINATE');
    assert.match(login.r.err, /\[SESSION_EXPIRED\]/);
});

test('the anti-forgery token step stops the upload: it was NOT sent (FAILED, notSent, no write counted), at a login page (77), at a wall (76), or before it started', async () => {
    for (const [mode, code, stop] of [['token-login', 77, 'login'], ['token-wall', 76, 'wall'], ['not-started', 1, undefined]]) {
        const { r } = await go([...fileArgs(FILES[0], FILES[1]), '--execute'], fresh(mode));
        assert.equal(r.code, code, mode);
        assert.equal(r.json().platformWrites, 0, mode);
        assert.deepEqual(r.json().items.map((it) => [it.outcome, it.notSent]), [['FAILED', true], ['FAILED', true]], mode);
        assert.equal(r.json().stop?.kind, stop, mode);
    }
});

test('usage errors come before anything is opened or sent: no file, too many, missing, a directory, empty, a wrong extension, an extension that lies, the same file twice, the same content twice, too big, too much, the transport', async () => {
    const made = async (argv, pattern, label) => {
        const p = uploadPlatform(fresh());
        const r = await runCli(['fxg', 'product-image-upload', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${label}: ${r.err}`);
        assert.match(r.err, pattern, label);
        assert.equal(p.made, 0, `${label}: no transport was made`);
        assert.deepEqual(p.requests, [], label);
        return r;
    };
    await made([], /give at least one image: --file <path>/, 'no file');
    await made(['--execute'], /give at least one image/, 'no file with --execute');
    const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => put(`多${i}.jpg`, jpeg(`many ${i}`)));
    await made(fileArgs(...many), /names 11 files; one run takes at most 10/, 'eleven files');
    await made(fileArgs(path.join(dir, 'nowhere.jpg')), /cannot read --file .+ \(ENOENT\); nothing was made, read or sent/, 'missing');
    await made(fileArgs(dir), /is not a regular file/, 'a directory');
    await made(fileArgs(put('空.jpg', Buffer.alloc(0))), /is empty/, 'empty');
    await made(fileArgs(put('文档.pdf', jpeg('x'))), /the extension must be one of \.jpg, \.jpeg, \.png, \.webp/, 'pdf');
    await made(fileArgs(put('图.gif', jpeg('gif'))), /the extension must be one of/, 'gif');
    await made(fileArgs(put('谎.png', jpeg('liar'))), /the extension says png, the first bytes say jpeg/, 'png that is jpeg');
    await made(fileArgs(put('谎二.jpg', Buffer.from('plain text, not an image'))), /the first bytes say something that is not jpeg, png or webp/, 'jpg that is text');
    await made(fileArgs(FILES[0], FILES[0]), /names 测试图甲\.jpg twice/, 'the same path twice');
    await made(fileArgs(FILES[0], put('同内容.jpg', BYTES[0])), /has the same content as 测试图甲\.jpg: one image once/, 'the same content twice');
    await made(fileArgs(put('大.jpg', Buffer.concat([jpeg('big'), Buffer.alloc(MAX_FILE_BYTES)]))), /bytes; this tool takes at most 10485760 per file/, 'one file too big');
    const nine = () => Buffer.concat([Buffer.alloc(9 * 1024 * 1024)]);
    const heavy = [1, 2, 3].map((n) => put(`重${n}.jpg`, Buffer.concat([jpeg(`heavy ${n}`), nine()])));
    await made(fileArgs(...heavy), /add up to more than 25165824 bytes/, 'too much in all');
    await made([...fileArgs(FILES[0]), '--transport', 'http'], /--transport http is not available for this write command/, 'http');
    await made([...fileArgs(FILES[0]), '--surprise'], /unknown option/i, 'unknown flag');
    await made(['--file'], /--file/, 'a flag with no value');
    assert.ok(MAX_TOTAL_BYTES === 24 * 1024 * 1024 && MAX_FILE_BYTES === 10 * 1024 * 1024);
});

test('a prototype key is not an extension: .__proto__, .constructor and .toString are refused, not looked up', async () => {
    for (const name of ['x.__proto__', 'x.constructor', 'x.toString', 'x.hasOwnProperty']) {
        assert.throws(() => readImageFiles([put(name, jpeg(name))]), /the extension must be one of/, name);
    }
});

test('--out: an unwritable path is refused before anything is made; a writable one gets the whole result, and never a file\'s bytes', async () => {
    const p = uploadPlatform(fresh());
    const bad = await runCli(['fxg', 'product-image-upload', ...fileArgs(FILES[0]), '--execute', '--out', path.join(dir, 'no-such-dir', 'r.json')], p, COMMANDS);
    assert.equal(bad.code, 2, bad.err);
    assert.equal(p.made, 0);
    assert.deepEqual(p.requests, []);
    const out = path.join(dir, 'result.json');
    const { r } = await go([...fileArgs(FILES[0]), '--execute', '--out', out]);
    assert.equal(r.code, 1, r.err);
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(saved.upload.files[0].url, urlOf(BYTES[0]));
    assert.equal(fs.readFileSync(out, 'utf8').includes(BYTES[0].toString('base64').slice(0, 20)), false);
});

test('DY_TRANSPORT never turns a write into an HTTP write; over HTTP with an injected fetch the command is refused before a single request', async () => {
    let asked = 0;
    const fetch = fakeFetch(() => { asked += 1; return { code: 0, msg: '', data: [] }; });
    const r = await httpRun(['fxg', 'product-image-upload', ...fileArgs(FILES[0]), '--execute', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, env: {}, extra: { commands: COMMANDS } });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(asked, 0);
    const viaEnv = await go([...fileArgs(FILES[0])], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(viaEnv.r.code, 0, viaEnv.r.err);
    assert.equal(viaEnv.r.json().transport.kind, 'page');
});

test('the help: first line as `dy` lists it, the platform function and request, SC-1, that it is never VERIFIED_SUCCESS, that there is no way back, what is not verified', () => {
    const { help, options } = imageUpload;
    assert.match(help, /^dy fxg product-image-upload — upload local image files to the shop's image store the way the publish page's picture fields do \(WRITE: a preview unless --execute\)\n/);
    assert.match(help, /POST \/product\/img\/batchupload\?_bid=ffa_goods, a multipart body/);
    assert.match(help, /image\[0\],\s+image\[1\]/);
    assert.match(help, /extra=\{"request_source":"pc"\}/);
    assert.match(help, /shared change SC-1/);
    assert.match(help, /never VERIFIED_SUCCESS/);
    assert.match(help, /NO way back by this tool/);
    assert.match(help, /Not verified: the request and the answer on the wire/);
    assert.match(help, /--transport/);
    assert.deepEqual(Object.keys(options).sort(), ['execute', 'expect-aavid', 'expect-shop-id', 'expect-user-id', 'file', 'no-open', 'out', 'session-file', 'session-from', 'transport'].sort());
    assert.equal(options.file.type, 'list');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// the pure pieces

test('sniffFormat: jpeg, png and webp by their first bytes; nothing else, and short input is nothing', () => {
    assert.equal(sniffFormat(jpeg('a')), 'jpeg');
    assert.equal(sniffFormat(png('a')), 'png');
    assert.equal(sniffFormat(webp('a')), 'webp');
    assert.equal(sniffFormat(Buffer.from([0xff, 0xd8])), null);
    assert.equal(sniffFormat(Buffer.from('RIFF....WAVE')), null, 'a RIFF file that is not webp');
    assert.equal(sniffFormat(Buffer.from('GIF89a')), null);
    assert.equal(sniffFormat(Buffer.alloc(0)), null);
    assert.equal(sniffFormat(Buffer.from('plain text')), null);
    // the signatures alone, at their exact lengths, are enough — and every byte of them counts
    assert.equal(sniffFormat(Buffer.from([0xff, 0xd8, 0xff])), 'jpeg');
    assert.equal(sniffFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
    assert.equal(sniffFormat(Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')), 'webp');
    for (const wrong of [[0x00, 0xd8, 0xff], [0xff, 0x00, 0xff], [0xff, 0xd8, 0x00], [0xff, 0xd8, 0xfe], [0x00, 0x00, 0x00]]) assert.equal(sniffFormat(Buffer.from(wrong)), null, wrong.join());
    assert.equal(sniffFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b])), null, 'a png signature that ends wrong');
    assert.equal(sniffFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])), null, 'a png signature one byte short');
    assert.equal(sniffFormat(Buffer.from('RIFF\0\0\0\0WEBX', 'latin1')), null);
    assert.equal(sniffFormat(Buffer.from('RIFX\0\0\0\0WEBP', 'latin1')), null);
    assert.equal(sniffFormat(Buffer.from('RIFF\0\0\0\0WEB', 'latin1')), null, 'a webp signature one byte short');
});

test('readImageFiles returns each file\'s facts by name (never a directory), in the order given, with the right hash and type', () => {
    const files = readImageFiles(FILES);
    assert.deepEqual(files.map((f) => [f.name, f.mime, f.format, f.size, f.sha256]), FILES.map((_, i) => [NAMES[i], MIMES[i], ['jpeg', 'png', 'webp'][i], BYTES[i].length, sha(BYTES[i])]));
    assert.ok(files.every((f) => Buffer.isBuffer(f.bytes)));
    assert.deepEqual(files.map((f) => f.bytes.toString('base64')), BYTES.map((b) => b.toString('base64')));
    assert.throws(() => readImageFiles([]), /give at least one image/);
    assert.throws(() => readImageFiles(undefined), /give at least one image/);
    assert.throws(() => readImageFiles(['']), /--file needs a file path/);
    assert.throws(() => readImageFiles([42]), /--file needs a file path/);
    assert.throws(() => readImageFiles([path.join(FILES[0], 'inside.jpg')]), /cannot read --file .+ \(ENOTDIR\)/, 'a path through a file');
    // an upper-case extension is still the extension
    const upper = put('大写.JPG', jpeg('upper'));
    assert.equal(readImageFiles([upper])[0].mime, 'image/jpeg');
});

test('the limits are inclusive: ten files, a file of exactly the per-file limit, a run of exactly the total limit are taken; one more of anything is refused', () => {
    const ten = Array.from({ length: MAX_FILES }, (_, i) => put(`十${i}.jpg`, jpeg(`ten ${i}`)));
    assert.equal(readImageFiles(ten).length, 10);
    const exactly = (n, tag) => Buffer.concat([jpeg(tag), Buffer.alloc(n - jpeg(tag).length)]);
    const limit = put('上限.jpg', exactly(MAX_FILE_BYTES, 'exactly the limit'));
    assert.equal(readImageFiles([limit])[0].size, MAX_FILE_BYTES);
    assert.throws(() => readImageFiles([put('超限.jpg', exactly(MAX_FILE_BYTES + 1, 'one over'))]), /takes at most 10485760 per file/);
    // 10 MiB + 10 MiB + 4 MiB is exactly the run's limit; one more byte is not
    const a = put('总一.jpg', exactly(MAX_FILE_BYTES, 'total a'));
    const b = put('总二.jpg', exactly(MAX_FILE_BYTES, 'total b'));
    const c = put('总三.jpg', exactly(MAX_TOTAL_BYTES - 2 * MAX_FILE_BYTES, 'total c'));
    assert.equal(readImageFiles([a, b, c]).reduce((n, f) => n + f.size, 0), MAX_TOTAL_BYTES);
    const d = put('总三多.jpg', exactly(MAX_TOTAL_BYTES - 2 * MAX_FILE_BYTES + 1, 'total d'));
    assert.throws(() => readImageFiles([a, b, d]), /add up to more than 25165824 bytes/);
    // a path is shown whole up to 80 characters and cut after that
    const at = (n) => path.join(dir, 'x'.repeat(n - dir.length - 1));
    assert.throws(() => readImageFiles([at(80)]), (err) => err.message.includes(`--file ${at(80)} (ENOENT)`));
    assert.throws(() => readImageFiles([at(81)]), (err) => err.message.includes(`--file ${at(81).slice(0, 80)}… (ENOENT)`));
});

test('a file that can be seen but not read is a usage error with the reason, not a crash (skipped where the process can read anything)', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, () => {
    const locked = put('锁.jpg', jpeg('locked'));
    fs.chmodSync(locked, 0o000);
    try {
        assert.throws(() => readImageFiles([locked]), /cannot read --file .+ \(EACCES\); nothing was made, read or sent/);
    } finally {
        fs.chmodSync(locked, 0o644);
    }
});

test('describeUpload is the outline of the request: the files by name, type and size, never their bytes', () => {
    const files = readImageFiles([FILES[0], FILES[2]]);
    const d = describeUpload(files);
    assert.deepEqual(d, {
        method: 'POST', path: '/product/img/batchupload', query: { _bid: 'ffa_goods' },
        body: { form: 'multipart/form-data', 'image[0]': { file: NAMES[0], type: MIMES[0], bytes: BYTES[0].length }, 'image[1]': { file: NAMES[2], type: MIMES[2], bytes: BYTES[2].length }, extra: '{"request_source":"pc"}' },
    });
    assert.equal(JSON.stringify(d).includes(BYTES[0].toString('base64')), false);
    d.query._bid = 'changed';
    assert.equal(describeUpload(files).query._bid, 'ffa_goods', 'a caller that changes the description changes no other');
});

test('the parse reads the answer\'s list by position and is a structure the base can use: every flag a boolean, a Map and a Set where the base reads them', () => {
    const answer = { urls: new Map(), entries: null };
    const parse = makeParseUpload(answer);
    const envelope = { code: 0, data: ['https://x.test/a', 'https://x.test/b'] };
    const ok = parse({}, { expectedIds: ['1', '2'], contract: { successList: 'unknown', counters: 'unknown' }, envelope });
    assert.deepEqual(ok.anomalies, []);
    assert.deepEqual([...ok.acknowledgedIds], ['1', '2']);
    assert.deepEqual([...answer.urls], [['1', 'https://x.test/a'], ['2', 'https://x.test/b']]);
    assert.equal(ok.listEnumerates, true);
    assert.equal(ok.hasUnattributedError, false);
    assert.equal(ok.hasExplicitFailure, false);
    assert.ok(ok.failuresById instanceof Map && ok.acknowledgedIds instanceof Set && Array.isArray(ok.anomalies));
    const bad = makeParseUpload({ urls: new Map(), entries: null })({}, { expectedIds: ['1', '2'], contract: {}, envelope: { data: ['only one'] } });
    assert.equal(bad.acknowledgedIds.size, 0);
    assert.equal(bad.anomalies.length, 1);
    assert.equal(bad.trustworthy, false);
    // a missing envelope is an anomaly, not a throw
    const none = makeParseUpload({ urls: new Map(), entries: null })({}, { expectedIds: ['1'], contract: {}, envelope: null });
    assert.match(none.anomalies[0], /the answer's data is missing/);
    // an entry may be up to 2000 characters; one more is not an entry
    const long = makeParseUpload({ urls: new Map(), entries: null })({}, { expectedIds: ['1'], contract: {}, envelope: { data: ['u'.repeat(2000)] } });
    assert.deepEqual(long.anomalies, []);
    const longer = makeParseUpload({ urls: new Map(), entries: null })({}, { expectedIds: ['1'], contract: {}, envelope: { data: ['u'.repeat(2001)] } });
    assert.deepEqual(longer.anomalies, ['entry 1 is not a non-empty text']);
    // two entries that are not texts are two anomalies and NOT "one entry twice"
    const empties = makeParseUpload({ urls: new Map(), entries: null })({}, { expectedIds: ['1', '2'], contract: {}, envelope: { data: ['', ''] } });
    assert.deepEqual(empties.anomalies, ['entry 1 is not a non-empty text', 'entry 2 is not a non-empty text']);
    // a prototype-looking entry is an ordinary text
    const odd = makeParseUpload({ urls: new Map(), entries: null })({}, { expectedIds: ['1'], contract: {}, envelope: { data: ['__proto__'] } });
    assert.deepEqual(odd.anomalies, []);
});

test('the source says what it is: grade B, SC-1, no read-back, offsets of the page\'s code, and not a word of any real account', () => {
    const text = fs.readFileSync(new URL('../src/commands/fxg/create-image-upload.mjs', import.meta.url), 'utf8');
    assert.match(text, /EVIDENCE GRADE B/);
    assert.match(text, /45137\.ea2a2dea\.js/);
    assert.match(text, /raw offset 84444/);
    assert.match(text, /shared change SC-1/);
    assert.match(text, /There is NO independent read-back/);
    assert.doesNotMatch(text, /VERIFIED_SUCCESS\s+is\s+reached/);
});

// The example image the docs ship (docs/examples/fxg-image-example.png — added with the registration, and what the identity-guard test's MIN_ARGS points at): the command must read it.
const EXAMPLE_IMAGE = new URL('../docs/examples/fxg-image-example.png', import.meta.url);
test('the example image in docs/examples is one this command reads: a small PNG (skipped until the file is there)', { skip: !fs.existsSync(EXAMPLE_IMAGE) }, () => {
    const [file] = readImageFiles([EXAMPLE_IMAGE.pathname]);
    assert.deepEqual([file.name, file.mime, file.format], ['fxg-image-example.png', 'image/png', 'png']);
    assert.ok(file.size > 0 && file.size < 1024, `a few bytes, not a picture (${file.size})`);
});
