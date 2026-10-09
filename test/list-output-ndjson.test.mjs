import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DyError, usageError } from '../src/errors.mjs';
import { jsonLine, openNdjson, parseFields } from '../src/list-output.mjs';
import { jsonSafe } from '../src/write-plan.mjs';

// The NDJSON output: one line per row, the streams of the listings (released in page order, bounded by --limit), the summary, the errors, the file. Offline: stand-ins for stdout
// and stderr, files in a temporary directory. Every id, name and figure is made up. (The characters U+2028 and U+2029 are built with String.fromCharCode: written as escapes in this
// file they would be turned into the characters themselves on the way into it.)

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const NEL = String.fromCharCode(0x85);
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-ndjson-'));
const mode = (file) => fs.statSync(file).mode & 0o777;
const row = (n, extra = {}) => ({ id: `30000000000000000${String(n).padStart(2, '0')}`, name: `测试${n}`, n, ...extra });
const rowsOf = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => row(from + i));

/**
 * An output with stand-ins for stdout and stderr. The stand-in for stdout is a healthy one — like every Writable it calls the callback of a write once the text has left (a moment
 * later, not inside the call); `onWrite(text, callback)` lets a test take over the callback and play the part of a pipe whose reader is slow or went away.
 */
function make({ outFile, fields = null, onWrite = null } = {}) {
    const out = [];
    const err = [];
    const io = {
        stdout: { write: (text, callback) => { out.push(text); if (onWrite) onWrite(text, callback); else if (callback) setImmediate(callback, null); return true; } },
        stderr: { write: (text) => err.push(text) },
    };
    const output = openNdjson({ io, outFile, fields: fields === null ? null : parseFields(fields), safe: jsonSafe });
    const notes = [];
    return { output, out, err, notes, note: (text) => notes.push(text), lines: () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)), text: () => out.join('') };
}
const decorate = (extra) => (summary) => ({ ...summary, ...extra });
const same = (summary) => summary;
const error = (fn) => { try { fn(); } catch (e) { return e; } return null; };
/** The error a call rejects with (or throws): page() answers with a promise. */
const rejection = async (fn) => { try { await fn(); } catch (e) { return e; } return null; };

/** A stdout whose reader has not read yet: the callbacks of what was written are kept, and let go (in the order of the writes) when the test says. */
function slowReader() {
    const held = [];
    return { held, onWrite: (text, callback) => { held.push(callback); }, release: () => { while (held.length) held.shift()?.(null); } };
}
const quietly = (promise) => Promise.resolve(promise).catch(() => {});
const settled = async (promise) => { let done = false; promise.then(() => { done = true; }); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); return done; };
const interruption = (e) => e instanceof DyError && e.code === 'INTERRUPTED' && e.exitCode === 130;

// ---- one line ------------------------------------------------------------------------------------------------------------------

test('jsonLine: one line whatever the text holds — a newline, a tab, a quote — and U+0085, U+2028 and U+2029 are written as escapes that read back as themselves', () => {
    const value = { a: 'line one\nline two\ttab "quoted" \\ back', b: `x${LS}y${PS}z${NEL}w`, c: ['é', '商品'], d: null, e: 1.5 };
    const line = jsonLine(value);
    assert.ok(!line.includes('\n') && !line.includes('\r'));
    for (const raw of [LS, PS, NEL]) assert.ok(!line.includes(raw), `U+${raw.charCodeAt(0).toString(16)} is not written raw`);
    assert.ok(line.includes('\\u2028') && line.includes('\\u2029') && line.includes('\\u0085'));
    assert.deepEqual(JSON.parse(line), value);
    assert.ok(![...`\n\r${LS}${PS}${NEL}`].some((raw) => line.includes(raw)), 'no reader that splits lines on any of these sees two');
});

test('jsonLine: a value JSON cannot carry goes through `safe`; undefined is null; without `safe` the error is the caller\'s', () => {
    assert.equal(jsonLine({ n: 5n }, jsonSafe), '{"n":"5"}');
    const cycle = { a: 1 };
    cycle.self = cycle;
    assert.equal(jsonLine(cycle, jsonSafe), '{"a":1,"self":"[circular]"}');
    assert.equal(jsonLine(undefined), 'null');
    assert.equal(jsonLine(null), 'null');
    assert.equal(jsonLine('text'), '"text"');
    assert.throws(() => jsonLine({ n: 5n }), TypeError);
});

// ---- the stream of a listing ---------------------------------------------------------------------------------------------------

test('a stream writes each page\'s rows as the page arrives, one write per page, and hands the rows back at the end', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 3));
    assert.equal(t.out.length, 1, 'page 1 is out before page 2 is read');
    assert.deepEqual(t.lines().map((r) => r.n), [1, 2, 3]);
    await stream.page(2, rowsOf(4, 5));
    assert.deepEqual(t.lines().map((r) => r.n), [1, 2, 3, 4, 5]);
    assert.equal(t.out.length, 2);
    assert.equal(t.output.rowsWritten, 5);
    assert.deepEqual(stream.finish(5), rowsOf(1, 5));
    assert.ok(t.out.every((chunk) => chunk.endsWith('\n')));
});

test('pages that arrive out of order are written in page order: a page waits for the pages before it', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(3, rowsOf(7, 9));
    await stream.page(2, rowsOf(4, 6));
    assert.equal(t.out.length, 0, 'nothing is written while page 1 is missing');
    await stream.page(1, rowsOf(1, 3));
    assert.deepEqual(t.lines().map((r) => r.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    await stream.page(5, rowsOf(13, 15));
    assert.equal(t.output.rowsWritten, 9, 'page 5 waits for page 4');
    await stream.page(4, rowsOf(10, 12));
    assert.deepEqual(t.lines().map((r) => r.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    assert.equal(stream.finish(15).length, 15);
});

test('a listing that counts pages from 0 starts at 0; an empty page writes nothing and lets the next one through', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 0, limit: null, project: null });
    await stream.page(1, rowsOf(3, 4));
    assert.equal(t.out.length, 0, 'page 0 has not come');
    await stream.page(0, []);
    assert.deepEqual(t.lines().map((r) => r.n), [3, 4]);
    await stream.page(2, []);
    await stream.page(3, rowsOf(5, 5));
    assert.deepEqual(t.lines().map((r) => r.n), [3, 4, 5]);
    assert.equal(stream.finish(3).length, 3);
});

test('--limit: at most that many rows are written and kept, over pages; a page after the limit adds nothing', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: 5, project: null });
    await stream.page(1, rowsOf(1, 3));
    await stream.page(2, rowsOf(4, 6));
    await stream.page(3, rowsOf(7, 9));
    assert.deepEqual(t.lines().map((r) => r.n), [1, 2, 3, 4, 5]);
    assert.equal(t.output.rowsWritten, 5);
    assert.equal(stream.finish(5).length, 5);
    assert.ok(error(() => stream.finish(6)), 'the read would have returned more rows than the stream kept');
    const alone = make().output.begin({ name: 'list', listing: null, firstPage: 1, limit: 2, project: null });
    await alone.page(1, rowsOf(1, 9));
    assert.equal(alone.kept.length, 2, 'a single page larger than the limit is cut');
});

test('the command\'s own projection is applied once for each kept row, as Array.map would call it — the row and its place in the listing — and --fields cuts what is written, not what is kept', async () => {
    const calls = [];
    const project = (r, index, ...rest) => { calls.push([r.n, index, rest.length]); return { id: r.id, double: r.n * 2, nested: { n: r.n } }; };
    const t = make({ fields: 'id,nested.n,absent' });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: 4, project });
    await stream.page(1, rowsOf(1, 3));
    await stream.page(2, rowsOf(4, 6));
    assert.deepEqual(calls, [[1, 0, 0], [2, 1, 0], [3, 2, 0], [4, 3, 0]], 'no row beyond the limit is projected; the index counts over pages');
    assert.deepEqual(t.lines()[3], { id: row(4).id, 'nested.n': 4, absent: null });
    assert.deepEqual(stream.kept[3], { id: row(4).id, double: 8, nested: { n: 4 } }, 'what the command gets back is its own projection');
});

test('a gap — a page that never arrived — or a row count that differs makes finish() fail loudly instead of returning a short list', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 2));
    await stream.page(3, rowsOf(5, 6));
    const gap = error(() => stream.finish(4));
    assert.ok(gap instanceof Error && !(gap instanceof DyError));
    assert.match(gap.message, /^internal: list: the stream wrote 2 rows and has 1 pages waiting/);
});

// ---- several listings ------------------------------------------------------------------------------------------------------------

test('a second listing needs a name for each, or the rows of the two could not be told apart: refused before it reads anything', () => {
    const t = make();
    t.output.begin({ name: 'one', listing: null, firstPage: 1, limit: null, project: null });
    for (const second of [null, undefined, 'two']) {
        const e = error(() => t.output.begin({ name: 'two', listing: second, firstPage: 1, limit: null, project: null }));
        assert.ok(e instanceof DyError, String(second));
        assert.equal(e.code, 'NDJSON_LISTINGS');
        assert.equal(e.exitCode, 1);
        assert.match(e.hint, /--format json/);
    }
    const u = make();
    u.output.begin({ name: 'one', listing: 'A', firstPage: 1, limit: null, project: null });
    assert.equal(error(() => u.output.begin({ name: 'two', listing: null, firstPage: 1, limit: null, project: null }))?.code, 'NDJSON_LISTINGS');
    u.output.begin({ name: 'two', listing: 'B', firstPage: 1, limit: null, project: null });
    assert.equal(u.output.listings.length, 2);
});

test('named listings: every line carries `listing` first, whatever else it holds; a row that cannot take the name stops the run', async () => {
    const t = make({ fields: 'id' });
    const a = t.output.begin({ name: 'one', listing: 'view A', firstPage: 1, limit: null, project: null });
    const b = t.output.begin({ name: 'two', listing: 'view B', firstPage: 1, limit: null, project: null });
    await a.page(1, rowsOf(1, 2));
    await b.page(1, rowsOf(3, 3));
    const lines = t.lines();
    assert.deepEqual(lines.map((l) => l.listing), ['view A', 'view A', 'view B']);
    assert.deepEqual(Object.keys(lines[0]), ['listing', 'id']);
    const clash = make({ fields: 'listing' });
    const stream = clash.output.begin({ name: 'one', listing: 'x', firstPage: 1, limit: null, project: null });
    const e = await rejection(() => stream.page(1, [{ listing: 'its own' }]));
    assert.equal(e.code, 'NDJSON_LISTING_KEY');
    const text = make();
    const s2 = text.output.begin({ name: 'one', listing: 'x', firstPage: 1, limit: null, project: null });
    assert.equal((await rejection(() => s2.page(1, ['not an object'])))?.code, 'NDJSON_LISTING_KEY');
});

// ---- the file --------------------------------------------------------------------------------------------------------------------

test('--out: the file appears with its first line, 0600 whatever the umask, nothing goes to stdout; an existing file is truncated when the first line is written and made 0600 before it', async () => {
    const d = dir();
    const file = path.join(d, 'rows.ndjson');
    const t = make({ outFile: file });
    assert.equal(fs.existsSync(file), false, 'opening the output creates nothing');
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    assert.equal(fs.existsSync(file), false, 'nor does beginning a listing');
    const before = process.umask(0o000); // a umask that would make a new file world-writable
    try { await stream.page(1, rowsOf(1, 2)); } finally { process.umask(before); }
    assert.equal(mode(file), 0o600);
    assert.equal(t.out.length, 0);
    t.output.close();
    assert.deepEqual(fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).n), [1, 2]);

    fs.writeFileSync(file, 'old content that is longer than the new one, many many many bytes\n');
    fs.chmodSync(file, 0o640);
    const again = make({ outFile: file });
    assert.match(fs.readFileSync(file, 'utf8'), /^old content/, 'nothing is touched until a line is written');
    await again.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(7, 7));
    again.output.close();
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.split('\n').filter(Boolean).length, 1);
    assert.equal(JSON.parse(text).n, 7);
    assert.equal(mode(file), 0o600, 'a file that was there is made private too: the lines are the account\'s data');
});

test('--out that cannot be written is a usage error before anything is read: a missing directory, a directory, a file below a file; an existing file is left alone', () => {
    const d = dir();
    const file = path.join(d, 'plain.txt');
    fs.writeFileSync(file, 'x');
    for (const bad of [path.join(d, 'missing', 'rows.ndjson'), d, path.join(file, 'below.ndjson')]) {
        const e = error(() => make({ outFile: bad }));
        assert.ok(e, bad);
        assert.equal(e.exitCode, 2, bad);
        assert.match(e.message, /--out /);
    }
    assert.equal(fs.readFileSync(file, 'utf8'), 'x');
    assert.ok(make({ outFile: file }), 'an existing file is fine');
    assert.equal(fs.readFileSync(file, 'utf8'), 'x', 'and still untouched');
});

test('--out "" is a path that cannot be written like any other: a usage error before anything is read — not a run whose lines go to stdout', () => {
    const e = error(() => make({ outFile: '' }));
    assert.ok(e);
    assert.equal(e.exitCode, 2);
    assert.match(e.message, /^\[USAGE\] --out : /);
});

test('a file that cannot be written once the run is going stops the run with OUT_WRITE_FAILED (exit 1), and keeps saying so', async () => {
    const d = dir();
    const sub = path.join(d, 'gone');
    fs.mkdirSync(sub);
    const file = path.join(sub, 'rows.ndjson');
    const t = make({ outFile: file });
    fs.rmSync(sub, { recursive: true });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    const first = await rejection(() => stream.page(1, rowsOf(1, 1)));
    assert.equal(first.code, 'OUT_WRITE_FAILED');
    assert.equal(first.exitCode, 1);
    assert.match(first.message, /could not write --out .*rows\.ndjson \(ENOENT\); the read stopped after 0 rows/);
    const second = await rejection(() => stream.page(2, rowsOf(2, 2)));
    assert.strictEqual(second, first);
    t.output.fail(first, same, 'fxg products');
    assert.equal(fs.existsSync(file), false, 'the summary cannot be written either, and that is not a second error');
});

// ---- stdout whose reader has gone ------------------------------------------------------------------------------------------------

test('a stdout whose reader went away ends the read at the page whose lines it refused — not a page later: OUTPUT_CLOSED, the rows that had left are counted and the refused ones are not', async () => {
    const callbacks = [];
    const t = make({ onWrite: (text, callback) => { callbacks.push(callback); } });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    const first = stream.page(1, rowsOf(1, 2));
    callbacks[0](null); // page 1 has left
    await first;
    assert.equal(t.output.closedBy, null);
    assert.equal(t.output.rowsWritten, 2);
    const second = rejection(() => stream.page(2, rowsOf(3, 4)));
    callbacks[1](Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })); // the pipe reports it a moment after the write
    const e = await second;
    assert.equal(e.code, 'OUTPUT_CLOSED');
    assert.equal(e.exitCode, 1);
    assert.match(e.message, /stdout was closed by its reader \(EPIPE\); the read stopped after 2 rows/);
    assert.equal(t.output.rowsWritten, 2, 'the rows of the refused page are not counted as written');
    assert.equal(t.output.closedBy, 'EPIPE');
    callbacks[1](Object.assign(new Error('again'), { code: 'EIO' }));
    assert.equal(t.output.closedBy, 'EPIPE', 'the first reason stays');
    assert.equal((await rejection(() => stream.page(3, rowsOf(5, 6))))?.code, 'OUTPUT_CLOSED', 'and a page after that is refused without a write');
    assert.equal(t.out.length, 2, 'two writes were tried, the third page was not');
});

test('a stdout whose callback reports the error at once ends the read at the first page; one that reports none changes nothing about a write', async () => {
    const t = make({ onWrite: (text, callback) => callback(Object.assign(new Error('write EIO'), { code: 'EIO' })) });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    const e = await rejection(() => stream.page(1, rowsOf(1, 1)));
    assert.equal(e.code, 'OUTPUT_CLOSED');
    assert.match(e.message, /\(EIO\); the read stopped after 0 rows/);
    assert.equal(t.output.closedBy, 'EIO');
    assert.equal(t.output.rowsWritten, 0);
    const fine = make({ onWrite: (text, callback) => callback(null) });
    const s = fine.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await s.page(1, rowsOf(1, 1));
    await s.page(2, rowsOf(2, 2));
    assert.equal(fine.output.closedBy, null);
    assert.equal(fine.output.rowsWritten, 2);
});

test('a page settles when its lines have left (the callback of the write), and the next page waits for that: a slow reader slows the read', async () => {
    const reader = slowReader();
    const t = make({ onWrite: reader.onWrite });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(2, rowsOf(4, 6)); // arrives first: waits for page 1, writes nothing, and is accepted at once
    assert.equal(t.out.length, 0);
    const first = stream.page(1, rowsOf(1, 3)); // this call writes page 1 and then page 2, which was waiting
    assert.equal(t.out.length, 1, 'the lines of page 1 are handed over at once');
    assert.equal(t.output.rowsWritten, 3, 'and counted: a summary written now has these three rows before it');
    assert.equal(await settled(first), false, 'but the page is not done until they have left');
    assert.equal(t.out.length, 1, 'page 2 is not written while page 1 is still on its way');
    reader.release(); // page 1 has left
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.out.length, 2, 'page 2 follows');
    assert.equal(await settled(first), false, 'the call is not done until the last page it wrote has left');
    reader.release();
    assert.equal(await settled(first), true);
    assert.deepEqual(t.lines().map((r) => r.n), [1, 2, 3, 4, 5, 6]);
});

// ---- the end: the summary --------------------------------------------------------------------------------------------------------

test('finish: rows already streamed are left out of the summary, which holds everything else the result holds, in its order, and what `decorate` adds at the end', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 2));
    const rows = stream.finish(2);
    const result = { site: 'fxg', command: 'products', total: 2, returned: 2, complete: true, pages: 1, window: { begin: 'a', end: 'b' }, rows };
    const where = t.output.finish({ result }, decorate({ transport: { kind: 'page' } }), t.note);
    assert.equal(where, 'stdout');
    const lines = t.lines();
    assert.equal(lines.length, 3);
    assert.deepEqual(Object.keys(lines[2]), ['_summary'], 'the last line has the one key _summary');
    assert.deepEqual(lines[2]._summary, { site: 'fxg', command: 'products', total: 2, returned: 2, complete: true, pages: 1, window: { begin: 'a', end: 'b' }, transport: { kind: 'page' } });
    assert.deepEqual(Object.keys(lines[2]._summary), ['site', 'command', 'total', 'returned', 'complete', 'pages', 'window', 'transport']);
    assert.deepEqual(t.notes, []);
    assert.equal(t.text().split('\n').filter(Boolean).length, 3, 'nothing is written twice');
});

test('finish: rows the command did not stream are written now, in the order the result holds them, then the summary; a listing nested under a key keeps the rest of its counts', () => {
    const t = make({ fields: 'id' });
    const result = { site: 'compass', command: 'refund', window: { begin: 'a' }, stages: [{ s: 1 }], reasons: { total: 2, returned: 2, complete: true, pages: 1, rows: rowsOf(1, 2) } };
    t.output.finish({ result }, same, t.note);
    const lines = t.lines();
    assert.deepEqual(lines.slice(0, 2), [{ id: row(1).id }, { id: row(2).id }]);
    assert.deepEqual(lines[2]._summary, {
        site: 'compass', command: 'refund', fields: ['id'], window: { begin: 'a' }, stages: [{ s: 1 }], reasons: { total: 2, returned: 2, complete: true, pages: 1 },
    });
    assert.equal(t.output.rowsWritten, 2);
});

test('finish: several listings — streamed ones are tagged with their name in the lines and in the summary; a listing in a list that was not streamed is tagged by its place', async () => {
    const t = make();
    const a = t.output.begin({ name: 'A', listing: 'view A', firstPage: 1, limit: null, project: null });
    const b = t.output.begin({ name: 'B', listing: 'view B', firstPage: 1, limit: null, project: null });
    await a.page(1, rowsOf(1, 2));
    await b.page(1, rowsOf(3, 3));
    const result = { site: 'qianchuan', command: 'uni-campaigns', complete: true, listings: [{ view: 'A', total: 2, rows: a.finish(2) }, { view: 'B', total: 1, rows: b.finish(1) }] };
    t.output.finish({ result }, same, t.note);
    const lines = t.lines();
    assert.deepEqual(lines.slice(0, 3).map((l) => [l.listing, l.n]), [['view A', 1], ['view A', 2], ['view B', 3]]);
    assert.deepEqual(lines[3]._summary.listings, [{ listing: 'view A', view: 'A', total: 2 }, { listing: 'view B', view: 'B', total: 1 }]);

    const u = make();
    const plain = { site: 's', command: 'c', listings: [{ view: 'A', rows: rowsOf(1, 1) }, { view: 'B', rows: rowsOf(2, 2) }] };
    u.output.finish({ result: plain }, same, u.note);
    assert.deepEqual(u.lines().slice(0, 2).map((l) => l.listing), ['listings[0]', 'listings[1]']);
    assert.deepEqual(u.lines()[2]._summary.listings, [{ listing: 'listings[0]', view: 'A' }, { listing: 'listings[1]', view: 'B' }]);
});

test('finish: a result with no rows writes the summary alone and says so on stderr; a result that is not an object is wrapped; a stream whose rows are not in the result is said, never hidden', async () => {
    const t = make();
    t.output.finish({ result: { site: 's', command: 'c', total: 0 } }, same, t.note);
    assert.deepEqual(t.lines(), [{ _summary: { site: 's', command: 'c', total: 0 } }]);
    assert.match(t.notes[0], /no rows, so only the summary line is written/);

    const w = make();
    w.output.finish({ result: ['x'] }, same, w.note);
    assert.deepEqual(w.lines(), [{ _summary: { result: ['x'] } }]);

    const lost = make();
    const stream = lost.output.begin({ name: 'the list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 2));
    stream.finish(2);
    const result = { site: 's', command: 'c', rows: rowsOf(1, 2).map((r) => ({ ...r, changed: true })) };
    lost.output.finish({ result }, same, lost.note);
    assert.match(lost.notes[0], /^\[NDJSON_ROWS_NOT_IN_RESULT\] the list: the rows written are not the rows the command's result holds/);
    const summary = lost.lines().at(-1)._summary;
    assert.deepEqual(summary.streamedRowsNotInResult, ['the list']);
    assert.equal(lost.lines().length, 5, 'the two streamed lines, the two rows of the result written as the post-hoc rows, the summary');
});

test('finish: a streamed listing that has a name is called by that name in `streamedRowsNotInResult` — the name its lines carry — and by the reader\'s name in the note', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'the reader', listing: 'view A', firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 2));
    stream.finish(2);
    t.output.finish({ result: { site: 's', command: 'c', rows: rowsOf(1, 2).map((r) => ({ ...r, changed: true })) } }, same, t.note);
    assert.deepEqual(t.lines().at(-1)._summary.streamedRowsNotInResult, ['view A']);
    assert.match(t.notes[0], /^\[NDJSON_ROWS_NOT_IN_RESULT\] the reader: /);
});

test('finish with --out: the file holds the rows and the summary, stdout nothing, stderr says where; the unknown-name note comes once, before the summary', () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    const t = make({ outFile: file, fields: 'id,nme' });
    const result = { site: 's', command: 'c', rows: rowsOf(1, 3) };
    const where = t.output.finish({ result }, same, t.note);
    assert.equal(where, 'file');
    assert.equal(t.text(), '');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 4);
    assert.deepEqual(lines[0], { id: row(1).id, nme: null });
    assert.equal(mode(file), 0o600);
    assert.equal(t.notes.length, 2);
    assert.match(t.notes[0], /^note: --fields: no returned row has a field called "nme"/);
    assert.equal(t.notes[1], `wrote ${file}`);
});

// ---- the end: an error -----------------------------------------------------------------------------------------------------------

test('fail: the lines end with a summary that says the run did not complete, how many rows were written, and the error; the error\'s own words are not changed', async () => {
    const t = make({ fields: 'id' });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 3));
    const err = new DyError('PLATFORM_ERROR', '商品列表 page 2: code 500', { hint: 'nothing was retried' });
    t.output.fail(err, decorate({ transport: { kind: 'page' } }), 'compass product-list');
    const lines = t.lines();
    assert.equal(lines.length, 4);
    assert.deepEqual(lines[3], {
        _summary: {
            site: 'compass', command: 'product-list', fields: ['id'], complete: false, returned: 3,
            error: { code: 'PLATFORM_ERROR', message: '商品列表 page 2: code 500', exitCode: 1, hint: 'nothing was retried' }, transport: { kind: 'page' },
        },
    });
    assert.match(err.message, /^\[PLATFORM_ERROR\] /, 'the error object is as it was');
});

test('fail: the exit code of a wall (76), a login (77) and a mismatch (79) is the summary\'s exitCode; a crash is INTERNAL with its first line only', () => {
    for (const [code, exitCode] of [['RISK_CONTROL', 76], ['SESSION_EXPIRED', 77], ['IDENTITY_MISMATCH', 79]]) {
        const t = make();
        t.output.fail(new DyError(code, 'words', { exitCode }), same, 'fxg products');
        assert.deepEqual(t.lines()[0]._summary.error, { code, message: 'words', exitCode });
    }
    const t = make();
    t.output.fail(new TypeError('boom\n    at somewhere (/a/file.mjs:1:1)'), same, 'fxg products');
    assert.deepEqual(t.lines()[0]._summary.error, { code: 'INTERNAL', message: 'boom', exitCode: 1 });
    assert.equal(t.lines()[0]._summary.returned, 0);
});

test('fail: a usage error that comes before anything was written writes nothing and creates no file; one that comes after is a summary like any other', async () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    fs.writeFileSync(file, 'the earlier result\n');
    const t = make({ outFile: file });
    t.output.fail(usageError('--tab is required'), same, 'fxg products-tab');
    assert.equal(fs.readFileSync(file, 'utf8'), 'the earlier result\n');
    const s = make();
    s.output.fail(usageError('--tab is required'), same, 'fxg products-tab');
    assert.equal(s.text(), '');
    const late = make();
    await late.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 1));
    late.output.fail(usageError('late'), same, 'fxg products-tab');
    assert.equal(late.lines().at(-1)._summary.error.exitCode, 2);
});

test('fail: once the summary is written, nothing else is — not after finish, not a second time', () => {
    const t = make();
    t.output.finish({ result: { site: 's', command: 'c', rows: [] } }, same, t.note);
    const before = t.text();
    t.output.fail(new DyError('X', 'late'), same, 's c');
    assert.equal(t.text(), before);
    const u = make();
    u.output.fail(new DyError('X', 'first'), same, 's c');
    u.output.fail(new DyError('Y', 'second'), same, 's c');
    assert.equal(u.lines().length, 1);
    assert.equal(u.lines()[0]._summary.error.code, 'X');
});

test('fail: a summary that cannot be written does not replace the error; the file is closed', () => {
    const d = dir();
    const sub = path.join(d, 'gone');
    fs.mkdirSync(sub);
    const t = make({ outFile: path.join(sub, 'o.ndjson') });
    fs.rmSync(sub, { recursive: true });
    assert.doesNotThrow(() => t.output.fail(new DyError('X', 'words'), same, 's c'));
    assert.equal(t.output.fd, null);
});

// ---- the end: an earlier --out file and a run that wrote nothing into it -------------------------------------------------------------

test('fail: a run that stopped before one line was written into --out leaves the file it was given as it was — the earlier result is not replaced by an error summary; a file that is not there is not made', () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    fs.writeFileSync(file, 'the earlier result\n');
    fs.chmodSync(file, 0o640);
    const t = make({ outFile: file });
    t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    t.output.fail(new DyError('SESSION_EXPIRED', 'the login is gone', { exitCode: 77 }), same, 'fxg products');
    assert.equal(fs.readFileSync(file, 'utf8'), 'the earlier result\n');
    assert.equal(mode(file), 0o640, 'not even its mode was touched');
    assert.equal(t.output.fd, null);
    const missing = path.join(d, 'never.ndjson');
    const u = make({ outFile: missing });
    u.output.fail(new DyError('PLATFORM_ERROR', 'refused'), same, 'fxg products');
    assert.equal(fs.existsSync(missing), false);
    assert.equal(u.text(), '', 'and nothing went to stdout either');
});

test('fail: once one line is in the --out file the summary follows it — the file is this run\'s; stdout, which has no earlier file to keep, gets the summary of a run that wrote nothing', () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    fs.writeFileSync(file, 'the earlier result\n');
    const t = make({ outFile: file });
    t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 2));
    t.output.fail(new DyError('PLATFORM_ERROR', 'refused'), same, 'fxg products');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 3);
    assert.equal(lines[2]._summary.error.code, 'PLATFORM_ERROR');
    assert.equal(lines[2]._summary.returned, 2);
    assert.equal(mode(file), 0o600);
    const s = make();
    s.output.fail(new DyError('PLATFORM_ERROR', 'refused'), same, 'fxg products');
    assert.equal(s.lines().length, 1);
    assert.equal(s.lines()[0]._summary.returned, 0);
});

test('finish: a run that succeeds with no rows at all replaces the earlier --out file with its summary — that is its result', () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    fs.writeFileSync(file, 'the earlier result\n');
    const t = make({ outFile: file });
    t.output.finish({ result: { site: 's', command: 'c', total: 0, returned: 0, complete: true, rows: [] } }, same, t.note);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    assert.equal(lines[0]._summary.complete, true);
});

// ---- the end: a signal ---------------------------------------------------------------------------------------------------------

test('interrupted: the lines end with a summary that says a signal stopped the run — INTERRUPTED, exit 130, the rows written so far, the fields, the transport block', async () => {
    const t = make({ fields: 'id' });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 3));
    await t.output.interrupted(decorate({ transport: { kind: 'page' } }), 'compass product-list');
    const lines = t.lines();
    assert.equal(lines.length, 4);
    assert.deepEqual(lines.slice(0, 3), [{ id: row(1).id }, { id: row(2).id }, { id: row(3).id }]);
    const summary = lines[3]._summary;
    assert.deepEqual(Object.keys(summary), ['site', 'command', 'fields', 'complete', 'returned', 'error', 'transport']);
    assert.deepEqual([summary.site, summary.command, summary.fields, summary.complete, summary.returned], ['compass', 'product-list', ['id'], false, 3]);
    assert.equal(summary.error.code, 'INTERRUPTED');
    assert.equal(summary.error.exitCode, 130);
    assert.match(summary.error.message, /stopped by a signal/);
    assert.deepEqual(summary.transport, { kind: 'page' });
    assert.ok(t.text().endsWith('\n'), 'the last line is a whole line');
});

test('interrupted: it waits until the lines written so far have left the process — the callback of the last write, the summary — and not longer', async () => {
    const reader = slowReader();
    const t = make({ onWrite: reader.onWrite });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    quietly(stream.page(1, rowsOf(1, 2)));
    const waiting = t.output.interrupted(same, 'fxg products');
    assert.equal(reader.held.length, 2, 'the rows, then the summary');
    assert.match(t.out.at(-1), /^\{"_summary":/);
    assert.equal(await settled(waiting), false, 'the reader has not read: the process would cut the lines in the middle if it exited now');
    reader.held.shift()(null); // the rows have left
    assert.equal(await settled(waiting), false, 'the summary is still on its way');
    reader.held.shift()(null);
    assert.equal(await settled(waiting), true);
    assert.equal(t.out.length, 2, 'and nothing was written to wait with');
});

test('interrupted with --out: the summary is appended to the lines in the file and the file is closed (0600); stdout is not written and nothing is waited for', async () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    const t = make({ outFile: file });
    await t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 2));
    await t.output.interrupted(same, 'fxg products');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 3);
    assert.equal(lines[2]._summary.error.code, 'INTERRUPTED');
    assert.equal(mode(file), 0o600);
    assert.equal(t.out.length, 0, 'not a byte on stdout');
    assert.equal(t.output.fd, null);
    t.output.finish({ result: { site: 'fxg', command: 'products', total: 2, returned: 2, complete: true, rows: rowsOf(1, 2) } }, same, t.note);
    assert.deepEqual(t.notes, [], 'a run that reaches its end after that does not say it wrote the file, and writes nothing more into it');
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3);
});

test('a page whose lines are still on their way when the signal comes ends with INTERRUPTED once they have left — the read stops there instead of going on to the next page', async () => {
    const reader = slowReader();
    const t = make({ onWrite: reader.onWrite });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    const onItsWay = rejection(() => stream.page(1, rowsOf(1, 2)));
    const signalled = t.output.interrupted(same, 'fxg products');
    assert.equal(reader.held.length, 2, 'the rows, then the summary');
    reader.release(); // the lines have left
    const e = await onItsWay;
    assert.ok(interruption(e), 'the call that was writing the page is told to stop');
    await signalled;
    const lines = t.lines();
    assert.equal(lines.length, 3, 'two rows and the summary');
    assert.equal(lines.at(-1)._summary.returned, 2);
});

test('interrupted before one line was written into --out: the earlier file is left alone, and a page that arrives later does not make it', async () => {
    const d = dir();
    const file = path.join(d, 'out.ndjson');
    fs.writeFileSync(file, 'the earlier result\n');
    const t = make({ outFile: file });
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await t.output.interrupted(same, 'fxg products');
    await assert.rejects(async () => stream.page(1, rowsOf(1, 2)), interruption);
    assert.equal(fs.readFileSync(file, 'utf8'), 'the earlier result\n');
    assert.equal(t.output.rowsWritten, 0);
});

test('after the interrupt nothing more is written: a page that arrives is refused with INTERRUPTED (the read stops there), finish() and fail() add nothing, and there is one summary', async () => {
    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 2));
    await t.output.interrupted(same, 'fxg products');
    const before = t.text();
    await assert.rejects(async () => stream.page(2, rowsOf(3, 4)), interruption);
    assert.equal(t.output.rowsWritten, 2, 'the refused page is not counted: nothing of it was written');
    assert.equal(await t.output.write('a late line\n'), true, 'whatever else writes after the signal gets an answer and writes nothing');
    assert.equal(t.text(), before);
    t.output.finish({ result: { site: 'fxg', command: 'products', total: 4, returned: 4, complete: true, rows: rowsOf(1, 4) } }, same, t.note);
    t.output.fail(new DyError('PLATFORM_ERROR', 'late'), same, 'fxg products');
    assert.equal(t.text(), before);
    assert.deepEqual(t.notes, [], 'finish does not say "wrote" about a file it did not write');
    assert.equal(t.lines().filter((l) => '_summary' in l).length, 1);
    assert.equal(t.lines().at(-1)._summary.error.code, 'INTERRUPTED');
});

test('interrupted: a reader that has gone is not waited for, and a stdout that cannot be written is no error of the hook', async () => {
    const gone = make({ onWrite: (text, callback) => callback?.(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })) });
    await quietly(gone.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 1)));
    assert.equal(gone.output.closedBy, 'EPIPE');
    const before = gone.out.length;
    assert.equal(await settled(gone.output.interrupted(same, 'fxg products')), true);
    assert.equal(gone.out.length, before, 'no write was tried on a stdout whose reader is gone');
    const broken = make({ onWrite: () => { throw new Error('stdout is broken'); } });
    assert.equal(await settled(broken.output.interrupted(same, 'fxg products')), true);
    const idle = make();
    assert.equal(await settled(idle.output.interrupted(same, 'fxg products')), true, 'and nothing written, nothing to wait for');
});

// ---- what stderr says of the lines already written ----------------------------------------------------------------------------------

test('stoppedNote: after an error, how many rows were already returned and where, and whether the last line is a summary — nothing when no row was written', async () => {
    const refused = new DyError('PLATFORM_ERROR', 'refused');
    const none = make();
    none.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    none.output.fail(refused, same, 'fxg products');
    assert.equal(none.output.stoppedNote(refused), null, 'no row was written: there is nothing to add to what the error says');

    const t = make();
    const stream = t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await stream.page(1, rowsOf(1, 3));
    const mismatch = new DyError('SCHEMA_MISMATCH', 'page 2 opens with the same first row as page 1', { hint: 'Nothing was returned.' });
    t.output.fail(mismatch, same, 'fxg products');
    assert.equal(t.output.stoppedNote(mismatch), 'note: --format ndjson: 3 rows were already returned (written to stdout) before this error — rows of the listing, not all of it; the last line is a summary with complete: false and the error');

    const one = make();
    await one.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 1));
    one.output.fail(refused, same, 'fxg products');
    assert.match(one.output.stoppedNote(refused), /: 1 row was already returned \(written to stdout\)/);

    const d = dir();
    const file = path.join(d, 'out.ndjson');
    const f = make({ outFile: file });
    await f.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 2));
    f.output.fail(refused, same, 'fxg products');
    assert.equal(f.output.stoppedNote(refused), `note: --format ndjson: 2 rows were already returned (written to ${file}) before this error — rows of the listing, not all of it; the last line is a summary with complete: false and the error`);
});

test('stoppedNote: when the summary could not be written it says so instead of promising a last line; an error of the output itself (a reader gone, a file that cannot be written) needs no note — its own words count the rows', async () => {
    const refused = new DyError('PLATFORM_ERROR', 'refused');
    const t = make();
    await t.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null }).page(1, rowsOf(1, 2));
    t.output.closedBy = 'EPIPE'; // the reader went away (the pipe said so a moment ago); the next thing the run meets is a platform error
    t.output.fail(refused, same, 'fxg products');
    assert.match(t.output.stoppedNote(refused), /^note: --format ndjson: 2 rows were already returned \(written to stdout\) before this error — rows of the listing, not all of it; no summary line could be written after them$/);

    const callbacks = [];
    const c = make({ onWrite: (text, callback) => { callbacks.push(callback); } });
    const stream = c.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    const first = stream.page(1, rowsOf(1, 2));
    callbacks[0](null);
    await first;
    const second = rejection(() => stream.page(2, rowsOf(3, 4)));
    callbacks[1](Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    const closed = await second;
    c.output.fail(closed, same, 'fxg products');
    assert.equal(c.output.stoppedNote(closed), null, 'OUTPUT_CLOSED already says "the read stopped after 2 rows"');

    const d = dir();
    const f = make({ outFile: path.join(d, 'o.ndjson') });
    const fileStream = f.output.begin({ name: 'list', listing: null, firstPage: 1, limit: null, project: null });
    await fileStream.page(1, rowsOf(1, 2));
    f.output.failure = new DyError('OUT_WRITE_FAILED', 'could not write --out (ENOSPC)'); // a full disk: the writer keeps the failure
    const failed = await rejection(() => fileStream.page(2, rowsOf(3, 3)));
    assert.equal(failed.code, 'OUT_WRITE_FAILED');
    f.output.fail(failed, same, 'fxg products');
    assert.equal(f.output.stoppedNote(failed), null);
    f.output.summaryWritten = false;
    assert.match(f.output.stoppedNote(refused), /no summary line could be written after them$/, 'and any other error after that still gets the note');
});
