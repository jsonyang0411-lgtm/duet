import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audioFileProblem, fileReader, hashFile, statMediaFile, videoFileProblem } from '../src/commands/qianchuan/media-file.mjs';
import { probeMp4File } from '../src/mp4-probe.mjs';
import { mp4Bytes, tempRoot, trak, writeFile, writeSparseMp4 } from './media-fixtures.mjs';

// The local side of the media upload: the file the operator names (checked before anything is made: usage errors, exit 2), its SHA-256 (streamed, so a 1000 MiB video is not held in memory), the
// reader that gives the uploader one part at a time and notices that the file changed after it was checked, and the page's own rules over what the boxes of the file say — a file they refuse is
// FAILED with the page's words and nothing is sent. Files are made here (test/media-fixtures.mjs); nothing real is read.

const MIB = 1048576;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('statMediaFile: the facts of a regular, non-empty file; every problem with the argument is a usage error naming the argument and the reason', () => {
    const file = writeFile(root, 'clip.mp4', Buffer.alloc(1000, 1));
    const facts = statMediaFile(file);
    assert.deepEqual([facts.path, facts.name, facts.size, facts.extension], [file, 'clip.mp4', 1000, '.mp4']);
    assert.equal(typeof facts.mtimeMs, 'number');
    assert.equal(statMediaFile(writeFile(root, '大写.MOV', Buffer.alloc(5))).extension, '.mov', 'the extension is lower-cased');
    assert.equal(statMediaFile(writeFile(root, 'noext', Buffer.alloc(5))).extension, '');
    const usage = (arg, match) => assert.throws(() => statMediaFile(arg), (err) => err.code === 'USAGE' && err.exitCode === 2 && match.test(err.message), String(arg).slice(0, 30));
    usage(undefined, /--file is required/);
    usage('', /--file is required/);
    usage(12, /--file is required/);
    usage(path.join(root, 'nothing.mp4'), /cannot be read/);
    usage(root, /not a regular file/);
    usage(writeFile(root, 'empty.mp4', ''), /is empty/);
    usage('x'.repeat(300), /cannot be read/);
    const long = 'y'.repeat(300);
    assert.throws(() => statMediaFile(long), (err) => !err.message.includes(long), 'a long path is cut in the message');
});

test('hashFile: the SHA-256 of the file, streamed in chunks, and the same for a big sparse file as for the same bytes held in memory', async () => {
    const bytes = crypto.randomBytes(3 * MIB + 17);
    const file = writeFile(root, 'random.mp4', bytes);
    const want = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(await hashFile(statMediaFile(file)), want);
    const sparse = writeSparseMp4(root, 'sparse.mp4', 64 * MIB);
    const same = crypto.createHash('sha256').update(fs.readFileSync(sparse)).digest('hex');
    assert.equal(await hashFile(statMediaFile(sparse)), same);
});

test('hashFile refuses a file that is not the size it was when it was checked, or that vanished', async () => {
    const file = writeFile(root, 'grows.mp4', Buffer.alloc(2000, 3));
    const facts = statMediaFile(file);
    fs.appendFileSync(file, 'more');
    await assert.rejects(hashFile(facts), /changed/);
    const gone = statMediaFile(writeFile(root, 'gone.mp4', Buffer.alloc(10, 3)));
    fs.rmSync(gone.path);
    await assert.rejects(hashFile(gone), /cannot be read/);
});

test('fileReader: reads [start, end) once per call, from an open descriptor; it refuses a range outside the file and notices a file that changed since it was checked; close() closes it', () => {
    const bytes = crypto.randomBytes(100000);
    const file = writeFile(root, 'reader.mp4', bytes);
    const reader = fileReader(statMediaFile(file));
    assert.ok(reader.readRange(0, 10).equals(bytes.subarray(0, 10)));
    assert.ok(reader.readRange(99990, 100000).equals(bytes.subarray(99990)));
    assert.ok(reader.readRange(5, 50005).equals(bytes.subarray(5, 50005)));
    for (const [start, end] of [[-1, 5], [5, 5], [6, 5], [0, 100001], [1.5, 3], [0, NaN]]) assert.throws(() => reader.readRange(start, end), /range/, `${start}-${end}`);
    reader.close();
    assert.throws(() => reader.readRange(0, 10), /closed|cannot be read/, 'a closed reader reads nothing');
    reader.close(); // closing twice is harmless
    // a file that changes under the reader
    const edited = writeFile(root, 'edited.mp4', Buffer.alloc(5000, 1));
    const r2 = fileReader(statMediaFile(edited));
    assert.equal(r2.readRange(0, 10).length, 10);
    fs.writeFileSync(edited, Buffer.alloc(5000, 2)); // same size, new content, new time
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(edited, later, later);
    assert.throws(() => r2.readRange(0, 10), /changed/);
    r2.close();
    const shrunk = writeFile(root, 'shrunk.mp4', Buffer.alloc(5000, 1));
    const r3 = fileReader(statMediaFile(shrunk));
    fs.truncateSync(shrunk, 100);
    assert.throws(() => r3.readRange(0, 10), /changed/);
    r3.close();
});

// ---- the page's rules over what the boxes say -----------------------------------------------------------------------------------

const video = (name, options = {}, bytes = 400000) => {
    const file = writeFile(root, name, mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: bytes, ...options }));
    const facts = statMediaFile(file);
    return { facts, probe: probeMp4File(file) };
};

test('videoFileProblem: a file that fits has no problem, and its measure is what the page computes (floor(8 * size / duration))', () => {
    const { facts, probe } = video('fits.mp4');
    const r = videoFileProblem(facts, probe);
    assert.equal(r.problem, null);
    assert.deepEqual(r.measure, { width: 1920, height: 1080, duration: 5, size: facts.size, bitrate: Math.floor((8 * facts.size) / 5) });
    assert.ok(r.measure.bitrate >= 528384);
    assert.equal(videoFileProblem(...Object.values(video('portrait.mov', { width: 1080, height: 1920 }))).problem, null);
});

test('videoFileProblem: in the page\'s order — format, then size, then what the boxes say (or cannot say), then width, height, bitrate, duration, ratio — each with the page\'s words, and the source of the words: the page or this tool', () => {
    const words = (what) => `素材${what}不符合规范，请检查后重新上传`;
    const problem = (name, options, bytes) => { const { facts, probe } = video(name, options, bytes); return videoFileProblem(facts, probe).problem; };
    const avi = writeFile(root, 'x.avi', mp4Bytes({ mdatBytes: 400000 }));
    assert.deepEqual(videoFileProblem(statMediaFile(avi), probeMp4File(avi)).problem, { rule: 'format', words: '当前上传文件存在不支持的格式，已为您自动过滤', source: 'page' }, 'the extension decides, whatever the boxes say');
    assert.deepEqual(problem('narrow.mp4', { width: 1000, height: 720 }), { rule: 'width', words: words('尺寸（ 宽度 ）'), source: 'page' });
    assert.deepEqual(problem('short.mp4', { height: 700, width: 1280 }), { rule: 'height', words: words('尺寸（ 高度 ）'), source: 'page' });
    assert.deepEqual(problem('thin.mp4', {}, 100000), { rule: 'bitrate', words: words('码率'), source: 'page' });
    assert.deepEqual(problem('brief.mp4', { durationSeconds: 3 }, 400000), { rule: 'duration', words: words('时长'), source: 'page' });
    assert.deepEqual(problem('ratio.mp4', { width: 1440, height: 1080 }), { rule: 'ratio', words: words('尺寸比例'), source: 'page' });
    const big = writeSparseMp4(root, 'huge.mp4', 1000 * MIB + 1);
    assert.deepEqual(videoFileProblem(statMediaFile(big), probeMp4File(big)).problem, { rule: 'size', words: words('文件大小'), source: 'page' });
});

test('videoFileProblem: a file the tool cannot read is refused in the tool\'s own words, which say why the page\'s way (a browser) is not available: not an MP4, no moov, no video track, no usable size', () => {
    const refused = (name, content) => { const f = writeFile(root, name, content); return videoFileProblem(statMediaFile(f), probeMp4File(f)); };
    const text = refused('text.mp4', 'this is not a video at all, it is text');
    assert.deepEqual([text.problem.rule, text.problem.source, text.problem.code, text.measure], ['unreadable', 'tool', 'NOT_MP4', null]);
    assert.match(text.problem.words, /cannot judge/);
    assert.match(text.problem.words, /nothing is sent/);
    assert.equal(refused('nomoov.mp4', mp4Bytes().subarray(0, 32)).problem.code, 'NO_MOOV');
    const sound = refused('audioonly.mp4', mp4Bytes({ tracks: [trak({ kind: 'soun' })] })).problem;
    assert.deepEqual([sound.rule, sound.source, sound.code], ['no-video', 'tool', 'NO_VIDEO_TRACK']);
    const sizeless = refused('sizeless.mp4', mp4Bytes({ tracks: [trak({ tkhdOptions: { width: 0, height: 0 }, stsdOptions: { width: 0, height: 0 } })] })).problem;
    assert.deepEqual([sizeless.rule, sizeless.source, sizeless.code], ['no-video', 'tool', 'NO_VIDEO_SIZE']);
    for (const p of [text.problem, sound, sizeless]) assert.equal(typeof p.words, 'string');
});

test('audioFileProblem: the page checks only the type; the 20 MiB it states is a NOTE the caller shows, not a refusal', () => {
    const mp3 = writeFile(root, 'a.mp3', Buffer.alloc(100));
    assert.deepEqual(audioFileProblem(statMediaFile(mp3)), { problem: null, note: null });
    const big = writeSparseMp4(root, 'big.m4a', 21 * MIB);
    const r = audioFileProblem(statMediaFile(big));
    assert.equal(r.problem, null);
    assert.match(r.note, /20 MiB/);
    assert.match(r.note, /not enforced|never compared|does not check/);
    const wav = writeFile(root, 'a.wav', Buffer.alloc(100));
    assert.deepEqual(audioFileProblem(statMediaFile(wav)).problem, { rule: 'format', words: '当前上传文件存在不支持的格式，已为您自动过滤', source: 'page' });
});

test('audioFileProblem: the ceiling of an audio is the video ceiling, 1000 MiB — exactly it passes, a byte over is refused in the tool\'s words (review finding F9)', async () => {
    const { audioFileProblem } = await import('../src/commands/qianchuan/media-file.mjs');
    const { VIDEO_MAX_BYTES } = await import('../src/commands/qianchuan/media-rules.mjs');
    assert.equal(audioFileProblem({ name: 'a.mp3', size: VIDEO_MAX_BYTES }).problem, null);
    const over = audioFileProblem({ name: 'a.mp3', size: VIDEO_MAX_BYTES + 1 });
    assert.equal(over.problem.rule, 'size');
    assert.equal(over.problem.source, 'tool');
    assert.match(over.problem.words, /1000 MiB/);
    assert.match(over.problem.words, /nothing is sent/);
});
