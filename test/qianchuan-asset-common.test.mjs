import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { EXIT } from '../src/errors.mjs';
import {
    ASSET_SHAPE_KEYS, ATLAS, IMAGE_MODES, IMAGE_MODE_FIELD, MAX_IMAGE_BYTES, PATHS, READ_BACK_WAITS_MS, TOOLS_APP_ID, assetShape, atlasImageProblem, bindImageBody, buildJsonPost, buildUploadRequest, carouselBody,
    describeUpload, fileSummary, imageInfo, judgeUploadAnswer, libraryName, plausibleModes, readImageFile, readPatiently,
} from '../src/commands/qianchuan/asset-common.mjs';
import { AAVID, CSRF, GFVERSION, SIGNED_URL_SECRET, atlas, image, jpegBytes, pngBytes, qcAuthOf, tempRoot, uploadData, writeFile } from './qianchuan-asset-helpers.mjs';

// The shared part of the upload commands: the file, the modes, the answer judged as the page judges it, the two kinds of request. Every file, id and number is made up.
const root = tempRoot('dy-asset-common-');
after(() => fs.rmSync(root, { recursive: true, force: true }));
const usage = (fn, pattern) => assert.throws(fn, (err) => err.exitCode === EXIT.USAGE && pattern.test(err.message), String(pattern));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };

test('imageInfo reads the header of a PNG and of a JPEG and nothing else: size and format, never pixels', () => {
    assert.deepEqual(imageInfo(pngBytes(800, 600)), { format: 'png', width: 800, height: 600 });
    assert.deepEqual(imageInfo(jpegBytes(1280, 720)), { format: 'jpeg', width: 1280, height: 720 });
    assert.deepEqual(imageInfo(jpegBytes(65535, 1)), { format: 'jpeg', width: 65535, height: 1 }, 'the 16-bit limit');
    // a progressive JPEG (SOF2), fill bytes before a marker, a comment and other segments before the frame header
    const progressive = jpegBytes(300, 200);
    progressive[progressive.indexOf(0xc0, 2)] = 0xc2;
    assert.deepEqual(imageInfo(progressive), { format: 'jpeg', width: 300, height: 200 });
    const comment = Buffer.from([0xff, 0xfe, 0x00, 0x06, 0x61, 0x62, 0x63, 0x64]);
    const filled = Buffer.concat([Buffer.from([0xff, 0xd8]), comment, Buffer.from([0xff, 0xff, 0xff]), jpegBytes(321, 123).subarray(2)]);
    assert.deepEqual(imageInfo(filled), { format: 'jpeg', width: 321, height: 123 });
    // not an image, or one whose header cannot be read
    for (const [label, buf] of [
        ['empty', Buffer.alloc(0)], ['text', Buffer.from('not an image at all, just words that are long enough to pass a length test')], ['a GIF', Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1')],
        ['a PNG cut inside IHDR', pngBytes(10, 10).subarray(0, 20)], ['a PNG with zero width', pngBytes(0, 10)], ['a PNG with zero height', pngBytes(10, 0)],
        ['a JPEG that ends before any frame', Buffer.from([0xff, 0xd8, 0xff, 0xd9])], ['a JPEG cut inside its frame header', jpegBytes(10, 10).subarray(0, 24)],
        ['a JPEG with zero width', jpegBytes(0, 10)], ['a JPEG whose segment length is 1', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00, 0x00])],
    ]) assert.equal(imageInfo(buf), null, label);
    const badFirstChunk = pngBytes(10, 10);
    badFirstChunk.write('IDAT', 12, 'latin1');
    assert.equal(imageInfo(badFirstChunk), null, 'IHDR must be the first chunk');
    assert.equal(imageInfo('a string'), null);
    assert.equal(imageInfo(null), null);
});

test('readImageFile: the file the page would take — facts with a hash, the content held apart and never part of a result', () => {
    const file = writeFile(root, 'photo.PNG', pngBytes(1280, 720, 40));
    const facts = readImageFile(file);
    assert.deepEqual(Object.keys(facts).sort(), ['fits', 'format', 'height', 'mime', 'name', 'path', 'ratio', 'sha256', 'size', 'width']);
    assert.deepEqual([facts.name, facts.format, facts.mime, facts.width, facts.height, facts.ratio, facts.fits], ['photo.PNG', 'png', 'image/png', 1280, 720, 1.78, [3]]);
    assert.equal(facts.size, fs.statSync(file).size);
    assert.equal(facts.sha256, sha256(fs.readFileSync(file)));
    assert.ok(Buffer.isBuffer(facts.bytes) && facts.bytes.equals(fs.readFileSync(file)));
    assert.equal(Object.keys(facts).includes('bytes'), false, 'not enumerable');
    assert.equal(JSON.stringify(facts).includes(facts.bytes.toString('base64').slice(0, 20)), false, 'a JSON of the facts cannot carry the file');
    assert.deepEqual(Object.keys(fileSummary(facts)).sort(), ['bytes', 'format', 'height', 'name', 'plausibleImageModes', 'ratio', 'sha256', 'width']);
    assert.equal(JSON.stringify(fileSummary(facts)).includes(root), false, 'a result never names the directory');
    const jpg = readImageFile(writeFile(root, 'a.jpg', jpegBytes(600, 800)));
    const jpeg = readImageFile(writeFile(root, 'b.JPEG', jpegBytes(600, 800)));
    assert.deepEqual([jpg.format, jpg.mime, jpeg.format, jpeg.name], ['jpeg', 'image/jpeg', 'jpeg', 'b.JPEG']);
    assert.deepEqual([jpg.ratio, jpg.fits], [0.75, [216]]);
    assert.notEqual(jpg.sha256, facts.sha256);
    assert.equal(jpg.sha256, jpeg.sha256, 'the same bytes hash the same whatever the name');
});

test('readImageFile refuses what the page would not take, before anything is made — each with the reason, none echoing content', () => {
    usage(() => readImageFile(undefined), /--file is required/);
    usage(() => readImageFile(''), /--file is required/);
    usage(() => readImageFile(path_(root, 'missing.png')), /cannot be read \(ENOENT\)/);
    usage(() => readImageFile(root), /is not a regular file/);
    usage(() => readImageFile(writeFile(root, 'empty.png', Buffer.alloc(0))), /is empty/);
    usage(() => readImageFile(writeFile(root, 'x.gif', Buffer.from('GIF89a'))), /takes jpg, jpeg and png images.*extension is ".gif"/);
    usage(() => readImageFile(writeFile(root, 'noext', pngBytes(10, 10))), /extension is ""/);
    // a prototype key as an extension is an extension nobody knows, not a table hit
    for (const ext of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) usage(() => readImageFile(writeFile(root, `x.${ext}`, pngBytes(10, 10))), /takes jpg, jpeg and png images/);
    usage(() => readImageFile(writeFile(root, 'fake.png', Buffer.from('this is text, not a picture, whatever the name says'))), /not a readable PNG or JPEG/);
    usage(() => readImageFile(writeFile(root, 'truncated.jpg', jpegBytes(10, 10).subarray(0, 12))), /not a readable PNG or JPEG/);
    usage(() => readImageFile(writeFile(root, 'liar.png', jpegBytes(100, 100))), /the extension says png but the content is jpeg/);
    usage(() => readImageFile(writeFile(root, 'liar.jpg', pngBytes(100, 100))), /the extension says jpeg but the content is png/);
    // the size line: 10 MiB is the page's `0xa00000` — the file at the line goes, one byte over does not
    const at = writeFile(root, 'at-the-line.png', pngBytes(2000, 2000, MAX_IMAGE_BYTES - pngBytes(2000, 2000).length));
    assert.equal(fs.statSync(at).size, MAX_IMAGE_BYTES);
    assert.equal(readImageFile(at).size, MAX_IMAGE_BYTES);
    const over = writeFile(root, 'over-the-line.png', pngBytes(2000, 2000, MAX_IMAGE_BYTES + 1 - pngBytes(2000, 2000).length));
    assert.equal(fs.statSync(over).size, MAX_IMAGE_BYTES + 1);
    usage(() => readImageFile(over), /is 10485761 bytes; the page takes at most 10485760/);
    // a long path is cut in the message
    usage(() => readImageFile(path_(root, `${'x'.repeat(300)}.png`)), /…/);
});
const path_ = (dir, name) => `${dir}/${name}`;

test('libraryName: 1 to 50 characters, the file name by default (as the page does), never silently cut', () => {
    const facts = { name: 'scene.png' };
    assert.equal(libraryName(undefined, facts), 'scene.png');
    assert.equal(libraryName('我的图', facts), '我的图');
    assert.equal(libraryName('x'.repeat(50), facts).length, 50);
    usage(() => libraryName('x'.repeat(51), facts), /51 characters long.*at most 50/);
    usage(() => libraryName('', facts), /must not be empty/);
    usage(() => libraryName('   ', facts), /must not be empty/);
    usage(() => libraryName(undefined, { name: `${'y'.repeat(60)}.png` }), /at most 50/);
    assert.throws(() => libraryName(undefined, { name: `${'y'.repeat(60)}.png` }), (err) => /give --name/.test(err.hint));
    // counted by string length: 26 astral characters are 52 units
    usage(() => libraryName('𠀀'.repeat(26), facts), /52 characters long/);
});

test('the image modes are the 图片库 page\'s own table: five modes, the values in the order the page sends them, every field its own value', () => {
    assert.deepEqual(IMAGE_MODES.map((m) => m.value), [3, 16, 2, 155, 216]);
    assert.equal(IMAGE_MODE_FIELD, '3,16,2,155,216');
    assert.deepEqual(IMAGE_MODES.map((m) => m.ratio), [1.78, 0.56, 1.52, 1, 0.75]);
    assert.deepEqual(IMAGE_MODES.map((m) => m.text), ['横版大图', '竖版大图', '横版小图', '商品卡方图', '商品卡竖图']);
    assert.deepEqual(IMAGE_MODES.map((m) => [m.minWidth, m.minHeight, m.maxWidth, m.maxHeight]), [[1280, 720, 2560, 1440], [1080, 1920, 2160, 3840], [456, 300, 1368, 900], [600, 600, 3000, 3000], [600, 800, 3000, 4000]]);
    assert.deepEqual(IMAGE_MODES.map((m) => m.maxSize), [10485760, 10485760, 10485760, 10485760, 5242880], 'the 3:4 card mode is the one with 5 MiB');
    assert.equal(new Set(IMAGE_MODES.flatMap((m) => [m.value, m.ratio])).size, 10, 'no two fields of the table hold the same value');
    assert.ok(IMAGE_MODES.every((m) => Object.isFrozen(m)) && Object.isFrozen(IMAGE_MODES));
});

test('plausibleModes: a hint from the local size (the range of the mode and the ratio within a rounding step); the platform\'s originRatio decides', () => {
    const cases = [[1280, 720, [3]], [1920, 1080, [3]], [2560, 1440, [3]], [1080, 1920, [16]], [2160, 3840, [16]], [600, 600, [155]], [3000, 3000, [155]], [456, 300, [2]], [1368, 900, [2]],
        [600, 800, [216]], [3000, 4000, [216]], [800, 1067, [216]], [100, 100, []], [4000, 3000, []], [1280, 721, [3]], [1300, 1000, []], [3001, 3001, []], [599, 599, []]];
    for (const [w, h, modes] of cases) assert.deepEqual(plausibleModes(w, h), modes, `${w}x${h}`);
});

// ---- the answer of upload-image-by-mode, judged as the page judges it ----------------------------------------------------------

const answerFor = (w, h, over = {}) => ({ ...uploadData(pngBytes(w, h)), ...over });

test('judgeUploadAnswer: every mode is found by its ratio and its OWN variant is the one that is bound (each variant has its own uri, size and signed url)', () => {
    for (const [w, h, value] of [[1920, 1080, 3], [1080, 1920, 16], [456, 300, 2], [900, 900, 155], [600, 800, 216]]) {
        const data = answerFor(w, h);
        const judged = judgeUploadAnswer(data);
        assert.equal(judged.kind, 'ok', `${w}x${h}: ${JSON.stringify(judged)}`);
        assert.equal(judged.mode.value, value);
        const variant = data.images.find((x) => x.usedImageMode === value);
        assert.equal(judged.webUri, variant.imageWebUri);
        assert.equal(judged.originalUri, variant.signUrl.mainUrl);
        assert.equal(judged.width, variant.width);
        assert.equal(judged.height, variant.height);
        assert.equal(data.images.filter((x) => x.imageWebUri === judged.webUri).length, 1, 'the fixture tells the variants apart');
        assert.deepEqual([judged.originWidth, judged.originHeight], [w, h]);
    }
    // the order of the variants does not matter, and usedImageMode as text still matches (the page compares Number(e.usedImageMode))
    const data = answerFor(1920, 1080);
    data.images.reverse();
    data.images.forEach((x) => { x.usedImageMode = String(x.usedImageMode); });
    assert.equal(judgeUploadAnswer(data).webUri, data.images.find((x) => x.usedImageMode === '3').imageWebUri);
    // dimensions as text are numbers to the page (`Number(originWidth)`)
    assert.equal(judgeUploadAnswer({ ...answerFor(1920, 1080), originWidth: '1920', originHeight: '1080' }).kind, 'ok');
});

test('judgeUploadAnswer: the page\'s size rules, inclusive at both ends of each range and refused one step outside — with the page\'s own words', () => {
    const at = (mode, w, h, ratio) => judgeUploadAnswer({ ...uploadData(pngBytes(w, h)), originRatio: ratio, originWidth: w, originHeight: h });
    for (const m of IMAGE_MODES) {
        for (const [w, h] of [[m.minWidth, m.minHeight], [m.maxWidth, m.maxHeight], [m.minWidth, m.maxHeight], [m.maxWidth, m.minHeight]]) assert.equal(at(m, w, h, m.ratio).kind, 'ok', `${m.value} ${w}x${h}`);
        const narrow = at(m, m.minWidth - 1, m.minHeight, m.ratio);
        assert.deepEqual([narrow.kind, narrow.code, narrow.words], ['refused', 'width', '图片尺寸（ 宽度 ）不符合规范，请检查后重新上传'], `${m.value} one pixel too narrow`);
        assert.equal(at(m, m.maxWidth + 1, m.minHeight, m.ratio).code, 'width', `${m.value} one pixel too wide`);
        const short = at(m, m.minWidth, m.minHeight - 1, m.ratio);
        assert.deepEqual([short.kind, short.code, short.words], ['refused', 'height', '图片尺寸（ 高度 ）不符合规范，请检查后重新上传'], `${m.value} one pixel too short`);
        assert.equal(at(m, m.minWidth, m.maxHeight + 1, m.ratio).code, 'height', `${m.value} one pixel too tall`);
    }
    // the size is read from the FIRST entry of images (the page's `Number(images[0].size)`), whichever variant is bound; the limit is the matched mode's
    const sized = (size, ratio, w, h) => { const d = { ...uploadData(pngBytes(w, h)), originRatio: ratio, originWidth: w, originHeight: h }; d.images[0].size = String(size); return judgeUploadAnswer(d); };
    assert.equal(sized(10485760, 1.78, 1920, 1080).kind, 'ok');
    assert.deepEqual([sized(10485761, 1.78, 1920, 1080).kind, sized(10485761, 1.78, 1920, 1080).code, sized(10485761, 1.78, 1920, 1080).words], ['refused', 'size', '图片文件大小不符合规范，请检查后重新上传']);
    assert.equal(sized(5242880, 0.75, 600, 800).kind, 'ok', 'the 3:4 card mode takes 5 MiB');
    assert.equal(sized(5242881, 0.75, 600, 800).code, 'size', 'and not a byte more');
    assert.equal(sized('abc', 1, 700, 700).code, 'size', 'no usable size is a size that does not fit, as the page reads it');
    assert.equal(sized(undefined, 1, 700, 700).code, 'size');
});

test('judgeUploadAnswer: a ratio no mode has (the page offers a crop), a ratio that is text, or no variant for the mode — refused with the page\'s crop words, never bound', () => {
    const cropWords = '图片尺寸比例不符合规范，请进行裁剪';
    const noMode = judgeUploadAnswer({ ...answerFor(900, 900), originRatio: 1.3 });
    assert.deepEqual([noMode.kind, noMode.code, noMode.words, noMode.originRatio], ['refused', 'no-mode', cropWords, 1.3]);
    for (const ratio of ['1', '1.78', 1.780001, 0.559, NaN, true, [1]]) assert.equal(judgeUploadAnswer({ ...answerFor(900, 900), originRatio: ratio }).code, 'no-mode', `${JSON.stringify(ratio)}`);
    const none = answerFor(900, 900);
    none.images = none.images.filter((x) => x.usedImageMode !== 155);
    assert.deepEqual([judgeUploadAnswer(none).kind, judgeUploadAnswer(none).code, judgeUploadAnswer(none).words], ['refused', 'no-variant', cropWords]);
    const noUri = answerFor(900, 900);
    delete noUri.images.find((x) => x.usedImageMode === 155).imageWebUri;
    assert.equal(judgeUploadAnswer(noUri).code, 'no-variant', 'a variant without its web uri is no variant');
    const emptyUri = answerFor(900, 900);
    emptyUri.images.find((x) => x.usedImageMode === 155).imageWebUri = '';
    assert.equal(judgeUploadAnswer(emptyUri).code, 'no-variant');
});

test('judgeUploadAnswer: an answer that is not the shape the page reads is unreadable — the page\'s fallbacks (1280x720) are NOT copied, and nothing is bound on it', () => {
    const broken = (fn) => { const d = answerFor(900, 900); fn(d); return judgeUploadAnswer(d); };
    for (const [label, fn, problem] of [
        ['no originWidth', (d) => { delete d.originWidth; }, /originWidth is missing or is not a positive number/],
        ['originWidth 0', (d) => { d.originWidth = 0; }, /originWidth/],
        ['originWidth text that is no number', (d) => { d.originWidth = 'wide'; }, /originWidth/],
        ['originHeight negative', (d) => { d.originHeight = -5; }, /originHeight/],
        ['no originRatio', (d) => { delete d.originRatio; }, /originRatio is missing/],
        ['null originRatio', (d) => { d.originRatio = null; }, /originRatio is missing/],
        ['no images', (d) => { delete d.images; }, /images is missing or is not a non-empty list/],
        ['images an object', (d) => { d.images = {}; }, /images is missing or is not a non-empty list/],
        ['images empty', (d) => { d.images = []; }, /images is missing or is not a non-empty list/],
        ['an image that is text', (d) => { d.images.push('x'); }, /an entry that is not an object/],
    ]) {
        const judged = broken(fn);
        assert.equal(judged.kind, 'unreadable', label);
        assert.match(judged.problems.join(';'), problem, label);
    }
    const noSign = answerFor(900, 900);
    delete noSign.images.find((x) => x.usedImageMode === 155).signUrl;
    assert.match(judgeUploadAnswer(noSign).problems.join(), /the image of mode 155 carries no signUrl.mainUrl/);
    const emptySign = answerFor(900, 900);
    emptySign.images.find((x) => x.usedImageMode === 155).signUrl = { mainUrl: '' };
    assert.equal(judgeUploadAnswer(emptySign).kind, 'unreadable');
    for (const data of [undefined, null, 'text', 5, [], [answerFor(900, 900)]]) assert.deepEqual(judgeUploadAnswer(data), { kind: 'unreadable', problems: ['the answer carries no data object'] }, JSON.stringify(data)?.slice(0, 20));
    // a size in the variant that is not a number does not stop the bind (the page reads only the sizes of images[0] and the dimensions of the variant for display)
    const oddVariant = answerFor(900, 900);
    Object.assign(oddVariant.images.find((x) => x.usedImageMode === 155), { width: 'x', height: null });
    const ok = judgeUploadAnswer(oddVariant);
    assert.deepEqual([ok.kind, ok.width, ok.height], ['ok', null, null], 'unknown dimensions are null, not made up');
});

// ---- the requests --------------------------------------------------------------------------------------------------------------

test('buildUploadRequest is the request of the 图片库 drawer: the fields in the page\'s order, the headers the page sends and none it does not, qc-auth over "{}"', () => {
    const facts = readImageFile(writeFile(root, 'up.png', pngBytes(1920, 1080, 33)));
    const req = buildUploadRequest(ACCOUNT, facts, { csrf: CSRF, now: 1790000000000, key: 'abcd1234' });
    assert.equal(req.method, 'POST');
    assert.equal(new URL(req.url).pathname, '/ad/api/creation/v1/material/upload-image-by-mode');
    assert.equal(new URL(req.url).origin, 'https://qianchuan.jinritemai.com');
    assert.deepEqual([...new URL(req.url).searchParams], [['aavid', AAVID], ['gfversion', GFVERSION]], 'the account in the query, the request layer\'s two params');
    assert.equal(req.body, null);
    assert.equal(req.bodyType, 'multipart');
    assert.deepEqual(req.headers.map(([k]) => k), ['App', 'X-CSRFToken', 'qc-date', 'qc-key', 'qc-auth'], 'no Content-Type: the browser writes the multipart one with its boundary');
    assert.deepEqual(Object.fromEntries(req.headers), {
        App: TOOLS_APP_ID, 'X-CSRFToken': CSRF, 'qc-date': '1790000000000', 'qc-key': 'abcd1234',
        'qc-auth': qcAuthOf({ key: 'abcd1234', date: '1790000000000', method: 'POST', path: '/ad/api/creation/v1/material/upload-image-by-mode', data: '{}' }),
    });
    assert.deepEqual(req.multipart.parts.map((p) => p.name), ['fileName', 'imageMode', 'Filedata', 'aavid'], 'aavid last, as the request helper appends it');
    assert.deepEqual(req.multipart.parts[0], { name: 'fileName', value: 'up.png' });
    assert.deepEqual(req.multipart.parts[1], { name: 'imageMode', value: '3,16,2,155,216' });
    assert.deepEqual(Object.keys(req.multipart.parts[2]), ['name', 'file']);
    assert.deepEqual([req.multipart.parts[2].file.name, req.multipart.parts[2].file.type], ['up.png', 'image/png']);
    assert.ok(Buffer.from(req.multipart.parts[2].file.base64, 'base64').equals(facts.bytes), 'the file part carries the file, byte for byte');
    assert.deepEqual(req.multipart.parts[3], { name: 'aavid', value: AAVID });
    assert.throws(() => buildUploadRequest(ACCOUNT, facts, {}), /X-CSRFToken/);
    assert.throws(() => buildUploadRequest(ACCOUNT, facts, { csrf: '' }), /X-CSRFToken/);
    // the account without a gfversion: the query has aavid only
    assert.deepEqual([...new URL(buildUploadRequest({ aavid: AAVID, gfversion: null }, facts, { csrf: CSRF }).url).searchParams], [['aavid', AAVID]]);
});

test('describeUpload is what a result may show of the upload: the file as name, type and byte count — no content, no hash, no header', () => {
    const facts = readImageFile(writeFile(root, 'shown.jpg', jpegBytes(1200, 900, 20)));
    const described = describeUpload(ACCOUNT, facts);
    assert.deepEqual(described, {
        method: 'POST', path: PATHS.uploadByMode, query: ACCOUNT,
        body: { form: 'multipart/form-data', fileName: 'shown.jpg', imageMode: '3,16,2,155,216', Filedata: { file: 'shown.jpg', type: 'image/jpeg', bytes: facts.size }, aavid: AAVID },
    });
    const text = JSON.stringify(described);
    assert.equal(text.includes(facts.bytes.toString('base64').slice(0, 24)), false);
    assert.equal(text.includes(facts.sha256), false);
    assert.equal(/App|csrf|qc-/i.test(text), false);
});

test('buildJsonPost is a signed JSON POST of the tools app: the account last in the body and in the query, X-CSRFToken when the tab has the cookie, qc-auth over the body text that is sent', () => {
    const body = bindImageBody('图1', { webUri: 'tos-cn-i-test/x', originalUri: 'https://example.invalid/o' });
    assert.deepEqual(body, { vids: [{ file_name: '图1', web_uri: 'tos-cn-i-test/x', original_image_uri: 'https://example.invalid/o' }] });
    assert.deepEqual(Object.keys(body.vids[0]), ['file_name', 'web_uri', 'original_image_uri'], 'the page\'s key order');
    const req = buildJsonPost(ACCOUNT, PATHS.bindImage, body, { csrf: CSRF, now: 1790000000123, key: 'zz99aa00' });
    assert.equal(req.method, 'POST');
    assert.equal(new URL(req.url).pathname, '/ad/api/creation/material/bind-image-to-owner');
    assert.deepEqual([...new URL(req.url).searchParams], [['aavid', AAVID], ['gfversion', GFVERSION]]);
    assert.equal(req.body, JSON.stringify({ ...body, aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(req.body)), ['vids', 'aavid']);
    assert.equal(req.bodyType, 'json');
    assert.deepEqual(req.headers.map(([k]) => k), ['Content-Type', 'X-CSRFToken', 'qc-date', 'qc-key', 'qc-auth']);
    const h = Object.fromEntries(req.headers);
    assert.equal(h['Content-Type'], 'application/json');
    assert.equal(h['qc-auth'], qcAuthOf({ key: 'zz99aa00', date: '1790000000123', method: 'POST', path: PATHS.bindImage, data: req.body }));
    // without the cookie there is no X-CSRFToken header (the request is otherwise the same)
    const noCsrf = buildJsonPost(ACCOUNT, PATHS.bindImage, body, { now: 1790000000123, key: 'zz99aa00' });
    assert.deepEqual(noCsrf.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.deepEqual(buildJsonPost(ACCOUNT, PATHS.bindImage, body, { csrf: '', now: 1, key: 'zz99aa00' }).headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
});

test('carouselBody is the page\'s atlas body: description, fileName, images [{ uri }] in that order — musicUri left out as the page leaves it when no audio is chosen', () => {
    const body = carouselBody({ name: '春季图文', description: '', uris: ['tos-cn-i-test/a', 'tos-cn-i-test/b'] });
    assert.deepEqual(body, { description: '', fileName: '春季图文', images: [{ uri: 'tos-cn-i-test/a' }, { uri: 'tos-cn-i-test/b' }] });
    assert.deepEqual(Object.keys(body), ['description', 'fileName', 'images']);
    const req = buildJsonPost(ACCOUNT, PATHS.bindCarousel, body, { csrf: CSRF, now: 1790000000000, key: 'aaaa1111' });
    assert.equal(req.body, '{"description":"","fileName":"春季图文","images":[{"uri":"tos-cn-i-test/a"},{"uri":"tos-cn-i-test/b"}],"aavid":"9300000000000001"}');
    assert.equal(new URL(req.url).pathname, '/ad/api/creation/v1/material/bind-carousel-to-owners');
});

test('assetShape shows the structure of an answer — key names from the protocol list, types, list lengths — and never a value or an unlisted key', () => {
    const data = uploadData(pngBytes(900, 900));
    const shape = assetShape({ status_code: 0, message: 'success', data });
    assert.deepEqual(Object.keys(shape), ['status_code', 'message', 'data']);
    assert.equal(shape.status_code, 'int');
    assert.equal(shape.message, 'text(7)');
    assert.deepEqual(Object.keys(shape.data).sort(), ['images', 'originHeight', 'originRatio', 'originWidth']);
    assert.equal(shape.data.originRatio, 'int', 'a ratio of 1 is an integer');
    assert.equal(assetShape(1.78), 'number');
    assert.equal(shape.data.images.list, 5);
    // the five variants differ in the LENGTH of their texts, so their shapes are listed as several kinds; each kind has the same keys
    const kinds = Array.isArray(shape.data.images.of) ? shape.data.images.of : [shape.data.images.of];
    for (const kind of kinds) assert.deepEqual(Object.keys(kind).sort(), ['height', 'imageWebUri', 'imageWebUrl', 'signUrl', 'size', 'usedImageMode', 'width']);
    const text = JSON.stringify(shape);
    for (const secret of ['tos-cn-i-test', 'example.invalid', SIGNED_URL_SECRET, 'x-signature']) assert.equal(text.includes(secret), false, secret);
    // an object keyed by ids or uris shows <key>, even a key that looks like a field name, and a key that is a prototype word is just a key
    assert.deepEqual(assetShape({ data: { 'tos-cn-i-test/abc': 1, materialId: 2, ['__proto__']: 3 } }), { data: { '<key>': 'int', materialId: 'int' } });
    assert.deepEqual(assetShape({ data: JSON.parse('{"__proto__":{"a":1},"constructor":2}') }), { data: { '<key>': 'int' } });
    assert.equal(assetShape(null), 'null');
    assert.equal(assetShape([]), 'list(0)');
    assert.deepEqual(assetShape({ data: { carousel: { audio: { uri: { name: { id: 1 } } } } } }), { data: { carousel: { audio: { uri: 'object(1 keys)' } } } }, 'the depth is limited: nothing below four levels is described');
    assert.ok(ASSET_SHAPE_KEYS.has('originRatio') && !ASSET_SHAPE_KEYS.has('mainUrl_secret'));
});

test('atlasImageProblem is the atlas picker\'s filter: ratio .55 to 1.78, width 360 to 2560, at most 10 MiB — inclusive, and a row without the fields is dropped as the picker drops it', () => {
    const ok = { ratio: 1, width: 800, size: '200000' };
    assert.equal(atlasImageProblem(ok), null);
    assert.equal(atlasImageProblem({ ...ok, ratio: 0.55 }), null);
    assert.equal(atlasImageProblem({ ...ok, ratio: 1.78 }), null);
    assert.match(atlasImageProblem({ ...ok, ratio: 0.54 }), /its ratio is 0.54/);
    assert.match(atlasImageProblem({ ...ok, ratio: 1.79 }), /its ratio is 1.79/);
    assert.equal(atlasImageProblem({ ...ok, width: 360 }), null);
    assert.equal(atlasImageProblem({ ...ok, width: 2560 }), null);
    assert.match(atlasImageProblem({ ...ok, width: 359 }), /its width is 359/);
    assert.match(atlasImageProblem({ ...ok, width: 2561 }), /its width is 2561/);
    assert.equal(atlasImageProblem({ ...ok, size: String(10 * 1024 * 1024) }), null);
    assert.match(atlasImageProblem({ ...ok, size: String(10 * 1024 * 1024 + 1) }), /its size is 10485761/);
    for (const row of [{ width: 800, size: '1' }, { ratio: '1', width: 800, size: '1' }, { ratio: 1, size: '1' }, { ratio: 1, width: '800', size: '1' }]) assert.notEqual(atlasImageProblem(row), null, JSON.stringify(row));
    assert.match(atlasImageProblem({ ratio: 1, width: 800 }), /its size is unknown/);
    assert.match(atlasImageProblem({ ratio: 1, width: 800, size: 'abc' }), /its size is abc/);
    assert.deepEqual([ATLAS.minImages, ATLAS.maxImages, ATLAS.nameMax, ATLAS.descriptionMax], [2, 35, 50, 1000]);
});

test('the fixtures tell their fields apart: an image row, an atlas row and every variant of an upload answer give each field its own value (imageId and materialid are the same id by the capture)', () => {
    const row = image(4);
    const fields = { fileName: row.fileName, uri: row.imageUris[0], url: row.imageUrls[0], mode: row.imageMode, width: row.width, height: row.height, ratio: row.ratio, size: row.size, source: row.source, createTime: row.createTime, id: row.materialid };
    assert.equal(new Set(Object.values(fields).map(String)).size, Object.keys(fields).length, JSON.stringify(fields));
    assert.equal(row.imageId, row.materialid, 'the captured rows carry one id twice');
    const a = atlas(4);
    const atlasFields = [a.materialId, a.fileName, a.images[0].webUri, a.images[1].webUri, a.images[0].webUrl, a.legoMaterialId, a.itemId, a.images[0].width, a.images[0].height, a.createTime];
    assert.equal(new Set(atlasFields.map(String)).size, atlasFields.length);
    const variants = uploadData(pngBytes(900, 900)).images;
    for (const field of ['imageWebUri', 'imageWebUrl', 'size', 'usedImageMode', 'width', 'height']) assert.equal(new Set(variants.map((v) => v[field])).size, variants.length, `${field} differs from variant to variant`);
    assert.equal(new Set(variants.map((v) => v.signUrl.mainUrl)).size, variants.length);
    const one = variants[0];
    assert.equal(new Set([one.imageWebUri, one.imageWebUrl, one.size, one.usedImageMode, one.width, one.height, one.signUrl.mainUrl].map(String)).size, 7, 'and within a variant');
});

test('readPatiently: reads until settled or the waits run out; the last result is the answer; the pause gets each wait in turn; a failing read ends it', async () => {
    const waits = [];
    const pause = async (ms) => { waits.push(ms); };
    let n = 0;
    const settledAt3 = await readPatiently(async () => { n += 1; return n; }, (x) => x >= 3, { waits: [10, 20, 30], pause });
    assert.deepEqual(settledAt3, { result: 3, reads: 3 });
    assert.deepEqual(waits, [10, 20], 'a wait between two reads, none after the settled one');
    waits.length = 0;
    n = 0;
    const never = await readPatiently(async () => { n += 1; return n; }, () => false, { waits: [10, 20, 30], pause });
    assert.deepEqual(never, { result: 4, reads: 4 }, 'one read more than there are waits; the last result is returned, settled or not');
    assert.deepEqual(waits, [10, 20, 30]);
    waits.length = 0;
    assert.deepEqual(await readPatiently(async () => 'x', () => true, { waits: [10], pause }), { result: 'x', reads: 1 });
    assert.deepEqual(waits, [], 'settled at once: no wait');
    assert.deepEqual(await readPatiently(async () => 'y', () => false, { waits: [], pause }), { result: 'y', reads: 1 }, 'no waits: one read');
    await assert.rejects(readPatiently(async () => { throw new Error('wall'); }, () => false, { waits: [1], pause }), /wall/);
    assert.deepEqual([...READ_BACK_WAITS_MS], [2500, 4000, 6000]);
    assert.ok(Object.isFrozen(READ_BACK_WAITS_MS));
    // without a pause of its own it really waits
    const t0 = Date.now();
    await readPatiently(async () => 1, () => false, { waits: [40] });
    assert.ok(Date.now() - t0 >= 30, 'the default pause is a real wait');
});
