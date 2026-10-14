import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { probeMp4, probeMp4File } from '../src/mp4-probe.mjs';
import {
    bigBox, box, ftyp, hdlr, mdhd, mehd, mp4Bytes, moov, mvex, mvhd, stsd, tempRoot, tkhd, trak, writeFile, writeSparseMp4, writeSparseMp4MoovLast,
} from './media-fixtures.mjs';

// The local check of an uploaded video reads the file's own MP4 / MOV boxes — the facts the 视频库 page reads from a hidden <video> element (width, height, duration) and the size it computes the
// bitrate from (media-spec-A 1.2c). The probe is pure JavaScript over a reader { size, readAt(position, length) }: it reads box headers, jumps over the media data (mdat) and reads the moov box
// whole. These tests build the files by hand (test/media-fixtures.mjs): nothing here is a real video, and no test reads a file that was not made here.

/** A reader over a Buffer that remembers what was asked of it. */
function memory(bytes) {
    const reads = [];
    return {
        size: bytes.length, reads,
        readAt(position, length) { reads.push([position, length]); return bytes.subarray(position, Math.min(bytes.length, position + length)); },
    };
}
const probe = (bytes, options) => probeMp4(memory(bytes), options);

const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('a plain MP4: brand, duration from the movie header, the size of the video track, the codec of its first sample entry', () => {
    const r = probe(mp4Bytes());
    assert.deepEqual(r, {
        ok: true, container: 'mp4', majorBrand: 'isom', fragmented: false, durationSeconds: 5, tracks: { video: 1, audio: 0, other: 0 },
        video: { width: 1280, height: 720, rotation: 0, dimensionsFrom: 'tkhd', codec: 'avc1' },
    });
});

test('the duration is the movie header\'s duration over its timescale, in version 0 (32-bit) and version 1 (64-bit) headers, with fractions kept', () => {
    assert.equal(probe(mp4Bytes({ timescale: 600, durationSeconds: 4.5 })).durationSeconds, 4.5);
    assert.equal(probe(mp4Bytes({ timescale: 90000, durationSeconds: 299.99, mvhdVersion: 1 })).durationSeconds, 299.99);
    assert.equal(probe(mp4Bytes({ timescale: 1000, durationSeconds: 3.999 })).durationSeconds, 3.999);
    // 64-bit track and media headers are read too
    const wide = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { version: 1, width: 720, height: 1280 }, mdhdOptions: { version: 1 }, stsdOptions: { width: 720, height: 1280 } })], mvhdVersion: 1 }));
    assert.equal(wide.ok, true);
    assert.deepEqual([wide.video.width, wide.video.height], [720, 1280]);
});

test('QuickTime: the brand "qt  " is a mov; a file with no ftyp at all but a moov box is read too (older QuickTime files have none)', () => {
    const qt = probe(mp4Bytes({ brand: 'qt  ' }));
    assert.deepEqual([qt.ok, qt.container, qt.majorBrand], [true, 'mov', 'qt  ']);
    const bare = probe(mp4Bytes({ withFtyp: false }));
    assert.deepEqual([bare.ok, bare.container, bare.majorBrand], [true, 'mov', null]);
    assert.equal(probe(mp4Bytes({ brand: 'mp42' })).container, 'mp4');
    assert.equal(probe(mp4Bytes({ brand: 'M4V ' })).container, 'mp4');
});

test('a rotation matrix is applied the way a browser shows the video: a clip filmed on its side (90 or 270 degrees) is as wide as the stored height', () => {
    const turned = (rotation) => probe(mp4Bytes({ width: 1920, height: 1080, rotation })).video;
    assert.deepEqual([turned(0).width, turned(0).height, turned(0).rotation], [1920, 1080, 0]);
    assert.deepEqual([turned(90).width, turned(90).height, turned(90).rotation], [1080, 1920, 90]);
    assert.deepEqual([turned(180).width, turned(180).height, turned(180).rotation], [1920, 1080, 180]);
    assert.deepEqual([turned(270).width, turned(270).height, turned(270).rotation], [1080, 1920, 270]);
});

test('the size comes from the track header; when that says 0 the coded size of the first sample entry stands in, and says so', () => {
    const bare = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { width: 0, height: 0 }, stsdOptions: { width: 1920, height: 1080 } })] }));
    assert.deepEqual(bare.video, { width: 1920, height: 1080, rotation: 0, dimensionsFrom: 'stsd', codec: 'avc1' });
    const half = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { width: 1280, height: 0 }, stsdOptions: { width: 1920, height: 1080 } })] }));
    assert.equal(half.video.dimensionsFrom, 'stsd', 'one of the two missing is as good as both');
    const none = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { width: 0, height: 0 }, stsdOptions: { width: 0, height: 0 } })] }));
    assert.deepEqual([none.ok, none.video], [true, null], 'a video track that gives no size is no usable video: the command says so');
    const fraction = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { width: 1919.6, height: 1080.4 }, stsdOptions: { width: 1920, height: 1080 } })] }));
    assert.deepEqual([fraction.video.width, fraction.video.height], [1920, 1080], 'fixed-point sizes are rounded to whole pixels');
});

test('the first ENABLED video track is the video: an audio track before it, or a disabled video track before it, is passed over; the tracks are counted by kind', () => {
    const audio = trak({ kind: 'soun' });
    const disabled = trak({ tkhdOptions: { trackId: 2, flags: 0, width: 640, height: 360 }, stsdOptions: { width: 640, height: 360 } });
    const wanted = trak({ tkhdOptions: { trackId: 3, width: 1920, height: 1080 }, stsdOptions: { format: 'hvc1', width: 1920, height: 1080 } });
    const r = probe(mp4Bytes({ tracks: [audio, disabled, wanted, box('trak', box('tkhd', Buffer.alloc(84)))] }));
    assert.deepEqual(r.video, { width: 1920, height: 1080, rotation: 0, dimensionsFrom: 'tkhd', codec: 'hvc1' });
    assert.deepEqual(r.tracks, { video: 2, audio: 1, other: 1 });
    const onlyDisabled = probe(mp4Bytes({ tracks: [disabled] }));
    assert.deepEqual([onlyDisabled.video.width, onlyDisabled.video.height], [640, 360], 'with no enabled one the first video track stands');
});

test('a file with no video track at all (sound only) is readable and says so: video is null', () => {
    const r = probe(mp4Bytes({ brand: 'M4A ', tracks: [trak({ kind: 'soun' })] }));
    assert.deepEqual([r.ok, r.video, r.tracks], [true, null, { video: 0, audio: 1, other: 0 }]);
});

test('the moov box may come after the media data: the probe jumps over the mdat by its size and never reads it', () => {
    const bytes = mp4Bytes({ moovLast: true, mdatBytes: 300000 });
    const reader = memory(bytes);
    const r = probeMp4(reader);
    assert.equal(r.ok, true);
    assert.deepEqual([r.video.width, r.video.height, r.durationSeconds], [1280, 720, 5]);
    const total = reader.reads.reduce((n, [, length]) => n + length, 0);
    assert.ok(total < 5000, `${total} bytes were read of a ${bytes.length}-byte file: the media data was left alone`);
});

test('a 64-bit box size (size field 1, the real size after the type) is followed, for the media data and for the moov box', () => {
    const moovBox = bigBox('moov', mvhd(), trak());
    const mdat = bigBox('mdat', Buffer.alloc(1000));
    const r = probe(Buffer.concat([ftyp(), mdat, moovBox]));
    assert.deepEqual([r.ok, r.durationSeconds, r.video.width], [true, 5, 1280]);
});

test('a last box whose size field is 0 runs to the end of the file (legal for the media data)', () => {
    const lastMdat = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from('mdat', 'latin1'), Buffer.alloc(500, 1)]);
    const r = probe(Buffer.concat([ftyp(), moov(mvhd(), trak()), lastMdat]));
    assert.deepEqual([r.ok, r.durationSeconds], [true, 5]);
});

test('fragments: the movie\'s duration is the fragment header\'s when the movie header says 0 or "unknown", and the moof boxes after the moov do not stop the scan', () => {
    const fragmented = (movieDuration, extra = []) => Buffer.concat([
        ftyp('iso5'), moov(mvhd({ duration: movieDuration }), trak(), mvex(...extra)), box('moof', Buffer.alloc(40)), box('mdat', Buffer.alloc(100)), box('moof', Buffer.alloc(40)), box('mdat', Buffer.alloc(100)),
    ]);
    const r = probe(fragmented(0, [mehd({ duration: 7000 })]));
    assert.deepEqual([r.ok, r.fragmented, r.durationSeconds], [true, true, 7]);
    const unknown = probe(fragmented(0xffffffff, [mehd({ duration: 8000, version: 1 })]));
    assert.deepEqual([unknown.ok, unknown.durationSeconds], [true, 8]);
    // no fragment header: the track's own media duration (150000 / 30000 = 5 s) is what is left
    const fromTrack = probe(fragmented(0));
    assert.deepEqual([fromTrack.ok, fromTrack.durationSeconds, fromTrack.fragmented], [true, 5, true]);
});

test('no duration anywhere, or a timescale of 0, is a file that cannot be judged: NO_DURATION', () => {
    const zeroTrack = trak({ mdhdOptions: { duration: 0 } });
    assert.equal(probe(mp4Bytes({ durationSeconds: 0, tracks: [zeroTrack] })).code, 'NO_DURATION');
    assert.equal(probe(mp4Bytes({ timescale: 0, durationSeconds: 5 })).code, 'NO_DURATION');
    assert.equal(probe(mp4Bytes({ tracks: [trak({ mdhdOptions: { timescale: 0 } })], durationSeconds: 0 })).code, 'NO_DURATION');
});

test('what is not a readable MP4 / MOV is refused with a code and a reason, not guessed at', () => {
    const code = (bytes, options) => { const r = probe(bytes, options); assert.equal(r.ok, false); assert.equal(typeof r.reason, 'string'); assert.ok(r.reason.length > 10); return r.code; };
    assert.equal(code(Buffer.alloc(0)), 'EMPTY');
    assert.equal(code(Buffer.from('1234567')), 'NOT_MP4', 'too short to hold one box');
    assert.equal(code(Buffer.from('hello world, this is a text file and not a video at all')), 'NOT_MP4');
    assert.equal(code(Buffer.concat([ftyp(), box('mdat', Buffer.alloc(100))])), 'NO_MOOV');
    const whole = mp4Bytes();
    const moovAt = ftyp().length;
    assert.equal(code(whole.subarray(0, moovAt + 100)), 'MOOV_TRUNCATED', 'cut in the middle of the moov box');
    assert.equal(code(mp4Bytes({ moovLast: true }).subarray(0, -10)), 'MOOV_TRUNCATED');
    assert.equal(code(whole.subarray(0, whole.length - 100)), 'INCOMPLETE', 'the media data is shorter than its box says: the file looks cut off');
    assert.equal(code(Buffer.concat([ftyp(), Buffer.from([0, 0, 0, 4]), Buffer.from('free', 'latin1'), moov(mvhd(), trak())])), 'BAD_BOX', 'a box smaller than its own header');
    assert.equal(code(Buffer.concat([ftyp(), Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from('free', 'latin1'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 12])]), moov(mvhd(), trak())])), 'BAD_BOX', 'a 64-bit size smaller than its own header');
    assert.equal(code(Buffer.concat([ftyp(), box('free', Buffer.alloc(10)), Buffer.from([0x7f, 0xff, 0xff, 0xff]), Buffer.from('skip', 'latin1')])), 'BAD_BOX', 'an unknown box that reaches past the end of the file');
    assert.equal(code(whole, { maxMoovBytes: 100 }), 'MOOV_TOO_LARGE');
    assert.equal(code(Buffer.concat([ftyp(), moov(trak())])), 'NO_DURATION', 'no movie header');
});

test('the scan is bounded: a file of nothing but tiny boxes is refused after a fixed number of them, not read to the end', () => {
    const tiny = Buffer.concat(Array.from({ length: 300 }, () => box('free')));
    const r = probe(Buffer.concat([ftyp(), tiny]), { maxTopLevelBoxes: 200 });
    assert.deepEqual([r.ok, r.code], [false, 'BAD_BOX']);
    assert.match(r.reason, /more than 200/);
});

test('a malformed child inside the moov box is passed over or refused, never read past the end of its parent', () => {
    // a trak whose declared size is larger than the moov it sits in
    const lying = Buffer.concat([Buffer.from([0x00, 0xff, 0xff, 0xff]), Buffer.from('trak', 'latin1'), Buffer.alloc(30)]);
    const r = probe(Buffer.concat([ftyp(), moov(mvhd(), lying), box('mdat', Buffer.alloc(10))]));
    assert.equal(r.ok, false);
    assert.equal(r.code, 'BAD_BOX');
    // a hdlr box shorter than its fields
    const shortHdlr = box('trak', tkhd(), box('mdia', mdhd(), box('hdlr', Buffer.alloc(4))));
    const s = probe(Buffer.concat([ftyp(), moov(mvhd(), shortHdlr), box('mdat', Buffer.alloc(10))]));
    assert.equal(s.ok, true);
    assert.deepEqual(s.tracks, { video: 0, audio: 0, other: 1 }, 'a track whose handler cannot be read is "other"');
    // a sample-entry box too short for a width: the track header's size still stands
    const shortStsd = box('trak', tkhd({ width: 640, height: 360 }), box('mdia', mdhd(), hdlr('vide'), box('minf', box('stbl', box('stsd', Buffer.alloc(12))))));
    const t = probe(Buffer.concat([ftyp(), moov(mvhd(), shortStsd), box('mdat', Buffer.alloc(10))]));
    assert.deepEqual([t.ok, t.video.width, t.video.height, t.video.codec], [true, 640, 360, null]);
});

test('probeMp4File reads a real file by its descriptor: a sparse 600 MiB file with the moov box at the end is probed at once, and the descriptor is closed', () => {
    const file = writeSparseMp4MoovLast(root, 'last.mp4', 600 * 1024 * 1024, { durationSeconds: 12.5, width: 1920, height: 1080 });
    const r = probeMp4File(file);
    assert.equal(r.ok, true);
    assert.deepEqual([r.durationSeconds, r.video.width, r.video.height], [12.5, 1920, 1080]);
    const head = probeMp4File(writeSparseMp4(root, 'first.mov', 12 * 1024 * 1024, { brand: 'qt  ' }));
    assert.deepEqual([head.ok, head.container, head.durationSeconds], [true, 'mov', 5]);
    // the same file twice, a file that is not there, a directory: errors come back as results, never as throws
    assert.deepEqual(probeMp4File(file), r);
    const missing = probeMp4File(`${root}/nothing.mp4`);
    assert.deepEqual([missing.ok, missing.code], [false, 'READ_ERROR']);
    const directory = probeMp4File(root);
    assert.deepEqual([directory.ok, directory.code], [false, 'READ_ERROR']);
    const text = probeMp4File(writeFile(root, 'text.mp4', 'not a video'));
    assert.deepEqual([text.ok, text.code], [false, 'NOT_MP4']);
    const empty = probeMp4File(writeFile(root, 'empty.mp4', ''));
    assert.deepEqual([empty.ok, empty.code], [false, 'EMPTY']);
});

test('a version 1 (64-bit) track header is read at its own offsets: the size AND the rotation come from it, not from the sample entry that would stand in', () => {
    const v1 = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { version: 1, width: 1920, height: 1080, rotation: 90 }, stsdOptions: { width: 640, height: 360 } })] })).video;
    assert.deepEqual([v1.width, v1.height, v1.rotation, v1.dimensionsFrom], [1080, 1920, 90, 'tkhd']);
    const v0 = probe(mp4Bytes({ tracks: [trak({ tkhdOptions: { version: 0, width: 1920, height: 1080, rotation: 270 }, stsdOptions: { width: 640, height: 360 } })] })).video;
    assert.deepEqual([v0.width, v0.height, v0.rotation, v0.dimensionsFrom], [1080, 1920, 270, 'tkhd']);
});

test('a rotation matrix a little off the exact quarter turn is still that quarter turn (the browser does not mind a rounding error), and one far off is no rotation at all', () => {
    // the matrix of a version 0 track header starts 8 (box header) + 40 bytes in; its second and fourth values are b and c
    const turned = (nudge) => {
        const t = tkhd({ width: 1920, height: 1080, rotation: 90 });
        t.writeInt32BE(0x10000 + nudge, 8 + 40 + 4);
        t.writeInt32BE(-0x10000 - nudge, 8 + 40 + 12);
        const bytes = Buffer.concat([ftyp(), moov(mvhd(), box('trak', t, box('mdia', mdhd(), hdlr('vide'), box('minf', box('stbl', stsd())))))]);
        return probe(bytes).video;
    };
    assert.deepEqual([turned(100).rotation, turned(100).width], [90, 1080]);
    assert.deepEqual([turned(255).rotation, turned(255).width], [90, 1080]);
    assert.deepEqual([turned(1000).rotation, turned(1000).width], [0, 1920]);
});

test('a box that says it is bigger than any file can be is refused, not followed', () => {
    const huge = Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from('free', 'latin1'), Buffer.from([0x80, 0, 0, 0, 0, 0, 0, 0])]);
    const r = probe(Buffer.concat([ftyp(), huge, moov(mvhd(), trak())]));
    assert.equal(r.ok, false);
    assert.equal(r.code, 'BAD_BOX');
    assert.match(r.reason, /size no file can have/);
});
