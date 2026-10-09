import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// What happens to the lines of a --format ndjson run when the PROCESS is stopped (Ctrl-C, a plain kill) or when the reader of stdout goes away — through the real entry point
// (bin/dy.mjs: its signal handler and its stream error handler) and a made-up list command with a made-up platform (test/list-output-signal-preload.mjs). Real signals, real pipes and
// files; nothing is sent to any platform or to Chrome (the child gets a closed CDP port, a missing session file and a scratch HOME).

const root = path.resolve(import.meta.dirname, '..');
const bin = path.resolve(root, 'bin/dy.mjs');
const preload = path.resolve(import.meta.dirname, 'list-output-signal-preload.mjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-signal-home-'));
const baseEnv = { ...process.env, HOME: home, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'missing-session.json'), DY_TRANSPORT: '' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mode = (file) => fs.statSync(file).mode & 0o777;

/** The children that are running: whatever a failed assertion left behind is killed when the file is done (a child blocked on a pipe nobody reads would stay for ever). */
const alive = new Set();
after(() => { for (const child of alive) { try { child.kill('SIGKILL'); } catch { /* gone already */ } } });

/** Starts `dy fxg slow-list …` with the made-up platform. `stdout`: 'pipe' (the parent reads it when it likes) or the file descriptor it goes to. */
function start(args, { env = {}, stdout = 'pipe', command = 'slow-list' } = {}) {
    const child = spawn(process.execPath, ['--import', './test/hermetic.mjs', '--import', preload, bin, 'fxg', command, ...args], {
        cwd: root, env: { ...baseEnv, ...env }, stdio: ['ignore', stdout, 'pipe'],
    });
    const run = { child, err: '', watchers: new Set() };
    alive.add(child);
    child.on('close', () => alive.delete(child));
    child.stderr.on('data', (d) => { run.err += d; for (const check of [...run.watchers]) check(); });
    run.closed = new Promise((resolve) => child.on('close', (status, signal) => { for (const check of [...run.watchers]) check(); resolve({ status, signal }); }));
    /** Resolves when stderr has matched `pattern`; rejects when the process is gone first or after `ms`. */
    run.waitFor = (pattern, ms = 60000) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => { run.watchers.delete(check); reject(new Error(`no ${pattern} on stderr in ${ms} ms: ${run.err.slice(-300)}`)); }, ms);
        function check() {
            if (pattern.test(run.err)) { clearTimeout(timer); run.watchers.delete(check); resolve(); }
            else if (child.exitCode !== null) { clearTimeout(timer); run.watchers.delete(check); reject(new Error(`the process ended before ${pattern} was said: ${run.err.slice(-300)}`)); }
        }
        run.watchers.add(check);
        check();
    });
    return run;
}

/** The lines of ndjson text, each one parsed; `torn` lists the ones that are not JSON, `endsWithNewline` says whether the last line is whole. */
function linesOf(text) {
    const pieces = text.split('\n');
    const endsWithNewline = pieces.at(-1) === '';
    if (endsWithNewline) pieces.pop();
    const torn = [];
    const lines = [];
    pieces.forEach((piece, i) => { try { lines.push(JSON.parse(piece)); } catch { torn.push(i + 1); } });
    const rows = lines.filter((l) => !('_summary' in l));
    const summaries = lines.filter((l) => '_summary' in l);
    return { lines, rows, summaries, torn, endsWithNewline, last: lines.at(-1) };
}

const interrupted = (last) => last?._summary?.error?.code === 'INTERRUPTED' && last._summary.error.exitCode === 130;

test('a signal while the pages are still coming in, stdout a file: exit 130, every line whole, and the last line is the summary that says INTERRUPTED and how many rows came before it', { timeout: 120000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-signal-'));
    const file = path.join(dir, 'lines.ndjson');
    const fd = fs.openSync(file, 'w');
    const run = start(['--format', 'ndjson', '--max-pages', '8'], { stdout: fd, env: { DY_TEST_DELAY: '200' } });
    fs.closeSync(fd);
    await run.waitFor(/\[platform\] request page 3\n/);
    run.child.kill('SIGINT');
    const { status } = await run.closed;
    assert.equal(status, 130, run.err);
    assert.match(run.err, /\[INTERRUPTED\]/);
    const seen = linesOf(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(seen.torn, [], 'no line is torn');
    assert.equal(seen.endsWithNewline, true);
    assert.ok(seen.rows.length >= 40 && seen.rows.length % 20 === 0, `${seen.rows.length} rows: whole pages`);
    assert.equal(seen.summaries.length, 1);
    assert.ok(interrupted(seen.last), JSON.stringify(seen.last).slice(0, 300));
    assert.equal(seen.last._summary.complete, false);
    assert.equal(seen.last._summary.returned, seen.rows.length);
    assert.deepEqual(seen.rows.map((r) => r.n), Array.from({ length: seen.rows.length }, (_, i) => i + 1), 'the rows are in order and none is missing');
});

test('a signal during a run that writes --out: the file ends with the INTERRUPTED summary (0600), stdout stays empty, the exit code is 130', { timeout: 120000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-signal-'));
    const file = path.join(dir, 'lines.ndjson');
    const run = start(['--format', 'ndjson', '--max-pages', '8', '--out', file], { env: { DY_TEST_DELAY: '200' } });
    const chunks = [];
    run.child.stdout.on('data', (c) => chunks.push(c));
    await run.waitFor(/\[platform\] request page 3\n/);
    run.child.kill('SIGINT');
    const { status } = await run.closed;
    assert.equal(status, 130, run.err);
    assert.equal(Buffer.concat(chunks).length, 0);
    assert.equal(mode(file), 0o600);
    const seen = linesOf(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(seen.torn, []);
    assert.ok(seen.rows.length >= 40);
    assert.equal(seen.summaries.length, 1);
    assert.ok(interrupted(seen.last));
    assert.equal(seen.last._summary.returned, seen.rows.length);
});

test('a signal while the reader of the pipe has not read what was written: the process waits until the lines have left, so the last line is the whole summary and no line is cut', { timeout: 120000 }, async () => {
    // pages of 100 rows of about 5 KB: the first page alone is far more than a pipe holds, so the process is blocked on it when the signal comes
    const run = start(['--format', 'ndjson', '--max-pages', '8'], { env: { DY_TEST_SIZE: '100', DY_TEST_PAD: '5000', DY_TEST_DELAY: '20', DY_TEST_MARKS: '1' } });
    await run.waitFor(/\[stdout\] write of \d+ chars\n/);
    await sleep(300);
    run.child.kill('SIGINT');
    await sleep(500); // the reader still has not read: a process that exits now cuts the lines at the size of the pipe
    const chunks = [];
    run.child.stdout.on('data', (c) => chunks.push(c));
    const { status } = await run.closed;
    assert.equal(status, 130, run.err);
    const text = Buffer.concat(chunks).toString('utf8');
    assert.ok(text.length > 400000, `${text.length} chars arrived: the lines of the first page, whole`);
    const seen = linesOf(text);
    assert.deepEqual(seen.torn, [], 'no line is torn');
    assert.equal(seen.endsWithNewline, true);
    assert.equal(seen.summaries.length, 1);
    assert.ok(interrupted(seen.last), JSON.stringify(seen.last).slice(0, 200));
    assert.equal(seen.last._summary.returned, seen.rows.length);
    assert.equal(seen.rows.length % 100, 0);
});

test('a reader that left before the first line: the first write that fails ends the read — one page was asked for, not two — with OUTPUT_CLOSED and exit 1', { timeout: 120000 }, async () => {
    const run = start(['--format', 'ndjson', '--max-pages', '8'], { env: { DY_TEST_DELAY: '300' } });
    run.child.stdout.destroy(); // the parent closes its end of the pipe at once, long before the child has a page to write
    const { status } = await run.closed;
    assert.equal(status, 1, run.err);
    assert.match(run.err, /\[OUTPUT_CLOSED\] stdout was closed by its reader \(EPIPE\); the read stopped after 0 rows/);
    assert.equal((run.err.match(/\[platform\] request page/g) ?? []).length, 1, 'the page whose lines were refused was the last one asked for');
});

test('control: the same run read to the end — exit 0, every row, one summary last, nothing torn', { timeout: 120000 }, async () => {
    const run = start(['--format', 'ndjson', '--max-pages', '8'], { env: { DY_TEST_DELAY: '20' } });
    const chunks = [];
    run.child.stdout.on('data', (c) => chunks.push(c));
    const { status } = await run.closed;
    assert.equal(status, 0, run.err);
    const seen = linesOf(Buffer.concat(chunks).toString('utf8'));
    assert.deepEqual(seen.torn, []);
    assert.equal(seen.rows.length, 160);
    assert.equal(seen.summaries.length, 1);
    assert.deepEqual([seen.last._summary.complete, seen.last._summary.returned], [true, 160]);
});

test('a signal after a command that does not stream has finished, while the reader has not read its lines: the interrupt hook is still there until they have left — nothing is cut, the summary is the run\'s own', { timeout: 120000 }, async () => {
    // one request, 100 rows of about 5 KB in its result: the lines are written in one piece when the command is done, and the pipe holds a small part of them
    const run = start(['--format', 'ndjson'], { command: 'slow-table', env: { DY_TEST_PAGES: '1', DY_TEST_SIZE: '100', DY_TEST_PAD: '5000', DY_TEST_DELAY: '20', DY_TEST_MARKS: '1' } });
    await run.waitFor(/\[stdout\] write of \d+ chars\n/);
    await sleep(300); // the command is over, `main` is waiting for the lines to leave
    run.child.kill('SIGINT');
    await sleep(500);
    const chunks = [];
    run.child.stdout.on('data', (c) => chunks.push(c));
    const { status } = await run.closed;
    assert.equal(status, 130, run.err);
    const seen = linesOf(Buffer.concat(chunks).toString('utf8'));
    assert.deepEqual(seen.torn, [], 'no line is torn');
    assert.equal(seen.endsWithNewline, true);
    assert.equal(seen.rows.length, 100);
    assert.equal(seen.summaries.length, 1);
    assert.deepEqual([seen.last._summary.complete, seen.last._summary.returned], [true, 100], 'the run was over: its own summary is the last line, not an INTERRUPTED one');
});
