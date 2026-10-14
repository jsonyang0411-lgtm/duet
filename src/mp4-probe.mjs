// A small reader of the boxes of an MP4 / MOV file: what the 千川 视频库 page learns from a hidden <video> element before it uploads a video (width, height, duration — media-spec-A 1.2c, saved
// page code T96 @50334: `s=function(e){...}` loads the file into a <video preload="metadata"> and reads videoWidth, videoHeight and duration) is read here from the file itself, because this
// tool has no browser. The size on disk is the caller's; the bitrate the page computes (`floor(8*size/duration)`) is the caller's too.
//
// What it reads: the top-level boxes by their headers (the media data, `mdat`, is jumped over and never read — a 1 GB file is probed in a handful of small reads), and the moov box whole
// (at most maxMoovBytes). From the moov box: the movie header (mvhd: timescale and duration), the fragment header if there is one (mvex > mehd), and every track (trak): its header (tkhd:
// enabled flag, rotation matrix, width and height in 16.16 fixed point), its media header (mdhd: timescale and duration), its handler (hdlr: vide / soun) and the first sample entry of its sample
// descriptions (stsd: the codec's four letters and the coded width and height). Nothing is decoded.
//
// What a browser shows, and what this does about it: the duration is the movie's; the size is the track header's presentation size with the track's rotation matrix applied (a clip filmed on
// its side is 90 or 270 degrees and shows as tall as it is stored wide), and when the track header gives none the coded size of the sample entry stands in. The first ENABLED video track is
// the video. A file this cannot read is refused with a code and a reason (EMPTY, NOT_MP4, BAD_BOX, NO_MOOV, MOOV_TRUNCATED, MOOV_TOO_LARGE, INCOMPLETE, NO_DURATION, READ_ERROR) and is never
// guessed at: the caller refuses it as an upload that cannot be judged before anything is sent.
//
// Pure over a reader { size, readAt(position, length) -> Buffer (shorter than asked only at the end of the file) }; probeMp4File opens a real file. Tested on boxes made by hand
// (test/media-mp4-probe.test.mjs); on 2026-10-14 it read the two sample videos made with AVFoundation, and its width, height and duration agreed with the platform's measure of the same upload (the bit rate is not read
// from the file: the tool computes floor(8 × bytes / seconds) as the page does, and the platform's own figure was the same number); no video from a camera or an editing program has been read.

import fs from 'node:fs';

export const MAX_MOOV_BYTES = 64 * 1024 * 1024;
/** Real files have a handful of top-level boxes; a fragmented one has two for every fragment (a 5-minute clip cut into 1-frame fragments is 18000). */
export const MAX_TOP_LEVEL_BOXES = 200000;
const MAX_DEPTH = 8;
const FIXED_ONE = 0x10000;

const FIRST_BOX_TYPES = new Set(['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'pnot', 'uuid', 'styp', 'sidx', 'meta', 'pdin', 'junk']);

class ProbeError extends Error {
    constructor(code, reason) {
        super(reason);
        this.code = code;
    }
}

const fail = (code, reason) => { throw new ProbeError(code, reason); };

/**
 * The header of the box at `at` inside `buf` (a buffer holding a whole parent box's payload, or a few bytes read from a file): { type, size, headerSize } or a failure. `end` is the end of the bytes
 * in `buf`; `remaining` is how much of the parent (or of the file) is left from `at` on — what a box whose size field is 0 runs to.
 */
function boxHeader(buf, at, end, remaining = end - at) {
    if (end - at < 8) fail('BAD_BOX', 'a box header is cut off');
    let size = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    let headerSize = 8;
    if (size === 1) {
        if (end - at < 16) fail('BAD_BOX', `the 64-bit size of box ${JSON.stringify(type)} is cut off`);
        const big = buf.readBigUInt64BE(at + 8);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) fail('BAD_BOX', `box ${JSON.stringify(type)} has a size no file can have`);
        size = Number(big);
        headerSize = 16;
    } else if (size === 0) {
        size = remaining; // to the end of whatever holds it
    }
    if (size < headerSize) fail('BAD_BOX', `box ${JSON.stringify(type)} is smaller than its own header`);
    return { type, size, headerSize };
}

/** The boxes inside a parent's payload [start, end) of `buf`: { type, start (of the payload), end }. A child that reaches past its parent is a malformed file. */
function children(buf, start, end) {
    const out = [];
    let at = start;
    while (end - at >= 8) {
        const h = boxHeader(buf, at, end);
        if (at + h.size > end) fail('BAD_BOX', `box ${JSON.stringify(h.type)} reaches past the box that holds it`);
        out.push({ type: h.type, start: at + h.headerSize, end: at + h.size });
        at += h.size;
    }
    return out;
}

const u64 = (buf, at) => {
    const big = buf.readBigUInt64BE(at);
    return big === 0xffffffffffffffffn ? Infinity : Number(big);
};

/** The movie header or media header: { timescale, duration } — `duration` is Infinity when the file says "unknown" (all ones), 0 when it says nothing. */
function timeHeader(buf, box, what) {
    const len = box.end - box.start;
    const version = len >= 1 ? buf[box.start] : -1;
    if (version === 0 && len >= 20) return { timescale: buf.readUInt32BE(box.start + 12), duration: buf.readUInt32BE(box.start + 16) === 0xffffffff ? Infinity : buf.readUInt32BE(box.start + 16) };
    if (version === 1 && len >= 32) return { timescale: buf.readUInt32BE(box.start + 20), duration: u64(buf, box.start + 24) };
    return fail('BAD_BOX', `the ${what} header is too short or of a version this does not read`);
}

function fragmentDuration(buf, box) {
    const len = box.end - box.start;
    const version = len >= 1 ? buf[box.start] : -1;
    if (version === 0 && len >= 8) return buf.readUInt32BE(box.start + 4) === 0xffffffff ? Infinity : buf.readUInt32BE(box.start + 4);
    if (version === 1 && len >= 12) return u64(buf, box.start + 4);
    return 0;
}

function rotationOf(m) {
    const near = (x, y) => Math.abs(x - y) <= 256;
    const [a, b, c, d] = m;
    if (near(a, 0) && near(d, 0) && near(b, FIXED_ONE) && near(c, -FIXED_ONE)) return 90;
    if (near(a, 0) && near(d, 0) && near(b, -FIXED_ONE) && near(c, FIXED_ONE)) return 270;
    if (near(a, -FIXED_ONE) && near(d, -FIXED_ONE) && near(b, 0) && near(c, 0)) return 180;
    return 0;
}

/** The track header: { enabled, rotation, width, height } (sizes rounded to whole pixels) or null when it is too short to hold them. */
function trackHeader(buf, box) {
    const len = box.end - box.start;
    const version = len >= 1 ? buf[box.start] : -1;
    const matrixAt = version === 1 ? 52 : 40;
    const needed = matrixAt + 36 + 8;
    if ((version !== 0 && version !== 1) || len < needed) return null;
    const flags = (buf[box.start + 1] << 16) | (buf[box.start + 2] << 8) | buf[box.start + 3];
    const matrix = [0, 1, 3, 4].map((i) => buf.readInt32BE(box.start + matrixAt + i * 4));
    const sizeAt = matrixAt + 36;
    return {
        enabled: (flags & 1) === 1, rotation: rotationOf(matrix),
        width: Math.round(buf.readUInt32BE(box.start + sizeAt) / FIXED_ONE), height: Math.round(buf.readUInt32BE(box.start + sizeAt + 4) / FIXED_ONE),
    };
}

/** The first sample entry of a sample description: { codec, width, height } with null / 0 for what the entry is too short to hold. */
function sampleEntry(buf, box) {
    const len = box.end - box.start;
    if (len < 16) return { codec: null, width: 0, height: 0 };
    const count = buf.readUInt32BE(box.start + 4);
    if (count < 1) return { codec: null, width: 0, height: 0 };
    const at = box.start + 8;
    const size = buf.readUInt32BE(at);
    if (size < 8 || at + size > box.end) return { codec: null, width: 0, height: 0 };
    const codec = buf.toString('latin1', at + 4, at + 8);
    if (size < 36) return { codec, width: 0, height: 0 };
    return { codec, width: buf.readUInt16BE(at + 32), height: buf.readUInt16BE(at + 34) };
}

function readTrack(buf, trak) {
    const out = { kind: 'other', header: null, media: null, entry: null };
    for (const child of children(buf, trak.start, trak.end)) {
        if (child.type === 'tkhd') {
            out.header = trackHeader(buf, child);
        } else if (child.type === 'mdia') {
            for (const m of children(buf, child.start, child.end)) {
                if (m.type === 'mdhd') {
                    try { out.media = timeHeader(buf, m, 'media'); } catch { out.media = null; }
                } else if (m.type === 'hdlr' && m.end - m.start >= 12) {
                    const handler = buf.toString('latin1', m.start + 8, m.start + 12);
                    out.kind = handler === 'vide' ? 'video' : handler === 'soun' ? 'audio' : 'other';
                } else if (m.type === 'minf') {
                    for (const s of children(buf, m.start, m.end)) {
                        if (s.type !== 'stbl') continue;
                        for (const d of children(buf, s.start, s.end)) if (d.type === 'stsd') out.entry = sampleEntry(buf, d);
                    }
                }
            }
        }
    }
    return out;
}

const knownDuration = (t) => t !== null && t.timescale > 0 && t.duration > 0 && Number.isFinite(t.duration);

function movieFacts(moov) {
    const buf = moov.buf;
    let movie = null;
    let fragment = null;
    let fragmented = false;
    const tracks = [];
    for (const child of children(buf, 0, buf.length)) {
        if (child.type === 'mvhd') movie = timeHeader(buf, child, 'movie');
        else if (child.type === 'trak') tracks.push(readTrack(buf, child));
        else if (child.type === 'mvex') {
            fragmented = true;
            for (const e of children(buf, child.start, child.end)) if (e.type === 'mehd') fragment = fragmentDuration(buf, e);
        }
    }
    if (movie === null) fail('NO_DURATION', 'the moov box has no movie header (mvhd), so the duration cannot be read');
    if (movie.timescale === 0) fail('NO_DURATION', 'the movie header has a timescale of 0, so the duration cannot be read');
    let seconds = null;
    if (movie.duration > 0 && Number.isFinite(movie.duration)) {
        seconds = movie.duration / movie.timescale;
    } else if (fragment !== null && fragment > 0 && Number.isFinite(fragment)) {
        seconds = fragment / movie.timescale;
    } else {
        // the movie says 0 or "unknown": the longest media duration of a video track, else of any track
        const media = (list) => list.map((t) => t.media).filter(knownDuration).map((t) => t.duration / t.timescale);
        const fromVideo = media(tracks.filter((t) => t.kind === 'video'));
        const fromAny = media(tracks);
        seconds = fromVideo.length ? Math.max(...fromVideo) : fromAny.length ? Math.max(...fromAny) : null;
    }
    if (seconds === null || !(seconds > 0)) fail('NO_DURATION', 'no duration can be read from the movie header, the fragment header or the tracks');
    return { seconds, fragmented, tracks };
}

function videoOf(tracks) {
    const videos = tracks.filter((t) => t.kind === 'video');
    const chosen = videos.find((t) => t.header?.enabled === true) ?? videos[0];
    if (!chosen) return null;
    const h = chosen.header;
    const fromHeader = h !== null && h.width > 0 && h.height > 0;
    const e = chosen.entry;
    const fromEntry = e !== null && e.width > 0 && e.height > 0;
    if (!fromHeader && !fromEntry) return null;
    const rotation = h?.rotation ?? 0;
    const stored = fromHeader ? { width: h.width, height: h.height } : { width: e.width, height: e.height };
    const turned = rotation === 90 || rotation === 270;
    return {
        width: turned ? stored.height : stored.width, height: turned ? stored.width : stored.height, rotation,
        dimensionsFrom: fromHeader ? 'tkhd' : 'stsd', codec: e?.codec ?? null,
    };
}

/**
 * Probes an MP4 / MOV file through a reader. Never throws for a file it cannot read: it returns { ok: false, code, reason }.
 * @param {{size: number, readAt: function(number, number): Buffer}} reader
 * @param {{maxMoovBytes?: number, maxTopLevelBoxes?: number}} [options]
 * @returns {{ok: true, container: 'mp4'|'mov', majorBrand: string|null, fragmented: boolean, durationSeconds: number,
 *            tracks: {video: number, audio: number, other: number},
 *            video: {width: number, height: number, rotation: number, dimensionsFrom: 'tkhd'|'stsd', codec: string|null}|null}
 *          | {ok: false, code: string, reason: string}}
 */
export function probeMp4(reader, { maxMoovBytes = MAX_MOOV_BYTES, maxTopLevelBoxes = MAX_TOP_LEVEL_BOXES } = {}) {
    try {
        const { size } = reader;
        if (size === 0) fail('EMPTY', 'the file is empty');
        if (size < 8) fail('NOT_MP4', 'the file is too short to hold a box: it is not an MP4 or MOV file');
        let offset = 0;
        let boxes = 0;
        let majorBrand = null;
        let moov = null;
        let sawMoof = false;
        while (size - offset >= 8) {
            boxes += 1;
            if (boxes > maxTopLevelBoxes) fail('BAD_BOX', `the file has more than ${maxTopLevelBoxes} top-level boxes`);
            const head = reader.readAt(offset, 16);
            const h = boxHeader(head, 0, Math.min(head.length, size - offset), size - offset);
            if (offset === 0 && !FIRST_BOX_TYPES.has(h.type)) fail('NOT_MP4', 'the file does not start like an MP4 or MOV file (no ftyp, moov or media data box first)');
            const reachesPast = offset + h.size > size;
            if (reachesPast && h.type === 'moov') fail('MOOV_TRUNCATED', 'the moov box is cut off: the file is incomplete');
            if (reachesPast && h.type === 'mdat') fail('INCOMPLETE', 'the media data box is longer than the file: the file looks cut off');
            if (reachesPast) fail('BAD_BOX', `box ${JSON.stringify(h.type)} at offset ${offset} reaches past the end of the file`);
            if (h.type === 'ftyp' && majorBrand === null) {
                const brand = reader.readAt(offset + h.headerSize, 4);
                if (brand.length === 4) majorBrand = brand.toString('latin1');
            } else if (h.type === 'moov' && moov === null) {
                moov = { offset: offset + h.headerSize, length: h.size - h.headerSize };
                if (moov.length > maxMoovBytes) fail('MOOV_TOO_LARGE', `the moov box is ${moov.length} bytes, more than the ${maxMoovBytes} this reads`);
            } else if (h.type === 'moof') {
                sawMoof = true;
            }
            offset += h.size;
        }
        if (moov === null) fail('NO_MOOV', 'the file has no moov box, which holds the duration and the size: it is not a finished MP4 or MOV file');
        const buf = reader.readAt(moov.offset, moov.length);
        if (buf.length < moov.length) fail('MOOV_TRUNCATED', 'the moov box could not be read to its end');
        const facts = movieFacts({ buf });
        const count = (kind) => facts.tracks.filter((t) => t.kind === kind).length;
        return {
            ok: true, container: majorBrand === null || majorBrand === 'qt  ' ? 'mov' : 'mp4', majorBrand, fragmented: facts.fragmented || sawMoof, durationSeconds: facts.seconds,
            tracks: { video: count('video'), audio: count('audio'), other: count('other') }, video: videoOf(facts.tracks),
        };
    } catch (err) {
        if (err instanceof ProbeError) return { ok: false, code: err.code, reason: err.message };
        return { ok: false, code: 'READ_ERROR', reason: `the file could not be read (${err?.code ?? err?.name ?? 'error'})` };
    }
}

/** Probes a file on disk by its descriptor (opened and closed here). Errors come back as { ok: false, code: 'READ_ERROR' }. */
export function probeMp4File(file, options) {
    let fd;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile()) return { ok: false, code: 'READ_ERROR', reason: 'it is not a regular file' };
        fd = fs.openSync(file, 'r');
        const reader = {
            size: stat.size,
            readAt(position, length) {
                const buf = Buffer.allocUnsafe(length);
                let got = 0;
                while (got < length) {
                    const n = fs.readSync(fd, buf, got, length - got, position + got);
                    if (n === 0) break;
                    got += n;
                }
                return buf.subarray(0, got);
            },
        };
        return probeMp4(reader, options);
    } catch (err) {
        return { ok: false, code: 'READ_ERROR', reason: `the file could not be read (${err?.code ?? err?.name ?? 'error'})` };
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}
