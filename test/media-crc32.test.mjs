import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { crc32, crc32Hex } from '../src/crc32.mjs';

// CRC-32/IEEE (polynomial 0xEDB88320, initial value and final xor 0xFFFFFFFF), the checksum the 千川 素材 uploader carries for every part of a file
// (`Content-CRC32`, and the `1:<crc>,2:<crc>` text of the merge request) as LOWER-CASE hex, zero-padded to 8 characters — spec A 3.4, C435 @242209.
//
// The known answers below were NOT taken from this module: each was derived with python3 (zlib.crc32 and binascii.crc32, which agreed with each other) and with node's zlib.crc32, and the
// standard check value of the catalogue of CRC algorithms (CRC-32/ISO-HDLC check = 0xcbf43926 for the text 123456789) is among them. Every byte here is made up.

const text = (s) => Buffer.from(s, 'latin1');
const KNOWN = [
    ['the empty input', Buffer.alloc(0), '00000000'],
    ['one letter', text('a'), 'e8b7be43'],
    ['three letters', text('abc'), '352441c2'],
    ['the catalogue check text', text('123456789'), 'cbf43926'],
    ['message digest', text('message digest'), '20159d7f'],
    ['the alphabet', text('abcdefghijklmnopqrstuvwxyz'), '4c2750bd'],
    ['the pangram', text('The quick brown fox jumps over the lazy dog'), '414fa339'],
    ['hello world (a value with a leading zero)', text('hello world'), '0d4a1185'],
    ['one zero byte', Buffer.alloc(1, 0), 'd202ef8d'],
    ['four zero bytes', Buffer.alloc(4, 0), '2144df1c'],
    ['four 0xff bytes', Buffer.alloc(4, 0xff), 'ffffffff'],
    ['32 zero bytes', Buffer.alloc(32, 0), '190a55ad'],
    ['32 0xff bytes', Buffer.alloc(32, 0xff), 'ff6cab0b'],
    ['the bytes 0..31', Buffer.from(Array.from({ length: 32 }, (_, i) => i)), '91267e8a'],
    ['every byte value once', Buffer.from(Array.from({ length: 256 }, (_, i) => i)), '29058c73'],
];

test('crc32Hex gives the known answers as lower-case hex of exactly 8 characters', () => {
    for (const [label, bytes, hex] of KNOWN) {
        assert.equal(crc32Hex(bytes), hex, label);
        assert.match(crc32Hex(bytes), /^[0-9a-f]{8}$/, label);
    }
});

test('crc32 gives the same values as an unsigned 32-bit number, never a negative one (the high bit may be set)', () => {
    for (const [label, bytes, hex] of KNOWN) {
        const n = crc32(bytes);
        assert.equal(n, parseInt(hex, 16), label);
        assert.ok(Number.isInteger(n) && n >= 0 && n <= 0xffffffff, label);
    }
    assert.ok(crc32(text('a')) > 0x7fffffff, 'a value with the high bit set stays positive');
});

test('crc32 over a view is the checksum of the view\'s bytes only, not of the buffer behind it', () => {
    const backing = Buffer.concat([Buffer.alloc(5, 0x55), text('123456789'), Buffer.alloc(7, 0x77)]);
    assert.equal(crc32Hex(backing.subarray(5, 14)), 'cbf43926');
    assert.equal(crc32Hex(new Uint8Array(backing.buffer, backing.byteOffset + 5, 9)), 'cbf43926');
    assert.equal(crc32Hex(new Uint8Array(text('123456789'))), 'cbf43926');
});

test('crc32 can be continued: the checksum of the first piece is the starting point for the next', () => {
    assert.equal(crc32(text('56789'), crc32(text('1234'))), 0xcbf43926);
    const bytes = crypto.randomBytes(5000);
    const whole = crc32(bytes);
    for (const cut of [0, 1, 2, 7, 255, 256, 257, 4096, 4999, 5000]) {
        assert.equal(crc32(bytes.subarray(cut), crc32(bytes.subarray(0, cut))), whole, `cut at ${cut}`);
    }
    // three pieces
    assert.equal(crc32(bytes.subarray(3000), crc32(bytes.subarray(1200, 3000), crc32(bytes.subarray(0, 1200)))), whole);
});

/** The textbook bit-by-bit CRC-32: no table, so a mistake in the table of the module cannot be repeated here. */
function bitwise(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) {
        c ^= b;
        for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    return (c ^ 0xffffffff) >>> 0;
}

test('crc32 agrees with the bit-by-bit definition on random inputs of every length from 0 to 300', () => {
    for (let n = 0; n <= 300; n += 1) {
        const bytes = crypto.randomBytes(n);
        assert.equal(crc32(bytes), bitwise(bytes), `length ${n}`);
    }
});

test('crc32 agrees with the zlib of this node on a megabyte and on a buffer the size of one upload part', { skip: typeof zlib.crc32 !== 'function' && 'this node has no zlib.crc32' }, () => {
    for (const size of [1 << 20, 5 * 1024 * 1024 + 3]) {
        const bytes = crypto.randomBytes(size);
        assert.equal(crc32(bytes), zlib.crc32(bytes) >>> 0, `${size} bytes`);
    }
});

test('crc32 takes bytes and nothing else: a string has no one right encoding, so it is refused, and so is a starting point that is not a 32-bit number', () => {
    for (const bad of ['123456789', 123, null, undefined, {}, [1, 2, 3], new ArrayBuffer(4)]) {
        assert.throws(() => crc32(bad), TypeError, String(typeof bad));
        assert.throws(() => crc32Hex(bad), TypeError, String(typeof bad));
    }
    for (const start of [-1, 2 ** 32, 1.5, NaN, '0']) assert.throws(() => crc32(text('a'), start), TypeError, String(start));
});
