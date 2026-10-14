// CRC-32/IEEE (the zlib / PNG / gzip checksum: polynomial 0xEDB88320 reflected, initial value 0xFFFFFFFF, final xor 0xFFFFFFFF), table driven.
//
// What it is for: the 千川 素材 uploader (a ByteDance VOD client, SDK 2.1.5) sends the CRC-32 of the bytes of every part it uploads as the header `Content-CRC32` and lists them in the body of the
// request that merges the parts (`1:<crc>,2:<crc>,…`), each as LOWER-CASE hex zero-padded to 8 characters — media-spec-A 3.4, saved page code C435 @242209
// (`n=r[255&(n^e[o])]^n>>>8;return(-1^n)>>>0` and `Number(e).toString(16)` padded to 8). The module is computed here, in Node, not in the page (decision D2 of the media-upload build).
//
// Pure: no I/O, no clock. Tested against answers that were derived with python3 and node's zlib (test/media-crc32.test.mjs), not against this code.

const TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();

function bytesOf(value) {
    // a Buffer is a Uint8Array; a string has no one right encoding and an ArrayBuffer is not bytes you can index: both are refused rather than guessed at
    if (!(value instanceof Uint8Array)) throw new TypeError(`crc32 takes a Buffer or a Uint8Array, not ${value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? (value.constructor?.name ?? 'an object') : typeof value}`);
    return value;
}

/**
 * The CRC-32 of `bytes` as an unsigned 32-bit number. `previous` is the CRC-32 of the bytes that came before (0 for none): crc32(b, crc32(a)) is the CRC-32 of a followed by b.
 * @param {Uint8Array} bytes
 * @param {number} [previous]
 * @returns {number}
 */
export function crc32(bytes, previous = 0) {
    const data = bytesOf(bytes);
    if (!Number.isInteger(previous) || previous < 0 || previous > 0xffffffff) throw new TypeError('crc32: the starting point is the CRC-32 of the bytes before, a whole number from 0 to 2^32-1');
    let c = (previous ^ 0xffffffff) >>> 0;
    for (let i = 0; i < data.length; i += 1) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

/** The CRC-32 of `bytes` the way the uploader writes it: lower-case hex, zero-padded to 8 characters. */
export function crc32Hex(bytes) {
    return crc32(bytes).toString(16).padStart(8, '0');
}
