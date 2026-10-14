// The local side of a media upload (asset-upload-video, asset-upload-audio): the file the operator names, its SHA-256, the reader that gives the uploader one part at a time, and the page's own
// rules over what the file says.
//
// THE FILE IS DATA, as for the images (asset-common.mjs): it is never printed or stored; a result carries its name, size, container, measure and SHA-256. It is NOT read into memory whole: a
// video can be 1000 MiB. The hash is streamed (hashFile); the uploader asks for [start, end) of it through fileReader, one part at a time, and the reader refuses a file that is not the file
// that was checked — the size and the modification time are compared on every read, and the hash is compared with the bytes that were SENT at the end by the command.
//
// THE CHECKS. Problems with the ARGUMENT (missing, unreadable, not a regular file, empty) are usage errors, raised before anything is made (exit 2). The PAGE'S rules over the file — its type
// (the picker filters by extension), its size, and what its boxes say (width, height, duration, bitrate, ratio: the page reads them from a <video> element) — are not usage errors: a file they
// refuse is FAILED with the page's own words and nothing is sent (the owner's decision D3a). A file whose boxes this tool cannot read is refused in the tool's own words, because the page's
// way of measuring (a browser) is not available here and what cannot be judged is not sent.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { usageError } from '../../errors.mjs';
import { AUDIO_NOTE_MAX_BYTES, RULE_WORDS, VIDEO_MAX_BYTES, bitrateOf, extensionProblem, videoRuleProblem } from './media-rules.mjs';

const HASH_CHUNK = 4 * 1024 * 1024;
const cut = (text) => (String(text).length > 200 ? `${String(text).slice(0, 200)}…` : String(text));

/**
 * The facts of the file named by --file: { path, name, size, extension, mtimeMs }. Every problem with the argument is a usage error (exit 2) raised before anything is made.
 * @param {*} file
 */
export function statMediaFile(file) {
    if (typeof file !== 'string' || file === '') throw usageError('--file is required: the video or audio file to upload');
    let stat;
    try {
        stat = fs.statSync(file);
    } catch (err) {
        throw usageError(`--file ${cut(file)}: cannot be read (${err?.code ?? 'error'})`);
    }
    if (!stat.isFile()) throw usageError(`--file ${cut(file)} is not a regular file`);
    if (stat.size === 0) throw usageError(`--file ${cut(file)} is empty`);
    const name = path.basename(file);
    return { path: file, name, size: stat.size, extension: path.extname(name).toLowerCase(), mtimeMs: stat.mtimeMs };
}

const changed = (facts, stat) => stat.size !== facts.size || stat.mtimeMs !== facts.mtimeMs;

/** The SHA-256 of the file as lower-case hex, streamed. A file that is not the size and age it was when it was checked, or cannot be read, is an Error. */
export async function hashFile(facts) {
    let handle;
    try {
        handle = await fs.promises.open(facts.path, 'r');
    } catch (err) {
        throw new Error(`the file cannot be read (${err?.code ?? 'error'})`);
    }
    try {
        if (changed(facts, await handle.stat())) throw new Error('the file changed after it was checked (its size or its time is not what it was)');
        const hash = crypto.createHash('sha256');
        const buffer = Buffer.allocUnsafe(Math.min(HASH_CHUNK, facts.size));
        let position = 0;
        while (position < facts.size) {
            const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, facts.size - position), position);
            if (bytesRead === 0) break;
            hash.update(buffer.subarray(0, bytesRead));
            position += bytesRead;
        }
        if (position !== facts.size || changed(facts, await handle.stat())) throw new Error('the file changed while it was read');
        return hash.digest('hex');
    } finally {
        await handle.close();
    }
}

/**
 * A reader for the uploader: readRange(start, end) gives the bytes [start, end) of the file, read from one open descriptor; the size and the modification time are compared with the
 * checked file's on every read, so a file that changed in between is an Error and not a different upload. close() closes the descriptor (twice is harmless).
 */
export function fileReader(facts) {
    let fd;
    try {
        fd = fs.openSync(facts.path, 'r');
    } catch (err) {
        throw new Error(`the file cannot be read (${err?.code ?? 'error'})`);
    }
    return {
        readRange(start, end) {
            if (fd === undefined) throw new Error('the file reader is closed');
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > facts.size) throw new Error(`the range ${start}-${end} is not inside the file (0-${facts.size})`);
            if (changed(facts, fs.fstatSync(fd))) throw new Error('the file changed after it was checked (its size or its time is not what it was)');
            const buffer = Buffer.allocUnsafe(end - start);
            let got = 0;
            while (got < buffer.length) {
                const n = fs.readSync(fd, buffer, got, buffer.length - got, start + got);
                if (n === 0) throw new Error('the file is shorter than it was when it was checked');
                got += n;
            }
            return buffer;
        },
        close() {
            if (fd === undefined) return;
            try { fs.closeSync(fd); } finally { fd = undefined; }
        },
    };
}

const unreadable = (probe) => ({
    rule: 'unreadable', source: 'tool', code: probe.code,
    words: `the file's MP4 boxes could not be read (${probe.reason}). The page measures a video in the browser; this tool cannot, and it cannot judge what it cannot read, so nothing is sent`,
});

/**
 * The page's rules over a video file: its type, its size and what its boxes say (`probe` is the mp4-probe result). The FIRST rule it breaks is the problem — { rule, words, source: 'page' }
 * with the page's own words, or { rule, words, source: 'tool', code } for a file the tool cannot judge. `measure` is the local measure the page rules were applied to (null when the boxes could
 * not be read): { width, height, duration, size, bitrate }.
 * @returns {{problem: null|object, measure: null|{width: number, height: number, duration: number, size: number, bitrate: number}}}
 */
export function videoFileProblem(facts, probe) {
    const format = extensionProblem(facts.name, 'video');
    if (format !== null) return { problem: { ...format, source: 'page' }, measure: null };
    if (facts.size > VIDEO_MAX_BYTES) return { problem: { rule: 'size', words: RULE_WORDS.size, source: 'page' }, measure: null };
    if (probe.ok !== true) return { problem: unreadable(probe), measure: null };
    if (probe.video === null) {
        const noSize = probe.tracks.video > 0;
        return {
            problem: {
                rule: 'no-video', source: 'tool', code: noSize ? 'NO_VIDEO_SIZE' : 'NO_VIDEO_TRACK',
                words: noSize ? 'the file has a video track but gives no size for it, so the page\'s rules cannot be applied; nothing is sent' : 'the file has no video track (it is sound only); nothing is sent',
            },
            measure: null,
        };
    }
    const measure = { width: probe.video.width, height: probe.video.height, duration: probe.durationSeconds, size: facts.size, bitrate: bitrateOf(facts.size, probe.durationSeconds) };
    const broken = videoRuleProblem(measure);
    return { problem: broken === null ? null : { rule: broken.rule, words: broken.words, source: 'page' }, measure };
}

/** The page's rule over an audio file: only its type. The 20 MiB the page states is a NOTE (null for a smaller file): the page never compares it with the file. */
export function audioFileProblem(facts) {
    const format = extensionProblem(facts.name, 'audio');
    if (format !== null) return { problem: { ...format, source: 'page' }, note: null };
    // the page compares nothing with an audio, but nothing this tool uploads is bigger than a video may be: a mistaken multi-gigabyte file is refused before it is hashed or sent (review finding F9)
    if (facts.size > VIDEO_MAX_BYTES) {
        return {
            problem: {
                rule: 'size', source: 'tool',
                words: `the audio is larger than 1000 MiB (${VIDEO_MAX_BYTES} bytes), the ceiling this tool applies to everything it uploads (the page states 20 MiB for an audio and compares nothing, so below the ceiling the platform decides); nothing is sent`,
            },
            note: null,
        };
    }
    const note = facts.size > AUDIO_NOTE_MAX_BYTES
        ? `the page says audio files are at most 20 MiB (大小≤20M), but no code of the page compares that with the file, so it is not enforced here either: this file is ${facts.size} bytes and the platform may refuse it`
        : null;
    return { problem: null, note };
}
