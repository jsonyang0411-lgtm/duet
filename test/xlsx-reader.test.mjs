import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { XLSX_LIMITS, decodeXmlText, openWorkbook, resolveTarget } from '../src/xlsx-reader.mjs';
import { openZip } from '../src/zip-reader.mjs';
import { sheetXml, xlsx, zip } from './table-fixtures.mjs';

// The .xlsx reader (src/xlsx-reader.mjs). The workbooks are generated here (test/table-fixtures.mjs): real OOXML packages with content types and relationships, built cell by
// cell, so each test can change one thing. Every value must come out as the TEXT the file holds. Nothing real is in them.

/** All the rows of a sheet as [rowNumber, cells] pairs. */
function rowsOf(workbook, index = 1) {
    const rows = [];
    const info = workbook.readRows(index, (number, cells) => { rows.push([number, cells]); });
    return { rows, info };
}
const open = (options) => openWorkbook(xlsx(options));

function refuses(fn, code, pattern) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    assert.ok(error instanceof DyError, `a DyError was thrown (got ${error?.stack ?? 'nothing'})`);
    assert.equal(error.code, code, error.message);
    assert.equal(error.exitCode, 1);
    if (pattern) assert.match(error.message, pattern);
    return error;
}

// The two speed checks below measure the CPU time this process used, not the clock on the wall: the work is synchronous and single-threaded, so the CPU time is the cost of the scan
// itself, and a machine that is busy with other runs (the whole suite under eleven clocks, several agents) does not turn a linear scan into a failure. Seen on 2026-10-09: the 20 000-row
// sheet took 10.4 s of wall time under a load average of 84 and well under a second alone.
const cpuMs = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

test('every value comes out as the text the file holds: numbers keep every digit, booleans, errors, dates and formula results are their <v>, strings are their characters', () => {
    const wb = open({ sheets: [{ name: 'S', rows: [
        ['text', { v: '0.10' }, { v: '1.5E-3' }, { v: '12345678901234567890' }, { v: '-0' }, { v: '  42  ' }],
        ['00123', { b: 1 }, { b: 0 }, { e: '#DIV/0!' }, { d: '2026-09-01T00:00:00' }, { v: '3', formula: 'SUM(A1:A2)' }],
        [{ str: 'from a formula' }, { inline: 'inline text' }, { rich: ['rich ', 'text'] }, 7, 7.25, { v: '0.1' }],
    ] }] });
    const { rows } = rowsOf(wb);
    assert.deepEqual(rows[0][1], ['text', '0.10', '1.5E-3', '12345678901234567890', '-0', '  42  ']);
    assert.deepEqual(rows[1][1], ['00123', '1', '0', '#DIV/0!', '2026-09-01T00:00:00', '3']);
    assert.deepEqual(rows[2][1], ['from a formula', 'inline text', 'rich text', '7', '7.25', '0.1']);
});

test('shared strings: rich text runs are joined, phonetic hints are left out, an empty item is "", and a string is the same wherever it is used', () => {
    const shared = '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5">'
        + '<si><t>plain</t></si>'
        + '<si><r><rPr><b/></rPr><t>rich </t></r><r><t>text</t></r></si>'
        + '<si><t>kanji</t><rPh sb="0" eb="1"><t>kana</t></rPh><phoneticPr fontId="1"/></si>'
        + '<si><t/></si>'
        + '<si><t xml:space="preserve">  padded  </t></si>'
        + '</sst>';
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">'
        + [0, 1, 2, 3, 4, 0].map((i, c) => `<c r="${String.fromCharCode(65 + c)}1" t="s"><v>${i}</v></c>`).join('')
        + '</row></sheetData></worksheet>';
    const wb = open({ sheets: [{ name: 'S', xml: sheet }], sharedStringsXml: shared });
    assert.deepEqual(rowsOf(wb).rows[0][1], ['plain', 'rich text', 'kanji', '', '  padded  ', 'plain']);
    assert.equal(wb.sharedStringCount(), 5);
});

test('an inline string leaves out its phonetic hints, like a shared string does, and joins its rich-text runs', () => {
    const sheet = '<worksheet><sheetData><row r="1">'
        + '<c r="A1" t="inlineStr"><is><t>kanji</t><rPh sb="0" eb="1"><t>kana</t></rPh><phoneticPr fontId="1"/></is></c>'
        + '<c r="B1" t="inlineStr"><is><r><t>a</t></r><rPh sb="0" eb="1"><t>XX</t></rPh><r><t>b</t></r></is></c>'
        + '</row></sheetData></worksheet>';
    assert.deepEqual(rowsOf(open({ sheets: [{ name: 'S', xml: sheet }] })).rows, [[1, ['kanji', 'ab']]]);
});

test('gaps are "": a column a row skips, an empty cell, a cell with no value, a row with no cells, and row numbers that skip', () => {
    const wb = open({ sheets: [{ name: 'S', rows: [
        ['a', { skip: true }, { skip: true }, 'd'],
        { r: 3, cells: [{ empty: true }, 'b'] },
        { r: 7, cells: [] },
        { r: 9, cells: [{ skip: true }, { skip: true }, { skip: true }, { skip: true }, 'e'] },
    ] }] });
    const { rows, info } = rowsOf(wb);
    assert.deepEqual(rows, [[1, ['a', '', '', 'd']], [3, ['', 'b']], [7, []], [9, ['', '', '', '', 'e']]]);
    assert.deepEqual(info, { rows: 4, cells: 11, stopped: false });
});

test('cells and rows without r attributes are placed in order, and a row without r follows the one before', () => {
    const wb = open({ omitRef: true, sheets: [{ name: 'S', rows: [['a', 'b'], ['c'], ['d', 'e', 'f']] }] });
    assert.deepEqual(rowsOf(wb).rows, [[1, ['a', 'b']], [2, ['c']], [3, ['d', 'e', 'f']]]);
});

test('XML text: the five entities, numeric references, an entity this reader does not know, a reference XML does not allow, Excel\'s _xHHHH_ escape and its own escape', () => {
    assert.equal(decodeXmlText('a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;'), 'a & b <c> "d" \'e\'');
    assert.equal(decodeXmlText('&#20013;&#x6587;&#x1F600;'), '中文\u{1F600}');
    assert.equal(decodeXmlText('&nbsp; &foo; &amp;amp;'), '&nbsp; &foo; &amp;');
    assert.equal(decodeXmlText('&#0; &#1; &#xD800; &#x110000; &#9;'), '&#0; &#1; &#xD800; &#x110000; \t');
    assert.equal(decodeXmlText('line_x000D__x000A_two'), 'line\r\ntwo');
    assert.equal(decodeXmlText('_x005F_x0041_ and _x0041_'), '_x0041_ and A');
    assert.equal(decodeXmlText('no escapes at all'), 'no escapes at all');
    assert.equal(decodeXmlText('_x00ZZ_ stays'), '_x00ZZ_ stays');
});

test('entities and escapes in a real sheet: in shared strings, inline strings and plain values; CDATA, comments and processing instructions do not get in the way', () => {
    const shared = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><!-- a comment --><si><t>A &amp; B &lt;1&gt; &#20013;</t></si><si><t><![CDATA[raw <b> & text]]></t></si></sst>';
    const sheet = '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><!-- <row r="99"> --><sheetData><row r="1">'
        + '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>x&#x20;y_x000D_z</t></is></c><c r="D1" t="str"><v>&lt;tag&gt;</v></c></row></sheetData></worksheet>';
    const wb = open({ sheets: [{ name: 'S', xml: sheet }], sharedStringsXml: shared });
    assert.deepEqual(rowsOf(wb).rows, [[1, ['A & B <1> 中', 'raw <b> & text', 'x y\rz', '<tag>']]]);
});

test('a DOCTYPE or an entity declaration is refused in every part — an XML bomb is not expanded — and so is any other markup this reader does not know', () => {
    const bomb = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>';
    const good = sheetXml([['a']], { add() { return 0; } });
    refuses(() => open({ sheets: [{ name: 'S', xml: `${bomb}${good}` }] }).readRows(1, () => {}), 'FILE_UNSAFE', /DOCTYPE or an entity/);
    refuses(() => open({ sheets: [{ name: 'S', rows: [['a']] }], sharedStringsXml: `${bomb}<sst xmlns="x"><si><t>&lol2;</t></si></sst>` }).readRows(1, () => {}), 'FILE_UNSAFE', /DOCTYPE or an entity/);
    refuses(() => open({ sheets: [{ name: 'S', rows: [['a']] }], sharedStringsXml: '<sst><!ENTITY x "y"></sst>' }).readRows(1, () => {}), 'FILE_UNSAFE', /DOCTYPE or an entity/);
    refuses(() => open({ sheets: [{ name: 'S', xml: '<worksheet><!BOGUS><sheetData/></worksheet>' }] }).readRows(1, () => {}), 'FILE_CORRUPT', /markup this reader does not know/);
});

test('markup that opens and never closes is corrupt, and a part full of such openings is refused quickly — the scan is linear', () => {
    const run = (xml) => open({ sheets: [{ name: 'S', xml }] }).readRows(1, () => {});
    refuses(() => run('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t><![CDATA[never closed</t></is></c></row></sheetData></worksheet>'), 'FILE_CORRUPT', /<!\[CDATA\[ that never closes/);
    refuses(() => run('<worksheet><!-- never closed <sheetData/></worksheet>'), 'FILE_CORRUPT', /<!-- that never closes/);
    refuses(() => run('<?xml version="1.0"<worksheet><sheetData/></worksheet>'), 'FILE_CORRUPT', /<\? that never closes/);
    for (const opening of ['<![CDATA[', '<!--', '<?']) {
        // (numbered, so that the part is not one the archive's own compression-bomb guard refuses first: this is about the scan)
        const hostile = `<worksheet><sheetData>${Array.from({ length: 300_000 }, (_, i) => `${opening}${i}`).join('')}`;
        const started = cpuMs();
        refuses(() => run(hostile), 'FILE_CORRUPT', /never closes/);
        assert.ok(cpuMs() - started < 3000, `${opening}: refused in well under three seconds of CPU time`);
    }
});

test('the sheet list: names (decoded), the order of the workbook, a hidden sheet is listed and marked, and a sheet that is not a worksheet is not a sheet', () => {
    // (the fixture writes the name with its XML escapes: Data &amp; &quot;more&quot; in the file)
    const wb = open({ sheets: [{ name: 'Data & "more"', rows: [['1']] }, { name: 'Hidden', rows: [['2']], state: 'hidden' }, { name: 'Last', rows: [['3']] }] });
    assert.deepEqual(wb.sheets.map((s) => [s.index, s.name, s.state, s.part]), [
        [1, 'Data & "more"', 'visible', 'xl/worksheets/sheet1.xml'], [2, 'Hidden', 'hidden', 'xl/worksheets/sheet2.xml'], [3, 'Last', 'visible', 'xl/worksheets/sheet3.xml'],
    ]);
    assert.deepEqual(rowsOf(wb, 2).rows, [[1, ['2']]]);
    assert.deepEqual(rowsOf(wb, 3).rows, [[1, ['3']]]);
    refuses(() => wb.readRows(4, () => {}), 'FILE_NOT_A_TABLE', /3 sheet\(s\); there is no sheet 4/);
    refuses(() => wb.readRows(0, () => {}), 'FILE_NOT_A_TABLE', /no sheet 0/);
    assert.ok(Object.isFrozen(wb.sheets) && Object.isFrozen(wb.sheets[0]));
    // a chart sheet is listed in the workbook but is not a table
    const parts = [
        { name: '[Content_Types].xml', data: '<Types xmlns="x"/>' },
        { name: '_rels/.rels', data: '<Relationships xmlns="x"><Relationship Id="r" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
        { name: 'xl/workbook.xml', data: '<workbook xmlns:r="x"><sheets><sheet name="Chart" sheetId="1" r:id="rId1"/><sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>' },
        { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships xmlns="x"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
        { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>d</t></is></c></row></sheetData></worksheet>' },
    ];
    const charted = openWorkbook(zip(parts));
    assert.deepEqual(charted.sheets.map((s) => [s.index, s.name]), [[1, 'Data']]);
    assert.deepEqual(rowsOf(charted).rows, [[1, ['d']]]);
});

test('relationship targets: relative to the part that names them or absolute from the root, a workbook anywhere the root relationships say, and a root with no relationships falls back to xl/workbook.xml', () => {
    const rows = [['a', 'b']];
    for (const options of [{ absoluteTargets: true }, { workbookPath: 'xl/deep/er/book.xml' }, { workbookPath: 'book.xml' }, { workbookPath: 'doc/workbook.xml', absoluteTargets: true }]) {
        assert.deepEqual(rowsOf(open({ ...options, sheets: [{ name: 'S', rows }] })).rows, [[1, ['a', 'b']]], JSON.stringify(options));
    }
    assert.deepEqual(rowsOf(open({ noRootRels: true, sheets: [{ name: 'S', rows }] })).rows, [[1, ['a', 'b']]]);
    // namespace prefixes on every element of the workbook and the sheet
    assert.deepEqual(rowsOf(open({ prefix: 'x', sheets: [{ name: 'S', rows: [['p', 7]] }] })).rows, [[1, ['p', '7']]]);
    // resolveTarget itself
    assert.equal(resolveTarget('xl/workbook.xml', 'worksheets/sheet1.xml'), 'xl/worksheets/sheet1.xml');
    assert.equal(resolveTarget('xl/workbook.xml', '/xl/sharedStrings.xml'), 'xl/sharedStrings.xml');
    assert.equal(resolveTarget('xl/worksheets/sheet1.xml', '../sharedStrings.xml'), 'xl/sharedStrings.xml');
    assert.equal(resolveTarget('xl/workbook.xml', './a//b.xml'), 'xl/a/b.xml');
    assert.equal(resolveTarget('', 'xl/workbook.xml'), 'xl/workbook.xml');
    assert.equal(resolveTarget('xl/workbook.xml', '../../outside.xml'), null);
    assert.equal(resolveTarget('workbook.xml', '../x'), null);
});

test('an archive that is not a spreadsheet, or whose package is damaged, says so', () => {
    refuses(() => openWorkbook(zip([{ name: 'a.txt', data: 'x' }])), 'FILE_NOT_A_TABLE', /no workbook part/);
    // an Office package that is another document (a .docx)
    refuses(() => openWorkbook(zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: '<w/>' }])), 'FILE_NOT_A_TABLE', /no workbook part/);
    // a relationship that points out of the package
    const evil = zip([
        { name: '_rels/.rels', data: '<Relationships><Relationship Id="r" Type="http://x/officeDocument" Target="../../etc/workbook.xml"/></Relationships>' },
    ]);
    refuses(() => openWorkbook(evil), 'FILE_UNSAFE', /outside the package/);
    // a workbook with a sheet that has no relationship, or whose part is missing
    const base = (workbook, rels, extra = []) => zip([
        { name: '_rels/.rels', data: '<Relationships><Relationship Id="r" Type="http://x/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
        { name: 'xl/workbook.xml', data: workbook }, { name: 'xl/_rels/workbook.xml.rels', data: rels }, ...extra,
    ]);
    refuses(() => openWorkbook(base('<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId9"/></sheets></workbook>', '<Relationships/>')), 'FILE_CORRUPT', /no relationship to its part/);
    refuses(() => openWorkbook(base('<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>', '<Relationships><Relationship Id="rId1" Type="http://x/worksheet" Target="worksheets/missing.xml"/></Relationships>')), 'FILE_CORRUPT', /no part for it/);
    refuses(() => openWorkbook(base('<workbook><sheets><sheet name="S" sheetId="1"/></sheets></workbook>', '<Relationships/>')), 'FILE_CORRUPT', /no relationship to its part/);
    refuses(() => openWorkbook(base('<workbook><sheets><sheet name="S" sheetId="1"', '<Relationships/>')), 'FILE_CORRUPT', /not well-formed/);
});

test('a shared-string cell outside the table, and a shared string table the archive lacks, are corrupt; a cell of type s that holds no value at all is an empty cell, not a damaged file', () => {
    const sheet = (cell) => `<worksheet><sheetData><row r="1">${cell}</row></sheetData></worksheet>`;
    const strings = '<sst><si><t>only</t></si></sst>';
    for (const cell of ['<c r="A1" t="s"><v>1</v></c>', '<c r="A1" t="s"><v>-1</v></c>', '<c r="A1" t="s"><v>x</v></c>']) {
        refuses(() => open({ sheets: [{ name: 'S', xml: sheet(cell) }], sharedStringsXml: strings }).readRows(1, () => {}), 'FILE_CORRUPT', /index is outside the table/);
    }
    // "a cell with no value is empty" (the reader's own rule): however a writer spells the blank, one odd cell must not make the whole sheet unreadable
    for (const blank of ['<c r="A1" t="s"/>', '<c r="A1" t="s"><v/></c>', '<c r="A1" t="s"><v></v></c>', '<c r="A1" t="s"><v> </v></c>', '<c r="A1" s="3" t="s"></c>', '<c r="A1" t="s"><f>B1</f></c>']) {
        const { rows } = rowsOf(open({ sheets: [{ name: 'S', xml: sheet(`${blank}<c r="B1" t="s"><v>0</v></c>`) }], sharedStringsXml: strings }));
        assert.deepEqual(rows, [[1, ['', 'only']]], blank);
    }
    const parts = (rels) => zip([
        { name: '_rels/.rels', data: '<Relationships><Relationship Id="r" Type="http://x/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
        { name: 'xl/workbook.xml', data: '<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>' },
        { name: 'xl/_rels/workbook.xml.rels', data: rels },
        { name: 'xl/worksheets/sheet1.xml', data: sheet('<c r="A1" t="s"><v>0</v></c>') },
    ]);
    const sheetRel = '<Relationship Id="rId1" Type="http://x/worksheet" Target="worksheets/sheet1.xml"/>';
    refuses(() => openWorkbook(parts(`<Relationships>${sheetRel}<Relationship Id="rId2" Type="http://x/sharedStrings" Target="sharedStrings.xml"/></Relationships>`)).readRows(1, () => {}), 'FILE_CORRUPT', /shared string table that the archive does not have/);
    refuses(() => openWorkbook(parts(`<Relationships>${sheetRel}</Relationships>`)).readRows(1, () => {}), 'FILE_CORRUPT', /index is outside the table/);
});

test('rows out of order or twice, cells out of order or twice, a cell reference that is not one, a column or row beyond the sheet\'s limits: all corrupt', () => {
    const run = (body) => open({ sheets: [{ name: 'S', xml: `<worksheet><sheetData>${body}</sheetData></worksheet>` }] }).readRows(1, () => {});
    refuses(() => run('<row r="2"/><row r="1"/>'), 'FILE_CORRUPT', /out of order \(row 1 after row 2\)/);
    refuses(() => run('<row r="2"/><row r="2"/>'), 'FILE_CORRUPT', /out of order/);
    refuses(() => run('<row r="0"/>'), 'FILE_CORRUPT', /row number outside/);
    refuses(() => run('<row r="1048577"/>'), 'FILE_CORRUPT', /row number outside/);
    refuses(() => run('<row r="x"/>'), 'FILE_CORRUPT', /row number outside/);
    refuses(() => run('<row r="1"><c r="B1"/><c r="A1"/></row>'), 'FILE_CORRUPT', /out of order or twice/);
    refuses(() => run('<row r="1"><c r="A1"/><c r="A1"/></row>'), 'FILE_CORRUPT', /out of order or twice/);
    refuses(() => run('<row r="1"><c r="1A"/></row>'), 'FILE_CORRUPT', /cell reference that is not one/);
    refuses(() => run('<row r="1"><c r="a1"/></row>'), 'FILE_CORRUPT', /cell reference that is not one/);
    refuses(() => run('<row r="1"><c r="XFE1"/></row>'), 'FILE_CORRUPT', /cell reference that is not one/);
    assert.doesNotThrow(() => run('<row r="1"><c r="XFD1"/></row>'));
    // rows without r after the last possible row
    refuses(() => run(`<row r="1048576"/><row/>`), 'FILE_CORRUPT', /out of order|runs past row/);
});

test('XML that is cut short or damaged is corrupt wherever it stops: inside a row, a cell, an inline string, a shared string item, a formula, or a tag', () => {
    const cut = (xml) => refuses(() => open({ sheets: [{ name: 'S', xml }] }).readRows(1, () => {}), 'FILE_CORRUPT');
    cut('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v>');
    cut('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>abc');
    cut('<worksheet><sheetData><row r="1"><c r="A1"><f>SUM(');
    cut('<worksheet><sheetData><row r="1"><c r="A1"');
    cut('<worksheet><sheetData><row r="1"');
    cut('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c>');
    const sharedCut = (xml) => refuses(() => open({ sheets: [{ name: 'S', xml: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>' }], sharedStringsXml: xml }).readRows(1, () => {}), 'FILE_CORRUPT', /string item|not well-formed/);
    sharedCut('<sst><si><t>abc</t>');
    sharedCut('<sst><si><t>abc');
    sharedCut('<sst><si');
});

test('the number of cells and of shared strings is capped, and a visitor that returns false stops the walk', () => {
    const rows = Array.from({ length: 50 }, (_, i) => [`r${i}`, 'x', 'y']);
    const wb = open({ sheets: [{ name: 'S', rows }] });
    refuses(() => openWorkbook(xlsx({ sheets: [{ name: 'S', rows }] }), { limits: { maxCells: 100 } }).readRows(1, () => {}), 'FILE_TOO_LARGE', /more than 100 cells/);
    refuses(() => openWorkbook(xlsx({ sheets: [{ name: 'S', rows }] }), { limits: { maxSharedStrings: 10 } }).readRows(1, () => {}), 'FILE_TOO_LARGE', /more than 10 entries/);
    const seen = [];
    const info = wb.readRows(1, (n) => { seen.push(n); return n < 5 ? undefined : false; });
    assert.deepEqual(seen, [1, 2, 3, 4, 5]);
    assert.equal(info.stopped, true);
    assert.equal(info.rows, 5);
    assert.equal(wb.readRows(1, () => {}).stopped, false);
    assert.equal(XLSX_LIMITS.maxCells, 50_000_000);
});

test('an archive that is already opened can be given instead of its bytes, and the archive guards apply to the parts a workbook reads', () => {
    const archive = xlsx({ sheets: [{ name: 'S', rows: [['a']] }] });
    assert.deepEqual(rowsOf(openWorkbook(openZip(archive))).rows, [[1, ['a']]]);
    // a sheet part that is damaged inside the archive: the checksum catches it
    const damaged = xlsx({ sheets: [{ name: 'S', rows: [['a']] }], entryOptions: {} });
    const copy = Buffer.from(damaged);
    const at = copy.indexOf(Buffer.from('xl/worksheets/sheet1.xml')) + 'xl/worksheets/sheet1.xml'.length;
    copy[at + 8] ^= 0xff; // a byte of its data
    refuses(() => openWorkbook(copy).readRows(1, () => {}), 'FILE_CORRUPT');
    // a part larger than the archive guard allows
    refuses(() => openWorkbook(archive, { zipLimits: { maxEntryBytes: 10 } }), 'FILE_TOO_LARGE', /uncompressed/);
});

test('a sheet of 20 000 rows × 10 columns is read whole, in order, and quickly', () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => Array.from({ length: 10 }, (_, c) => (c % 3 === 0 ? `s${i % 500}-${c}` : { v: `${i}.${c}5` })));
    const wb = open({ sheets: [{ name: 'Big', rows }] });
    const started = cpuMs();
    let count = 0;
    let last = null;
    wb.readRows(1, (n, cells) => { count += 1; last = cells; assert.equal(n, count); });
    assert.equal(count, 20_000);
    assert.deepEqual(last.slice(0, 3), ['s499-0', '19999.15', '19999.25']);
    assert.ok(cpuMs() - started < 5000, 'read in well under five seconds of CPU time');
});
