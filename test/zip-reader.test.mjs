import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { DyError } from '../src/errors.mjs';
import { ZIP_LIMITS, crc32, nameProblem, openZip } from '../src/zip-reader.mjs';
import { crc, endOf, zip } from './table-fixtures.mjs';

// The ZIP reader (src/zip-reader.mjs): what it reads, and every way an archive can be wrong that it must refuse. The archives are generated here, byte by byte
// (test/table-fixtures.mjs), and damaged in ONE place each. Nothing real is in them.

/** The error `fn` throws, which must be one of the tool's own with the given code and a message matching `pattern`. */
function refuses(fn, code, pattern) {
    let error = null;
    try {
        fn();
    } catch (e) {
        error = e;
    }
    assert.ok(error instanceof DyError, `a DyError was thrown (got ${error?.stack ?? 'nothing'})`);
    assert.equal(error.code, code, error.message);
    assert.equal(error.exitCode, 1, 'a file problem is exit 1');
    if (pattern) assert.match(error.message, pattern);
    return error;
}

const text = (n) => `line ${n} of a report file, with some words in it\n`.repeat(n);

test('crc32 is the CRC-32 of ISO 3309: the check value of "123456789", the empty input, and agreement with an independent implementation', () => {
    assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
    assert.equal(crc32(Buffer.alloc(0)), 0);
    const sawtooth = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 131 + 17) & 255));
    for (const sample of [Buffer.from([0]), Buffer.from('日期,消耗\r\n'), Buffer.alloc(100_000, 7), sawtooth]) assert.equal(crc32(sample), crc(sample));
});

test('an archive is read: stored and deflated entries, an empty entry, a directory, a data descriptor, a comment and a name in Chinese come out byte for byte', () => {
    const big = Buffer.from(text(60_000)); // ~3 MB
    const archive = zip([
        { name: 'a.txt', data: 'hello world' },
        { name: 'stored.bin', data: Buffer.from([0, 1, 2, 3, 255]), method: 'store' },
        { name: 'empty.txt', data: '' },
        { name: 'dir/' },
        { name: 'dir/inner.csv', data: 'x,y\r\n1,2\r\n', descriptor: true },
        { name: '数据/报表.csv', data: '日期,消耗\r\n' },
        { name: 'big.txt', data: big },
    ], { comment: 'an archive comment' });
    const z = openZip(archive);
    assert.deepEqual(z.entries.map((e) => [e.name, e.directory, e.size, e.method]), [
        ['a.txt', false, 11, 8], ['stored.bin', false, 5, 0], ['empty.txt', false, 0, 8], ['dir/', true, 0, 8], ['dir/inner.csv', false, 10, 8], ['数据/报表.csv', false, 15, 8], ['big.txt', false, big.length, 8],
    ]);
    assert.equal(z.read('a.txt').toString(), 'hello world');
    assert.deepEqual([...z.read('stored.bin')], [0, 1, 2, 3, 255]);
    assert.equal(z.read('empty.txt').length, 0);
    assert.equal(z.read('dir/inner.csv').toString(), 'x,y\r\n1,2\r\n');
    assert.equal(z.read('数据/报表.csv').toString(), '日期,消耗\r\n');
    assert.ok(z.read('big.txt').equals(big));
    assert.equal(z.inflatedBytes(), 11 + 5 + 0 + 10 + 15 + big.length, 'the running total counts every byte inflated');
    assert.ok(z.has('a.txt') && !z.has('nope') && z.has('dir/'));
    assert.ok(Object.isFrozen(z.entries) && Object.isFrozen(z.entries[0]), 'the entry list is not for changing');
});

test('an archive of no entries is valid and empty', () => {
    const z = openZip(zip([]));
    assert.deepEqual(z.entries, []);
    refuses(() => z.read('x'), 'FILE_CORRUPT', /no part "x"/);
});

test('a Uint8Array that is not a Buffer is read too, and an offset view of a larger buffer is read as itself', () => {
    const archive = zip([{ name: 'a.txt', data: 'abc' }]);
    assert.equal(openZip(new Uint8Array(archive)).read('a.txt').toString(), 'abc');
    const padded = Buffer.concat([Buffer.alloc(100, 1), archive, Buffer.alloc(100, 2)]);
    assert.equal(openZip(padded.subarray(100, 100 + archive.length)).read('a.txt').toString(), 'abc');
});

// ---- the end record ----------------------------------------------------------------------------------------------------------------------------------

test('not an archive: too short, no end record, a truncated archive, bytes after the end record, a comment length that does not fit', () => {
    refuses(() => openZip(Buffer.alloc(10)), 'FILE_CORRUPT', /too short/);
    refuses(() => openZip(Buffer.from('this is plainly text, not an archive. '.repeat(5))), 'FILE_CORRUPT', /no end-of-archive record/);
    const archive = zip([{ name: 'a.txt', data: 'abc' }]);
    refuses(() => openZip(archive.subarray(0, archive.length - 10)), 'FILE_CORRUPT');
    refuses(() => openZip(Buffer.concat([archive, Buffer.from('trailing garbage')])), 'FILE_CORRUPT', /does not close the file/);
    const longComment = Buffer.from(archive);
    longComment.writeUInt16LE(40, longComment.length - 2); // the comment is longer than what is left
    refuses(() => openZip(longComment), 'FILE_CORRUPT', /does not close the file/);
});

test('an end-record signature inside the comment does not fool the reader: the record that closes the file exactly is the one that counts', () => {
    const fake = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]); // looks like an end record, closes nothing
    const archive = zip([{ name: 'a.txt', data: 'abc' }], { comment: `${fake.toString('latin1')} tail` });
    assert.equal(openZip(archive).read('a.txt').toString(), 'abc');
});

test('an archive split over disks, or in zip64, is unsupported — said so, not guessed at', () => {
    const base = zip([{ name: 'a.txt', data: 'abc' }]);
    const { end } = endOf(base);
    const disks = Buffer.from(base);
    disks.writeUInt16LE(1, end + 4);
    refuses(() => openZip(disks), 'FILE_UNSUPPORTED', /several disks/);
    for (const [label, patch] of [
        ['entry count 0xFFFF', (b) => { b.writeUInt16LE(0xffff, end + 10); b.writeUInt16LE(0xffff, end + 8); }],
        ['directory size 0xFFFFFFFF', (b) => b.writeUInt32LE(0xffffffff, end + 12)],
        ['directory offset 0xFFFFFFFF', (b) => b.writeUInt32LE(0xffffffff, end + 16)],
    ]) {
        const b = Buffer.from(base);
        patch(b);
        refuses(() => openZip(b), 'FILE_UNSUPPORTED', /zip64/);
        assert.ok(label);
    }
    // a zip64 locator right before the end record
    const locator = Buffer.concat([Buffer.from([0x50, 0x4b, 0x06, 0x07]), Buffer.alloc(16)]);
    const withLocator = Buffer.concat([base.subarray(0, end), locator, base.subarray(end)]);
    refuses(() => openZip(withLocator), 'FILE_UNSUPPORTED', /zip64/);
});

test('the end record and the central directory must agree: two different entry counts, a directory that does not end at the end record, an entry that is missing or has a bad signature, bytes after the last entry', () => {
    const base = zip([{ name: 'a.txt', data: 'abc' }, { name: 'b.txt', data: 'def' }]);
    const { end, directoryStart } = endOf(base);
    const counts = Buffer.from(base);
    counts.writeUInt16LE(1, end + 8);
    refuses(() => openZip(counts), 'FILE_CORRUPT', /counts the entries twice/);
    const offset = Buffer.from(base);
    offset.writeUInt32LE(directoryStart - 3, end + 16);
    refuses(() => openZip(offset), 'FILE_CORRUPT', /does not end where the end record begins/);
    const more = Buffer.from(base);
    more.writeUInt16LE(3, end + 8);
    more.writeUInt16LE(3, end + 10);
    refuses(() => openZip(more), 'FILE_CORRUPT', /entry 3 is missing or damaged/);
    const signature = Buffer.from(base);
    signature.writeUInt32LE(0xdeadbeef, directoryStart);
    refuses(() => openZip(signature), 'FILE_CORRUPT', /entry 1 is missing or damaged/);
    const fewer = Buffer.from(base);
    fewer.writeUInt16LE(1, end + 8);
    fewer.writeUInt16LE(1, end + 10);
    refuses(() => openZip(fewer), 'FILE_CORRUPT', /holds bytes after its last entry/);
});

// ---- the names ---------------------------------------------------------------------------------------------------------------------------------------

test('nameProblem: the rules of a path that stays inside the archive', () => {
    for (const ok of ['a.txt', 'xl/worksheets/sheet1.xml', 'dir/', '数据/报表.csv', '[Content_Types].xml', 'a b/c d.txt', '.hidden', 'a..b/c']) assert.equal(nameProblem(ok), null, ok);
    for (const [bad, pattern] of [
        ['', /empty name/], ['../evil', /\.\./], ['a/../../evil', /\.\./], ['/etc/passwd', /absolute/], ['C:\\x', /backslash/], ['c:/x', /absolute/], ['a\\b', /backslash/],
        ['a\0b', /control character/], ['a\nb', /control character/], ['a//b', /empty or "\."/], ['./a', /empty or "\."/], ['a/./b', /empty or "\."/], ['a/..', /\.\./],
    ]) assert.match(nameProblem(bad), pattern, JSON.stringify(bad));
});

test('an archive with an unsafe entry name is refused whole (FILE_UNSAFE), whichever entry has it and whatever else is in it', () => {
    for (const bad of ['../evil.txt', '/abs.txt', 'C:\\win.txt', 'a\\b.txt', 'dir/../../x', 'a//b.txt']) {
        const archive = zip([{ name: 'fine.txt', data: 'ok' }, { name: bad, data: 'x', localName: bad }]);
        refuses(() => openZip(archive), 'FILE_UNSAFE', /entry 2/);
    }
});

test('a name twice, also in another case, is refused: which one a reader takes would be a guess', () => {
    refuses(() => openZip(zip([{ name: 'xl/workbook.xml', data: 'a' }, { name: 'xl/workbook.xml', data: 'b' }])), 'FILE_UNSAFE', /twice/);
    refuses(() => openZip(zip([{ name: 'xl/workbook.xml', data: 'a' }, { name: 'XL/Workbook.xml', data: 'b' }])), 'FILE_UNSAFE', /twice/);
});

test('a name longer than the ceiling is refused, and the ceiling can be lowered', () => {
    const long = `${'d/'.repeat(10)}${'x'.repeat(40)}.txt`;
    refuses(() => openZip(zip([{ name: long, data: 'x' }]), { maxNameBytes: 30 }), 'FILE_UNSAFE', /name of \d+ bytes/);
    assert.equal(openZip(zip([{ name: long, data: 'x' }])).entries.length, 1);
});

test('the error names an unsafe entry cut short, with control characters shown as dots — a hostile name does not make a long or odd message', () => {
    const hostile = `../${'x'.repeat(200)}\u0007`;
    const error = refuses(() => openZip(zip([{ name: hostile, data: 'x' }])), 'FILE_UNSAFE');
    assert.ok(error.message.length < 220, error.message.length);
    assert.doesNotMatch(error.message, /\u0007/);
});

// ---- what the entries say ---------------------------------------------------------------------------------------------------------------------------

test('an encrypted entry, an unknown compression method, an entry that needs zip64 and an entry on another disk are unsupported', () => {
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', flags: 0x1 }])), 'FILE_UNSUPPORTED', /encrypted/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', flags: 0x40 }])), 'FILE_UNSUPPORTED', /encrypted/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', method: 12 }])), 'FILE_UNSUPPORTED', /compression method 12/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', method: 14 }])), 'FILE_UNSUPPORTED', /method 14/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', size: 0xffffffff }])), 'FILE_UNSUPPORTED', /zip64/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', compressedSize: 0xffffffff }])), 'FILE_UNSUPPORTED', /zip64/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', diskStart: 1 }])), 'FILE_UNSUPPORTED', /another disk/);
});

test('a directory entry that has data, and a stored entry whose two sizes differ, are corrupt', () => {
    refuses(() => openZip(zip([{ name: 'dir/', size: 5 }])), 'FILE_CORRUPT', /directory entry/);
    refuses(() => openZip(zip([{ name: 'a.bin', data: Buffer.from('abcd'), method: 'store', size: 9 }])), 'FILE_CORRUPT', /two sizes differ/);
});

test('a directory entry written by a writer that deflates everything is still a directory: the empty stream it holds (the two bytes 03 00) is not content, only a declared size is', () => {
    // The Java class library's ZipOutputStream writes a directory as method 8, compressed size 2, size 0 — a normal archive, and the writer an unknown report generator may well use.
    // Nothing is ever read from a directory entry, so what it declares as its CONTENT is what matters.
    const files = [{ name: 'a.csv', data: 'x,y\n1,2\n' }];
    const empty = Buffer.from([3, 0]);
    const z = openZip(zip([{ name: 'dir/', rawData: empty }, { name: 'dir/sub/', method: 'store' }, ...files]));
    assert.deepEqual(z.entries.filter((e) => e.directory).map((e) => [e.name, e.size, e.compressedSize, e.method]), [['dir/', 0, 2, 8], ['dir/sub/', 0, 0, 0]]);
    assert.equal(z.read('a.csv').toString(), 'x,y\n1,2\n', 'the files beside the directories are read as ever');
    assert.throws(() => z.read('dir/'), /directory entry, not a file/);
    // a directory that DECLARES content is corrupt, whatever its stream is; so is a stored one whose sizes differ
    refuses(() => openZip(zip([{ name: 'dir/', rawData: empty, size: 5 }, ...files])), 'FILE_CORRUPT', /directory entry "dir\/" has data/);
    refuses(() => openZip(zip([{ name: 'dir/', size: 1 }, ...files])), 'FILE_CORRUPT', /directory entry "dir\/" has data/);
    refuses(() => openZip(zip([{ name: 'dir/', method: 'store', rawData: empty }, ...files])), 'FILE_CORRUPT', /two sizes differ/);
});

test('the local header: a bad signature, another name than the central directory (two files in one), and data that runs into the central directory', () => {
    const base = zip([{ name: 'a.txt', data: 'abc' }, { name: 'b.txt', data: 'def' }]);
    const bad = Buffer.from(base);
    bad.writeUInt32LE(0xdeadbeef, 0);
    refuses(() => openZip(bad), 'FILE_CORRUPT', /local header of entry "a\.txt" is missing/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', localName: 'b.txt' }])), 'FILE_UNSAFE', /names another file/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', localName: 'a.txtx' }])), 'FILE_UNSAFE', /names another file/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', compressedSize: 5000, rawData: Buffer.from('abc') }])), 'FILE_CORRUPT', /runs into the central directory/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: 'abc', offset: 5_000_000 }])), 'FILE_CORRUPT', /local header .* is missing or damaged/);
});

test('two entries that overlap in the file are refused (the trick of a bomb that shares its data), and the refusal is the overlap check\'s own', () => {
    // a.txt is stored and claims 400 bytes, 100 more than it holds: its stretch runs into the local header of b.txt, which has data enough to end past it
    const archive = zip([
        { name: 'a.txt', data: 'abc'.repeat(100), method: 'store', size: 400, compressedSize: 400 },
        { name: 'b.txt', data: 'd'.repeat(200), method: 'store' },
    ]);
    refuses(() => openZip(archive), 'FILE_UNSAFE', /entries "a\.txt" and "b\.txt" overlap/);
    // the control: the same two entries with honest sizes
    assert.equal(openZip(zip([{ name: 'a.txt', data: 'abc'.repeat(100), method: 'store' }, { name: 'b.txt', data: 'd'.repeat(200), method: 'store' }])).entries.length, 2);
});

// ---- inflation ---------------------------------------------------------------------------------------------------------------------------------------

test('a checksum that does not match, an entry that inflates to more than it declares, to less, and a damaged or cut deflate stream are corrupt', () => {
    refuses(() => openZip(zip([{ name: 'a.txt', data: text(20), crc: 123 }])).read('a.txt'), 'FILE_CORRUPT', /checksum/);
    // declares 10 bytes, holds 1000: inflation stops at the declared size
    const lie = text(20);
    refuses(() => openZip(zip([{ name: 'a.txt', data: lie, size: 10 }])).read('a.txt'), 'FILE_CORRUPT', /more than the 10 bytes/);
    // declares 5000 bytes, holds 1000
    refuses(() => openZip(zip([{ name: 'a.txt', data: lie, size: 5000 }])).read('a.txt'), 'FILE_CORRUPT', /not the 5000/);
    // cut deflate data
    const full = zlib.deflateRawSync(Buffer.from(text(200)));
    refuses(() => openZip(zip([{ name: 'a.txt', data: text(200), rawData: full.subarray(0, full.length - 5), compressedSize: full.length - 5 }])).read('a.txt'), 'FILE_CORRUPT', /cannot be inflated|inflates to/);
    refuses(() => openZip(zip([{ name: 'a.txt', data: text(200), rawData: Buffer.alloc(40, 0xaa), compressedSize: 40 }])).read('a.txt'), 'FILE_CORRUPT', /cannot be inflated/);
    // a stored entry whose bytes are not the ones the checksum is of
    refuses(() => openZip(zip([{ name: 'a.bin', data: Buffer.from('abcd'), method: 'store', rawData: Buffer.from('abce') }])).read('a.bin'), 'FILE_CORRUPT', /checksum/);
});

test('a part that is too large, a compression bomb and a total that grows past its ceiling are refused BEFORE anything is inflated, and the ceilings can be changed', () => {
    const zeros = Buffer.alloc(5 * 1024 * 1024);
    const bomb = zip([{ name: 'z.bin', data: zeros }, { name: 'small.txt', data: 'abc' }]);
    // by default 5 MiB of zeros is under the 4 MiB floor? no: it is over it, and 5 MiB / ~5 KiB is a ratio of about a thousand
    const z = openZip(bomb, { maxRatio: 100 });
    refuses(() => z.read('z.bin'), 'FILE_UNSAFE', /expands \d+ times/);
    assert.equal(z.inflatedBytes(), 0, 'nothing was inflated');
    assert.equal(z.read('small.txt').toString(), 'abc', 'the other parts are still readable');
    // below the floor the ratio is not judged
    assert.equal(openZip(bomb, { maxRatio: 100, ratioFloorBytes: 10 * 1024 * 1024 }).read('z.bin').length, zeros.length);
    // the size of one part
    refuses(() => openZip(bomb, { maxEntryBytes: 1024 * 1024 }).read('z.bin'), 'FILE_TOO_LARGE', /5242880 bytes uncompressed/);
    // the total of everything inflated
    const two = zip([{ name: 'a.txt', data: text(200) }, { name: 'b.txt', data: text(200) }]);
    const opened = openZip(two, { maxTotalBytes: text(200).length + 10 });
    opened.read('a.txt');
    refuses(() => opened.read('b.txt'), 'FILE_TOO_LARGE', /past \d+ bytes/);
    // the archive and its entries
    refuses(() => openZip(two, { maxArchiveBytes: 100 }), 'FILE_TOO_LARGE', /more than the 100/);
    refuses(() => openZip(zip([{ name: 'a', data: '1' }, { name: 'b', data: '2' }, { name: 'c', data: '3' }]), { maxEntries: 2 }), 'FILE_TOO_LARGE', /3 entries/);
});

test('reading a part that is not there, or a directory, is an error of its own', () => {
    const z = openZip(zip([{ name: 'dir/' }, { name: 'a.txt', data: 'abc' }]));
    refuses(() => z.read('missing.txt'), 'FILE_CORRUPT', /no part/);
    refuses(() => z.read('dir/'), 'FILE_CORRUPT', /directory entry/);
});

test('the default ceilings are the ones the reader documents', () => {
    assert.equal(ZIP_LIMITS.maxEntryBytes, 256 * 1024 * 1024);
    assert.equal(ZIP_LIMITS.maxTotalBytes, 512 * 1024 * 1024);
    assert.equal(ZIP_LIMITS.maxRatio, 1000);
    assert.equal(ZIP_LIMITS.maxEntries, 10_000);
    assert.ok(Object.isFrozen(ZIP_LIMITS));
});
