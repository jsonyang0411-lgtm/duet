import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { CSV_LIMITS, decodeText, detectDelimiter, parseCsv } from '../src/csv-reader.mjs';
import { csvText, encodeText } from './table-fixtures.mjs';

// The CSV reader (src/csv-reader.mjs): the text encoding of a file that came from a Chinese platform, and the records of delimited text. The files are generated here.

const records = (text, options = {}) => {
    const out = [];
    const info = parseCsv(text, { ...options, visit: (n, fields) => { out.push(fields); assert.equal(n, out.length); } });
    return { out, info };
};

function refuses(fn, code, pattern) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    assert.ok(error instanceof DyError, `a DyError was thrown (got ${error?.stack ?? 'nothing'})`);
    assert.equal(error.code, code, error.message);
    assert.equal(error.exitCode, 1);
    if (pattern) assert.match(error.message, pattern);
}

// ---- encodings ---------------------------------------------------------------------------------------------------------------------------------------

test('decodeText: a byte order mark decides (UTF-8, UTF-16 little and big endian) and is dropped; no mark: valid UTF-8, else GB18030; the encoding is named', () => {
    const sample = '日期,消耗\r\n2026-09-01,0.10\r\n';
    for (const [encoding, expected] of [['utf8', 'utf-8'], ['utf8-bom', 'utf-8-bom'], ['utf16le-bom', 'utf-16le'], ['utf16be-bom', 'utf-16be'], ['gbk', 'gb18030']]) {
        const got = decodeText(encodeText(sample, encoding));
        assert.equal(got.text, sample, encoding);
        assert.equal(got.encoding, expected, encoding);
    }
    assert.deepEqual(decodeText(Buffer.from('plain ascii, 1,2,3')), { text: 'plain ascii, 1,2,3', encoding: 'utf-8' });
    assert.deepEqual(decodeText(Buffer.alloc(0)), { text: '', encoding: 'utf-8' });
});

test('decodeText: GBK is recognised by the failure of UTF-8, not by guessing: a lone high byte is not valid in either and is refused', () => {
    // valid GBK that is not valid UTF-8
    assert.equal(decodeText(Buffer.from([0xc8, 0xd5, 0xc6, 0xda])).text, '日期');
    // 0xFF is no lead byte in UTF-8 or in GB18030, and a lead byte with nothing after it is invalid in both: refused, not guessed at
    refuses(() => decodeText(Buffer.from([0x61, 0xff, 0x62])), 'FILE_UNSUPPORTED', /neither valid UTF-8 nor valid GBK/);
    refuses(() => decodeText(Buffer.from([0x61, 0x62, 0xe6])), 'FILE_UNSUPPORTED', /neither valid UTF-8 nor valid GBK/);
    // text that is valid UTF-8 stays UTF-8 even though its bytes could be read as GBK
    const utf8 = Buffer.from('消耗', 'utf8');
    assert.equal(decodeText(utf8).encoding, 'utf-8');
});

// ---- records -----------------------------------------------------------------------------------------------------------------------------------------

test('records: CRLF, LF and a lone CR end a record; the last line need not end with one; a final line break adds no empty record', () => {
    assert.deepEqual(records('a,b\r\n1,2\r\n').out, [['a', 'b'], ['1', '2']]);
    assert.deepEqual(records('a,b\n1,2\n').out, [['a', 'b'], ['1', '2']]);
    assert.deepEqual(records('a,b\r1,2\r').out, [['a', 'b'], ['1', '2']]);
    assert.deepEqual(records('a,b\r\n1,2').out, [['a', 'b'], ['1', '2']]);
    assert.deepEqual(records('a,b\n1,2\r\n3,4\r5,6').out, [['a', 'b'], ['1', '2'], ['3', '4'], ['5', '6']]);
    assert.deepEqual(records('').out, []);
    assert.deepEqual(records('\n').out, [['']]);
});

test('records: quoted fields hold the delimiter, line breaks and "" for a quote; a quote inside an unquoted field is ordinary; text after a closing quote is kept', () => {
    assert.deepEqual(records('"a,b","c ""d"" e","line1\r\nline2"\r\nx,"",y\r\n').out, [['a,b', 'c "d" e', 'line1\r\nline2'], ['x', '', 'y']]);
    assert.deepEqual(records('ab"cd,ef\r\n').out, [['ab"cd', 'ef']]);
    assert.deepEqual(records('"ab"cd,ef\r\n').out, [['abcd', 'ef']]);
    assert.deepEqual(records('"""",x\r\n').out, [['"', 'x']]);
    assert.deepEqual(records('"a""",b\r\n').out, [['a"', 'b']]);
});

test('records: empty fields and empty lines — a trailing delimiter is an empty field, an empty line is a record of one empty field, and nothing is trimmed', () => {
    assert.deepEqual(records('a,,c,\r\n,,\r\n\r\n x , y \r\n').out, [['a', '', 'c', ''], ['', '', ''], [''], [' x ', ' y ']]);
    assert.deepEqual(records('a,b,').out, [['a', 'b', '']]);
    assert.deepEqual(records('a,b,\n').out, [['a', 'b', '']]);
});

test('every value is text exactly as written: 0.10 stays "0.10", a leading zero stays, a long number keeps its digits, a formula-looking text is just text', () => {
    assert.deepEqual(records('0.10,00123,12345678901234567890,=SUM(A1),+1,-0\r\n').out, [['0.10', '00123', '12345678901234567890', '=SUM(A1)', '+1', '-0']]);
});

test('the delimiter: found from the first record among comma, tab, semicolon and pipe (outside quotes), given, or taken from a "sep=" line', () => {
    assert.equal(detectDelimiter('a,b,c\r\n'), ',');
    assert.equal(detectDelimiter('a\tb\tc\r\n'), '\t');
    assert.equal(detectDelimiter('a;b;c\r\n'), ';');
    assert.equal(detectDelimiter('a|b|c\r\n'), '|');
    assert.equal(detectDelimiter('"a,b,c,d";e\r\n'), ';', 'delimiters inside quotes do not count');
    assert.equal(detectDelimiter('a,b;c\r\n'), ',', 'a tie goes to the earlier candidate');
    assert.equal(detectDelimiter('a,b;c;d\r\n'), ';', 'the most frequent wins');
    assert.equal(detectDelimiter('single\r\nx,y,z\r\n'), ',', 'a first record with none falls back to comma');
    assert.equal(detectDelimiter(''), ',');
    assert.equal(records('a\tb\r\n1\t2\r\n').info.delimiter, '\t');
    assert.deepEqual(records('a;b\r\n1;2\r\n', { delimiter: ';' }).out, [['a', 'b'], ['1', '2']]);
    assert.deepEqual(records('a,b;c\r\n', { delimiter: ';' }).out, [['a,b', 'c']]);
    // Excel's sep line: used, and not a record
    const sep = records('sep=;\r\na;b\r\n1;2\r\n');
    assert.deepEqual(sep.out, [['a', 'b'], ['1', '2']]);
    assert.equal(sep.info.delimiter, ';');
    assert.deepEqual(records('sep=;\na,b;c\n', { delimiter: ',' }).out, [['a', 'b;c']], 'a given delimiter wins over the sep line');
});

test('a delimiter that cannot work is refused: a quote, a line break, more than one character', () => {
    for (const bad of ['"', '\n', '\r', ',,', '']) refuses(() => records('a,b', { delimiter: bad }), 'FILE_UNSUPPORTED', /one character/);
});

test('a quoted field that never closes is corrupt — the file is cut short — and the error names the record, not its text', () => {
    refuses(() => records('a,b\r\n1,"unterminated\r\n2,3\r\n'), 'FILE_CORRUPT', /record 2 never closes/);
    try {
        records('a,"secret business text that never closes');
    } catch (e) {
        assert.doesNotMatch(e.message, /secret/);
    }
});

test('a record with more fields than a sheet could have is refused, and the ceiling can be lowered', () => {
    const wide = Array.from({ length: 20 }, (_, i) => `c${i}`).join(',');
    refuses(() => records(wide, { maxColumns: 10 }), 'FILE_UNSUPPORTED', /more than 10 fields/);
    assert.equal(records(wide, { maxColumns: 20 }).out[0].length, 20);
    assert.equal(CSV_LIMITS.maxColumns, 16_384);
});

test('a visitor that returns false stops the walk, and the count says how far it got', () => {
    const seen = [];
    const info = parseCsv('a\nb\nc\nd\n', { visit: (n, fields) => { seen.push(fields[0]); return n < 2 ? undefined : false; } });
    assert.deepEqual(seen, ['a', 'b']);
    assert.deepEqual(info, { delimiter: ',', records: 2, stopped: true });
});

test('a file made by the fixture writer — quoting, Chinese, embedded line breaks, a tab delimiter — is read back as written, in every encoding', () => {
    const rows = [['日期', '计划 "名称"', '消耗'], ['2026-09-01', 'a, b', '0.10'], ['2026-09-02', 'two\r\nlines', '7']];
    for (const encoding of ['utf8', 'utf8-bom', 'utf16le-bom', 'utf16be-bom']) {
        const { text } = decodeText(encodeText(csvText(rows), encoding));
        assert.deepEqual(records(text).out, rows, encoding);
    }
    const tab = decodeText(encodeText(csvText(rows, { delimiter: '\t', newline: '\n' }), 'utf8')).text;
    assert.deepEqual(records(tab).out, rows);
    const gbk = decodeText(encodeText(csvText([['日期', '消耗'], ['2026-09-01', '1']]), 'gbk')).text;
    assert.deepEqual(records(gbk).out, [['日期', '消耗'], ['2026-09-01', '1']]);
});

test('a large file is read in one pass: 200 000 records × 6 fields', () => {
    const rows = Array.from({ length: 200_000 }, (_, i) => [`id${i}`, 'name', String(i), '0.5', 'x', 'y']);
    const text = csvText(rows);
    const started = Date.now();
    let count = 0;
    let last = null;
    parseCsv(text, { visit: (n, fields) => { count += 1; last = fields; } });
    assert.equal(count, 200_000);
    assert.deepEqual(last, ['id199999', 'name', '199999', '0.5', 'x', 'y']);
    assert.ok(Date.now() - started < 5000);
});
