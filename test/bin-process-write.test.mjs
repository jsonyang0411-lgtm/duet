import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { steady } from './capture-helpers.mjs';

// SV-04 / G4-16 at the PROCESS level: the real bin/dy.mjs, its real signal handlers, the real dispatcher and write base, and one made-up write command
// (test/bin-process-write-preload.mjs) whose stand-in transport holds the request where the test asks. A signal is sent to the real process while the write
// is in flight, and at moments when it is not. Nothing here touches a platform, a browser or the home directory: the transport answers from memory, or never; the
// children get the hermetic guard like every child process of the suite (T-10 below) and a working directory of their own that must stay empty.
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const PRELOAD = path.resolve(import.meta.dirname, 'bin-process-write-preload.mjs');

const GENERIC = '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n';
const snapshot = (endpoint, ids) => `[INTERRUPTED] a write request of this run was in flight (endpoint: ${endpoint}) and may or may not have been applied by the platform; `
    + `it covers ${ids.length} target(s): ${ids.join(', ')}. This tool made no retry. Do NOT send it again before the target(s) are read back (the command's own read, or the list of the object), `
    + 'and read them back again after a few seconds, and again later if they still look unchanged: the platform\'s lists can lag (by more than ten seconds for some), so an unchanged read right after the interrupt does not show that nothing was applied.\n';
const SECRETS = /SECRET-HEADER-COOKIE|SECRET-BODY-TOKEN/;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** `promise`, or 'timed out' after `ms` — with the timer taken away when the promise wins (a timer left pending would keep this test process alive for its whole length). */
async function within(promise, ms) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve('timed out'), ms); })]);
    } finally {
        clearTimeout(timer);
    }
}

/** The environment of a child: the suite's own, minus every DY_ variable (an expectation or a log file of the operator's must not reach it), plus a closed CDP port. */
const childEnv = (extra = {}) => ({
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DY_'))),
    DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/s.json', DY_TRANSPORT: '', ...extra,
});

/** Starts the real entry point with the probe command; `held` resolves with where the probe holds when it says so. */
function startProbe(args, { env = {} } = {}) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-write-signal-'));
    const child = spawn(process.execPath, ['--import', HERMETIC, '--import', PRELOAD, BIN, 'fxg', 'write-probe', ...args], { cwd, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let heldAt;
    const held = new Promise((resolve) => { heldAt = resolve; });
    child.stdout.on('data', (d) => { out += d; const m = /PROBE-HELD (\w+)/.exec(out); if (m) heldAt(m[1]); });
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
    return { child, cwd, held, exited, out: () => out, err: () => err };
}

/** Runs the probe, sends `signal` when it says it holds at `where`, waits for the exit; always puts the child down. */
async function interrupted(args, { signal = 'SIGINT', where, env } = {}) {
    const p = startProbe(args, { env });
    try {
        assert.equal(await within(Promise.race([p.held, p.exited.then(() => 'exited before holding')]), 15000), where, `the probe holds at ${where}: ${p.err()}`);
        p.child.kill(signal);
        const ended = await within(p.exited, 15000);
        assert.notEqual(ended, 'timed out', `${signal}: the process exited`);
        return { ...ended, out: p.out(), err: p.err(), cwd: p.cwd };
    } finally {
        p.child.kill('SIGKILL');
    }
}

// ---- J1: a signal while the write is in flight ------------------------------------------------------------------------------------------

test('J1: SIGINT, SIGTERM, SIGHUP and SIGQUIT while a write request is in flight — the generic line, then ONE snapshot line naming the endpoint and the targets, exit 130, nothing on stdout, no file, no secret', { timeout: 120_000 }, async () => {
    for (const signal of SIGNALS) {
        const r = await interrupted(['--execute', '--hold', 'send', '--ids', '101,102,103', '--endpoint', 'probe/update'], { signal, where: 'send' });
        assert.equal(r.code, 130, `${signal}: the exit code is the one bin/dy.mjs always gave an interrupt (stderr: ${r.err})`);
        assert.equal(r.signal, null, `${signal}: the process ended by its own exit, not by the signal`);
        assert.equal(r.err, GENERIC + snapshot('probe/update', ['101', '102', '103']), `${signal}: the generic line first, the snapshot after it, and nothing else`);
        assert.equal(r.out, 'PROBE-HELD send\n', `${signal}: nothing on stdout but the probe's own marker (no result, no snapshot)`);
        assert.doesNotMatch(r.out + r.err, SECRETS, `${signal}: no cookie, token or request text`);
        assert.deepEqual(fs.readdirSync(r.cwd), [], `${signal}: no file was written`);
    }
});

test('J1: the snapshot says up to 20 targets and how many there are, through the real process too', { timeout: 60_000 }, async () => {
    const ids = Array.from({ length: 27 }, (_, i) => String(5000 + i));
    const r = await interrupted(['--execute', '--hold', 'send', '--ids', ids.join(',')], { signal: 'SIGTERM', where: 'send' });
    assert.equal(r.code, 130);
    const line = r.err.split('\n').filter((l) => l.includes('a write request of this run was in flight'));
    assert.equal(line.length, 1);
    assert.match(line[0], /it covers 27 target\(s\) \(the first 20 are listed\): 5000, 5001, /);
    assert.match(line[0], /5019, and 7 more\. This tool made no retry/);
    assert.doesNotMatch(line[0], /5020/);
});

test('J1/J7: a request whose answer arrived but whose body did not (it is on the ledger) is still in flight: one snapshot — and the ledger keeps exactly the line of the request, nothing added', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-write-ledger-'));
    const ledger = path.join(dir, 'ledger.jsonl');
    const r = await interrupted(['--execute', '--hold', 'body'], { signal: 'SIGHUP', where: 'body', env: { DY_REQUEST_LOG: ledger } });
    assert.equal(r.code, 130);
    assert.equal(r.err, GENERIC + snapshot('probe/update', ['101', '102', '103']));
    const lines = fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean);
    assert.equal(lines.length, 1, 'the one request, as the transports write it');
    assert.deepEqual([JSON.parse(lines[0]).method, JSON.parse(lines[0]).purpose, JSON.parse(lines[0]).answered], ['POST', 'write', true]);
    assert.doesNotMatch(lines[0], /INTERRUPTED/);
    assert.deepEqual(fs.readdirSync(dir), ['ledger.jsonl'], 'and no other file next to it');
    assert.deepEqual(fs.readdirSync(r.cwd), []);
});

test('J7: with DY_REQUEST_LOG set and the request never answered there is no ledger line, and the snapshot does not make one — it reaches stderr only', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-write-ledger-'));
    const ledger = path.join(dir, 'ledger.jsonl');
    const r = await interrupted(['--execute', '--hold', 'send'], { signal: 'SIGINT', where: 'send', env: { DY_REQUEST_LOG: ledger } });
    assert.equal(r.code, 130);
    assert.match(r.err, /a write request of this run was in flight/);
    assert.deepEqual(fs.readdirSync(dir), [], 'no ledger, no file');
    assert.doesNotMatch(r.out, /INTERRUPTED/, 'and not on stdout');
});

// ---- J2: a signal outside the window --------------------------------------------------------------------------------------------------

const OUTSIDE = [
    ['before the run: nothing was handed to anyone', ['--execute', '--hold', 'before'], 'before', 'SIGINT'],
    ['a read of the command (a GET in flight through the write transport)', ['--execute', '--hold', 'read'], 'read', 'SIGTERM'],
    ['a preview (the run never sends)', ['--hold', 'preview'], 'preview', 'SIGHUP'],
    ['the read-back, after the answer to the write was judged', ['--execute', '--hold', 'verify'], 'verify', 'SIGQUIT'],
    ['after the run: the answer judged, the read-back done, the result made', ['--execute', '--hold', 'after'], 'after', 'SIGINT'],
];

for (const [label, args, where, signal] of OUTSIDE) {
    test(`J2: ${label} — ${signal} makes the generic line and nothing else: no snapshot, no second line, exit 130`, { timeout: 60_000 }, async () => {
        const r = await interrupted(args, { signal, where });
        assert.equal(r.code, 130, r.err);
        assert.equal(r.err, GENERIC, 'the generic line only');
        assert.deepEqual(fs.readdirSync(r.cwd), []);
    });
}

test('J6: a run that is not interrupted says nothing more than it did — the result on stdout, nothing on stderr, exit 0, whether it is a preview or a write', { timeout: 60_000 }, async () => {
    for (const args of [[], ['--execute']]) {
        const p = startProbe(args);
        const ended = await within(p.exited, 15000);
        p.child.kill('SIGKILL');
        assert.equal(ended.code, 0, p.err());
        assert.equal(p.err(), '', `${args.join(' ') || 'preview'}: nothing on stderr`);
        const result = JSON.parse(p.out());
        assert.equal(result.executed, args.length > 0);
        assert.equal(result.overall, args.length > 0 ? 'VERIFIED' : 'PREVIEW_ONLY');
        assert.equal(result.platformWrites, args.length > 0 ? 1 : 0);
    }
});

// ---- J3 / J4: a terminal that is gone, other hooks, a second signal ---------------------------------------------------------------------------------

test('J3: the reader of stderr is gone and then a signal comes — no crash, exit 130 all the same', { timeout: 60_000 }, async () => {
    for (const signal of ['SIGHUP', 'SIGINT']) {
        const p = startProbe(['--execute', '--hold', 'send']);
        try {
            assert.equal(await within(p.held, 15000), 'send');
            p.child.stderr.destroy(); // nobody reads what the tool says any more (a closed terminal, a dead pipe)
            p.child.stdout.destroy();
            await sleep(200);
            p.child.kill(signal);
            const ended = await within(p.exited, 15000);
            assert.equal(ended.code, 130, `${signal}: the process did not crash`);
        } finally {
            p.child.kill('SIGKILL');
        }
    }
});

test('J4: the hook of another command runs together with this one — both say their line, the order is not promised, the exit is 130', { timeout: 60_000 }, async () => {
    const r = await interrupted(['--execute', '--hold', 'send', '--other-hook'], { signal: 'SIGTERM', where: 'send' });
    assert.equal(r.code, 130, r.err);
    assert.ok(r.err.startsWith(GENERIC), 'the generic line is still the first');
    const rest = r.err.slice(GENERIC.length).split('\n').filter(Boolean).sort();
    assert.deepEqual(rest, [snapshot('probe/update', ['101', '102', '103']).trim(), 'PROBE-OTHER-HOOK-RAN'].sort());
});

test('J4: a hook that never finishes does not keep this one from saying its line, and a second signal still exits at once', { timeout: 120_000 }, async () => {
    // (the elapsed times are compared with real time: a stall of the whole machine must not fail it)
    await steady(3, async () => {
        const p = startProbe(['--execute', '--hold', 'send', '--stuck-hook']);
        try {
            assert.equal(await within(p.held, 15000), 'send');
            p.child.kill('SIGINT');
            const waited = Date.now();
            while (!p.err().includes('a write request of this run was in flight')) {
                assert.ok(Date.now() - waited < 8000, `the snapshot came although another hook is stuck: ${p.err()}`);
                await sleep(20);
            }
            await sleep(400);
            assert.equal(p.child.exitCode, null, 'the registry is still waiting for the stuck hook (it gives it 4 s)');
            const t0 = Date.now();
            p.child.kill('SIGINT');
            const ended = await within(p.exited, 15000);
            assert.equal(ended.code, 130);
            assert.ok(Date.now() - t0 < 3000, 'the second signal did not wait for the stuck hook');
            assert.equal(p.err().split('a write request of this run was in flight').length - 1, 1, 'one snapshot, not two');
        } finally {
            p.child.kill('SIGKILL');
        }
    });
});

test('T-10: every child process this file starts goes through startProbe, which preloads the hermetic guard (--import) and runs in a working directory of its own', () => {
    const src = fs.readFileSync(import.meta.filename, 'utf8');
    const needle = 'spawn(' + 'process.execPath';
    assert.equal(src.split(needle).length - 1, 1, 'one place starts a process');
    assert.ok(src.includes(`${needle}, ['--import', HERMETIC, '--import', PRELOAD, BIN, 'fxg', 'write-probe', ...args], { cwd,`), 'and it preloads the guard and runs in its own directory');
    assert.ok(fs.existsSync(HERMETIC) && fs.existsSync(PRELOAD));
});
