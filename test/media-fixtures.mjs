// Shared by the tests of the 千川 素材 video / audio upload (not a test file: no ".test." in the name). Hand-made MP4 / MOV files: just the boxes the local check reads (ftyp, moov with
// mvhd and trak > tkhd / mdia > mdhd, hdlr, minf > stbl > stsd), a media data box (mdat) that is zeros, and options for the shapes real files have (64-bit sizes, version 1 headers, a rotation
// matrix, the moov box after the mdat, fragments). Big media data boxes are written as SPARSE files (a hole in the file system): a 12 MiB "video" costs a few bytes on disk.
// Every byte, size and name here is made up; none of it plays.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const s32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const cc = (text) => Buffer.from(text, 'latin1');

/** A box: 32-bit size, type, payload. */
export function box(type, ...payload) {
    const body = Buffer.concat(payload);
    return Buffer.concat([u32(8 + body.length), cc(type), body]);
}

/** A box with a 64-bit size field (size 1, then the type, then the real size). */
export function bigBox(type, ...payload) {
    const body = Buffer.concat(payload);
    return Buffer.concat([u32(1), cc(type), u64(16 + body.length), body]);
}

const fullBox = (type, version, flags, ...payload) => box(type, Buffer.from([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...payload);

export function ftyp(major = 'isom', compatible = ['isom', 'iso2', 'avc1', 'mp41']) {
    return box('ftyp', cc(major), u32(512), ...compatible.map(cc));
}

export function mvhd({ timescale = 1000, duration = 5000, version = 0 } = {}) {
    const rest = Buffer.alloc(80); // rate, volume, reserved, matrix, pre_defined, next_track_ID: not read
    return version === 1
        ? fullBox('mvhd', 1, 0, u64(0), u64(0), u32(timescale), u64(duration), rest)
        : fullBox('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), rest);
}

const FIXED_ONE = 0x00010000;
/** The nine matrix values of a rotation (what a phone writes for a clip it filmed on its side): 0, 90, 180 or 270 degrees. */
export function matrix(rotation = 0) {
    const a = { 0: [FIXED_ONE, 0, 0, FIXED_ONE], 90: [0, FIXED_ONE, -FIXED_ONE, 0], 180: [-FIXED_ONE, 0, 0, -FIXED_ONE], 270: [0, -FIXED_ONE, FIXED_ONE, 0] }[rotation];
    const [m11, m12, m21, m22] = a;
    return Buffer.concat([s32(m11), s32(m12), s32(0), s32(m21), s32(m22), s32(0), s32(0), s32(0), s32(0x40000000)]);
}

/** width and height are whole pixels, written as 16.16 fixed point; flags 3 = enabled and in the movie (a disabled track has 0). */
export function tkhd({ trackId = 1, width = 1280, height = 720, rotation = 0, version = 0, flags = 3, duration = 5000 } = {}) {
    const fixed = (n) => u32(Math.round(n * 65536));
    return version === 1
        ? fullBox('tkhd', 1, flags, u64(0), u64(0), u32(trackId), u32(0), u64(duration), Buffer.alloc(8), u16(0), u16(0), u16(0), u16(0), matrix(rotation), fixed(width), fixed(height))
        : fullBox('tkhd', 0, flags, u32(0), u32(0), u32(trackId), u32(0), u32(duration), Buffer.alloc(8), u16(0), u16(0), u16(0), u16(0), matrix(rotation), fixed(width), fixed(height));
}

export function mdhd({ timescale = 30000, duration = 150000, version = 0 } = {}) {
    return version === 1
        ? fullBox('mdhd', 1, 0, u64(0), u64(0), u32(timescale), u64(duration), u16(0x55c4), u16(0))
        : fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0));
}

export const hdlr = (handler) => fullBox('hdlr', 0, 0, u32(0), cc(handler), Buffer.alloc(12), Buffer.from('handler\0'));

/** The first sample entry of a video track: its coded size is where the file says it again (the local check falls back to it). */
export function stsd({ format = 'avc1', width = 1280, height = 720 } = {}) {
    const entry = box(format, Buffer.alloc(6), u16(1), u16(0), u16(0), Buffer.alloc(12), u16(width), u16(height), Buffer.alloc(50));
    return fullBox('stsd', 0, 0, u32(1), entry);
}

export function audioStsd({ format = 'mp4a' } = {}) {
    return fullBox('stsd', 0, 0, u32(1), box(format, Buffer.alloc(6), u16(1), Buffer.alloc(20)));
}

/** A track. kind 'vide' or 'soun'; `tkhdOptions` / `mdhdOptions` / `stsdOptions` pass through. */
export function trak({ kind = 'vide', tkhdOptions = {}, mdhdOptions = {}, stsdOptions = {} } = {}) {
    const sampleEntry = kind === 'vide' ? stsd(stsdOptions) : audioStsd(stsdOptions);
    return box('trak', tkhd(tkhdOptions), box('mdia', mdhd(mdhdOptions), hdlr(kind), box('minf', box('stbl', sampleEntry))));
}

export const moov = (...children) => box('moov', ...children);
export const mehd = ({ duration = 5000, version = 0 } = {}) => (version === 1 ? fullBox('mehd', 1, 0, u64(duration)) : fullBox('mehd', 0, 0, u32(duration)));
export const mvex = (...children) => box('mvex', ...children);

/**
 * The bytes of a small file: ftyp, moov, mdat in that order (or moov after the mdat with `moovLast`). `mdatBytes` is the size of the media data (zeros). Pieces can be replaced: `parts` is a list
 * of Buffers that are used as they are, in order, instead of the default layout.
 */
export function mp4Bytes({
    brand = 'isom', timescale = 1000, durationSeconds = 5, width = 1280, height = 720, rotation = 0, mdatBytes = 4096, moovLast = false, withFtyp = true, tracks = null, moovExtra = [], mvhdVersion = 0,
} = {}) {
    const children = tracks ?? [trak({ tkhdOptions: { width, height, rotation }, stsdOptions: { width, height } })];
    const moovBox = moov(mvhd({ timescale, duration: Math.round(durationSeconds * timescale), version: mvhdVersion }), ...children, ...moovExtra);
    const mdat = box('mdat', Buffer.alloc(mdatBytes));
    return Buffer.concat([...(withFtyp ? [ftyp(brand)] : []), ...(moovLast ? [mdat, moovBox] : [moovBox, mdat])]);
}

/**
 * The bytes of an audio file of `size` bytes. Not a real MP3 or M4A — this tool never looks into an audio (the page filters by type, the platform judges the content) — but a stream that differs
 * from block to block, so that a wrong cut or a wrong order of the parts of an upload shows as different bytes.
 */
export function audioBytes(size, seed = 1) {
    const bytes = Buffer.allocUnsafe(size);
    let x = seed >>> 0;
    for (let i = 0; i < size; i += 1) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        bytes[i] = x >>> 24;
    }
    return bytes;
}

/**
 * A made-up secret of `n` characters that looks like base64 (letters, digits, + and /), different at every position — for the tests of what a refusal that quotes a secret may show. The tag says FAKE
 * in it and means nothing; a real session token is hundreds of characters long, and so are these.
 */
export function longSecret(tag, n) {
    let s = '';
    for (let i = 0; s.length < n; i += 1) s += `${tag}${i.toString(36)}Qz+/`;
    return s.slice(0, n);
}
/** The five secrets of an upload, as long as real ones: the key id and the secret key of the uploader, its session token, the store's Auth and the session key of the apply answer. */
export const LONG_SECRETS = Object.freeze({
    ak: 'AKFAKEFAKEFAKEFAKE01', sk: longSecret('FAKEKEY', 44), token: longSecret('FAKETOKEN', 704), auth: longSecret('FAKEAUTH', 160), sessionKey: longSecret('FAKESESSION', 400),
});
/** `n` characters of words with no digit and no long run of letters, no secret in them: what stands before a quoted secret in the made-up words of a platform. */
export const fillerWords = (n) => 'oh no '.repeat(Math.ceil(n / 6)).slice(0, n);

/** A temp directory for one test file's media files (the hermetic loader removes directories named dy-… when the process ends). */
export function tempRoot(prefix = 'dy-media-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function writeFile(root, name, content) {
    const file = path.join(root, name);
    fs.writeFileSync(file, content);
    return file;
}

/** A SPARSE file of `totalBytes` zeros (a hole: the file system keeps nothing), for the tests that only need a size. */
export function writeSparseFile(root, name, totalBytes) {
    const file = path.join(root, name);
    const fd = fs.openSync(file, 'w');
    try {
        fs.ftruncateSync(fd, totalBytes);
    } finally {
        fs.closeSync(fd);
    }
    return file;
}

/**
 * A SPARSE MP4 file of `totalBytes`: the head (ftyp + moov, as `mp4Bytes` makes them with a tiny mdat) is real, the media data after it is a hole, so the file system keeps only the head.
 * The mdat box's size field is rewritten to cover the whole rest of the file. Used for sizes that matter to the uploader (a part boundary, 5 MiB, 200 MiB, 1000 MiB).
 */
export function writeSparseMp4(root, name, totalBytes, options = {}) {
    const head = mp4Bytes({ ...options, moovLast: false, mdatBytes: 0 }); // ends with an empty mdat box: an 8-byte header
    const mdatAt = head.length - 8;
    const file = path.join(root, name);
    const fd = fs.openSync(file, 'w');
    try {
        fs.writeSync(fd, head.subarray(0, mdatAt));
        const mdatSize = totalBytes - mdatAt;
        if (mdatSize > 0xffffffff) {
            fs.writeSync(fd, Buffer.concat([u32(1), cc('mdat'), u64(mdatSize)]));
        } else {
            fs.writeSync(fd, Buffer.concat([u32(mdatSize), cc('mdat')]));
        }
        fs.ftruncateSync(fd, totalBytes);
    } finally {
        fs.closeSync(fd);
    }
    return file;
}

/**
 * A sparse file in the layout a phone or an editor writes when it does not "fast start" the file: ftyp, then the media data (a hole of `mdatBytes`), then the moov box LAST. A reader that wants
 * the moov box has to jump over the media data.
 */
export function writeSparseMp4MoovLast(root, name, mdatBytes, options = {}) {
    const head = ftyp(options.brand ?? 'isom');
    const tail = mp4Bytes({ ...options, withFtyp: false, mdatBytes: 0 }).subarray(0, -8); // the moov box without the empty mdat that mp4Bytes appends
    const file = path.join(root, name);
    const fd = fs.openSync(file, 'w');
    try {
        fs.writeSync(fd, head, 0, head.length, 0);
        const mdatHeader = Buffer.concat([u32(8 + mdatBytes), cc('mdat')]);
        fs.writeSync(fd, mdatHeader, 0, mdatHeader.length, head.length);
        fs.ftruncateSync(fd, head.length + 8 + mdatBytes); // the hole
        fs.writeSync(fd, tail, 0, tail.length, head.length + 8 + mdatBytes);
    } finally {
        fs.closeSync(fd);
    }
    return file;
}
