// A CSV reader with no dependency: the text encoding of a file that came from a Chinese platform, and the records of delimited text.
//
// ENCODING (decodeText), decided from the bytes, in this order, through TextDecoder:
//   a byte order mark   EF BB BF → UTF-8, FF FE → UTF-16 little endian, FE FF → UTF-16 big endian (the mark is dropped)
//   no mark             valid UTF-8 → UTF-8 (a pure ASCII file is that too); otherwise GB18030 (the superset of GBK that Excel's "CSV" and many Chinese exports use) when every
//                       byte sequence is valid in it; otherwise the text is refused (FILE_UNSUPPORTED) rather than guessed at
// The result names the encoding it used, so a reader of the output can see which way a file was read.
//
// RECORDS (parseCsv), RFC 4180 with the leniency of a spreadsheet: fields are separated by a delimiter (found from the first record among , tab ; | unless given, or taken from
// a leading "sep=X" line), records end at CRLF, LF or a lone CR; a field in double quotes may hold the delimiter, line breaks and "" for a quote; a quote inside an unquoted
// field is an ordinary character, and text after a closing quote up to the next delimiter is kept as it stands. An empty line is a record of one empty field. The last line need
// not end with a line break, and one that does adds no empty record. A quoted field that never closes is FILE_CORRUPT (the file is cut short or damaged).
// Every value is text exactly as written: 0.10 stays "0.10", and a leading zero stays.

import { FILE_CODES as C, fileError } from './file-errors.mjs';

export const CSV_LIMITS = Object.freeze({
    /** Fields in one record (a sheet has at most 16 384 columns). */
    maxColumns: 16_384,
});

/** The delimiters a text is looked at for, in the order a tie is settled in (also what file-download.mjs takes for "delimited text"). */
export const CSV_DELIMITERS = Object.freeze([',', '\t', ';', '|']);

/**
 * The characters of a text file.
 * @param {Uint8Array|Buffer} bytes
 * @returns {{ text: string, encoding: 'utf-8'|'utf-8-bom'|'utf-16le'|'utf-16be'|'gb18030' }}
 */
export function decodeText(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
    }
    try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
    } catch { /* not UTF-8: the next one */ }
    try {
        return { text: new TextDecoder('gb18030', { fatal: true }).decode(bytes), encoding: 'gb18030' };
    } catch { /* neither */ }
    throw fileError(C.UNSUPPORTED, 'the text is neither valid UTF-8 nor valid GBK/GB18030, and has no byte order mark that names another encoding', 'It is not guessed at: re-export the file, or convert it to UTF-8.');
}

/** The delimiter of a text: the first record's most frequent candidate outside quotes (a tie goes to the earlier one in , tab ; |); "," when the first record has none. */
export function detectDelimiter(text) {
    const counts = new Map(CSV_DELIMITERS.map((d) => [d, 0]));
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '"') quoted = !quoted;
        else if (!quoted && (ch === '\n' || ch === '\r')) break;
        else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch) + 1);
    }
    let best = ',';
    let most = 0;
    for (const d of CSV_DELIMITERS) {
        if (counts.get(d) > most) { best = d; most = counts.get(d); }
    }
    return best;
}

/**
 * Walk the records of a text and give each to `visit(recordNumber, fields)` (recordNumber from 1); a `false` from it stops the walk.
 * @param {string} text
 * @param {{ delimiter?: string|null, visit: (n: number, fields: string[]) => boolean|void, maxColumns?: number }} p
 * @returns {{ delimiter: string, records: number, stopped: boolean }}
 */
export function parseCsv(text, { delimiter = null, visit, maxColumns = CSV_LIMITS.maxColumns }) {
    let start = 0;
    let delim = delimiter;
    const sep = /^sep=(.)(?:\r\n|\n|\r)/.exec(text);
    if (sep !== null) {
        if (delim === null) delim = sep[1];
        start = sep[0].length;
    }
    if (delim === null) delim = detectDelimiter(text.slice(start));
    if (delim.length !== 1 || delim === '"' || delim === '\n' || delim === '\r') throw fileError(C.UNSUPPORTED, 'the delimiter must be one character that is not a quote or a line break');
    const delimCode = delim.charCodeAt(0);
    const length = text.length;
    let i = start;
    let record = 0;
    let fields = [];
    let stopped = false;
    const finish = () => {
        record += 1;
        const out = fields;
        fields = [];
        if (visit(record, out) === false) stopped = true;
    };
    while (i < length && !stopped) {
        let value;
        if (text.charCodeAt(i) === 34) {
            // a quoted field: up to the closing quote, "" for a quote
            const parts = [];
            let j = i + 1;
            for (;;) {
                const q = text.indexOf('"', j);
                if (q < 0) throw fileError(C.CORRUPT, `a quoted field starting in record ${record + 1} never closes: the file is cut short or damaged`);
                if (text.charCodeAt(q + 1) === 34) { parts.push(text.slice(j, q + 1)); j = q + 2; continue; }
                parts.push(text.slice(j, q));
                j = q + 1;
                break;
            }
            value = parts.join('');
            i = j;
            // anything between the closing quote and the delimiter or line end is kept as it stands
            let k = i;
            while (k < length) {
                const c = text.charCodeAt(k);
                if (c === delimCode || c === 10 || c === 13) break;
                k += 1;
            }
            if (k > i) { value += text.slice(i, k); i = k; }
        } else {
            let k = i;
            while (k < length) {
                const c = text.charCodeAt(k);
                if (c === delimCode || c === 10 || c === 13) break;
                k += 1;
            }
            value = text.slice(i, k);
            i = k;
        }
        fields.push(value);
        if (fields.length > maxColumns) throw fileError(C.UNSUPPORTED, `record ${record + 1} has more than ${maxColumns} fields`);
        if (i >= length) { finish(); break; }
        const c = text.charCodeAt(i);
        if (c === delimCode) {
            i += 1;
            if (i >= length) { fields.push(''); finish(); }
            continue;
        }
        // a line break ends the record
        i += c === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
        finish();
    }
    return { delimiter: delim, records: record, stopped };
}
