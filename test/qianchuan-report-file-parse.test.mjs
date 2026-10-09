import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import * as parseCommand from '../src/commands/qianchuan/report-file-parse.mjs';
import { csvText, encodeText, xlsx, zip } from './table-fixtures.mjs';
import { tmpdir } from './qianchuan-report-fetch-helpers.mjs';

// `qianchuan report-file-parse` (src/commands/qianchuan/report-file-parse.mjs): a LOCAL command — it reads one file and touches no platform. The files are generated here;
// the numbers in them are made up, and each carries a recognisable marker so that a test can see whether a figure got onto the terminal.

const NAME = 'report-file-parse';
const FIGURE = '98765.4321'; // a "business figure": it must not be on the terminal unless --print says so
const HEADER = ['日期', '计划', '消耗'];
const ROWS = [['2026-09-20', 'plan A', FIGURE], ['2026-09-21', 'plan B', '0.10'], ['2026-09-22', 'plan C', '007']];

/** The command through main(), with a transport factory that fails the test if the command makes one. */
async function go(argv) {
    const out = [];
    const err = [];
    let made = 0;
    const code = await main(['qianchuan', NAME, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/session.json' },
        commands: { qianchuan: { [NAME]: parseCommand } }, makeTransport: () => { made += 1; throw new Error('a local command must not make a transport'); },
        fetch: () => { throw new Error('a local command must not fetch'); },
    });
    assert.equal(made, 0, 'no transport was made');
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
const write = (dir, name, bytes) => { const file = path.join(dir, name); fs.writeFileSync(file, bytes); return file; };
const workbook = (rows = [HEADER, ...ROWS]) => xlsx({ sheets: [{ name: '报表', rows: rows.map((r) => r.map((v, i) => (i === 2 ? { v } : v))) }, { name: 'Other', rows: [['z']] }] });

test('a workbook: the result has the kind, the sheet, the header names and the counts — and NOT ONE row, so no figure is on the terminal', async () => {
    const dir = tmpdir('parse');
    const file = write(dir, 'r.xlsx', workbook());
    const r = await go(['--file', file]);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'qianchuan');
    assert.equal(res.command, 'report-file-parse');
    assert.deepEqual(res.file, { path: file, bytes: fs.statSync(file).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') });
    assert.equal(res.format, 'xlsx');
    assert.deepEqual(res.sheet, { index: 1, name: '报表', state: 'visible', of: 2, names: ['报表', 'Other'] });
    assert.deepEqual(res.header, HEADER);
    assert.equal(res.columns, 3);
    assert.deepEqual(res.counts, { dataRows: 3, returned: 3, blankRows: 0, skippedBeforeHeader: 0, wideRows: 0, emptyHeaders: 0, duplicateHeaders: 0 });
    assert.equal(res.rowsShown, false);
    assert.equal(res.rows, undefined);
    assert.match(res.note, /not shown/);
    assert.doesNotMatch(r.out + r.err, new RegExp(`${FIGURE}|plan A|2026-09-20`), 'no cell of the data is on the terminal');
    assert.equal(res.encoding, undefined);
    assert.equal(res.container, undefined);
});

test('--print puts the rows in the result, every value the text the file holds', async () => {
    const dir = tmpdir('parse');
    const r = await go(['--file', write(dir, 'r.xlsx', workbook()), '--print']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, ROWS);
    assert.equal(r.json().rowsShown, undefined);
    assert.match(r.json().note, /business figures/);
});

test('a CSV file (GBK, UTF-8, UTF-16, tab-separated): encoding and delimiter are named; a ZIP that holds one is read as that file', async () => {
    const dir = tmpdir('parse');
    const plain = [['日期', '消耗'], ['2026-09-20', FIGURE]];
    for (const [encoding, name] of [['gbk', 'gb18030'], ['utf8', 'utf-8'], ['utf8-bom', 'utf-8-bom'], ['utf16le-bom', 'utf-16le']]) {
        const r = await go(['--file', write(dir, `${encoding}2.csv`, encodeText(csvText(plain), encoding)), '--print']);
        assert.equal(r.code, 0, `${encoding}: ${r.err}`);
        assert.equal(r.json().format, 'csv');
        assert.equal(r.json().encoding, name);
        assert.equal(r.json().delimiter, ',');
        assert.deepEqual(r.json().rows, [['2026-09-20', FIGURE]], encoding);
    }
    const tab = await go(['--file', write(dir, 'tab.tsv', 'a\tb\n1\t2\n')]);
    assert.equal(tab.json().delimiter, 'tab');
    const zipped = await go(['--file', write(dir, 'z.zip', zip([{ name: 'export.csv', data: encodeText(csvText(plain), 'gbk') }])), '--print']);
    assert.equal(zipped.code, 0, zipped.err);
    assert.deepEqual([zipped.json().format, zipped.json().container, zipped.json().entry, zipped.json().encoding], ['csv', 'zip', 'export.csv', 'gb18030']);
});

test('--sheet, --header-row, --limit and --entry choose what is read; the counts are of the whole sheet', async () => {
    const dir = tmpdir('parse');
    const book = write(dir, 'r.xlsx', xlsx({ sheets: [{ name: 'One', rows: [['a'], ['1']] }, { name: 'Two', rows: [['title'], ['h1', 'h2'], ['x', 'y'], ['p', 'q'], ['r', 's']] }] }));
    const second = await go(['--file', book, '--sheet', '2', '--header-row', '2', '--limit', '2', '--print']);
    assert.equal(second.code, 0, second.err);
    assert.deepEqual(second.json().header, ['h1', 'h2']);
    assert.deepEqual(second.json().rows, [['x', 'y'], ['p', 'q']]);
    assert.deepEqual([second.json().counts.dataRows, second.json().counts.returned, second.json().counts.skippedBeforeHeader, second.json().limit], [3, 2, 1, 2]);
    assert.equal(second.json().sheet.name, 'Two');
    const several = write(dir, 'two.zip', zip([{ name: 'a.csv', data: 'x\n1\n' }, { name: 'b.csv', data: 'y\n2\n' }]));
    const ambiguous = await go(['--file', several]);
    assert.equal(ambiguous.code, 1);
    assert.match(ambiguous.err, /\[FILE_NOT_A_TABLE\].*2 table files/);
    assert.match(ambiguous.err, /--entry/);
    const chosen = await go(['--file', several, '--entry', 'b.csv', '--print']);
    assert.deepEqual(chosen.json().rows, [['2']]);
    const noSheet = await go(['--file', book, '--sheet', '9']);
    assert.equal(noSheet.code, 1);
    assert.match(noSheet.err, /sheet 9 does not exist/);
    assert.match(noSheet.err, /1 "One", 2 "Two"/);
});

test('--out writes the header and the rows as JSON to a private file; the terminal gets the counts and the header names on stderr and no JSON on stdout', async () => {
    const dir = tmpdir('parse');
    const out = path.join(dir, 'rows.json');
    const r = await go(['--file', write(dir, 'r.xlsx', workbook()), '--out', out]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '', 'nothing on stdout');
    assert.match(r.err, /parsed 3 data row\(s\) × 3 column\(s\) from xlsx sheet 1; 3 row\(s\) written to .*rows\.json \(mode 0600, \d+ bytes\)/);
    assert.match(r.err, /header: "日期", "计划", "消耗"/);
    assert.doesNotMatch(r.err, new RegExp(`${FIGURE}|plan A`), 'no figure on the terminal');
    assert.equal(fs.statSync(out).mode & 0o777, 0o600);
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepEqual(saved.header, HEADER);
    assert.deepEqual(saved.rows, ROWS);
    assert.equal(saved.format, 'xlsx');
    assert.equal(saved.counts.dataRows, 3);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['r.xlsx', 'rows.json']);
    // a long header is cut in the note
    const wide = write(dir, 'wide.csv', csvText([Array.from({ length: 30 }, (_, i) => `c${i}`), Array.from({ length: 30 }, (_, i) => String(i))]));
    const rw = await go(['--file', wide, '--out', path.join(dir, 'wide.json')]);
    assert.match(rw.err, /"c11", … \(18 more\)/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'wide.json'), 'utf8')).header.length, 30);
});

test('a header name longer than 80 characters is cut on the terminal — a title row, or a data row taken for the header, must not flood it — and whole in the --out file and in --print', async () => {
    const dir = tmpdir('parse');
    const long = '标'.repeat(300);
    const astral = `${'x'.repeat(79)}😀😀`; // 81 characters: the cut must not split the second emoji's two halves
    const file = write(dir, 't.csv', csvText([[long, 'b', astral, 'c'.repeat(80)], ['1', '2', '3', '4']]));
    const cut = (text) => `${Array.from(text).slice(0, 80).join('')}…`;
    // the default result: the cut names and how many were cut
    const r = await go(['--file', file]);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.header, [cut(long), 'b', cut(astral), 'c'.repeat(80)], 'a name of exactly 80 characters is whole');
    assert.equal(res.headerCut, 2);
    assert.equal(res.header[2], res.header[2].toWellFormed(), 'no character is split');
    assert.equal(res.columns, 4);
    assert.doesNotMatch(r.out + r.err, new RegExp('标'.repeat(81)), 'the long name is not on the terminal');
    // --out: the file has every name whole, the note on stderr the cut ones
    const out = path.join(dir, 'rows.json');
    const w = await go(['--file', file, '--out', out]);
    assert.equal(w.code, 0, w.err);
    assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).header, [long, 'b', astral, 'c'.repeat(80)]);
    assert.doesNotMatch(w.err, new RegExp('标'.repeat(81)));
    assert.ok(w.err.includes(JSON.stringify(cut(long))), 'the note shows the cut name');
    // --print asks for everything: the header is whole as the rows are
    const p = await go(['--file', file, '--print']);
    assert.deepEqual(p.json().header, [long, 'b', astral, 'c'.repeat(80)]);
    assert.equal(p.json().headerCut, undefined);
    // nothing cut, nothing said
    const plain = await go(['--file', write(dir, 'p.csv', csvText([['a', 'b'], ['1', '2']]))]);
    assert.equal(plain.json().headerCut, undefined);
});

test('the rows file is as careful as a downloaded report: not over an existing file unless --force, not in a repository, not through a link; --out with --print, --force without --out and --out = --file are usage errors', async () => {
    const dir = tmpdir('parse');
    const file = write(dir, 'r.xlsx', workbook());
    const out = path.join(dir, 'rows.json');
    fs.writeFileSync(out, 'precious');
    const exists = await go(['--file', file, '--out', out]);
    assert.equal(exists.code, 2);
    assert.match(exists.err, /--out .* already exists and is not overwritten/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'precious');
    const forced = await go(['--file', file, '--out', out, '--force']);
    assert.equal(forced.code, 0, forced.err);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).rows.length, 3);
    const inRepo = await go(['--file', file, '--out', path.join(process.cwd(), 'zz-rows-must-not-be-here.json')]);
    assert.equal(inRepo.code, 2);
    assert.match(inRepo.err, /inside a git working tree|inside this tool's own directory/, 'a clean export of the repository has no .git and is still the repository');
    assert.equal(fs.existsSync(path.join(process.cwd(), 'zz-rows-must-not-be-here.json')), false);
    fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, 'link.json'));
    assert.equal((await go(['--file', file, '--out', path.join(dir, 'link.json'), '--force'])).code, 2);
    const hard = path.join(dir, 'hard.json');
    fs.linkSync(file, hard);
    for (const [label, argv, pattern] of [
        ['--out with --print', ['--file', file, '--out', path.join(dir, 'a.json'), '--print'], /--out or --print, not both/],
        ['--force without --out', ['--file', file, '--force'], /--force applies to --out/],
        ['--out is --file', ['--file', file, '--out', file, '--force'], /same file as --file/],
        ['--out is the same file through another path', ['--file', file, '--out', path.join(fs.realpathSync(dir), 'r.xlsx'), '--force'], /same file as --file/],
        ['--out is a hard link to --file', ['--file', file, '--out', hard, '--force'], /same file as --file/],
    ]) {
        const bad = await go(argv);
        assert.equal(bad.code, 2, label);
        assert.match(bad.err, pattern, label);
        assert.equal(fs.existsSync(path.join(dir, 'a.json')), false);
    }
    assert.ok(fs.readFileSync(file).equals(Buffer.from(fs.readFileSync(hard))), 'the report itself was never touched (the hard link shows the same bytes)');
});

test('usage errors: no file, a file that is not there, a directory, bad numbers; and --aavid is not an option of a local command', async () => {
    const dir = tmpdir('parse');
    const file = write(dir, 'r.xlsx', workbook());
    for (const [label, argv, pattern] of [
        ['no --file', [], /--file is required/], ['empty --file', ['--file', ''], /--file is required/],
        ['a missing file', ['--file', path.join(dir, 'nope.xlsx')], /cannot read --file .*ENOENT/], ['a directory', ['--file', dir], /not a regular file/],
        ['--sheet 0', ['--file', file, '--sheet', '0'], /--sheet must be a positive integer/], ['--limit text', ['--file', file, '--limit', 'x'], /--limit must be a positive integer/],
        ['--header-row -1', ['--file', file, '--header-row', '-1'], /--header-row must be a positive integer/], ['--entry empty', ['--file', file, '--entry', ''], /--entry needs a file name/],
        ['--aavid', ['--file', file, '--aavid', '123'], /unknown option --aavid/], ['--transport', ['--file', file, '--transport', 'http'], /unknown option --transport/],
        ['--expect-shop-id', ['--file', file, '--expect-shop-id', '1'], /unknown option --expect-shop-id/],
    ]) {
        const r = await go(argv);
        assert.equal(r.code, 2, `${label}: ${r.err}`);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', label);
    }
});

test('a file that is not a table is refused with its own code and nothing of its content: an empty file, an error page, JSON, binary data, the old .xls, a damaged workbook, an unsafe archive', async () => {
    const dir = tmpdir('parse');
    const damaged = Buffer.from(workbook());
    damaged[damaged.length - 5] ^= 0xff;
    const cases = [
        ['empty', Buffer.alloc(0), 'FILE_EMPTY'], ['an error page', Buffer.from(`<html>secret ${FIGURE}</html>`), 'FILE_NOT_A_TABLE'], ['JSON', Buffer.from(`{"secret":"${FIGURE}"}`), 'FILE_NOT_A_TABLE'],
        ['binary', Buffer.from([1, 2, 0, 3, 4]), 'FILE_NOT_A_TABLE'], ['xls', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'FILE_UNSUPPORTED'],
        ['a damaged workbook', damaged, 'FILE_CORRUPT'], ['an unsafe archive', zip([{ name: '../evil.csv', data: 'a,b\n' }]), 'FILE_UNSAFE'],
        ['an archive without a table', zip([{ name: 'notes.pdf', data: 'x' }]), 'FILE_NOT_A_TABLE'],
    ];
    for (const [label, bytes, code] of cases) {
        const r = await go(['--file', write(dir, `${code}-${label.replace(/\W/g, '')}.bin`, bytes), '--print']);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, new RegExp(`\\[${code}\\]`), label);
        assert.equal(r.out, '', label);
        assert.doesNotMatch(r.err, new RegExp(FIGURE), `${label}: the content is never quoted`);
    }
});

test('it is local: LOCAL_ONLY says so, no platform option is declared, and the help states what stays off the terminal', () => {
    assert.equal(parseCommand.LOCAL_ONLY, true);
    assert.deepEqual(Object.keys(parseCommand.options).sort(), ['entry', 'file', 'force', 'header-row', 'limit', 'out', 'print', 'sheet']);
    assert.match(parseCommand.help.split('\n')[0], /^dy qianchuan report-file-parse — .+ \(read only\)$/);
    for (const word of ['Local: nothing is sent to a platform', 'Every value is the TEXT', '--print', '--out', 'FILE_CORRUPT', '0600']) assert.ok(parseCommand.help.includes(word), word);
});
