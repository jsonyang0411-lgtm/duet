import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { TABLE_LIMITS, kindFromName, parseTable, sniff } from '../src/table-file.mjs';
import { csvText, encodeText, xlsx, zip } from './table-fixtures.mjs';

// src/table-file.mjs: the kind of a file from its bytes, and the table out of an .xlsx workbook, a CSV file or a ZIP archive that holds one of those. Generated files only.

function refuses(fn, code, pattern) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    assert.ok(error instanceof DyError, `a DyError was thrown (got ${error?.stack ?? 'nothing'})`);
    assert.equal(error.code, code, error.message);
    assert.equal(error.exitCode, 1);
    if (pattern) assert.match(error.message, pattern);
    return error;
}

const sheetOf = (rows, name = 'S') => xlsx({ sheets: [{ name, rows }] });
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);

test('sniff: the kind of a file by its first bytes', () => {
    assert.deepEqual(sniff(Buffer.alloc(0)), { kind: 'empty' });
    assert.equal(sniff(zip([{ name: 'a', data: 'b' }])).kind, 'zip');
    assert.equal(sniff(zip([])).kind, 'zip', 'an empty archive starts with its end record');
    assert.equal(sniff(Buffer.from([0x50, 0x4b, 7, 8, 1, 2])).kind, 'zip');
    assert.equal(sniff(OLE).kind, 'ole');
    assert.equal(sniff(Buffer.from([1, 2, 0, 3])).kind, 'binary');
    for (const page of ['<!DOCTYPE html><html>login</html>', '  \n<html><body>x', '<?xml version="1.0"?><Error/>', '﻿<error>x</error>', '<anything']) assert.equal(sniff(Buffer.from(page)).kind, 'markup', page);
    assert.equal(sniff(Buffer.from('{"code":10008,"msg":"x"}')).kind, 'json');
    assert.equal(sniff(Buffer.from('[1,2,3]')).kind, 'json');
    assert.equal(sniff(Buffer.from('[date],[cost]\r\n1,2\r\n')).kind, 'text', 'a CSV whose header starts with a bracket is not JSON');
    assert.equal(sniff(Buffer.from('{broken json, but,text\r\n')).kind, 'text');
    assert.equal(sniff(Buffer.from('a,b\r\n1,2\r\n')).kind, 'text');
    assert.equal(sniff(encodeText('日期,消耗\r\n', 'gbk')).kind, 'text');
    assert.equal(sniff(encodeText('a,b\r\n', 'utf16le-bom')).kind, 'text', 'UTF-16 text has NUL bytes and is still text');
    assert.equal(sniff(encodeText('a,b\r\n', 'utf8-bom')).kind, 'text');
});

test('kindFromName: what a file name says', () => {
    assert.equal(kindFromName('近两年数据下载-全域推广-2026-09-20-2026-09-21-7400000000000000001.xlsx'), 'xlsx');
    assert.equal(kindFromName('REPORT.XLSX'), 'xlsx');
    assert.equal(kindFromName('old.xls'), 'xls');
    assert.equal(kindFromName('a.csv'), 'csv');
    assert.equal(kindFromName('a.tsv'), 'csv');
    assert.equal(kindFromName('a.txt'), 'csv');
    assert.equal(kindFromName('a.zip'), 'zip');
    assert.equal(kindFromName('a.pdf'), null);
    assert.equal(kindFromName('noextension'), null);
    assert.equal(kindFromName(null), null);
    assert.equal(kindFromName(undefined), null);
});

test('a workbook becomes a table: header, rows as text, the sheet\'s name and the names of all sheets, the counts', () => {
    const t = parseTable(xlsx({ sheets: [
        { name: 'Report', rows: [['日期', '消耗', '展现'], ['2026-09-01', { v: '0.10' }, 100], ['2026-09-02', { v: '12.50' }, 0]] },
        { name: 'Other', rows: [['x']] },
    ] }));
    assert.equal(t.format, 'xlsx');
    assert.equal(t.container, null);
    assert.equal(t.entry, null);
    assert.equal(t.encoding, null);
    assert.equal(t.delimiter, null);
    assert.deepEqual(t.sheet, { index: 1, name: 'Report', state: 'visible', of: 2, names: ['Report', 'Other'] });
    assert.deepEqual(t.header, ['日期', '消耗', '展现']);
    assert.equal(t.columns, 3);
    assert.deepEqual(t.rows, [['2026-09-01', '0.10', '100'], ['2026-09-02', '12.50', '0']]);
    assert.deepEqual(t.counts, { dataRows: 2, returned: 2, blankRows: 0, skippedBeforeHeader: 0, wideRows: 0, emptyHeaders: 0, duplicateHeaders: 0 });
    // another sheet
    const second = parseTable(sheetOf([['a']], 'S1'), { sheet: 1 });
    assert.equal(second.sheet.name, 'S1');
});

test('the sheet is chosen by position, and a sheet that is not there is said with the names there are', () => {
    const book = xlsx({ sheets: [{ name: 'One', rows: [['a'], ['1']] }, { name: 'Two', rows: [['b'], ['2']] }] });
    assert.deepEqual(parseTable(book, { sheet: 2 }).rows, [['2']]);
    assert.equal(parseTable(book, { sheet: 2 }).sheet.name, 'Two');
    const error = refuses(() => parseTable(book, { sheet: 3 }), 'FILE_NOT_A_TABLE', /2 sheet\(s\); sheet 3 does not exist/);
    assert.match(error.hint, /1 "One", 2 "Two"/);
    refuses(() => parseTable(book, { sheet: 0 }), 'FILE_NOT_A_TABLE', /sheet 0 does not exist/);
});

test('the header is the first row with any value (blank rows above it are counted), or the row --header-row names; blank data rows are counted and left out', () => {
    const rows = [[], ['', ''], ['title only'], ['a', 'b'], ['1', '2'], ['', ''], ['3', '4'], []];
    const auto = parseTable(sheetOf(rows));
    assert.deepEqual(auto.header, ['title only']);
    assert.equal(auto.counts.skippedBeforeHeader, 2);
    // the header is row 4 (the physical row number of the sheet)
    const named = parseTable(sheetOf(rows), { headerRow: 4 });
    assert.deepEqual(named.header, ['a', 'b']);
    assert.deepEqual(named.rows, [['1', '2'], ['3', '4']]);
    assert.deepEqual(named.counts, { dataRows: 2, returned: 2, blankRows: 2, skippedBeforeHeader: 3, wideRows: 0, emptyHeaders: 0, duplicateHeaders: 0 });
    refuses(() => parseTable(sheetOf(rows), { headerRow: 2 }), 'FILE_NOT_A_TABLE', /row 2, which was named as the header row, has no values/);
    refuses(() => parseTable(sheetOf(rows), { headerRow: 50 }), 'FILE_NOT_A_TABLE', /ends before row 50/);
    // a header row that is not in the file at all (row numbers that skip)
    refuses(() => parseTable(xlsx({ sheets: [{ name: 'S', rows: [{ r: 1, cells: ['a'] }, { r: 5, cells: ['b'] }] }] }), { headerRow: 3 }), 'FILE_NOT_A_TABLE', /row 3/);
    refuses(() => parseTable(sheetOf([[], ['', '']])), 'FILE_NOT_A_TABLE', /no row with any value/);
});

test('a short row is padded to the header, a long one is kept and counted, duplicate and empty header names are counted', () => {
    const t = parseTable(sheetOf([['a', 'b', '', 'a'], ['1'], ['1', '2', '3', '4', '5'], ['x', 'y', 'z', 'w']]));
    assert.deepEqual(t.rows, [['1', '', '', ''], ['1', '2', '3', '4', '5'], ['x', 'y', 'z', 'w']]);
    assert.equal(t.columns, 4);
    assert.equal(t.counts.wideRows, 1);
    assert.equal(t.counts.emptyHeaders, 1);
    assert.equal(t.counts.duplicateHeaders, 2 - 1, 'two columns named a make one duplicated name');
});

test('--limit keeps the first rows only; the whole sheet is still read, so the counts are of all of it', () => {
    const rows = [['h'], ...Array.from({ length: 30 }, (_, i) => [String(i)]), [''], ['last']];
    const t = parseTable(sheetOf(rows), { limit: 5 });
    assert.deepEqual(t.rows.map((r) => r[0]), ['0', '1', '2', '3', '4']);
    assert.equal(t.counts.dataRows, 31);
    assert.equal(t.counts.returned, 5);
    assert.equal(t.counts.blankRows, 1);
    assert.equal(parseTable(sheetOf(rows), { limit: 1000 }).rows.length, 31);
});

test('the rows that are kept are capped in cells; the rows beyond --limit do not count', () => {
    const rows = [['a', 'b', 'c'], ...Array.from({ length: 100 }, (_, i) => [String(i), 'x', 'y'])];
    refuses(() => parseTable(sheetOf(rows), { maxCells: 50 }), 'FILE_TOO_LARGE', /more than 50 cells/);
    assert.equal(parseTable(sheetOf(rows), { maxCells: 50, limit: 10 }).rows.length, 10);
    assert.equal(TABLE_LIMITS.maxCells, 5_000_000);
    assert.equal(TABLE_LIMITS.maxInputBytes, 512 * 1024 * 1024);
});

test('a CSV file becomes a table: encoding and delimiter are named, every value is text, quoting and line breaks inside fields work', () => {
    const rows = [['日期', '计划名称', '消耗'], ['2026-09-01', 'a, "b"', '0.10'], ['2026-09-02', 'two\r\nlines', '007']];
    for (const [encoding, name] of [['utf8', 'utf-8'], ['utf8-bom', 'utf-8-bom'], ['gbk', 'gb18030'], ['utf16le-bom', 'utf-16le']]) {
        const t = parseTable(encodeText(csvText(rows), encoding));
        assert.equal(t.format, 'csv', encoding);
        assert.equal(t.encoding, name, encoding);
        assert.equal(t.delimiter, ',');
        assert.equal(t.sheet, null);
        assert.deepEqual(t.header, rows[0], encoding);
        assert.deepEqual(t.rows, rows.slice(1), encoding);
    }
    assert.equal(parseTable(Buffer.from('a\tb\n1\t2\n')).delimiter, '\t');
    assert.equal(parseTable(Buffer.from('sep=;\na;b\n1;2\n')).delimiter, ';');
});

test('a ZIP archive that holds one table file is read as that file: its name, a CSV in any encoding, a workbook inside an archive', () => {
    const csv = encodeText(csvText([['日期', '消耗'], ['2026-09-01', '1']]), 'gbk');
    const t = parseTable(zip([{ name: 'export.csv', data: csv }, { name: 'readme.pdf', data: 'ignored' }, { name: 'dir/' }]));
    assert.equal(t.container, 'zip');
    assert.equal(t.entry, 'export.csv');
    assert.equal(t.format, 'csv');
    assert.equal(t.encoding, 'gb18030');
    assert.deepEqual(t.header, ['日期', '消耗']);
    const inner = parseTable(zip([{ name: 'export.xlsx', data: sheetOf([['q', 'w'], ['1', '2']], 'Inside') }]));
    assert.equal(inner.container, 'zip');
    assert.equal(inner.entry, 'export.xlsx');
    assert.equal(inner.format, 'xlsx');
    assert.equal(inner.sheet.name, 'Inside');
    assert.deepEqual(inner.rows, [['1', '2']]);
    // a workbook itself is an archive and is not "a container"
    assert.equal(parseTable(sheetOf([['a']])).container, null);
});

test('an archive with several table files is not guessed at: the names are listed, --entry chooses; an entry that is not there is said; an archive of nothing useful is refused', () => {
    const several = zip([{ name: 'a.csv', data: 'x,y\n1,2\n' }, { name: 'b.csv', data: 'p,q\n3,4\n' }, { name: 'notes.txt', data: 'free text, with a comma\nsecond line\n' }]);
    const error = refuses(() => parseTable(several), 'FILE_NOT_A_TABLE', /3 table files; which one is meant is not guessed at/);
    assert.match(error.hint, /"a\.csv", "b\.csv", "notes\.txt"/);
    assert.match(error.hint, /--entry/);
    assert.deepEqual(parseTable(several, { entry: 'b.csv' }).rows, [['3', '4']]);
    assert.equal(parseTable(several, { entry: 'b.csv' }).entry, 'b.csv');
    refuses(() => parseTable(several, { entry: 'zzz.csv' }), 'FILE_NOT_A_TABLE', /no file named "zzz\.csv"/);
    refuses(() => parseTable(zip([{ name: 'a.bin', data: 'x' }, { name: 'doc.pdf', data: 'y' }])), 'FILE_NOT_A_TABLE', /no table file/);
    refuses(() => parseTable(zip([])), 'FILE_NOT_A_TABLE', /no table file/);
    // an archive in an archive is not opened (a workbook in an archive is)
    const nested = zip([{ name: 'in.zip.csv', data: zip([{ name: 'deep.csv', data: 'a,b\n' }]) }]);
    refuses(() => parseTable(nested), 'FILE_UNSUPPORTED', /archive inside an archive is not opened/);
    const twice = zip([{ name: 'again.xlsx', data: zip([{ name: 'x.csv', data: 'a\n1\n' }]) }]);
    refuses(() => parseTable(twice), 'FILE_UNSUPPORTED', /archive inside an archive is not opened/);
});

test('what is not a table is refused with its own code: an error page saved as a file, JSON, binary data, the old .xls, an empty file, a damaged archive', () => {
    refuses(() => parseTable(Buffer.from('<!DOCTYPE html><html><body>登录</body></html>')), 'FILE_NOT_A_TABLE', /HTML or XML page/);
    refuses(() => parseTable(Buffer.from('{"code":0,"data":[]}')), 'FILE_NOT_A_TABLE', /JSON/);
    refuses(() => parseTable(Buffer.from([1, 2, 0, 3, 4])), 'FILE_NOT_A_TABLE', /binary data/);
    refuses(() => parseTable(OLE), 'FILE_UNSUPPORTED', /\.xls/);
    refuses(() => parseTable(Buffer.alloc(0)), 'FILE_EMPTY', /empty/);
    const damaged = Buffer.from(sheetOf([['a'], ['1']]));
    damaged[damaged.length - 3] ^= 0xff;
    refuses(() => parseTable(damaged), 'FILE_CORRUPT');
    refuses(() => parseTable(zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: '<d/>' }])), 'FILE_NOT_A_TABLE', /no workbook part/);
    // the error never quotes the content
    try {
        parseTable(Buffer.from('<html>secret figure 12345 in a page</html>'));
    } catch (e) {
        assert.doesNotMatch(e.message, /secret|12345/);
    }
});

test('nothing is interpreted: a number keeps its digits and its zeros, an ISO text and a date serial stay what they are', () => {
    const t = parseTable(sheetOf([['n', 'z', 'big', 'iso', 'serial'], [{ v: '0.10' }, { v: '007' }, { v: '123456789012345678901234567890' }, '2026-09-01', { v: '46266' }]]));
    assert.deepEqual(t.rows, [['0.10', '007', '123456789012345678901234567890', '2026-09-01', '46266']]);
});
