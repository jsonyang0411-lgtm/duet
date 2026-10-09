import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { insideGitTree } from '../src/out-file.mjs';
import { acquireTabLock } from '../src/tab-lock.mjs';
import { LOCK_DIR, TAB, URL_, fakePage, miniChrome, runCapture } from './capture-helpers.mjs';

// The run's own life: what it says first, what it does with its file, the time limits, the second capture on the same tab, and what a run that fails or is
// interrupted leaves behind (round 3: R-01, R-04, L-07, L-08, L-10, L-17, L-18).
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const WRITE = { postData: '{"sku":1}' };
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const mode = (file) => fs.statSync(file).mode & 0o777;

// ---- R-01: the first line

test('R-01: the first line of --block-writes says that nothing is intercepted yet and to change nothing until the go-ahead line; it never says "operate the page now" and never carries the ARMED token', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    const first = r.err.split('\n')[0];
    assert.match(first, /^recording 4s of XHR\/Fetch requests on the 抖店 tab; NOTHING is intercepted yet: change nothing in the page until a line says "make the change in the page now" \(in about 1s\)$/);
    assert.doesNotMatch(first, /operate the page now/);
    assert.doesNotMatch(first, /ARMED/, 'a script that waits for [ARMED] must not be started by the first line');
    assert.match(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /make the change in the page now$/);
    // plain capture and plain --block are intercepting from the start (--block) or not at all: they still say to operate the page
    const plain = await runCapture(['--seconds', '2'], [async () => {}]);
    assert.match(plain.err.split('\n')[0], /; operate the page now$/);
    const block = await runCapture(['--block', 'modifySku', '--seconds', '3'], [async () => {}]);
    assert.match(block.err.split('\n')[0], /; operate the page now$/);
    // --block-writes with --block: the texts are intercepted from the start, the rest is not
    const both = await runCapture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [async () => {}, async () => {}]);
    assert.match(both.err.split('\n')[0], /; only requests matching --block are intercepted now, NOTHING else is intercepted yet: change nothing in the page until a line says "make the change in the page now" \(in about 1s\)$/);
    // --url: the tab is the tool's own; the same warning
    const url = await runCapture([...ARGV, '--url', '/a/b'], [async () => {}, async () => {}]);
    assert.match(url.err.split('\n')[0], /^opened https:\/\/fxg\.jinritemai\.com\/a\/b in a background tab; recording 4s more; NOTHING is intercepted yet: change nothing in the page until a line says "make the change in the page now" \(in about 1s\)$/);
});

// ---- L-07: time limits

test('L-07: --seconds and --arm-after beyond one day are refused before the browser is touched (a huge timer wraps to 1 ms); one day itself is accepted', async () => {
    for (const argv of [['--seconds', '99999999999'], ['--seconds', '86401'], ['--block-writes', '--seconds', '86400', '--arm-after', '86400'], ['--block-writes', '--seconds', '99999999999', '--arm-after', '99999999998']]) {
        let touched = false;
        const err = [];
        const code = await main(['capture', '--site', 'fxg', '--out', path.join(os.tmpdir(), 'never-written.json'), ...argv], { stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => { touched = true; return fakePage().transport; } });
        assert.equal(code, 2, argv.join(' '));
        assert.equal(touched, false, argv.join(' '));
        assert.match(err.join(''), /is more than 86400 \(one day\)|must be less than --seconds/, argv.join(' '));
    }
    const ok = await runCapture(['--block-writes', '--seconds', '86400', '--arm-after', '86399'], [async () => {}, async () => {}]);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.sleeps, [86399000, 1000]);
    fs.rmSync(path.join(os.tmpdir(), 'never-written.json'), { force: true });
});

// ---- L-08: a second capture on the same tab

test('L-08: a second dy capture on the same tab is refused before anything is enabled — exit 2, the other run named — and the lock is gone when a run ends, also when it fails', async () => {
    const ARGS = { tab: { targetId: TAB, href: URL_('/a/b') } };
    const lockFile = path.join(LOCK_DIR, `dy-capture-tab-${TAB}.lock`);
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: '2026-01-01T00:00:00.000Z' })); // the test runner's parent: alive, and not this process
    try {
        const refused = await runCapture(ARGV, [async () => {}, async () => {}], ARGS);
        assert.equal(refused.code, 2);
        assert.match(refused.err, new RegExp(`another dy capture \\(pid ${process.ppid}, started 2026-01-01T00:00:00\\.000Z\\) is attached to this tab`));
        assert.equal(refused.page.calls('Network.enable').length, 0, 'nothing was enabled');
        assert.equal(refused.page.calls('Fetch.enable').length, 0);
        assert.equal(fs.existsSync(lockFile), true, 'the other run\'s lock is not ours to remove');
        assert.equal(refused.result, null, 'and no file was left behind');
    } finally { fs.rmSync(lockFile, { force: true }); }
    const normal = await runCapture(ARGV, [async () => {}, async () => {}], ARGS);
    assert.equal(normal.code, 0, normal.err);
    assert.equal(fs.existsSync(lockFile), false, 'released at the end');
    const failing = await runCapture(ARGV, [async () => {}, async () => {}], { ...ARGS, page: fakePage({ reject: { 'Fetch.enable': 'not allowed' } }) });
    assert.notEqual(failing.code, 0);
    assert.equal(fs.existsSync(lockFile), false, 'released when the run failed too');
    // a plain capture intercepts nothing: it takes no lock (and is not refused by one)
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: 'x' }));
    try {
        const plain = await runCapture(['--seconds', '2'], [async () => {}], ARGS);
        assert.equal(plain.code, 0, plain.err);
    } finally { fs.rmSync(lockFile, { force: true }); }
});

test('safety F4 / records F3: a --url run takes the lock of the tab it opened too — a plain capture that picks that tab (it is an ordinary tab of the site) is refused instead of arming a second interception on it — and releases it at the end', async () => {
    const ARGS = { tab: { targetId: TAB, href: URL_('/a/b') } };
    const lockFile = path.join(LOCK_DIR, `dy-capture-tab-${TAB}.lock`);
    let during = null;
    let second = null;
    const own = await runCapture([...ARGV, '--url', '/a/b'], [async () => {}, async () => {
        during = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, 'utf8')) : null;
        // a second intercepting capture — another process: the test runner's parent stands for it — that picks the same tab while the --url run is on (what a plain capture does first)
        try { acquireTabLock(TAB, { dir: LOCK_DIR, pid: process.ppid }); } catch (err) { second = err; }
    }], ARGS);
    assert.equal(own.code, 0, own.err);
    assert.equal(during?.pid, process.pid, 'the lock was held while the --url run was armed');
    assert.equal(second?.exitCode, 2, String(second));
    assert.match(String(second?.message), new RegExp(`another dy capture \\(pid ${process.pid}, started .*\\) is attached to this tab`));
    assert.equal(fs.existsSync(lockFile), false, 'released at the end');
    // a --url run that fails (its tab cannot be opened) does not leave the lock either; and --keep-tab does not keep it
    const kept = await runCapture([...ARGV, '--url', '/a/b', '--keep-tab'], [async () => {}, async () => {}], ARGS);
    assert.equal(kept.code, 0, kept.err);
    assert.equal(fs.existsSync(lockFile), false, '--keep-tab leaves the tab, not the lock');
    // another live run already holds the lock of the tab the --url run got (only possible for a stand-in: a fresh tab has a fresh id): it is refused before anything is enabled
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: 'x' }));
    try {
        const refused = await runCapture([...ARGV, '--url', '/a/b'], [async () => {}, async () => {}], ARGS);
        assert.equal(refused.code, 2, refused.err);
        assert.equal(refused.page.calls('Fetch.enable').length, 0);
        assert.equal(fs.existsSync(lockFile), true, 'the other run\'s lock is not ours to remove');
    } finally { fs.rmSync(lockFile, { force: true }); }
});

// ---- R-04 / L-17 / L-18: the file

test('R-04: the --out file is created 0600, an existing file is made 0600, and the closing line says where it is', async () => {
    const dir = tmp('dy-mode-');
    try {
        const fresh = path.join(dir, 'new.json');
        const r = await runCapture([...ARGV, '--out', fresh], [async () => {}, async (page) => { page.pageSends('w', 'POST', URL_('/a/save'), { extra: WRITE }); await page.wait(20); }]);
        assert.equal(r.code, 0, r.err);
        assert.equal(mode(fresh), 0o600);
        assert.equal(JSON.parse(fs.readFileSync(fresh, 'utf8')).blockedRaw.length, 1);
        // the file is written BEFORE the closing line says the requests are in it
        assert.ok(r.err.indexOf(`wrote ${fresh}`) >= 0 && r.err.indexOf(`wrote ${fresh}`) < r.err.indexOf(`are in ${fresh}`), r.err);
        // and only once, by capture: main() does not write a file a command says it wrote itself (the write base's emit() would say "wrote" again, and could turn a copy into a loss)
        assert.equal((r.err.match(new RegExp(`^wrote ${fresh.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gm')) ?? []).length, 1, r.err);
        const old = path.join(dir, 'old.json');
        fs.writeFileSync(old, '{"previous":true}', { mode: 0o644 });
        fs.chmodSync(old, 0o644);
        const r2 = await runCapture([...ARGV, '--out', old], [async () => {}, async () => {}]);
        assert.equal(r2.code, 0, r2.err);
        assert.equal(mode(old), 0o600, 'an existing file that held something else is private now');
        assert.equal(JSON.parse(fs.readFileSync(old, 'utf8')).previous, undefined, 'and holds this run');
        // plain --block and --with-values are written by the run itself as well
        const withValues = path.join(dir, 'values.json');
        await runCapture(['--seconds', '2', '--with-values', '--out', withValues], [async (page) => { page.pageSends('r', 'GET', URL_('/a/read'), { noPause: true }); await page.wait(20); }]);
        assert.equal(mode(withValues), 0o600);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('R-04: a warning is printed when --out lies inside a git working tree (also a worktree: .git may be a file), and none outside; the run goes on', async () => {
    const repo = tmp('dy-repo-');
    const outside = tmp('dy-outside-');
    try {
        fs.mkdirSync(path.join(repo, '.git'));
        fs.mkdirSync(path.join(repo, 'evidence'));
        const inRepo = await runCapture([...ARGV, '--out', path.join(repo, 'evidence', 'x.json')], [async () => {}, async () => {}]);
        assert.equal(inRepo.code, 0, inRepo.err);
        assert.match(inRepo.err, /\[WARN\] --out lies inside the git working tree .*dy-repo-.*: the file holds the requests as Chrome hands them over \(tokens, ids, business values\) — move it out, or keep it out of any repository/);
        assert.ok(inRepo.err.indexOf('[WARN]') < inRepo.err.indexOf('recording 4s'), 'said before the browser is touched');
        assert.equal(insideGitTree(path.join(repo, 'evidence', 'x.json')), fs.realpathSync(repo));
        fs.rmSync(path.join(repo, '.git'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.git'), 'gitdir: /somewhere/else'); // a linked worktree has a .git FILE
        assert.equal(insideGitTree(path.join(repo, 'evidence', 'y.json')), fs.realpathSync(repo));
        const fine = await runCapture([...ARGV, '--out', path.join(outside, 'x.json')], [async () => {}, async () => {}]);
        assert.doesNotMatch(fine.err, /\[WARN\]/);
        assert.equal(insideGitTree(path.join(outside, 'x.json')), null);
        // a run that keeps no values (names only) writes nothing sensitive: no warning
        const names = await runCapture(['--seconds', '2', '--out', path.join(repo, 'evidence', 'names.json')], [async () => {}]);
        assert.doesNotMatch(names.err, /\[WARN\]/);
    } finally { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test('L-17: the file says "running" from the start, so a run that is killed leaves a marker and not the previous run\'s result; the final write replaces it', async () => {
    const dir = tmp('dy-placeholder-');
    try {
        const out = path.join(dir, 'x.json');
        fs.writeFileSync(out, JSON.stringify({ previousRun: true }));
        let during = null;
        let duringMode = null;
        const r = await runCapture([...ARGV, '--out', out], [async () => { during = JSON.parse(fs.readFileSync(out, 'utf8')); duringMode = mode(out); }, async () => {}]);
        assert.equal(duringMode, 0o600, 'the placeholder is private from the start: an existing file that was 0644 does not stay so while the run is on (pins LC-07)');
        assert.equal(during.status, 'running');
        assert.equal(during.pid, process.pid);
        assert.match(during.note, /this run has not finished; if the file still says so, it was killed/);
        assert.equal(during.previousRun, undefined);
        assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).status, undefined, 'replaced by the result');
        assert.equal(r.code, 0, r.err);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('L-17: when the path stops working during the window the result goes to a copy in the temp directory, it is said — nothing is printed to stdout — and the run exits 1 (77 stays 77)', async () => {
    // (the write base's rule for --out: a command whose --out was not written does not exit 0; the copy is there, so nothing is lost)
    for (const { logout, expected } of [{ logout: false, expected: 1 }, { logout: true, expected: 77 }]) {
        const dir = tmp('dy-vanish-');
        const stdout = [];
        const page = miniChrome();
        const out = path.join(dir, 'gone', 'x.json');
        fs.mkdirSync(path.dirname(out));
        const err = [];
        const code = await main(['capture', '--site', 'fxg', '--out', out, ...ARGV], {
            stdout: { write: (s) => stdout.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCK_DIR,
            sleep: (() => { let n = 0; return async () => { n += 1; if (n === 2) { if (logout) page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true }); await page.wait(20); fs.rmSync(path.dirname(out), { recursive: true, force: true }); } }; })(),
        });
        try {
            const said = err.join('');
            const m = /\[SAVE_FAILED\] could not write .*x\.json \(.*ENOENT.*\); a copy was written to (\S+dy-capture-recovered-\d+-\d+\.json)/.exec(said);
            assert.ok(m, said);
            assert.equal(mode(m[1]), 0o600);
            assert.equal(JSON.parse(fs.readFileSync(m[1], 'utf8')).blockWrites.armed, true, 'the copy holds the result');
            assert.ok(said.includes(`the requests, as Chrome handed them over, are in ${m[1]} — keep it out of any repository`), 'the closing line names the copy, not the path that did not work');
            assert.equal(stdout.join(''), '', 'the recording is never printed');
            assert.equal(code, expected, logout ? 'the page logged out: 77 stands, the copy does not turn it into 1' : 'the recording is safe in the copy but not where it was asked to be: 1');
            fs.rmSync(m[1], { force: true });
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
});

test('L-17: when neither the path nor the temp directory can be written the run says [SAVE_FAILED] "what was recorded is lost", exits 1, and still prints nothing to stdout', async () => {
    const page = miniChrome();
    const stdout = [];
    const err = [];
    const dir = tmp('dy-nowhere-');
    const out = path.join(dir, 'x.json');
    const orig = fs.writeFileSync;
    let broken = false;
    const code = await main(['capture', '--site', 'fxg', '--out', out, ...ARGV], {
        stdout: { write: (s) => stdout.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCK_DIR,
        sleep: (() => { let n = 0; return async () => { n += 1; if (n === 2) { broken = true; fs.writeFileSync = () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); }; } }; })(),
    }).finally(() => { fs.writeFileSync = orig; });
    try {
        assert.equal(broken, true);
        assert.match(err.join(''), /\[SAVE_FAILED\] could not write .*x\.json \(disk full\), nor a copy in the temp directory \(disk full\); what was recorded is lost/);
        assert.match(err.join(''), /the requests could NOT be saved \(see \[SAVE_FAILED\]\)/);
        assert.doesNotMatch(err.join(''), /are in /, 'no line says that the requests are somewhere');
        assert.equal(code, 1);
        assert.equal(stdout.join(''), '');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- L-10 / L-18: a run that fails keeps what it recorded; one that fails before it began leaves the file alone

test('L-10: a run that fails after it began to intercept saves what it recorded, with the reason, and still fails; the file is not the previous run\'s', async () => {
    const dir = tmp('dy-failed-');
    try {
        const out = path.join(dir, 'x.json');
        fs.writeFileSync(out, JSON.stringify({ previousRun: true }));
        const r = await runCapture([...ARGV, '--out', out], [async () => {}, async () => {}], { page: fakePage({ reject: { 'Fetch.enable': 'Fetch.enable: not allowed here' } }) });
        assert.notEqual(r.code, 0);
        const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
        assert.match(saved.failed, /not allowed here/);
        assert.equal(saved.previousRun, undefined);
        assert.equal(saved.blockWrites.armed, false, 'the browser never said yes to the write patterns: the file does not say armed');
        assert.equal(saved.blockWrites.complete, false, 'and a run that failed is not complete');
        assert.ok(saved.blockWrites.notCovered.some((n) => /^the run failed \(.*not allowed here.*\)/.test(n)), JSON.stringify(saved.blockWrites.notCovered));
        assert.match(r.err, /wrote .* \(the run failed: .*not allowed here\)/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('L-18: a run that fails before it began (no tab) leaves an existing --out file exactly as it was, and does not leave a new empty file behind', async () => {
    const dir = tmp('dy-early-');
    try {
        const existing = path.join(dir, 'existing.json');
        fs.writeFileSync(existing, '{"previous":true}');
        const fresh = path.join(dir, 'fresh.json');
        for (const out of [existing, fresh]) {
            const err = [];
            const code = await main(['capture', '--site', 'fxg', '--out', out, ...ARGV], {
                stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, quietMs: 0, lockDir: LOCK_DIR, sleep: async () => {},
                makeTransport: () => ({ conn: null, async connect() { throw Object.assign(new Error('[NO_TAB] no tab of the site is open'), { exitCode: 1 }); }, close() {}, async closeCreatedTab() {} }),
            });
            assert.notEqual(code, 0, err.join(''));
        }
        assert.equal(fs.readFileSync(existing, 'utf8'), '{"previous":true}');
        assert.equal(fs.existsSync(fresh), false, 'no empty file was left');
        // a transport that cannot even be made
        const code = await main(['capture', '--site', 'fxg', '--out', fresh, ...ARGV], { stdout: { write() {} }, stderr: { write() {} }, env: {}, makeTransport: () => { throw new Error('cannot make'); } });
        assert.notEqual(code, 0);
        assert.equal(fs.existsSync(fresh), false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('L-10: a run that fails while armed answers what is paused BEFORE it lets go of the connection (Chrome releases it otherwise), and the file has the answers', async () => {
    const page = miniChrome();
    const file = { path: null };
    await assert.rejects(runCapture(ARGV, [async () => {}, async (p) => {
        p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE });
        await p.wait(20);
        throw new Error('boom in the middle of the window');
    }], { page, onFile: (f) => { file.path = f; } }), /boom in the middle of the window/);
    assert.deepEqual(page.chrome.released, [], 'nothing was let go by the closing of the connection');
    assert.deepEqual(page.chrome.leftBrowser, []);
    const m = page.sent.map((s) => s.method);
    assert.ok(m.indexOf('Fetch.failRequest') < m.lastIndexOf('Fetch.disable'), 'answered, then ended');
    const saved = JSON.parse(fs.readFileSync(file.path, 'utf8'));
    assert.match(saved.failed, /boom in the middle of the window/);
    assert.equal(saved.blockedRaw[0].answered, true);
});

test('C-11: a result that was never armed (interrupted or failed early) is not complete, and an interrupted armed result says what was not looked for', async () => {
    const early = { path: null };
    let before = null;
    await runCapture(ARGV, [async (page, ms, { interrupt }) => { await interrupt(); before = JSON.parse(fs.readFileSync(early.path, 'utf8')); }, async () => {}], { onFile: (f) => { early.path = f; } });
    assert.equal(before.interrupted, true);
    assert.equal(before.blockWrites.armed, false);
    assert.equal(before.blockWrites.complete, false);
    assert.deepEqual(before.blockWrites.notCovered, ['the window was never armed: nothing but the --block texts was intercepted']);
    const late = { path: null };
    let after = null;
    await runCapture(ARGV, [async () => {}, async (page, ms, { interrupt }) => { await interrupt(); after = JSON.parse(fs.readFileSync(late.path, 'utf8')); }], { onFile: (f) => { late.path = f; } });
    assert.equal(after.blockWrites.armed, true);
    assert.equal(after.blockWrites.complete, false);
    assert.deepEqual(after.blockWrites.notCovered, ['the run was interrupted: what appeared after arming was not looked for at the end']);
});

// ---- the interrupt hook must not replace a file in a state where it has nothing to say

test('A3: Ctrl-C while the tab is still being connected (nothing is recorded) leaves an existing --out file exactly as it was', async () => {
    const dir = tmp('dy-hook-early-');
    try {
        const out = path.join(dir, 'x.json');
        fs.writeFileSync(out, '{"previous":true}');
        let hook = null;
        const page = miniChrome();
        page.transport.connect = async () => { await hook(); throw Object.assign(new Error('[NO_TAB] no tab of the site is open'), { exitCode: 1 }); };
        const err = [];
        const code = await main(['capture', '--site', 'fxg', '--out', out, ...ARGV], {
            stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCK_DIR, sleep: async () => {},
            onInterrupt: (fn) => { hook = fn; return () => { hook = null; }; },
        });
        assert.notEqual(code, 0);
        assert.equal(fs.readFileSync(out, 'utf8'), '{"previous":true}', 'not replaced by an empty interrupted result');
        assert.doesNotMatch(err.join(''), /wrote .*interrupted/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('records F5: Ctrl-C while the tab is still being connected removes the empty --out file this run created (it would look like a recording to a driver that polls it), and says that nothing is recorded — not that it is saving', async () => {
    const dir = tmp('dy-hook-early-new-');
    try {
        const fresh = path.join(dir, 'fresh.json');
        const existing = path.join(dir, 'existing.json');
        fs.writeFileSync(existing, '{"previous":true}');
        for (const out of [fresh, existing]) {
            let hook = null;
            let existedAfterHook = null;
            const page = miniChrome();
            page.transport.connect = async () => { await hook(); existedAfterHook = fs.existsSync(out); throw Object.assign(new Error('[NO_TAB] no tab of the site is open'), { exitCode: 1 }); };
            const err = [];
            await main(['capture', '--site', 'fxg', '--out', out, ...ARGV], {
                stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCK_DIR, sleep: async () => {},
                onInterrupt: (fn) => { hook = fn; return () => { hook = null; }; },
            });
            assert.equal(existedAfterHook, out === existing, `${path.basename(out)}: the hook removes the file it created, and only that one`);
            assert.match(err.join(''), /\[INTERRUPTED\] nothing is recorded yet/);
            assert.doesNotMatch(err.join(''), /saving what was recorded/);
        }
        assert.equal(fs.readFileSync(existing, 'utf8'), '{"previous":true}');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('A3: Ctrl-C after the run has finished (--url is still closing its tab) does not replace the final file by an "interrupted" one', async () => {
    const dir = tmp('dy-hook-late-');
    try {
        const out = path.join(dir, 'x.json');
        let hook = null;
        let hookDone = null;
        const notes = [];
        const page = miniChrome();
        // (the interrupt arrives while the tab is being closed, which takes a moment; the hook waits for that close — the process must not exit in the middle of it — so the stand-in, like
        // the transport, makes one attempt however many ask, and does not wait for the hook itself)
        let closing = null;
        page.transport.closeCreatedTab = () => (closing ??= (async () => {
            queueMicrotask(() => { hookDone = hook?.(); });
            await new Promise((resolve) => setTimeout(resolve, 30));
            page.conn.close();
            return true;
        })());
        const code = await main(['capture', '--site', 'fxg', '--url', '/a/b', '--out', out, ...ARGV], {
            stdout: { write() {} }, stderr: { write: (s) => notes.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCK_DIR, sleep: async () => {},
            onInterrupt: (fn) => { hook = fn; return () => { hook = null; }; },
        });
        await hookDone;
        assert.equal(code, 0);
        const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
        assert.equal(saved.interrupted, undefined, 'the finished result is what the file holds');
        assert.equal(saved.blockWrites.armed, true);
        assert.match(notes.join(''), /\[INTERRUPTED\] the run had finished and its file is written: nothing to save, nothing left to answer/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('B9: Ctrl-C when the end of the interception could not be confirmed in time says so — it does not claim that the interception is off', async () => {
    const notes = [];
    await runCapture(ARGV, [async () => {}, async (page, ms, { interrupt }) => {
        page.chrome.silent.add('fetch-w1');
        page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE });
        await page.wait(20);
        await interrupt();
    }], { drainMs: 6000, onNote: (line) => notes.push(line) });
    const all = notes.join('');
    assert.match(all, /\[INTERRUPTED\] the interception could not be confirmed off in time: it ends when this process exits \(the connection closes\) — treat this tab as unprotected/);
    assert.doesNotMatch(all, /\[INTERRUPTED\] the interception is off/);
});

test('the per-tab lock that cannot be made says so, and the run goes on (a second capture on the tab would not be refused)', async () => {
    const dir = tmp('dy-lockdir-');
    try {
        fs.writeFileSync(path.join(dir, 'plain-file'), 'x'); // a directory below a plain file cannot be made
        const r = await runCapture(ARGV, [async () => {}, async () => {}], { tab: { targetId: TAB, href: URL_('/a/b') }, lockDir: path.join(dir, 'plain-file', 'locks') });
        assert.equal(r.code, 0, r.err);
        assert.match(r.err, /\[WARN\] could not take the per-tab lock in .*plain-file.*locks \(ENOTDIR\): a second dy capture on this tab would not be refused/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
