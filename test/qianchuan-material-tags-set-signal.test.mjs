import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tagRow, video } from './qianchuan-material-helpers.mjs';

// `qianchuan material-tags-set` interrupted while its read-back WAITS, at the PROCESS level: the real bin/dy.mjs and its signal handlers, the real dispatcher, write base and command, with the
// page transport of the suite's fake 素材库 in place of Chrome (test/qianchuan-tags-set-signal-preload.mjs): the platform accepts the tag write and never shows it, so the read-back waits,
// and the preload holds at the wait the test names (the earlier ones pass at once — no real time is waited). The command's longer waits change nothing about an interrupt: like every patient
// read-back (test/bin-process-write.test.mjs J2, "the read-back"), it is outside the write's interrupt window, so a signal there gives bin/dy.mjs's generic line and nothing else, exit 130,
// no result. Nothing here touches a platform, a browser or the operator's home: the children get the hermetic guard, a closed CDP port, a missing session file, a home and a working
// directory of their own (the working directory must stay empty).
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const PRELOAD = path.resolve(import.meta.dirname, 'qianchuan-tags-set-signal-preload.mjs');
const GENERIC = '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n';
const WAITS = [2500, 4000, 6000, 10000, 15000, 20000, 30000, 30000];
/** The note the read-back says once as its fourth wait begins (past the shared waits): an operator who stops the run after that has been told what to do. */
const LONG_WAIT = /note: the write was answered, but after 4 reads of the listing \(12\.5 s of waiting\) it still shows, for at least one material, the tags from before[^\n]*Stopped now \(Ctrl-C\), the run ends with no result: read the material \(qianchuan material-detail\) before acting, and do not send the write again\.\n/g;
const ARGV = ['qianchuan', 'material-tags-set', '--type', 'video', '--id', video(3).materialId, '--add', tagRow(2).tagName, '--execute'];

/** `promise`, or 'timed out' after `ms` (the timer is taken away when the promise wins). */
async function within(promise, ms) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve('timed out'), ms); })]);
    } finally {
        clearTimeout(timer);
    }
}

/** The real entry point with the preload; `held` resolves with "<n> <ms>" when the preload says it holds at a wait. */
function start(holdAt) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tags-signal-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tags-signal-home-'));
    const env = {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DY_') && key !== 'TAGS_PROBE_HOLD_WAIT')),
        HOME: home, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'missing', 'session.json'), DY_TRANSPORT: '',
        ...(holdAt === undefined ? {} : { TAGS_PROBE_HOLD_WAIT: String(holdAt) }),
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

for (const [n, signal] of [[1, 'SIGINT'], [3, 'SIGINT'], [4, 'SIGTERM'], [6, 'SIGQUIT'], [8, 'SIGHUP']]) {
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

test('the same process not interrupted: every wait passes (the preload\'s, at once), nine reads, ACCEPTED_UNVERIFIED with exit 1, the result on stdout with its tagsSeen — the long-wait note once, and no [INTERRUPTED] line', { timeout: 60_000 }, async () => {
    const p = start(undefined);
    try {
        const ended = await within(p.exited, 30000);
        assert.notEqual(ended, 'timed out');
        assert.equal(ended.code, 1, p.err());
        assert.doesNotMatch(p.err(), /INTERRUPTED/);
        assert.equal((p.err().match(LONG_WAIT) ?? []).length, 1, p.err());
        const result = JSON.parse(p.out());
        assert.equal(result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
        assert.equal(result.platformWrites, 1);
        assert.equal(result.readBack.reads, 9);
        assert.deepEqual(result.tagsSeen.waitsMs, WAITS);
        assert.equal(result.tagsSeen.readsAfterSeconds.length, 9);
        assert.deepEqual(result.tagsSeen.materials, [{ id: video(3).materialId, read: null, afterSeconds: null }]);
        assert.deepEqual(fs.readdirSync(p.cwd), []);
        assert.deepEqual(fs.readdirSync(p.home), []);
    } finally {
        p.child.kill('SIGKILL');
    }
});
