// A ZIP archive reader with no dependency: the central directory, stored and deflated entries (node:zlib inflateRawSync), and the guards a file that came from a link
// needs before anything in it is believed. It reads a whole archive that is already in memory; it extracts nothing to disk, so a path in an entry name can never be written
// anywhere — it is still refused, because a name that leaves the archive says the file is not a report.
//
// WHAT IS CHECKED (each failure is a FILE_* error, file-errors.mjs; nothing a part holds is ever quoted):
//   the end record   found from the end of the file and required to close it exactly (a signature inside a comment, bytes after the record); one disk; no zip64 (refused as
//                    unsupported — a report is far below 4 GiB and 65 535 entries); the central directory must end exactly where the end record begins
//   every entry      the signature, the name (UTF-8; no empty name, control character, backslash, leading slash or drive letter, "." / ".." / empty segment; no name twice, also
//                    not in another case), no encryption, method 0 (stored) or 8 (deflate), no zip64 size, no other disk; a directory entry (a name ending in "/") declares no content
//   every local header   at its offset, before the central directory, with the SAME name as the central one (a file whose two directories disagree is two files in one);
//                    the data lies before the central directory and no two entries' stretches overlap
//   an inflated entry    the declared size within the ceiling, a compression ratio no bomb has, the running total of everything inflated within its ceiling; inflation is
//                    capped at the DECLARED size (maxOutputLength), so an entry that lies about its size cannot grow past it; the result must have exactly the declared length
//                    and the declared CRC-32
// The ceilings are ZIP_LIMITS; a caller may lower (or raise) any of them.

import zlib from 'node:zlib';
import { FILE_CODES as C, fileError } from './file-errors.mjs';

const MiB = 1024 * 1024;
export const ZIP_LIMITS = Object.freeze({
    /** The archive itself. */
    maxArchiveBytes: 512 * MiB,
    /** Entries in the central directory. A report has a handful. */
    maxEntries: 10_000,
    /** One entry, uncompressed, as the central directory declares it. */
    maxEntryBytes: 256 * MiB,
    /** Everything this reader inflates during its life. */
    maxTotalBytes: 512 * MiB,
    /** Uncompressed ÷ compressed above which an entry is a bomb, judged only for entries larger than `ratioFloorBytes`. */
    maxRatio: 1000,
    ratioFloorBytes: 4 * MiB,
    /** The bytes of one entry name. */
    maxNameBytes: 512,
});

const SIG_END = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();

/** The CRC-32 (ISO 3309, as ZIP uses it) of the bytes, an unsigned 32-bit integer. */
export function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

/** A name for a message: cut short, control characters shown as dots. Names are structure, not data, but a hostile one must not make a long or odd message. */
const shown = (name) => JSON.stringify(String(name).slice(0, 60).replace(/[\u0000-\u001f\u007f]/g, '.'));

/**
 * What is wrong with an entry name (a text), or null. The rules are those of a path that must stay inside the archive: see the header.
 */
export function nameProblem(name) {
    if (name === '') return 'an empty name';
    if (/[\u0000-\u001f\u007f]/.test(name)) return 'a control character in the name';
    if (name.includes('\\')) return 'a backslash in the name';
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return 'an absolute path';
    const parts = (name.endsWith('/') ? name.slice(0, -1) : name).split('/');
    if (parts.some((part) => part === '..')) return 'a ".." segment (a path that leaves the archive)';
    if (parts.some((part) => part === '.' || part === '')) return 'an empty or "." segment';
    return null;
}

/**
 * Open an archive that is in memory.
 * @param {Uint8Array|Buffer} input the whole file
 * @param {Partial<typeof ZIP_LIMITS>} [overrides] ceilings to use instead of ZIP_LIMITS
 * @returns {{ entries: {name: string, directory: boolean, size: number, compressedSize: number, method: number}[], has(name: string): boolean, read(name: string): Buffer, inflatedBytes(): number }}
 */
export function openZip(input, overrides = {}) {
    const limits = { ...ZIP_LIMITS, ...overrides };
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const length = bytes.length;
    if (length > limits.maxArchiveBytes) {
        throw fileError(C.TOO_LARGE, `the archive is ${length} bytes, more than the ${limits.maxArchiveBytes} this reader opens`, 'Nothing was read from it.');
    }
    if (length < 22) throw fileError(C.CORRUPT, `the file is ${length} bytes: too short to be a ZIP archive`);

    // --- the end record: the last one that closes the file exactly
    let end = -1;
    let sawSignature = false;
    for (let i = length - 22; i >= Math.max(0, length - 22 - 0xFFFF); i -= 1) {
        if (bytes.readUInt32LE(i) !== SIG_END) continue;
        sawSignature = true;
        if (i + 22 + bytes.readUInt16LE(i + 20) === length) { end = i; break; }
    }
    if (end < 0) {
        throw fileError(C.CORRUPT, sawSignature
            ? 'the end-of-archive record does not close the file (bytes after it, or a comment length that does not fit): the archive is damaged or has something appended'
            : 'no end-of-archive record: the file is not a ZIP archive, or it is truncated');
    }
    const disk = bytes.readUInt16LE(end + 4);
    const directoryDisk = bytes.readUInt16LE(end + 6);
    const entriesOnDisk = bytes.readUInt16LE(end + 8);
    const total = bytes.readUInt16LE(end + 10);
    const directorySize = bytes.readUInt32LE(end + 12);
    const directoryOffset = bytes.readUInt32LE(end + 16);
    if (disk !== 0 || directoryDisk !== 0) throw fileError(C.UNSUPPORTED, 'the archive is split over several disks');
    if (total === 0xFFFF || directorySize === 0xFFFFFFFF || directoryOffset === 0xFFFFFFFF || (end >= 20 && bytes.readUInt32LE(end - 20) === SIG_ZIP64_LOCATOR)) {
        throw fileError(C.UNSUPPORTED, 'the archive uses zip64, which this reader does not read (a report is far below its limits)');
    }
    if (entriesOnDisk !== total) throw fileError(C.CORRUPT, 'the end record counts the entries twice, differently');
    if (total > limits.maxEntries) throw fileError(C.TOO_LARGE, `the archive has ${total} entries, more than the ${limits.maxEntries} this reader opens`);
    if (directoryOffset + directorySize !== end) throw fileError(C.CORRUPT, 'the central directory does not end where the end record begins');

    // --- the central directory
    const decoder = new TextDecoder('utf-8');
    const entries = [];
    const byName = new Map();
    const lowerNames = new Set();
    let at = directoryOffset;
    for (let n = 0; n < total; n += 1) {
        if (at + 46 > end || bytes.readUInt32LE(at) !== SIG_CENTRAL) throw fileError(C.CORRUPT, `central directory entry ${n + 1} is missing or damaged`);
        const flags = bytes.readUInt16LE(at + 8);
        const method = bytes.readUInt16LE(at + 10);
        const crc = bytes.readUInt32LE(at + 16);
        const compressedSize = bytes.readUInt32LE(at + 20);
        const size = bytes.readUInt32LE(at + 24);
        const nameLength = bytes.readUInt16LE(at + 28);
        const extraLength = bytes.readUInt16LE(at + 30);
        const commentLength = bytes.readUInt16LE(at + 32);
        const startDisk = bytes.readUInt16LE(at + 34);
        const offset = bytes.readUInt32LE(at + 42);
        const next = at + 46 + nameLength + extraLength + commentLength;
        if (next > end) throw fileError(C.CORRUPT, `central directory entry ${n + 1} runs past the end of the directory`);
        if (nameLength > limits.maxNameBytes) throw fileError(C.UNSAFE, `entry ${n + 1} has a name of ${nameLength} bytes, more than the ${limits.maxNameBytes} this reader allows`);
        const nameBytes = bytes.subarray(at + 46, at + 46 + nameLength);
        const name = decoder.decode(nameBytes);
        const problem = nameProblem(name);
        if (problem) throw fileError(C.UNSAFE, `entry ${n + 1} (${shown(name)}) has ${problem}`);
        if (byName.has(name) || lowerNames.has(name.toLowerCase())) throw fileError(C.UNSAFE, `the archive names ${shown(name)} twice (also counting upper and lower case): which one a reader takes would be a guess`);
        if (flags & 0x1 || flags & 0x40 || flags & 0x2000) throw fileError(C.UNSUPPORTED, `entry ${shown(name)} is encrypted`);
        if (method !== METHOD_STORED && method !== METHOD_DEFLATE) throw fileError(C.UNSUPPORTED, `entry ${shown(name)} uses compression method ${method}; this reader knows stored (0) and deflate (8)`);
        if (compressedSize === 0xFFFFFFFF || size === 0xFFFFFFFF || offset === 0xFFFFFFFF) throw fileError(C.UNSUPPORTED, `entry ${shown(name)} needs zip64`);
        if (startDisk !== 0) throw fileError(C.UNSUPPORTED, `entry ${shown(name)} starts on another disk`);
        const directory = name.endsWith('/');
        // A directory holds no content: it DECLARES none. (Its compressed size is not judged: a writer that deflates everything, the Java class library's ZipOutputStream among them,
        // gives a directory the empty deflate stream — two bytes — and that is a normal archive. Nothing is read from a directory entry, and read() refuses one.)
        if (directory && size !== 0) throw fileError(C.CORRUPT, `the directory entry ${shown(name)} has data`);
        if (method === METHOD_STORED && compressedSize !== size) throw fileError(C.CORRUPT, `entry ${shown(name)} is stored but its two sizes differ`);

        // --- its local header: same name, before the central directory, the data inside the file
        let dataStart = 0;
        let dataEnd = 0;
        if (!directory) {
            if (offset + 30 > directoryOffset || bytes.readUInt32LE(offset) !== SIG_LOCAL) throw fileError(C.CORRUPT, `the local header of entry ${shown(name)} is missing or damaged`);
            const localNameLength = bytes.readUInt16LE(offset + 26);
            const localExtraLength = bytes.readUInt16LE(offset + 28);
            const localName = bytes.subarray(offset + 30, offset + 30 + localNameLength);
            if (offset + 30 + localNameLength > directoryOffset || !localName.equals(nameBytes)) {
                throw fileError(C.UNSAFE, `the local header of entry ${shown(name)} names another file than the central directory does: the archive is two files in one`);
            }
            dataStart = offset + 30 + localNameLength + localExtraLength;
            dataEnd = dataStart + compressedSize;
            if (dataEnd > directoryOffset) throw fileError(C.CORRUPT, `the data of entry ${shown(name)} runs into the central directory`);
        }
        const entry = { name, directory, method, crc, size, compressedSize, offset, dataStart, dataEnd };
        entries.push(entry);
        byName.set(name, entry);
        lowerNames.add(name.toLowerCase());
        at = next;
    }
    if (at !== end) throw fileError(C.CORRUPT, 'the central directory holds bytes after its last entry');
    // no two entries' stretches (local header to the end of the data) overlap
    const files = entries.filter((e) => !e.directory).sort((a, b) => a.offset - b.offset);
    for (let i = 1; i < files.length; i += 1) {
        if (files[i - 1].dataEnd > files[i].offset) throw fileError(C.UNSAFE, `entries ${shown(files[i - 1].name)} and ${shown(files[i].name)} overlap in the file`);
    }

    let inflated = 0;
    return {
        entries: Object.freeze(entries.map((e) => Object.freeze({ name: e.name, directory: e.directory, size: e.size, compressedSize: e.compressedSize, method: e.method }))),
        has: (name) => byName.has(name),
        inflatedBytes: () => inflated,
        read(name) {
            const entry = byName.get(name);
            if (!entry) throw fileError(C.CORRUPT, `the archive has no part ${shown(name)}`);
            if (entry.directory) throw fileError(C.CORRUPT, `${shown(name)} is a directory entry, not a file`);
            if (entry.size > limits.maxEntryBytes) {
                throw fileError(C.TOO_LARGE, `part ${shown(name)} is ${entry.size} bytes uncompressed, more than the ${limits.maxEntryBytes} this reader inflates`, 'Nothing was inflated.');
            }
            if (entry.size > limits.ratioFloorBytes && entry.size / Math.max(1, entry.compressedSize) > limits.maxRatio) {
                throw fileError(C.UNSAFE, `part ${shown(name)} expands ${Math.round(entry.size / Math.max(1, entry.compressedSize))} times (${entry.compressedSize} → ${entry.size} bytes): a compression bomb, not a report`, 'Nothing was inflated.');
            }
            if (inflated + entry.size > limits.maxTotalBytes) {
                throw fileError(C.TOO_LARGE, `inflating part ${shown(name)} would take the total past ${limits.maxTotalBytes} bytes`, 'Nothing more was inflated.');
            }
            const raw = bytes.subarray(entry.dataStart, entry.dataEnd);
            let out;
            if (entry.size === 0) {
                out = Buffer.alloc(0);
            } else if (entry.method === METHOD_STORED) {
                out = Buffer.from(raw);
            } else {
                try {
                    // never more than the declared size: an entry that lies about it cannot grow past it
                    out = zlib.inflateRawSync(raw, { maxOutputLength: entry.size });
                } catch (error) {
                    if (error?.code === 'ERR_BUFFER_TOO_LARGE') throw fileError(C.CORRUPT, `part ${shown(name)} inflates to more than the ${entry.size} bytes its entry declares`);
                    throw fileError(C.CORRUPT, `part ${shown(name)} cannot be inflated (${typeof error?.code === 'string' ? error.code : 'damaged data'})`);
                }
            }
            if (out.length !== entry.size) throw fileError(C.CORRUPT, `part ${shown(name)} inflates to ${out.length} bytes, not the ${entry.size} its entry declares`);
            if (crc32(out) !== entry.crc) throw fileError(C.CORRUPT, `part ${shown(name)} does not match its checksum: the data is damaged`);
            inflated += out.length;
            return out;
        },
    };
}
