import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { AAVID, SHOP } from './qianchuan-create-batch-helpers.mjs';
import { overallCompactFlags, planIdOf } from './qianchuan-create-batch-overall-helpers.mjs';

// `qianchuan plan-create-batch --scene overall` at the PROCESS level (qianchuan-create-batch-process.test.mjs is the same for the 全域 batch): the real bin/dy.mjs with its real signal handlers, the real
// dispatcher, the real write base, the real single command (plan-create-overall-product) and the REAL batch command, over the fake 千川 platform of the 乘方 batch tests
// (test/qianchuan-create-batch-overall-preload.mjs), a request held where the test asks. A signal is sent to the real process while the second create is in flight, while the second pause is in flight
// and between two targets: stderr must say, besides the generic line, what the batch has made and what it did not attempt. A whole run through the real entry point is checked too. Nothing here touches a
// platform, a browser or the home directory: the platform answers from memory, or never; the children get the hermetic guard like every child process of the suite and a working directory of their own
// that must stay empty. Every id, name and number is made up.
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const PRELOAD = path.resolve(import.meta.dirname, 'qianchuan-create-batch-overall-preload.mjs');
const GENERIC = '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n';
const FIND = 'qianchuan uni-campaigns --scene all --view product';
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
const spawnBatch = (args, extraEnv = {}) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-batch-overall-signal-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-batch-overall-home-'));
    const child = spawn(process.execPath, ['--import', HERMETIC, '--import', PRELOAD, BIN, 'qianchuan', 'plan-create-batch', ...args], { cwd, env: childEnv(home, extraEnv), stdio: ['ignore', 'pipe', 'pipe'] });
    const seen = { out: '', err: '' };
    child.stdout.on('data', (d) => { seen.out += d; });
    child.stderr.on('data', (d) => { seen.err += d; });
    const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
    return { child, seen, exited, cwd, home };
};

/** Runs the real entry point with a request held at `where`; sends `signal` when it says it holds there; waits for the exit; always puts the child down. */
async function interruptedAt(where, args, signal = 'SIGINT') {
    const run = spawnBatch(args, { BATCH_HOLD: where });
    try {
        const held = new Promise((resolve) => {
            const look = setInterval(() => { const m = /PROBE-HELD (\w+)/.exec(run.seen.out); if (m) { clearInterval(look); resolve(m[1]); } }, 10);
            run.exited.then(() => { clearInterval(look); resolve('exited before holding'); });
        });
        assert.equal(await within(held, 30000), where, `the request is held at ${where}: ${run.seen.err}`);
        run.child.kill(signal);
        const ended = await within(run.exited, 20000);
        assert.notEqual(ended, 'timed out', `${signal}: the process exited`);
        return { ...ended, ...run.seen, cwd: run.cwd, home: run.home };
    } finally {
        run.child.kill('SIGKILL');
        await sleep(0);
    }
}

const lines = (text) => text.split('\n').filter(Boolean);
const mine = (text) => lines(text).filter((l) => l.startsWith('[INTERRUPTED] plan-create-batch:'));
const snapshots = (text) => lines(text).filter((l) => l.startsWith('[INTERRUPTED] a write request of this run was in flight'));
const ARGS = [...overallCompactFlags(), '--execute', '--wait-between', '0'];

test('a real SIGINT while the SECOND create is in flight: exit 130, the generic line, the write base\'s snapshot of the create, the batch\'s line AND the 乘方 command\'s window — plan 1 was made (ON), target 2 may exist, target 3 was not attempted', { timeout: 120_000 }, async () => {
    const r = await interruptedAt('create2', ARGS);
    assert.equal(r.code, 130, r.err);
    assert.equal(r.signal, null);
    assert.ok(r.err.includes(GENERIC));
    assert.equal(snapshots(r.err).length, 1);
    assert.match(snapshots(r.err)[0], /endpoint: ad\/create/);
    assert.equal(mine(r.err).length, 1);
    const line = mine(r.err)[0];
    assert.match(line, /stopped while target 2 of 3 \("DY乘方2"\) was in flight: a write request of it .* handed to the platform, so its plan MAY EXIST and be ON/);
    assert.match(line, new RegExp(`Made by this batch before that \\(1\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) ON\\.`));
    assert.match(line, /Not attempted, nothing sent for them \(1\): 3 "DY乘方3"\./);
    assert.match(line, new RegExp(`find target 2's plan by its exact name \\(${FIND}\\)`));
    assert.match(line, /This tool sent no write twice \(a read may have been asked again: see batch\.readRetries\) and cleans nothing up/);
    assert.equal(lines(r.err).filter((l) => l.startsWith('[INTERRUPTED] plan-create-overall-product:')).length, 1, 'the single command\'s own window speaks too');
    assert.equal(r.out, 'PROBE-HELD create2\n', 'nothing on stdout but the probe\'s marker: no result');
    assert.deepEqual(fs.readdirSync(r.cwd), [], 'no file was written');
    assert.deepEqual(fs.readdirSync(r.home), [], 'nothing under the home directory');
    assert.doesNotMatch(r.err, new RegExp(`${AAVID}|${SHOP}`));
});

test('a real SIGINT, SIGTERM and SIGHUP while the SECOND pause is in flight: the batch\'s line, --pause-after-create\'s line and the write base\'s snapshot of the pause — each exit 130', { timeout: 180_000 }, async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        const r = await interruptedAt('pause2', [...ARGS, '--pause-after-create'], signal);
        assert.equal(r.code, 130, `${signal}: ${r.err}`);
        assert.ok(r.err.includes(GENERIC), signal);
        assert.equal(mine(r.err).length, 1, signal);
        assert.match(mine(r.err)[0], new RegExp(`Made by this batch before that \\(1\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) off\\.`), `${signal}: the first plan is paused`);
        assert.equal(lines(r.err).filter((l) => l.startsWith('[INTERRUPTED] --pause-after-create:')).length, 1, signal);
        assert.match(snapshots(r.err)[0], /endpoint: batch_update_operation \(pause after create\)/, signal);
        assert.equal(r.out, 'PROBE-HELD pause2\n', signal);
        assert.deepEqual(fs.readdirSync(r.cwd), [], signal);
    }
});

test('a real SIGINT BETWEEN two targets: the batch\'s line says target 1 is done and the next has not started, lists what was made and what was not attempted; the write base has nothing in flight to say', { timeout: 120_000 }, async () => {
    const r = await interruptedAt('between', [...overallCompactFlags(), '--execute', '--wait-between', '30']);
    assert.equal(r.code, 130, r.err);
    assert.equal(mine(r.err).length, 1);
    assert.match(mine(r.err)[0], /stopped between targets \(target 1 of 3 is done; the next has not started\)\./);
    assert.match(mine(r.err)[0], new RegExp(`Made by this batch before that \\(1\\): 1 plan ${planIdOf(1)}`));
    assert.match(mine(r.err)[0], /Not attempted, nothing sent for them \(2\): 2 "DY乘方2", 3 "DY乘方3"\./);
    assert.deepEqual(snapshots(r.err), [], 'no write request is in flight');
    assert.equal(r.out, 'PROBE-HELD between\n');
});

test('a whole run through the real entry point: the result on stdout is the JSON of the batch (scene overall, no quota asked), the exit code is 0, nothing is left in the working directory, the process ends by itself', { timeout: 120_000 }, async () => {
    const run = spawnBatch([...overallCompactFlags(), '--execute', '--wait-between', '0', '--pause-after-create']);
    try {
        const ended = await within(run.exited, 60000);
        assert.notEqual(ended, 'timed out');
        assert.equal(ended.code, 0, run.seen.err);
        const res = JSON.parse(run.seen.out);
        assert.deepEqual([res.command, res.overall, res.platformWrites, res.batchSummary.created, res.batchSummary.paused], ['plan-create-batch', 'VERIFIED', 6, 3, 3]);
        assert.deepEqual([res.batch.scene, res.batch.quota.verdict], ['overall', 'NOT_ASKED']);
        assert.ok(Array.isArray(res.transport) && res.transport.length === 7);
        assert.deepEqual(fs.readdirSync(run.cwd), []);
        assert.doesNotMatch(run.seen.out + run.seen.err, new RegExp(`${AAVID}|${SHOP}`));
    } finally {
        run.child.kill('SIGKILL');
    }
});

test('the real entry point prints the help of the command, and a usage error of the 乘方 scene is exit 2 with a message and no result', { timeout: 60_000 }, async () => {
    const help = spawnBatch(['--help']);
    assert.equal((await within(help.exited, 30000)).code, 0);
    assert.equal(help.seen.out, batch.help);
    const bad = spawnBatch(['--scene', 'overall', '--products-each', '1', '--name-template', 'x{n}']);
    const ended = await within(bad.exited, 30000);
    assert.equal(ended.code, 2);
    assert.match(bad.seen.err, /--aweme is required with --products-each/);
    assert.equal(bad.seen.out, '');
});
