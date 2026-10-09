import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APPEARED_KEYS_WAITS_MS } from '../src/commands/qianchuan/edit-form-write.mjs';
import { PLAN } from './qianchuan-edit-form-helpers.mjs';

// `qianchuan plan-edit-qcpx` interrupted while its read-back WAITS for keys that appeared to go again, at the PROCESS level: the real bin/dy.mjs and its signal handlers, the real dispatcher,
// write base and command, with the page transport of the suite's fake 千川 platform in place of Chrome (test/qianchuan-edit-form-signal-preload.mjs): the platform applies the update and its
// read-backs carry a group of keys that never goes, so the read-back waits through its schedule, and the preload holds at the wait the test names (the earlier ones pass at once — no real time
// is waited). Like every patient read-back (test/bin-process-write.test.mjs J2, test/qianchuan-material-tags-set-signal.test.mjs) it is outside the write's interrupt window, so a signal there
// gives bin/dy.mjs's generic line and nothing else, exit 130, no result. Nothing here touches a platform, a browser or the operator's home: the children get the hermetic guard, a closed CDP
// port, a missing session file, a home and a working directory of their own (the working directory must stay empty).
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const PRELOAD = path.resolve(import.meta.dirname, 'qianchuan-edit-form-signal-preload.mjs');
const GENERIC = '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n';
const WAITS = [...APPEARED_KEYS_WAITS_MS];
/** The note the read-back says once as its fourth wait begins (past the shared waits): an operator who stops the run after that has been told what to do. */
const LONG_WAIT = /note: the write was answered, but after 4 reads of the plan \(12\.5 s of waiting\) the read-back still shows keys the plan did not have before the write[^\n]*Stopped now \(Ctrl-C\), the run ends with no result: the write WAS sent — read the plan \(qianchuan plan-edit-detail\) before acting, and do not send the write again\.\n/g;
const ARGV = ['qianchuan', 'plan-edit-qcpx', '--id', PLAN, '--to', 'off', '--execute'];

/** `promise`, or 'timed out' after `ms` (the timer is taken away when the promise wins). */
async function within(promise, ms) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve('timed out'), ms); })]);
    } finally {
        clearTimeout(timer);
    }
}

/** The real entry point with the preload; `held` resolves with "<n> <ms>" when the preload says it holds at a wait; `realWaitMs`: every wait really lasts that long (the preload's EDIT_PROBE_REAL_WAIT_MS). */
function start(holdAt, realWaitMs) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-edit-signal-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-edit-signal-home-'));
    const env = {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DY_') && key !== 'EDIT_PROBE_HOLD_WAIT' && key !== 'EDIT_PROBE_REAL_WAIT_MS')),
        HOME: home, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'missing', 'session.json'), DY_TRANSPORT: '',
        ...(holdAt === undefined ? {} : { EDIT_PROBE_HOLD_WAIT: String(holdAt) }),
        ...(realWaitMs === undefined ? {} : { EDIT_PROBE_REAL_WAIT_MS: String(realWaitMs) }),
    };
    const child = spawn(process.execPath, ['--import', HERMETIC, '--import', PRELOAD, BIN, ...ARGV], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let heldAt;
    const held = new Promise((resolve) => { heldAt = resolve; });
    child.stdout.on('data', (d) => { out += d; const m = /PROBE-HELD wait (\d+ \d+)/.exec(out); if (m) heldAt(m[1]); });
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
    return { child, cwd, home, held, exited, out: () => out, err: () => err };
}

for (const [n, signal] of [[1, 'SIGINT'], [3, 'SIGTERM'], [4, 'SIGHUP']]) {
    test(`an interrupt during the read-back's wait ${n} (${WAITS[n - 1] / 1000} s): ${signal} gives the generic line and nothing else — no snapshot (the write was answered), no result, exit 130, no file; ${n >= 4 ? 'the long-wait note was said once before it (the fourth wait had begun)' : 'no long-wait note yet (the shared waits)'}`, { timeout: 60_000 }, async () => {
        const p = start(n);
        try {
            assert.equal(await within(Promise.race([p.held, p.exited.then(() => 'exited before holding')]), 20000), `${n} ${WAITS[n - 1]}`, `held at wait ${n}: ${p.err()}`);
            p.child.kill(signal);
            const ended = await within(p.exited, 20000);
            assert.notEqual(ended, 'timed out', `${signal}: the process exited`);
            assert.equal(ended.code, 130, `${signal}: the exit code of an interrupt (stderr: ${p.err()})`);
            assert.equal(ended.signal, null, 'the process ended by its own exit');
            assert.ok(p.err().endsWith(GENERIC), `the generic line is the last thing said: ${p.err()}`);
            assert.equal(p.err().split('[INTERRUPTED]').length - 1, 1, 'one [INTERRUPTED] line: no snapshot of a write in flight — the write was answered before the read-back began');
            assert.doesNotMatch(p.err(), /a write request of this run was in flight/);
            assert.equal((p.err().match(LONG_WAIT) ?? []).length, n >= 4 ? 1 : 0, `the long-wait note ${n >= 4 ? 'once, before the signal' : 'not yet'}: ${p.err()}`);
            assert.equal(p.out(), `PROBE-HELD wait ${n} ${WAITS[n - 1]}\n`, 'nothing on stdout but the marker: no result');
            assert.deepEqual(fs.readdirSync(p.cwd), [], 'no file was written');
            assert.deepEqual(fs.readdirSync(p.home), [], 'nor in the home the child was given');
        } finally {
            p.child.kill('SIGKILL');
        }
    });
}

test('the same process not interrupted: every wait passes (the preload\'s, at once), five reads, CHANGED_WITH_SIDE_EFFECT with exit 1 — the keys never went — the result on stdout with its reads, the long-wait note once, and no [INTERRUPTED] line', { timeout: 60_000 }, async () => {
    const p = start(undefined);
    try {
        const ended = await within(p.exited, 30000);
        assert.notEqual(ended, 'timed out');
        assert.equal(ended.code, 1, p.err());
        assert.doesNotMatch(p.err(), /INTERRUPTED/);
        assert.equal((p.err().match(LONG_WAIT) ?? []).length, 1, p.err());
        const result = JSON.parse(p.out());
        assert.equal(result.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
        assert.equal(result.platformWrites, 1);
        assert.equal(result.readBack.reads, 5);
        assert.equal(result.readBack.readsAfterSeconds.length, 5);
        assert.equal(result.readBack.unexpectedCount, 4);
        assert.equal(result.readBack.unexpectedNewKeysCount, 4);
        assert.equal(result.readBack.transientCount, 0);
        assert.deepEqual(fs.readdirSync(p.cwd), []);
        assert.deepEqual(fs.readdirSync(p.home), []);
    } finally {
        p.child.kill('SIGKILL');
    }
});

test('the production clock: a real run has no ctx.now, so readBack.readsAfterSeconds is counted on the monotonic clock — with real time passing in the waits (200 ms each here, the preload\'s EDIT_PROBE_REAL_WAIT_MS) the five reads are strictly increasing seconds, the first one at once and the last one after the four waits', { timeout: 90_000 }, async () => {
    const p = start(undefined, 200);
    try {
        const ended = await within(p.exited, 60000);
        assert.notEqual(ended, 'timed out');
        assert.equal(ended.code, 1, p.err());
        const at = JSON.parse(p.out()).readBack.readsAfterSeconds;
        assert.equal(at.length, 5, JSON.stringify(at));
        assert.ok(at.every((seconds) => typeof seconds === 'number' && Number.isFinite(seconds)), JSON.stringify(at));
        // the waits are 200 ms of real time apiece, so every step is at least 0.2 s — at least one tenth after the rounding — however slow the machine is
        for (let i = 1; i < at.length; i += 1) assert.ok(at[i] > at[i - 1], `read ${i + 1} comes after read ${i}: ${JSON.stringify(at)}`);
        assert.ok(at[0] < 10, `the first read is made at once after the write (seconds, not a wait): ${JSON.stringify(at)}`);
        assert.ok(at[4] >= 0.7, `four waits of 200 ms are 0.8 s: ${JSON.stringify(at)}`);
        assert.ok(at[4] < 100, `seconds, not milliseconds (the four waits alone are 800 ms): ${JSON.stringify(at)}`);
        assert.deepEqual(fs.readdirSync(p.cwd), []);
        assert.deepEqual(fs.readdirSync(p.home), []);
    } finally {
        p.child.kill('SIGKILL');
    }
});
