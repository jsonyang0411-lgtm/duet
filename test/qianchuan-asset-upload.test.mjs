import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as up from '../src/commands/qianchuan/asset-upload-image.mjs';
import { PageTransport } from '../src/transport.mjs';
import { IMAGE_MODES } from '../src/commands/qianchuan/asset-common.mjs';
import {
    AAVID, CSRF, GFVERSION, OTHER_SHOP, PATHS, SHOP, SIGNED_URL_SECRET, assertSignedJson, assertSignedUpload, freshAssets, goAsset, image, jpegBytes, pngBytes, tempRoot, uploadData, writeFile, writesOf,
} from './qianchuan-asset-helpers.mjs';

// The write `qianchuan asset-upload-image` (registration-ready; a preview unless --execute) against a fake 图片库 behind the page transport, over a transport that CAN send a file
// body (the repository's cannot yet — shared change SC-1; see the last tests), and its request FIDELITY checks: the multipart upload-image-by-mode of the 图片库 drawer and the
// JSON bind-image-to-owner (tools app index~17 @25579-26950, @29610; index~100 @34537, @34646). The platform answers only in shapes the page's code reads. Every name and number is made up.

const NAME = 'asset-upload-image';
const root = tempRoot('dy-asset-upload-');
after(() => fs.rmSync(root, { recursive: true, force: true }));
const go = (argv, state = freshAssets(), options) => goAsset(up, NAME, argv, state, options);
const file = (name, bytes) => writeFile(root, name, bytes);
/** The item of the LAST step the run reached: the bind's (new-image) when it got that far, else the upload's (new-upload). A full run has both items, upload first (see `bothItems`). */
const item = (r) => r.json().items.at(-1);
const bothItems = (r) => r.json().items.map((i) => [i.targetId, i.outcome]);
const uploads = (r) => r.factory.sent.filter((s) => s.path === PATHS.upload);
const binds = (r) => r.factory.sent.filter((s) => s.path === PATHS.bind);
const reads = (r) => r.factory.sent.filter((s) => s.path === PATHS.imageList);
const SIGNED = SIGNED_URL_SECRET.split('=')[1];
const noSecrets = (r, ...more) => assert.doesNotMatch(r.out + r.err, new RegExp([AAVID, SHOP, OTHER_SHOP, CSRF, SIGNED, 'x-signature', root, ...more].join('|')), 'no account, token, signed url or local path in the output');
/** The mode a file's ratio leads to (1920x1080 → 横版大图 …), and the web uri THAT variant has in the fake platform's answer. */
const variantOf = (bytes, modeValue) => uploadData(bytes, { unique: 1 }).images.find((x) => x.usedImageMode === modeValue);

test('usage errors come first and before anything is made or sent: the account option, the file, the name, the paging, --out, --transport http', async () => {
    const png = file('ok.png', pngBytes(1920, 1080));
    const long = file(`${'n'.repeat(60)}.png`, pngBytes(1920, 1080));
    for (const [argv, pattern] of [
        [['--aavid', 'abc'], /--aavid must be digits/], // before every other check, even the missing --file (test/qianchuan-aavid-order.test.mjs scans every module for this)
        [['--aavid', 'abc', '--file', png], /--aavid must be digits/],
        [[], /--file is required/],
        [['--file', `${root}/missing.png`], /cannot be read \(ENOENT\)/],
        [['--file', root], /is not a regular file/],
        [['--file', file('t.gif', Buffer.from('GIF89a'))], /takes jpg, jpeg and png images/],
        [['--file', file('liar.png', jpegBytes(900, 900))], /the extension says png but the content is jpeg/],
        [['--file', file('junk.png', Buffer.from('this is text and not a picture at all'))], /not a readable PNG or JPEG/],
        [['--file', png, '--name', ''], /must not be empty/],
        [['--file', png, '--name', 'x'.repeat(51)], /at most 50/],
        [['--file', long], /at most 50/],
        [['--file', png, '--max-pages', '0'], /--max-pages must be a positive integer/],
        [['--file', png, '--max-pages', 'x'], /--max-pages must be a positive integer/],
        [['--file', png, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out .* does not exist/],
        [['--file', png, '--transport', 'http', '--execute'], /--transport http is not available for this write command/],
        [['--file', png, '--session-file', '/x.json'], /--session-file applies to --transport http only/],
    ]) {
        const r = await go(argv, freshAssets(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], `${argv.join(' ')}: nothing was sent`);
    }
    // the check of the account option is the FIRST thing the module does: with no --file at all it still says --aavid
    const first = await go(['--aavid', 'abc'], freshAssets(), { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/);
    assert.doesNotMatch(first.err, /--file is required/);
});

test('a preview reads nothing and writes nothing: the file as facts, the upload request that would be sent (no content, no token), the bind that would follow, exit 0', async () => {
    const bytes = pngBytes(1920, 1080, 50);
    const path = file('scene.png', bytes);
    const r = await go(['--file', path]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [], 'not even the identity is asked without --expect-*: the preview is local');
    assert.deepEqual(r.factory.ledger, []);
    assert.equal(r.state.uploads.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetId, item(r).outcome, item(r).currentValue, item(r).desiredValue], ['new-upload', 'PREVIEW', '(not uploaded)', 'uploaded']);
    assert.match(item(r).detail, /will upload "scene.png" \(\d+ bytes, png 1920x1080\) and bind it into the 图片库 as "scene.png"/);
    assert.deepEqual(res.file, {
        name: 'scene.png', bytes: bytes.length, format: 'png', width: 1920, height: 1080, ratio: 1.78, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), plausibleImageModes: [3],
    });
    assert.deepEqual(res.request, {
        method: 'POST', path: PATHS.upload, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { form: 'multipart/form-data', fileName: 'scene.png', imageMode: '3,16,2,155,216', Filedata: { file: 'scene.png', type: 'image/png', bytes: bytes.length }, aavid: '<digits>' },
    });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(res.transportCapability, { fileBody: true, csrfToken: true });
    assert.deepEqual(res.bindWouldSend.body.vids[0].file_name, 'scene.png');
    assert.equal(res.bindWouldSend.body.aavid, '<the account>');
    assert.deepEqual(res.library, { name: 'scene.png', maxPages: 3 });
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(r.out.includes(bytes.toString('base64').slice(0, 30)), false, 'the file is not in the result');
    noSecrets(r);
    // with an expectation the identity is asked (one GET), and only that
    const checked = await go(['--file', path, '--expect-shop-id', SHOP, '--expect-aavid', AAVID]);
    assert.deepEqual(checked.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(checked.json().transport.identity.verdict, 'MATCH');
    // --name is the library name; the file field of the upload stays the file's own name
    const named = await go(['--file', path, '--name', '春季主图']);
    assert.equal(named.json().library.name, '春季主图');
    assert.equal(named.json().request.body.fileName, 'scene.png');
    assert.match(named.json().items[0].detail, /as "春季主图"/);
});

test('a preview without file-body support says so and blocks the target — before anything can be mistaken for sendable; with a run, nothing is sent at all', async () => {
    const path = file('blocked.png', pngBytes(1920, 1080));
    const preview = await go(['--file', path], freshAssets(), { multipart: false });
    assert.equal(preview.code, 0, preview.err);
    assert.match(item(preview).detail, /blocked \(the page transport of this build cannot send a file body/);
    assert.equal(preview.json().transportCapability.fileBody, false);
    assert.match(preview.err, /note: the page transport of this build cannot send a file body/);
    assert.equal(preview.json().request, undefined, 'a blocked target has no request that a run would send');
    const run = await go(['--file', path, '--execute'], freshAssets(), { multipart: false });
    assert.equal(run.code, 1);
    assert.equal(item(run).outcome, 'FAILED');
    assert.equal(item(run).notSent, true);
    assert.match(item(run).detail, /shared change SC-1/);
    assert.equal(run.json().platformWrites, 0);
    assert.deepEqual(run.factory.sent, [], 'no request of any kind');
    assert.equal(run.json().bind.sent, false);
    assert.match(run.json().bind.reason, /the upload request was not sent/);
    // a tab with no csrftoken cookie: the page always sends X-CSRFToken with an upload, so the request is not made
    const noCsrf = await go(['--file', path, '--execute'], freshAssets(), { csrf: null });
    assert.equal(noCsrf.code, 1);
    assert.match(item(noCsrf).detail, /holds no csrftoken cookie/);
    assert.equal(noCsrf.json().transportCapability.csrfToken, false);
    assert.deepEqual(noCsrf.factory.sent, []);
    for (const csrf of ['', undefined]) {
        const r = await go(['--file', path, '--execute'], freshAssets(), { csrf: csrf === undefined ? null : csrf });
        assert.equal(r.json().platformWrites, 0);
    }
});

test('THE REQUEST FIDELITY and a real upload with the identity check first: identity, upload, library, bind, library — VERIFIED_SUCCESS; both writes exactly as the page sends them', async () => {
    const bytes = pngBytes(1920, 1080, 61);
    const path = file('fidelity.png', bytes);
    const state = freshAssets();
    const r = await go(['--file', path, '--name', '主图一', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `POST ${PATHS.upload}`, `GET ${PATHS.imageList}`, `POST ${PATHS.bind}`, `GET ${PATHS.imageList}`,
    ], 'identity first, then the file, the library before the bind, the bind, the library again');
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'write', 'request', 'write', 'request']);
    // --- the upload ---
    const [u] = uploads(r);
    assert.equal(u.method, 'POST');
    assert.deepEqual(u.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(new URL(u.url).origin, 'https://qianchuan.jinritemai.com');
    assertSignedUpload(u);
    assert.equal(u.timeoutMs, 120000, 'a file gets a longer time than a JSON request');
    assert.deepEqual(u.multipart.parts.map((p) => p.name), ['fileName', 'imageMode', 'Filedata', 'aavid']);
    assert.deepEqual(u.multipart.parts[0], { name: 'fileName', value: 'fidelity.png' }, 'the upload carries the FILE\'s name; the library name is bound later');
    assert.deepEqual(u.multipart.parts[1], { name: 'imageMode', value: '3,16,2,155,216' });
    assert.deepEqual(u.multipart.parts[2].file.name, 'fidelity.png');
    assert.deepEqual(u.multipart.parts[2].file.type, 'image/png');
    assert.ok(Buffer.from(u.multipart.parts[2].file.base64, 'base64').equals(bytes), 'the platform received the file byte for byte');
    assert.deepEqual(u.multipart.parts[3], { name: 'aavid', value: AAVID });
    // --- the bind: the variant of the mode the ratio leads to (3), by its own uri and its own signed url; the library name; the account last ---
    const [b] = binds(r);
    assert.deepEqual(b.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedJson(b);
    const variant = variantOf(bytes, 3);
    assert.equal(b.body, JSON.stringify({ vids: [{ file_name: '主图一', web_uri: variant.imageWebUri, original_image_uri: variant.signUrl.mainUrl }], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(b.body)), ['vids', 'aavid']);
    // --- the library is read with the page's own list request, twice, once before and once after the bind ---
    assert.deepEqual(reads(r).map((x) => [x.query.page, x.query.pageSize, x.query.orderBy, x.query.field, x.query.aavid]), [['1', '50', '2', 'create_time', AAVID], ['1', '50', '2', 'create_time', AAVID]]);
    // --- the result ---
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    // the headline speaks for BOTH writes: two POSTs left, two items, the platform was written to (the upload had no place in the headline before — review finding)
    assert.equal(res.platformWrites, 2, 'the upload and the bind: every write that left');
    assert.equal(res.platformWrites, writesOf(r).length, 'platformWrites is the number of write requests the platform saw');
    assert.equal(res.summary.wroteToPlatform, true);
    assert.equal(res.summary.counts.VERIFIED_SUCCESS, 2);
    assert.deepEqual(bothItems(r), [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'VERIFIED_SUCCESS']], 'the upload is an item of its own, upload first');
    assert.match(res.items[0].detail, /the library read after the bind holds ONE new image row that carries its web uri: that row is the proof of the upload/);
    assert.equal(res.items[0].observedValue, 'uploaded');
    assert.equal(res.upload.platformWrites, 1);
    assert.equal(res.transport.platformRequests, 5, 'five requests in all: one identity, two writes, two reads');
    assert.deepEqual([item(r).targetId, item(r).outcome, item(r).observedValue], ['new-image', 'VERIFIED_SUCCESS', 'in-library']);
    assert.deepEqual(res.restore, [], 'a create is not undone by this command');
    assert.deepEqual(res.notes.filter((n) => /restore is empty on purpose/.test(n)).length, 1, 'said once, not once per run');
    assert.equal(res.upload.outcome, 'ACCEPTED_UNVERIFIED', 'the upload step\'s own outcome, from its answer alone: an unbound upload has no independent read-back, the library row is the proof of the whole (the item above says what the row proved)');
    assert.deepEqual(res.upload.imageMode, { value: 3, text: '横版大图' });
    assert.equal(res.upload.webUri, variant.imageWebUri);
    assert.deepEqual(res.upload.answeredSize, { width: 1920, height: 1080 });
    assert.equal(res.bind.sent, true);
    assert.deepEqual(Object.keys(res.upload.answerShape.data).sort(), ['images', 'originHeight', 'originRatio', 'originWidth']);
    assert.deepEqual(res.upload.request.body.Filedata, { file: 'fidelity.png', type: 'image/png', bytes: bytes.length }, 'the upload request as the result shows it: no content');
    assert.deepEqual(res.request, res.upload.request, 'the top-level request is the upload, the first write, as in a preview');
    assert.equal(res.request.path, PATHS.upload);
    assert.equal(res.bind.request.path, PATHS.bind, 'the bind\'s request is under bind');
    assert.deepEqual(res.bind.request.body.vids[0].original_image_uri, '<signUrl.mainUrl of the upload answer: a signed URL, not printed>');
    assert.match(res.note, /request: what was sent/);
    assert.deepEqual(Object.keys(res.createdRow).sort(), ['fileName', 'height', 'imageMode', 'materialId', 'width']);
    assert.equal(res.createdRow.fileName, '主图一');
    assert.equal(res.undo, `qianchuan material-delete --type image --id ${res.createdRow.materialId} (a separate command; the delete cannot be undone)`);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    // the platform really holds one new image, first in its listing (newest first)
    assert.equal(state.images.length, 4);
    assert.deepEqual([state.images[0].fileName, state.images[0].imageUris[0]], ['主图一', variant.imageWebUri]);
    assert.equal(state.uploads.length, 1);
    assert.equal(state.binds.length, 1);
    noSecrets(r);
    assert.equal(r.out.includes(bytes.toString('base64').slice(0, 30)), false, 'the file is not in the result');
});

test('every mode of the 图片库 binds ITS OWN variant: each file goes to the mode its ratio names, and the uri, the signed url and the name that are bound are that variant\'s', async () => {
    for (const [w, h, mode] of [[1920, 1080, 3], [1080, 1920, 16], [456, 300, 2], [900, 900, 155], [600, 800, 216]]) {
        const bytes = pngBytes(w, h, mode);
        const r = await go(['--file', file(`m${mode}.png`, bytes), '--execute']);
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        const variant = variantOf(bytes, mode);
        assert.equal(JSON.parse(binds(r)[0].body).vids[0].web_uri, variant.imageWebUri, `mode ${mode}`);
        assert.equal(JSON.parse(binds(r)[0].body).vids[0].original_image_uri, variant.signUrl.mainUrl, `mode ${mode}`);
        assert.equal(r.json().upload.imageMode.value, mode);
        assert.equal(r.json().createdRow.imageMode, mode);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', `mode ${mode}`);
    }
});

// ---- the upload answer is the page's to judge: what does not fit its rules ends the run before a bind ------------------------------------------------------------

/** After an upload that ended the run: nothing was bound, the library was not even read, one upload, no bind. */
function assertEndedAtUpload(r, { writes = 1 } = {}) {
    assert.equal(uploads(r).length, writes, 'one upload');
    assert.deepEqual(binds(r), [], 'nothing was bound');
    assert.deepEqual(reads(r), [], 'the library was not read: there is nothing to bind');
    assert.equal(r.json().bind.sent, false);
    assert.equal(r.state.binds.length, 0);
}

test('an answer that fits no rule of the page (a ratio no mode has, a ratio that is text, a size out of range, no variant) ends the run FAILED with the page\'s own words — nothing bound, the upload is said to have happened', async () => {
    const cases = [
        ['noMode', pngBytes(900, 900), 'no-mode', '图片尺寸比例不符合规范，请进行裁剪'],
        ['ratioText', pngBytes(900, 900), 'no-mode', '图片尺寸比例不符合规范，请进行裁剪'],
        ['bigFirst', pngBytes(900, 900), 'size', '图片文件大小不符合规范，请检查后重新上传'],
        ['novariant', pngBytes(900, 900), 'no-variant', '图片尺寸比例不符合规范，请进行裁剪'],
        ['nouri', pngBytes(900, 900), 'no-variant', '图片尺寸比例不符合规范，请进行裁剪'],
    ];
    for (const [breakName, bytes, code, words] of cases) {
        const r = await go(['--file', file(`refused-${breakName}.png`, bytes), '--execute'], freshAssets({ uploadBreak: breakName }));
        assert.equal(r.code, 1, breakName);
        assert.equal(item(r).outcome, 'FAILED', breakName);
        assert.equal(item(r).targetId, 'new-upload');
        assert.match(item(r).detail, new RegExp(`does not fit the page's own rules \\(${code}\\): ${words}\\. Nothing was bound`), breakName);
        assert.equal(r.json().upload.pageRule, code);
        assert.equal(r.json().upload.words, words);
        assert.equal(r.json().platformWrites, 1, 'the upload reached the platform');
        assert.equal(r.json().next, undefined, 'a refusal by rule needs no "look first" hint: the file is in no list');
        assertEndedAtUpload(r);
        assert.equal(r.state.images.length, 3, breakName);
    }
    // a size the mode does not take, by the local file: 1000x562 is the 16:9 ratio but narrower than the 1280 the mode needs
    const narrow = await go(['--file', file('narrow.png', pngBytes(1000, 562)), '--execute']);
    assert.equal(narrow.code, 1);
    assert.match(item(narrow).detail, /\(width\): 图片尺寸（ 宽度 ）不符合规范，请检查后重新上传/);
    assert.deepEqual(narrow.json().upload.answeredSize, undefined);
    assertEndedAtUpload(narrow);
    // the preview says up front that no mode plausibly fits
    const hint = await go(['--file', file('odd.png', pngBytes(1000, 562))]);
    assert.match(hint.err, /none of the 图片库's image modes plausibly fits it/);
    assert.deepEqual(hint.json().file.plausibleImageModes, []);
    assert.equal(hint.code, 0, 'a hint, never a refusal: the platform decides');
});

test('an answer that is not the shape the page reads ends the run INDETERMINATE (the file may be on the platform): nothing bound, and the result says to look before uploading again', async () => {
    for (const breakName of ['noimages', 'emptyImages', 'nodims', 'zeroHeight', 'noRatio', 'nosign', 'imageNotObject', 'nodata']) {
        const r = await go(['--file', file(`unreadable-${breakName}.png`, pngBytes(900, 900)), '--execute'], freshAssets({ uploadBreak: breakName }));
        assert.equal(r.code, 1, breakName);
        assert.equal(item(r).outcome, 'INDETERMINATE', breakName);
        assert.match(item(r).detail, /the answer could not be read|structurally inconsistent|could not be attributed|no usable|cannot be attributed/i, `${breakName}: ${item(r).detail}`);
        assert.match(r.err, /OUTCOME_UNKNOWN/, breakName);
        assert.match(r.json().next, /the upload may have reached the platform: nothing is bound; read the library/, breakName);
        assertEndedAtUpload(r);
    }
    const r = await go(['--file', file('unreadable-detail.png', pngBytes(900, 900)), '--execute'], freshAssets({ uploadBreak: 'nodims' }));
    assert.match(item(r).detail, /originWidth is missing or is not a positive number/);
});

test('the platform refuses the upload with its own words (no upload permission, a plain refusal): FAILED with them, an account id they repeat masked, no bind, one upload — never retried', async () => {
    for (const [mode, words] of [['refuse-perm', /code 40002 — 当前无上传权限/], ['refuse', /code 40001 — 操作失败 <digits>/]]) {
        const r = await go(['--file', file(`perm-${mode}.png`, pngBytes(900, 900)), '--execute'], freshAssets({ upload: mode }));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'FAILED', mode);
        assert.match(item(r).detail, /the platform refused this write and said why/, mode);
        assert.match(item(r).detail, words, mode);
        assert.equal(r.json().next, undefined);
        assertEndedAtUpload(r);
        noSecrets(r);
    }
});

test('an upload whose answer is lost, empty, a wall or a login: INDETERMINATE (or the stop the platform asked for), never a bind, never a second upload, and nothing read afterwards', async () => {
    const lost = await go(['--file', file('lost.png', pngBytes(900, 900)), '--execute'], freshAssets({ upload: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost).outcome, 'INDETERMINATE');
    assert.equal(lost.json().platformWrites, 1);
    assert.match(lost.json().next, /may have reached the platform/);
    assertEndedAtUpload(lost);
    const empty = await go(['--file', file('empty.png', pngBytes(900, 900)), '--execute'], freshAssets({ upload: 'empty' }));
    assert.equal(empty.code, 1);
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assertEndedAtUpload(empty);
    const wall = await go(['--file', file('wall.png', pngBytes(900, 900)), '--execute'], freshAssets({ upload: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.match(wall.err, /RISK_CONTROL.*The write was sent/);
    assertEndedAtUpload(wall);
    assert.equal(wall.seen.at(-1), `POST ${PATHS.upload}`, 'nothing was read after the wall');
    const login = await go(['--file', file('login.png', pngBytes(900, 900)), '--execute'], freshAssets({ upload: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assertEndedAtUpload(login);
});

// ---- the bind: one send, the library as its proof --------------------------------------------------------------------------------------------------------------

/** A file that leads to mode 155 (900x900) — the library rows of the fake platform have made-up fields of their own. */
const square = (name = 'sq.png', extra = 0) => file(name, pngBytes(900, 900, extra));

test('the bind is sent ONCE whatever comes back, and what the library shows decides the verdict: refused → FAILED (a re-read confirms nothing moved), applied but the answer lost or empty → OBSERVED_DESIRED_STATE, accepted but not applied → ACCEPTED_UNVERIFIED', async () => {
    const refuse = await go(['--file', square('b-refuse.png'), '--execute'], freshAssets({ bind: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(refuse).detail, /A later read confirms the value did not change/);
    assert.equal(binds(refuse).length, 1, 'never retried (the page retries the bind three times; this tool does not)');
    assert.equal(refuse.state.images.length, 3);
    assert.equal(refuse.json().createdRow, undefined);
    assert.equal(refuse.json().undo, undefined);
    assert.equal(refuse.json().upload.outcome, 'ACCEPTED_UNVERIFIED');
    noSecrets(refuse);
    for (const mode of ['lost', 'empty']) {
        const r = await go(['--file', square(`b-${mode}.png`), '--execute'], freshAssets({ bind: mode }));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(binds(r).length, 1, `${mode}: one bind`);
        assert.equal(r.state.images.length, 4, `${mode}: the fake platform did apply it`);
        assert.match(r.err, /OUTCOME_UNKNOWN/, mode);
        assert.match(r.json().undo, /^qianchuan material-delete --type image --id 10000000000000/, `${mode}: the row is there, so the way to take it back is named`);
    }
    const ignored = await go(['--file', square('b-ignored.png'), '--execute'], freshAssets({ bind: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read shows \(no new row with the uploaded web uri in the rows read\), not the requested in-library/);
    assert.equal(ignored.json().undo, undefined, 'nothing was seen, so nothing is offered to delete');
    assert.match(ignored.json().next, /read the library before anything else.*Do NOT run this command again first/);
    assert.equal(binds(ignored).length, 1);
    // the platform's list lags (the page waits 2 s before it refreshes its own; the first real run read at once and the row was not there yet): the read-back is repeated after a wait — reads only
    const lag = await go(['--file', square('b-lag.png'), '--execute'], freshAssets({ bind: 'lag' }));
    assert.equal(lag.code, 0, lag.err);
    assert.deepEqual(bothItems(lag), [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'VERIFIED_SUCCESS']]);
    assert.equal(reads(lag).length, 3, 'the library before the bind, then the read-back twice: the row was not there at once');
    assert.deepEqual(lag.waits, [2500], 'one wait of 2.5 s between the two read-backs');
    assert.equal(lag.json().library.afterWindow.reads, 2, 'the result says how many reads it took');
    assert.equal(binds(lag).length, 1, 'the bind was sent once');
    assert.equal(uploads(lag).length, 1, 'and the upload once');
    // a list that lags for longer than the waits cover: the window is read four times in all, every wait is used, and the run ends as it always ended — nothing seen, nothing offered to delete
    const slow = await go(['--file', square('b-slow.png'), '--execute'], freshAssets({ bind: 'slowlag' }));
    assert.equal(slow.code, 1);
    assert.deepEqual(bothItems(slow), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'ACCEPTED_UNVERIFIED']]);
    assert.equal(reads(slow).length, 5, 'the library before the bind and four read-backs');
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.equal(slow.json().library.afterWindow.reads, 4);
    assert.equal(binds(slow).length, 1, 'never a second bind, however long the wait');
    assert.equal(slow.json().undo, undefined);
    assert.match(slow.json().next, /Do NOT run this command again first/);
    // what is not waited for: a bind the platform refused (nothing was applied), and a read-back that shows the row at once
    assert.deepEqual(refuse.waits, []);
    assert.equal(reads(refuse).length, 2, 'the library before the bind and one read-back');
    const fine = await go(['--file', square('b-fine.png'), '--execute'], freshAssets());
    assert.deepEqual(fine.waits, []);
    assert.equal(fine.json().library.afterWindow.reads, undefined, 'a single read-back says nothing about reads');
    const lost = await go(['--file', square('b-lost-now.png'), '--execute'], freshAssets({ bind: 'lost' }));
    assert.deepEqual(lost.waits, [], 'a lost answer whose row is there at once is not waited for either');
    // a bind whose answer was lost (the outcome unknown, not a refusal) may show in the library a moment later: it IS waited for, and what the read finds is the verdict
    const lostLag = await go(['--file', square('b-lost-lag.png'), '--execute'], freshAssets({ bind: 'lostlag' }));
    assert.deepEqual(lostLag.waits, [2500]);
    assert.equal(item(lostLag).outcome, 'OBSERVED_DESIRED_STATE', 'the row is there, the answer was lost: observed, not verified');
    assert.equal(binds(lostLag).length, 1);
});

test('a wall or a login in the bind ends the run with its exit code and the outcome of the upload before it; a status_code 0 whose message is not "success" is read as not done', async () => {
    const wall = await go(['--file', square('b-wall.png'), '--execute'], freshAssets({ bind: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(binds(wall).length, 1);
    assert.equal(wall.json().upload.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(wall.seen.at(-1), `POST ${PATHS.bind}`, 'nothing was read after the wall');
    const login = await go(['--file', square('b-login.png'), '--execute'], freshAssets({ bind: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    // the page reads `message === "success"` as done; the platform said status_code 0 and another message, and applied it: the row is the only proof
    const odd = await go(['--file', square('b-odd.png'), '--execute'], freshAssets({ bind: 'badmessage' }));
    assert.equal(odd.code, 1);
    assert.equal(item(odd).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(odd).detail, /the answer says "fail", not "success", which is what the page reads as done/);
    assert.equal(odd.state.images.length, 4);
});

test('the read-back wants exactly the requested image: another name, another size or two new rows with the uri is not a success', async () => {
    const renamed = await go(['--file', square('b-rename.png'), '--name', '原名', '--execute'], freshAssets({ bind: 'rename' }));
    assert.equal(item(renamed).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(renamed).detail, /a later read shows in-library \(but its name is not the requested one\), not the requested in-library/);
    assert.equal(renamed.json().createdRow.fileName, '原名-改');
    const resized = await go(['--file', square('b-resize.png'), '--execute'], freshAssets({ bind: 'resize' }));
    assert.match(item(resized).detail, /in-library \(but its size is not the answered one\)/);
    const dup = await go(['--file', square('b-dup.png'), '--execute'], freshAssets({ bind: 'dup' }));
    assert.equal(item(dup).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(dup).detail, /\(2 new rows carry the uploaded web uri\)/);
    assert.equal(dup.json().createdRow, undefined, 'two candidates: nothing is named as the one to delete');
    assert.equal(dup.json().undo, undefined);
});

test('an image whose uploaded uri is already in the library is not bound twice — but the upload POST LEFT, and the headline says so: UNCERTAIN (never NO_CHANGE with no write), platformWrites 1, the bind NO_CHANGE_NEEDED, the row named', async () => {
    const bytes = pngBytes(900, 900, 5);
    const uri = uploadData(bytes).images.find((x) => x.usedImageMode === 155).imageWebUri;
    const state = freshAssets({ dedupe: true });
    state.images.unshift(image(77, { imageUris: [uri], fileName: '已有的图' }));
    const r = await go(['--file', file('same.png', bytes), '--execute'], state);
    const res = r.json();
    assert.equal(uploads(r).length, 1, 'the upload request left');
    assert.deepEqual(binds(r), [], 'the bind was not sent');
    // the review finding: the headline ignored the upload POST (overall NO_CHANGE, platformWrites 0, wroteToPlatform false, exit 0)
    assert.equal(res.platformWrites, 1, 'the upload was written');
    assert.equal(res.platformWrites, writesOf(r).length);
    assert.equal(res.summary.wroteToPlatform, true);
    assert.notEqual(res.overall, 'NO_CHANGE');
    assert.equal(res.overall, 'UNCERTAIN');
    assert.equal(r.code, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.deepEqual(bothItems(r), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'NO_CHANGE_NEEDED']]);
    assert.match(res.items[0].detail, /the library already held an image that carries this web uri before the bind step \(see alreadyInLibrary\), so the bind step sent nothing and no new row exists to prove the upload; the upload request itself WAS sent/);
    assert.equal(res.upload.platformWrites, 1, 'the upload was');
    assert.equal(res.upload.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(res.bind.sent, false);
    assert.equal(state.images.length, 4, 'nothing new in the library');
    assert.equal(res.alreadyInLibrary.length, 1);
    assert.equal(res.alreadyInLibrary[0].fileName, '已有的图');
    assert.match(res.next, /already in the library \(see alreadyInLibrary\): nothing was bound and no new row appeared\. The upload request itself was sent and accepted/);
    assert.equal(res.undo, undefined, 'no new row, nothing to take back');
    assert.equal(res.moduleFields, undefined, 'the command\'s own fields clash with none of the run\'s');
    assert.match(res.note, /request: what was sent/, 'the upload request is the one on record');
});

test('the headline speaks for BOTH writes in every run that reaches the bind: platformWrites is what the platform saw, wroteToPlatform is true, the upload is an item of its own, and no row reads kinder than it is', async () => {
    const cases = [
        // [bind mode, expected items, exit code, platformWrites]
        ['refuse', [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'FAILED']], 1, 'UNCERTAIN'],
        ['ignored', [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'ACCEPTED_UNVERIFIED']], 1, 'UNCERTAIN'],
        ['lag', [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'VERIFIED_SUCCESS']], 0, 'VERIFIED'],
        ['slowlag', [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'ACCEPTED_UNVERIFIED']], 1, 'UNCERTAIN'],
        ['dup', [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'ACCEPTED_UNVERIFIED']], 1, 'UNCERTAIN'],
        // the row is there, so the UPLOAD is proven; the bind's answer was not clean (or the name differs), so the bind is not a success
        ['lost', [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'OBSERVED_DESIRED_STATE']], 1, 'UNCERTAIN'],
        ['empty', [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'OBSERVED_DESIRED_STATE']], 1, 'UNCERTAIN'],
        ['badmessage', [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'OBSERVED_DESIRED_STATE']], 1, 'UNCERTAIN'],
        ['rename', [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'ACCEPTED_UNVERIFIED']], 1, 'UNCERTAIN'],
        ['ok', [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'VERIFIED_SUCCESS']], 0, 'VERIFIED'],
    ];
    for (const [mode, items, code, overall] of cases) {
        const r = await go(['--file', square(`h-${mode}.png`, 40), '--execute'], freshAssets({ bind: mode }));
        const res = r.json();
        assert.deepEqual(bothItems(r), items, mode);
        assert.equal(r.code, code, `${mode}: ${r.err}`);
        assert.equal(res.overall, overall, mode);
        assert.equal(res.platformWrites, writesOf(r).length, `${mode}: platformWrites is the number of writes the platform saw`);
        assert.equal(res.platformWrites, 2, mode);
        assert.equal(res.summary.wroteToPlatform, true, mode);
        assert.equal(res.request.path, PATHS.upload, `${mode}: the top-level request is the upload`);
        assert.equal(res.bind.request.path, PATHS.bind, `${mode}: the bind's request is under bind`);
        assert.equal(res.restore.length, 0);
    }
    // the platform's walls and logins met by the bind: the stop and its exit code, both writes counted, the upload before it
    for (const [mode, code, kind] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
        const r = await go(['--file', square(`h-${mode}.png`, 41), '--execute'], freshAssets({ bind: mode }));
        assert.equal(r.code, code, mode);
        assert.equal(r.json().stop.kind, kind);
        assert.equal(r.json().stop.requestSent, true);
        assert.equal(r.json().platformWrites, 2, `${mode}: the upload and the bind left`);
        assert.equal(r.json().items[0].targetId, 'new-upload');
        assert.equal(r.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
        assert.equal(r.json().items.at(-1).outcome, 'INDETERMINATE');
    }
    // the runs that end at the upload keep their single item: one write, counted
    for (const breakName of ['noMode', 'bigFirst']) {
        const r = await go(['--file', file(`h-end-${breakName}.png`, pngBytes(900, 900, 42)), '--execute'], freshAssets({ uploadBreak: breakName }));
        assert.deepEqual(bothItems(r), [['new-upload', 'FAILED']]);
        assert.equal(r.json().platformWrites, 1);
        assert.equal(r.json().platformWrites, writesOf(r).length);
    }
});

test('combineRuns: the headline of two runs — counts added, items in order, the upload proven only by a row, the stop and anomalies carried, sentAsDescribed judged over the runs that sent', () => {
    const item = (targetId, outcome, extra = {}) => ({ targetKind: 'id', targetId, outcome, detail: `${targetId} ${outcome}`, ...extra });
    const run = (items, extra = {}) => ({ items, executed: true, platformWrites: 1, anomalies: [], restore: [], stop: null, notes: ['restore is empty on purpose'], ...extra });
    const upload = () => run([item('new-upload', 'ACCEPTED_UNVERIFIED', { detail: 'accepted by the platform; not yet re-read' })], {
        request: { method: 'POST', path: '/u' }, sentAsDescribed: true, anomalies: ['u anomaly'], restore: [{ targetId: 'new-upload', to: null, from: 'uploaded' }],
    });
    const how = { proof: 'proved by the row', unproven: 'not proven' };
    // proven: the upload item is VERIFIED_SUCCESS and the rollup is VERIFIED
    const good = up.combineRuns(upload(), run([item('new-image', 'VERIFIED_SUCCESS')], { request: { method: 'POST', path: '/b' }, sentAsDescribed: true }), how);
    assert.deepEqual(good.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'VERIFIED_SUCCESS'], ['new-image', 'VERIFIED_SUCCESS']]);
    assert.equal(good.items[0].detail, 'proved by the row');
    assert.equal(good.summary.overall, 'VERIFIED');
    assert.equal(good.platformWrites, 2);
    assert.equal(good.summary.wroteToPlatform, true);
    assert.deepEqual(good.request, { method: 'POST', path: '/u' }, 'the upload is the top-level request');
    assert.equal(good.sentAsDescribed, true);
    assert.deepEqual(good.notes, ['restore is empty on purpose'], 'the same note of both runs once');
    assert.equal(good.executed, true);
    assert.deepEqual(good.anomalies, ['u anomaly'], 'what either run found odd is kept');
    assert.deepEqual(good.restore, [{ targetId: 'new-upload', to: null, from: 'uploaded' }], 'what either run can give back is kept');
    // not proven: the upload stays ACCEPTED_UNVERIFIED, says why, and the rollup cannot read kinder
    const bad = up.combineRuns(upload(), run([item('new-image', 'VERIFIED_SUCCESS')]), { proof: null, unproven: 'no row' });
    assert.equal(bad.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(bad.items[0].detail, /not yet re-read — no row$/);
    assert.equal(bad.summary.overall, 'UNCERTAIN');
    // a bind that sent nothing (already in the library): one write, the rollup is not NO_CHANGE
    const dedupe = up.combineRuns(upload(), run([item('new-image', 'NO_CHANGE_NEEDED')], { platformWrites: 0, notes: undefined }), { proof: null, unproven: 'already there' });
    assert.equal(dedupe.platformWrites, 1);
    assert.notEqual(dedupe.summary.overall, 'NO_CHANGE');
    assert.equal(dedupe.summary.wroteToPlatform, true);
    assert.equal(dedupe.sentAsDescribed, true, 'only the run that sent counts');
    // a wall in the bind is the combined run's stop; anomalies of both are kept; a request that differs from its description in either run says so
    const stop = { kind: 'wall', requestSent: true, message: 'm' };
    const walled = up.combineRuns(upload(), run([item('new-image', 'INDETERMINATE')], { stop, anomalies: ['b anomaly'], sentAsDescribed: false }), how);
    assert.deepEqual(walled.stop, stop);
    assert.deepEqual(walled.anomalies, ['u anomaly', 'b anomaly'], 'both runs\' anomalies, the upload\'s first');
    assert.equal(walled.sentAsDescribed, false);
    assert.equal(walled.items[0].outcome, 'VERIFIED_SUCCESS', 'a row that proves the upload is not needed to be the bind\'s success');
    // a stop that only the upload run carries is kept too (the bind's wins when both have one)
    const upStop = { kind: 'login', requestSent: false, message: 'u' };
    assert.deepEqual(up.combineRuns(run([item('new-upload', 'ACCEPTED_UNVERIFIED')], { stop: upStop }), run([item('new-image', 'NO_CHANGE_NEEDED')], { platformWrites: 0 }), how).stop, upStop);
    assert.deepEqual(up.combineRuns(run([item('new-upload', 'ACCEPTED_UNVERIFIED')], { stop: upStop }), run([item('new-image', 'INDETERMINATE')], { stop }), how).stop, stop);
    assert.equal(good.stop, null, 'no stop at all is null');
    // an upload item that is not ACCEPTED_UNVERIFIED is passed through untouched
    const odd = up.combineRuns(run([item('new-upload', 'FAILED')]), run([item('new-image', 'NO_CHANGE_NEEDED')], { platformWrites: 0 }), how);
    assert.equal(odd.items[0].outcome, 'FAILED');
});

// ---- between the two writes, and around them ---------------------------------------------------------------------------------------------------------------------

test('a library read that fails between the two writes must not lose the upload: the result is printed with the upload\'s outcome and says the bind was not made — a wall ends it with 76', async () => {
    const broken = freshAssets({ listBroken: () => ({ status_code: 0, message: 'success', data: {} }) });
    const r = await go(['--file', square('w-broken.png'), '--execute'], broken);
    assert.equal(r.code, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.json().platformWrites, 1, 'the upload is counted');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.json().bind.reason, /the library could not be read before the bind \(.*SCHEMA_MISMATCH|the library could not be read before the bind \(.*shape/s);
    assert.match(r.json().next, /the upload reached the platform and is bound to nothing/);
    assert.deepEqual(binds(r), []);
    assert.equal(r.json().upload.outcome, 'ACCEPTED_UNVERIFIED');
    const wall = freshAssets({ listBroken: () => ({ __raw: { sent: true, status: 429, text: '{}', headerNames: [] } }) });
    const w = await go(['--file', square('w-wall.png'), '--execute'], wall);
    assert.equal(w.code, 76);
    assert.equal(w.json().stop.kind, 'wall');
    assert.equal(w.json().stop.requestSent, false, 'the stop was met by a read; the write before it went out');
    assert.match(w.err, /A write was sent earlier in this run/);
    assert.equal(w.json().upload.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(binds(w), []);
});

test('the read-back after a bind that fails to read is kept as the bind\'s outcome: the write was sent, the rows say what they say — never lost', async () => {
    // the library answers the first read and breaks on the second (the read-back): the bind was sent and is ACCEPTED_UNVERIFIED with the reason
    let n = 0;
    const state = freshAssets({ listBroken: () => { n += 1; return n === 2 ? { status_code: 0, message: 'success', data: {} } : undefined; } });
    const r = await go(['--file', square('rb.png'), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(binds(r).length, 1);
    assert.match(item(r).detail, /verification read failed/);
    assert.equal(r.json().platformWrites, 2, 'both writes are counted: the upload and the bind');
    assert.deepEqual(bothItems(r), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-image', 'ACCEPTED_UNVERIFIED']], 'no read-back, so nothing proves the upload either');
    assert.match(r.json().items[0].detail, /the bind step's read-back of the library did not show exactly one new row that carries this web uri, so the upload is not proven either/);
    assert.equal(state.images.length, 4, 'the fake platform did apply the bind');
});

test('another login than expected: 79, and NOTHING else is sent — not the upload, not a read', async () => {
    const state = freshAssets({ shop: '9100000000000002' });
    const r = await go(['--file', square('id.png'), '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.uploads.length, 0);
    assert.equal(state.binds.length, 0);
});

test('without --expect-* a real upload says so once and still goes out (the tool adds no gate); a run over a library longer than --max-pages reads only what it was told and says the window did not reach the end', async () => {
    const plain = await go(['--file', square('nx.png'), '--execute']);
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
    // 120 rows in the library, --max-pages 1: the window is 50 rows and is not the end of the library; the new row lands first, so the bind is still read back
    const many = freshAssets({ images: Array.from({ length: 120 }, (_, i) => image(1000 + i)) });
    const r = await go(['--file', square('window.png'), '--execute', '--max-pages', '1'], many);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().library.beforeWindow, { pages: 1, complete: false });
    assert.deepEqual(r.json().library.afterWindow, { pages: 1, complete: false });
    assert.equal(reads(r).length, 2);
    assert.equal(reads(r).every((x) => x.query.page === '1'), true, 'only the first page was read, twice');
    // and without a limit the window is three pages, read to their end when the library is that short
    const short = await go(['--file', square('window2.png'), '--execute'], freshAssets());
    assert.deepEqual(short.json().library.beforeWindow, { pages: 1, complete: true });
});

test('a library that repeats a row between pages was not read to its end: the window says so (repeatedRows) — while a NEW row that the read did find is still found', async () => {
    // page 2 starts with the last row of page 1 again: the pages shifted while they were read
    const rows = Array.from({ length: 60 }, (_, i) => image(2000 + i));
    const state = freshAssets({
        images: rows,
        listBroken: (kind, url) => {
            if (kind !== 'image' || url.searchParams.get('page') !== '2') return undefined;
            return { status_code: 0, message: 'success', data: { personalPictures: [rows[49], ...rows.slice(50)], total: '60', hasMore: false, isHitWhiteList: false } };
        },
    });
    const r = await go(['--file', square('repeat.png'), '--execute', '--max-pages', '2'], state);
    assert.equal(r.json().library.beforeWindow.repeatedRows, 1);
    assert.equal(r.json().library.beforeWindow.complete, false);
    assert.equal(r.json().library.afterWindow.repeatedRows, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', 'the repeated row hides nothing about a row that was found: the new one is at the top');
});

test('a JPEG goes as image/jpeg with its own name; the library name defaults to the file\'s name; the extension in any case is taken', async () => {
    const bytes = jpegBytes(600, 800, 17);
    const r = await go(['--file', file('Photo.JPG', bytes), '--execute']);
    assert.equal(r.code, 0, r.err);
    const [u] = uploads(r);
    assert.deepEqual([u.multipart.parts[0].value, u.multipart.parts[2].file.type, u.multipart.parts[2].file.name], ['Photo.JPG', 'image/jpeg', 'Photo.JPG']);
    assert.equal(JSON.parse(binds(r)[0].body).vids[0].file_name, 'Photo.JPG');
    assert.equal(r.json().upload.imageMode.value, 216);
    assert.equal(r.json().file.format, 'jpeg');
});

// ---- the page transport of this repository --------------------------------------------------------------------------------------------------------------------------

// Whether the repository's page transport declares the file-body support of the shared change SC-1 (test/qianchuan-asset-transport.test.mjs checks that it declares it exactly
// when the code that runs in the page can build it). The next two tests are the two states of the tree; one of them runs.
const declares = Object.getOwnPropertyDescriptor(PageTransport.prototype, 'supportsMultipart') !== undefined;

test('the repository\'s own page transport (real, not this file\'s double): where it cannot send a file the target is blocked and NOTHING is sent — a preview says so, a run fails closed', { skip: declares && 'SC-1 is applied: the page transport declares file bodies (the next test)' }, async () => {
    const path = square('real.png');
    const preview = await go(['--file', path], freshAssets(), { real: true });
    assert.equal(preview.code, 0, preview.err);
    assert.match(item(preview).detail, /blocked \(the page transport of this build cannot send a file body/);
    assert.equal(preview.json().transportCapability.fileBody, false);
    const run = await go(['--file', path, '--execute'], freshAssets(), { real: true });
    assert.equal(run.code, 1);
    assert.equal(item(run).outcome, 'FAILED');
    assert.equal(item(run).notSent, true);
    assert.equal(run.json().platformWrites, 0);
    assert.deepEqual(run.factory.sent, [], 'the real transport was asked for nothing');
    assert.equal(run.factory.transports[0].requests, 0);
});

test('once the page transport can send a file (shared change SC-1) the same command runs over it: the upload carries the multipart the page builds, and the flow ends VERIFIED_SUCCESS', { skip: !declares && 'SC-1 is not applied in this tree (the previous test is the one that runs)' }, async () => {
    const bytes = pngBytes(1920, 1080, 9);
    const r = await go(['--file', file('real-sc1.png', bytes), '--execute'], freshAssets(), { real: true });
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const [u] = uploads(r);
    assert.ok(Buffer.from(u.multipart.parts[2].file.base64, 'base64').equals(bytes));
    assert.equal(u.headers.some(([k]) => k.toLowerCase() === 'content-type'), false, 'no Content-Type of ours: the browser writes the multipart one');
});

// ---- the two decisions that the runs above only reach in one way each, tested on their own ------------------------------------------------------------------------

test('bindDecision: the bind follows ONLY an upload step that ended in an accepted upload the page\'s rules accept — never a stop, a failure, an answer left in doubt or a refused answer', () => {
    const run = (outcome, stop = null) => ({ items: [{ outcome }], stop });
    const ok = { kind: 'ok' };
    assert.deepEqual(up.bindDecision(run('ACCEPTED_UNVERIFIED'), ok), { proceed: true, reason: null });
    for (const outcome of ['FAILED', 'INDETERMINATE', 'PREVIEW', 'STATE_CONFLICT', 'NO_CHANGE_NEEDED', 'OBSERVED_DESIRED_STATE', 'VERIFIED_SUCCESS', 'CHANGED_WITH_SIDE_EFFECT']) {
        const d = up.bindDecision(run(outcome), ok);
        assert.equal(d.proceed, false, outcome);
        assert.match(d.reason, new RegExp(`ended ${outcome}`), outcome);
    }
    assert.equal(up.bindDecision(run('ACCEPTED_UNVERIFIED', { kind: 'wall' }), ok).proceed, false, 'a wall');
    assert.match(up.bindDecision(run('ACCEPTED_UNVERIFIED', { kind: 'login' }), ok).reason, /wall or a login problem/);
    for (const judged of [null, undefined, { kind: 'refused' }, { kind: 'unreadable' }]) assert.equal(up.bindDecision(run('ACCEPTED_UNVERIFIED'), judged).proceed, false, JSON.stringify(judged));
    assert.match(up.bindDecision(run('ACCEPTED_UNVERIFIED'), { kind: 'refused' }).reason, /does not fit the page's rules/);
});

test('observeBind: only a row that is NEW (not in the window read before the bind) and carries the uploaded uri counts; a name or a size that reads differently is said, never accepted', () => {
    const row = (n, over = {}) => image(n, { imageUris: [`tos-cn-i-test/u${n}`], fileName: `图${n}`, width: 500, height: 600, imageMode: 155, ...over });
    const judged = { webUri: 'tos-cn-i-test/u9', width: 500, height: 600 };
    const win = (rows, over = {}) => ({ rows, pages: 1, complete: true, repeated: 0, ...over });
    const before = win([row(1), row(2)]);
    // a new row with the uri and everything as asked
    const good = up.observeBind({ before, after: win([row(9, { imageUris: [judged.webUri], fileName: '图九' }), row(1), row(2)]), judged, name: '图九' });
    assert.equal(good.value, 'in-library');
    assert.deepEqual(good.row, { materialId: String(image(9).materialid), fileName: '图九', imageMode: 155, width: 500, height: 600 });
    // the same uri on a row that was already there is not this write's row
    const old = row(3, { imageUris: [judged.webUri], fileName: '图九' });
    const stale = up.observeBind({ before: win([old, row(1)]), after: win([old, row(1)]), judged, name: '图九' });
    assert.equal(stale.value, '(no new row with the uploaded web uri in the rows read)');
    assert.equal(stale.row, null);
    // a new row without the uri is not it either
    assert.equal(up.observeBind({ before, after: win([row(8), row(1), row(2)]), judged, name: '图八' }).row, null);
    // the name and the size are compared; unknown answered dimensions are not
    const fresh = (over) => win([row(9, { imageUris: [judged.webUri], fileName: '图九', ...over }), row(1), row(2)]);
    assert.equal(up.observeBind({ before, after: fresh({}), judged, name: '别的名字' }).value, 'in-library (but its name is not the requested one)');
    assert.equal(up.observeBind({ before, after: fresh({ width: 501 }), judged, name: '图九' }).value, 'in-library (but its size is not the answered one)');
    assert.equal(up.observeBind({ before, after: fresh({ width: 501, fileName: 'x' }), judged, name: '图九' }).value, 'in-library (but its name is not the requested one and its size is not the answered one)');
    assert.equal(up.observeBind({ before, after: fresh({ width: 501 }), judged: { ...judged, width: null, height: null }, name: '图九' }).value, 'in-library', 'no answered size: nothing to compare');
    // an incomplete window that shows nothing says so; two new rows are ambiguous
    assert.equal(up.observeBind({ before, after: win([row(1)], { complete: false }), judged, name: '图九' }).value, '(not seen: the rows read did not reach the end of the library)');
    assert.equal(up.observeBind({ before, after: win([row(9, { imageUris: [judged.webUri] }), row(10, { imageUris: [judged.webUri] })]), judged, name: '图九' }).value, '(2 new rows carry the uploaded web uri)');
});

test('the way back is named whenever the new row was found by its uri — this run\'s own row, even when the read-back found its name different — and never when no row was found', async () => {
    const renamed = await go(['--file', square('undo-rename.png'), '--name', '原名', '--execute'], freshAssets({ bind: 'rename' }));
    assert.equal(item(renamed).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(renamed.json().undo, /^qianchuan material-delete --type image --id \d+ \(a separate command; the delete cannot be undone\)$/);
    assert.equal(renamed.json().undo.includes(renamed.json().createdRow.materialId), true);
    const nothing = await go(['--file', square('undo-none.png'), '--execute'], freshAssets({ bind: 'ignored' }));
    assert.equal(nothing.json().undo, undefined);
    const refused = await go(['--file', square('undo-refused.png'), '--execute'], freshAssets({ bind: 'refuse' }));
    assert.equal(refused.json().undo, undefined);
});
