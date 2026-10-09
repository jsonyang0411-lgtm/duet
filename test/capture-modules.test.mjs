import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { insideGitTree, outProblem, probeOut, writePrivate, writeRecording } from '../src/out-file.mjs';
import { acquireTabLock, defaultLockDir, pidAlive } from '../src/tab-lock.mjs';

// The two small modules the capture command's file handling and per-tab lock stand on (round 3: R-04, L-08, L-17, L-18). No browser, no capture.
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const mode = (file) => fs.statSync(file).mode & 0o777;

test('records F10: pidAlive says yes for this process and for another user\'s (EPERM: it exists), no for one that is not there — a live holder is never taken over because of a permission error', () => {
    assert.equal(pidAlive(process.pid), true);
    assert.equal(pidAlive(process.ppid), true);
    assert.equal(pidAlive(1), true, 'init / launchd: not ours to signal (EPERM unless this runs as root), and certainly there');
    assert.equal(pidAlive(2 ** 22 + 12345), false, 'a process that does not exist');
});

test('records F10: a lock directory that does not exist is made private (0700, also the parents it had to make), and the lock in it is 0600', () => {
    const base = tmp('dy-lockdir-mode-');
    try {
        const dir = path.join(base, 'made', 'locks');
        const lock = acquireTabLock('TAB-7', { dir, pid: 111, alive: () => false });
        assert.equal(lock.warning, undefined);
        assert.equal(mode(dir), 0o700, 'the lock directory');
        assert.equal(mode(path.dirname(dir)), 0o700, 'and the directory made on the way');
        assert.equal(mode(lock.file), 0o600);
        lock.release();
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('L-08: acquireTabLock — creates a private lock, refuses a live holder (naming its pid), takes over a dead or its own, releases only its own, and never blocks on an unusable directory', () => {
    const dir = tmp('dy-lock-');
    try {
        const alive = new Set([111, 222]);
        const isAlive = (pid) => alive.has(pid);
        const a = acquireTabLock('TAB-1', { dir, pid: 111, alive: isAlive, now: () => 'T0' });
        assert.equal(mode(a.file), 0o600);
        assert.deepEqual(JSON.parse(fs.readFileSync(a.file, 'utf8')), { pid: 111, startedAt: 'T0' });
        assert.match(path.basename(a.file), /^dy-capture-tab-TAB1\.lock$/, 'named after the tab, punctuation removed');
        assert.throws(() => acquireTabLock('TAB-1', { dir, pid: 222, alive: isAlive }), (err) => err.exitCode === 2 && /another dy capture \(pid 111, started T0\) is attached to this tab/.test(err.message) && /Two captures on one tab/.test(err.hint));
        const other = acquireTabLock('OTHER-TAB', { dir, pid: 222, alive: isAlive });
        assert.notEqual(other.file, a.file, 'another tab is another lock');
        other.release();
        a.release();
        assert.equal(fs.existsSync(a.file), false, 'released');
        // a lock whose process is gone is taken over; so is one that is ours (a crashed earlier run of this process)
        fs.writeFileSync(a.file, JSON.stringify({ pid: 999, startedAt: 'old' }));
        const b = acquireTabLock('TAB-1', { dir, pid: 222, alive: isAlive });
        assert.equal(JSON.parse(fs.readFileSync(b.file, 'utf8')).pid, 222);
        const again = acquireTabLock('TAB-1', { dir, pid: 222, alive: isAlive });
        assert.equal(JSON.parse(fs.readFileSync(again.file, 'utf8')).pid, 222);
        // release removes only what is one's own
        fs.writeFileSync(b.file, JSON.stringify({ pid: 111, startedAt: 'someone else' }));
        b.release();
        assert.equal(fs.existsSync(b.file), true, 'a lock that another process now holds is left alone');
        // an unreadable lock is stale
        fs.writeFileSync(b.file, 'not json');
        acquireTabLock('TAB-1', { dir, pid: 222, alive: isAlive }).release();
        // no usable directory: the run goes on without a lock
        const none = acquireTabLock('TAB-1', { dir: path.join(dir, 'missing', 'dir'), pid: 1 });
        assert.equal(typeof none.release, 'function');
        none.release();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('probeOut says what the open itself refuses with (a read-only file system, a full disk — what the checks before it cannot see), and nothing was created (pins OUT-05R3)', () => {
    const dir = tmp('dy-probe-');
    const original = fs.openSync;
    try {
        const f = path.join(dir, 'x.json');
        fs.openSync = () => { throw Object.assign(new Error('EROFS: read-only file system, open'), { code: 'EROFS' }); };
        assert.deepEqual(probeOut(f), { problem: 'EROFS: read-only file system, open', created: false });
        fs.openSync = () => { throw Object.assign(new Error('EACCES: permission denied, open'), { code: 'EACCES' }); };
        assert.deepEqual(probeOut(f), { problem: 'is not writable', created: false });
    } finally { fs.openSync = original; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('out-file helpers: probeOut never truncates, says whether it created the file; writeRecording falls back; writePrivate makes the mode private', () => {
    const dir = tmp('dy-outfile-');
    try {
        const f = path.join(dir, 'a.json');
        assert.deepEqual(probeOut(f), { problem: null, created: true });
        assert.equal(mode(f), 0o600);
        fs.writeFileSync(f, 'keep me');
        assert.deepEqual(probeOut(f), { problem: null, created: false });
        assert.equal(fs.readFileSync(f, 'utf8'), 'keep me', 'the probe does not touch what is there');
        assert.match(probeOut(path.join(dir, 'no', 'x.json')).problem, /its directory does not exist/);
        assert.match(probeOut(path.join(f, 'below.json')).problem, /a part of its path is not a directory/);
        const link = path.join(dir, 'dangling');
        fs.symlinkSync(path.join(dir, 'nowhere'), link);
        assert.match(probeOut(link).problem, /is a link to a place that does not exist/);
        const p = path.join(dir, 'p.json');
        fs.writeFileSync(p, 'x', { mode: 0o644 });
        writePrivate(p, 'new');
        assert.equal(mode(p), 0o600);
        const fallbackDir = tmp('dy-fallback-');
        try {
            const bad = writeRecording(path.join(dir, 'gone', 'x.json'), 'text', { fallbackDir });
            assert.equal(bad.fallback, true);
            assert.equal(fs.readFileSync(bad.path, 'utf8'), 'text');
            assert.equal(mode(bad.path), 0o600);
            const worse = writeRecording(path.join(dir, 'gone', 'x.json'), 'text', { fallbackDir: path.join(dir, 'also-gone') });
            assert.equal(worse.path, null);
            assert.ok(worse.error && worse.fallbackError);
        } finally { fs.rmSync(fallbackDir, { recursive: true, force: true }); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test('safety F8 / records F12: a copy whose write failed after the file was created is removed — an empty private file named like a recording was left in the temporary directory', () => {
    const dir = tmp('dy-outfile-empty-');
    const fallbackDir = tmp('dy-fallback-empty-');
    try {
        // (the text cannot be written — a BigInt is no string — after the copy has been opened: the first write fails because its directory is not there)
        const worse = writeRecording(path.join(dir, 'gone', 'x.json'), 10n, { fallbackDir });
        assert.equal(worse.path, null);
        assert.ok(worse.error && worse.fallbackError);
        assert.deepEqual(fs.readdirSync(fallbackDir), [], 'nothing is left in the fallback directory');
        // a copy that was written is of course kept
        const good = writeRecording(path.join(dir, 'gone', 'x.json'), 'text', { fallbackDir });
        assert.equal(fs.readdirSync(fallbackDir).length, 1);
        assert.equal(good.fallback, true);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(fallbackDir, { recursive: true, force: true }); }
});

test('insideGitTree walks up from the file\'s directory to a .git directory or file, resolving links; a path that does not exist yet is judged by its nearest existing directory', () => {
    const repo = tmp('dy-git-');
    try {
        fs.mkdirSync(path.join(repo, '.git'));
        fs.mkdirSync(path.join(repo, 'a', 'b'), { recursive: true });
        assert.equal(insideGitTree(path.join(repo, 'a', 'b', 'x.json')), fs.realpathSync(repo));
        assert.equal(insideGitTree(path.join(repo, 'x.json')), fs.realpathSync(repo));
        const link = path.join(os.tmpdir(), `dy-git-link-${process.pid}`);
        fs.symlinkSync(path.join(repo, 'a'), link);
        try { assert.equal(insideGitTree(path.join(link, 'x.json')), fs.realpathSync(repo), 'a link into the repository is inside it'); } finally { fs.rmSync(link, { force: true }); }
        // (a directory that does not exist yet cannot be resolved: it is walked up as written)
        assert.equal(insideGitTree(path.join(repo, 'no', 'such', 'dir', 'x.json')), repo);
    } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('outProblem: a directory, a missing directory, a path below a plain file, a read-only file, a dangling link are each named; a new file in a writable directory is fine', () => {
    const dir = tmp('dy-problem-');
    try {
        assert.equal(outProblem(path.join(dir, 'new.json')), null);
        assert.equal(outProblem(dir), 'is a directory');
        assert.equal(outProblem(path.join(dir, 'no', 'x.json')), 'its directory does not exist');
        fs.writeFileSync(path.join(dir, 'f'), 'x');
        assert.equal(outProblem(path.join(dir, 'f', 'below.json')), 'a part of its path is not a directory');
        fs.chmodSync(path.join(dir, 'f'), 0o444);
        if (process.getuid?.() !== 0) assert.equal(outProblem(path.join(dir, 'f')), 'is not writable');
        fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, 'dangling'));
        assert.equal(outProblem(path.join(dir, 'dangling')), 'is a link to a place that does not exist');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the tab lock: the default directory is one of this user\'s (not the temp directory), a lock is complete when it appears, and one that cannot be made comes with a warning', () => {
    assert.equal(defaultLockDir(), path.join(os.homedir(), '.douyin-engineering', 'locks'));
    const dir = tmp('dy-lock2-');
    try {
        const a = acquireTabLock('TAB-9', { dir, pid: 111, alive: () => true, now: () => 'T0' });
        assert.equal(a.warning, undefined);
        assert.deepEqual(JSON.parse(fs.readFileSync(a.file, 'utf8')), { pid: 111, startedAt: 'T0' });
        assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'the file written aside is gone');
        assert.equal(mode(dir) & 0o077, 0, 'the directory is private');
        a.release();
        fs.writeFileSync(path.join(dir, 'plain'), 'x');
        const none = acquireTabLock('TAB-9', { dir: path.join(dir, 'plain', 'sub'), pid: 1 });
        assert.match(none.warning, /could not take the per-tab lock in .*plain.*sub \(ENOTDIR\): a second dy capture on this tab would not be refused/);
        none.release();
        // a lock whose replacement another run made at the same moment: the second reader finds a live holder that is not us
        const b = acquireTabLock('TAB-9', { dir, pid: 222, alive: () => true });
        fs.writeFileSync(b.file, JSON.stringify({ pid: 333, startedAt: 'other' }));
        assert.throws(() => acquireTabLock('TAB-9', { dir, pid: 444, alive: (p) => p === 333 }), (err) => err.exitCode === 2 && /another dy capture \(pid 333, started other\)/.test(err.message));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
