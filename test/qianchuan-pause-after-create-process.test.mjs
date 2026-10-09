import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PAUSE_KINDS, PAUSE_OPTION, interruptLine } from '../src/commands/qianchuan/pause-after-create.mjs';
import { product } from './qianchuan-pause-helpers.mjs';

// `--pause-after-create` at the PROCESS level: the real bin/dy.mjs with its real signal handlers, the real dispatcher, the real write base and the REAL `qianchuan plan-create-uni-product`,
// over the fake 千川 platform of the create tests (test/qianchuan-pause-after-create-preload.mjs), a request held where the test asks. A signal is sent to the real process while the create
// is in flight, while the pause is in flight, and when the pause has been answered and no read shows the plan off yet: stderr must say, besides the generic line, that a plan may exist and be
// ON, and give the commands. Nothing here touches a platform, a browser or the home directory: the platform answers from memory, or never; the children get the hermetic guard like every
// child process of the suite and a working directory of their own that must stay empty. Every id, name and number is made up.
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const PRELOAD = path.resolve(import.meta.dirname, 'qianchuan-pause-after-create-preload.mjs');
const GENERIC = '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n';
const LOOKUP = PAUSE_KINDS.product.lookup;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function within(promise, ms) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve('timed out'), ms); })]);
    } finally {
        clearTimeout(timer);
    }
}

/** The environment of a child: the suite's own, minus every DY_ variable, plus a closed CDP port, a session file that is not there and a home of its own. */
const childEnv = (home, extra = {}) => ({
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DY_'))),
    DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'no-such-session.json'), DY_TRANSPORT: '', HOME: home, ...extra,
});

/** Runs the real entry point on the real create command with a request held at `where`; sends `signal` when it says it holds there; waits for the exit; always puts the child down. */
async function interruptedAt(where, signal = 'SIGINT') {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-pause-signal-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-pause-home-'));
    const args = ['qianchuan', 'plan-create-uni-product', ...product.flags(), '--execute', `--${PAUSE_OPTION}`];
    const child = spawn(process.execPath, ['--import', HERMETIC, '--import', PRELOAD, BIN, ...args], { cwd, env: childEnv(home, { PAUSE_HOLD: where }), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let heldAt;
    const held = new Promise((resolve) => { heldAt = resolve; });
    child.stdout.on('data', (d) => { out += d; const m = /PROBE-HELD (\w+)/.exec(out); if (m) heldAt(m[1]); });
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise((resolve) => child.on('close', (code, sig) => resolve({ code, signal: sig })));
    try {
        assert.equal(await within(Promise.race([held, exited.then(() => 'exited before holding')]), 20000), where, `the request is held at ${where}: ${err}`);
        child.kill(signal);
        const ended = await within(exited, 20000);
        assert.notEqual(ended, 'timed out', `${signal}: the process exited`);
        return { ...ended, out, err, cwd, home };
    } finally {
        child.kill('SIGKILL');
        await sleep(0);
    }
}

const lines = (text) => text.split('\n').filter(Boolean);
const mine = (text) => lines(text).filter((l) => l.startsWith(`[INTERRUPTED] --${PAUSE_OPTION}:`));
const snapshots = (text) => lines(text).filter((l) => l.startsWith('[INTERRUPTED] a write request of this run was in flight'));

test('a real SIGINT while the CREATE is in flight: exit 130, the generic line, the write base\'s snapshot of the create AND this option\'s line — the plan may exist and be ON, and the pause will not be sent', { timeout: 120_000 }, async () => {
    const r = await interruptedAt('create');
    assert.equal(r.code, 130, r.err);
    assert.equal(r.signal, null);
    assert.ok(r.err.includes(GENERIC));
    assert.equal(snapshots(r.err).length, 1);
    assert.match(snapshots(r.err)[0], /endpoint: ad\/create/);
    assert.deepEqual(mine(r.err), [interruptLine({ phase: 'create-in-flight', lookup: LOOKUP }).trimEnd()]);
    assert.equal(r.out, 'PROBE-HELD create\n', 'nothing on stdout but the probe\'s marker: no result');
    assert.deepEqual(fs.readdirSync(r.cwd), [], 'no file was written');
});

test('a real SIGINT, SIGTERM and SIGHUP while the PAUSE is in flight: the plan was created and the pause may or may not have been applied — the line names the plan and the exact commands, next to the write base\'s snapshot of the pause', { timeout: 180_000 }, async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        const r = await interruptedAt('pause', signal);
        assert.equal(r.code, 130, `${signal}: ${r.err}`);
        assert.ok(r.err.includes(GENERIC), signal);
        assert.deepEqual(mine(r.err), [interruptLine({ phase: 'pause-in-flight', adId: product.PLAN_ID, lookup: LOOKUP }).trimEnd()], signal);
        assert.equal(snapshots(r.err).length, 1, signal);
        assert.match(snapshots(r.err)[0], /endpoint: batch_update_operation \(pause after create\)\)/);
        assert.match(snapshots(r.err)[0], new RegExp(`it covers 1 target\\(s\\): ${product.PLAN_ID}\\.`));
        assert.ok(mine(r.err)[0].includes(`qianchuan plan-switch --id ${product.PLAN_ID} --to off`), 'the exact command that pauses it');
        assert.equal(r.out, 'PROBE-HELD pause\n', signal);
        assert.deepEqual(fs.readdirSync(r.cwd), [], signal);
    }
});

test('a real SIGINT when the pause is answered and no read has shown the plan off: the line says the plan MAY BE ON until one does, and the write base has nothing in flight to say', { timeout: 120_000 }, async () => {
    const r = await interruptedAt('detail');
    assert.equal(r.code, 130, r.err);
    assert.deepEqual(mine(r.err), [interruptLine({ phase: 'pause-not-confirmed', adId: product.PLAN_ID, lookup: LOOKUP }).trimEnd()]);
    assert.deepEqual(snapshots(r.err), [], 'no write request is in flight');
    assert.equal(r.out, 'PROBE-HELD detail\n');
});
