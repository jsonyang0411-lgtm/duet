import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { AAVID, SHOP } from './qianchuan-create-batch-helpers.mjs';
import { P, PRODUCTS, freshOverallBatch, holdNth, makeGoBatchOverall, overallCompactFlags, planIdOf } from './qianchuan-create-batch-overall-helpers.mjs';

// What an interrupt says while a batch of 商品乘方 plans is running (qianchuan-create-batch-interrupt.test.mjs is the same for the 全域 batch) — the batch's own line (src/interrupt.mjs hook), next to
// what the single command's windows say: the write base's snapshot of the request in flight, --pause-after-create's line, and — without that option — plan-create-overall-product's own window, which
// stays open while the plan it made is read back and so knows the id the batch does not. The batch's line is one line: where it stopped, what the batch has made so far (ids and states), what it did not
// attempt, no retry, no clean-up, the commands — the command that finds a 乘方 plan is the 乘方 table's. Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const hooksNow = () => interruptRegistry().hooks.length;
const mine = (lines) => lines.filter((l) => l.startsWith('[INTERRUPTED] plan-create-batch:'));
const base = (lines) => lines.filter((l) => l.startsWith('[INTERRUPTED] a write request of this run was in flight'));
const pauseOption = (lines) => lines.filter((l) => l.startsWith('[INTERRUPTED] --pause-after-create:'));
const createWindow = (lines) => lines.filter((l) => l.startsWith('[INTERRUPTED] plan-create-overall-product:'));
const RUN = ['--execute'];
const PAUSE = ['--execute', '--pause-after-create'];
const FIND = 'qianchuan uni-campaigns --scene all --view product';

/** What an interrupt would print right now: every registered hook is run, with a writer that collects. */
async function said() {
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    return lines;
}
/** The same, at once: the registered hooks are called in this very turn (no waiting), for a moment between two lines of code. */
function saidNow() {
    const lines = [];
    for (const hook of interruptRegistry().hooks) hook({ write: (text) => { lines.push(text); } });
    return lines;
}

test('while the SECOND create is in flight: the batch\'s line says target 2 of 3 was in flight and its plan MAY EXIST, lists the first plan (ON: nothing paused it) and the third target (not attempted), and names the 乘方 table\'s command to find the plan — next to the write base\'s snapshot of the create and the 乘方 command\'s own window', async () => {
    const before = hooksNow();
    const state = freshOverallBatch();
    const hold = holdNth(state, 'create', 2);
    const run = go([...overallCompactFlags(), ...RUN], state);
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    const lines = await said();
    assert.equal(mine(lines).length, 1);
    assert.equal(base(lines).length, 1, 'the write base prints its own line for the request in flight');
    assert.match(base(lines)[0], /endpoint: ad\/create/);
    const line = mine(lines)[0];
    assert.equal(line.indexOf('\n'), line.length - 1, 'one line');
    assert.match(line, /stopped while target 2 of 3 \("DY乘方2"\) was in flight: a write request of it .* was handed to the platform, so its plan MAY EXIST and be ON/);
    assert.match(line, new RegExp(`Made by this batch before that \\(1\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) ON\\.`));
    assert.match(line, /Not attempted, nothing sent for them \(1\): 3 "DY乘方3"\./);
    assert.match(line, new RegExp(`find target 2's plan by its exact name \\(${FIND}\\) BEFORE creating anything again`));
    assert.doesNotMatch(line, /\(qianchuan uni-campaigns --view product\)/, 'not the 全域 views');
    assert.match(line, /This tool sent no write twice \(a read may have been asked again: see batch\.readRetries\) and cleans nothing up/);
    assert.match(line, /Do NOT run the same plan file again: the names of the plans that exist are taken/);
    assert.equal(pauseOption(lines).length, 0, 'no pause was asked, so that option has no window');
    assert.equal(createWindow(lines).length, 1, 'plan-create-overall-product has its own window while its create may have made a plan and nothing pauses it');
    assert.match(createWindow(lines)[0], /the create request of this run was in flight: if the platform applied it, the plan EXISTS and is ON/);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before, 'every window is closed at the end');
});

test('with --pause-after-create the plan\'s own windows speak too: while target 2\'s PAUSE is in flight there are three lines — the batch\'s (the plan was created; the first plan is paused, off), the option\'s, the write base\'s', async () => {
    const before = hooksNow();
    const state = freshOverallBatch();
    const hold = holdNth(state, 'pause', 2);
    const run = go([...overallCompactFlags(), ...PAUSE], state);
    assert.equal(await hold.arrivedWithin(), true);
    const lines = await said();
    assert.equal(mine(lines).length, 1);
    assert.equal(pauseOption(lines).length, 1);
    assert.equal(base(lines).length, 1);
    assert.equal(createWindow(lines).length, 0, 'with the option the pause\'s window speaks instead of the create\'s');
    assert.match(base(lines)[0], /endpoint: batch_update_operation \(pause after create\)/);
    assert.match(pauseOption(lines)[0], new RegExp(`plan ${planIdOf(2)} was created and its pause request was in flight`));
    assert.match(mine(lines)[0], /stopped while target 2 of 3 \("DY乘方2"\) was in flight/);
    assert.match(mine(lines)[0], new RegExp(`\\(1\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) off\\.`), 'the first plan was paused and read as off');
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before);
});

test('an interrupt while target 2\'s plan is READ BACK (its create was answered) and --pause-after-create was not asked: the batch\'s line does not pretend it knows the plan\'s id — plan-create-overall-product\'s own window does, and says the plan was created and is ON', async () => {
    const before = hooksNow();
    let lines = null;
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: async ({ method, url }, state) => {
        // the first read of the plan after the second create was answered: the plan exists, its id is in the single command's memory, its read-back is in progress
        if (lines === null && method === 'GET' && url.pathname === P.detail && state.createCalls === 2) lines = await said();
        return undefined;
    } });
    assert.equal(r.code, 0, r.err);
    assert.ok(lines !== null, 'the interrupt came while the read-back was in progress');
    assert.equal(base(lines).length, 0, 'the write base\'s window closed with the create\'s answer');
    assert.equal(mine(lines).length, 1);
    const line = mine(lines)[0];
    assert.match(line, /stopped while target 2 of 3 \("DY乘方2"\) was in flight: a write request of it .* was handed to the platform, so its plan MAY EXIST and be ON/);
    assert.match(line, new RegExp(`There may be no line above this one: .*is held by the single command, not by the batch; find target 2's plan by its exact name \\(${FIND}\\) BEFORE creating anything again`));
    assert.ok(!line.includes(planIdOf(2)), 'the batch does not know the id of the plan being read back, and does not print one');
    assert.match(line, new RegExp(`Made by this batch before that \\(1\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) ON\\.`));
    assert.equal(createWindow(lines).length, 1, 'the single command\'s window is open until its run is over');
    assert.match(createWindow(lines)[0], new RegExp(`plan ${planIdOf(2)} WAS CREATED and is ON \\(this run was not asked to pause it\\); this process is stopping before it has read the plan back\\. Read it with qianchuan campaign-detail --id ${planIdOf(2)}`));
    assert.equal(hooksNow(), before);
});

test('BETWEEN two targets (the pause): the batch\'s line says the target is done and the next has not started, lists what it made, and nothing else speaks — no request is in flight, no create window is open', async () => {
    const before = hooksNow();
    const seen = [];
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { onSleep: () => { seen.push(saidNow()); } });
    assert.equal(r.code, 0, r.err);
    assert.equal(seen.length, 2);
    assert.equal(seen[0].length, 1, 'only the batch speaks');
    assert.match(seen[0][0], /^\[INTERRUPTED\] plan-create-batch: stopped between targets \(target 1 of 3 is done; the next has not started\)\./);
    assert.match(seen[0][0], new RegExp(`Made by this batch before that \\(1\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) ON\\.`));
    assert.match(seen[0][0], /Not attempted, nothing sent for them \(2\): 2 "DY乘方2", 3 "DY乘方3"\./);
    assert.match(seen[1][0], /target 2 of 3 is done/);
    assert.match(seen[1][0], new RegExp(`\\(2\\): 1 plan ${planIdOf(1)} \\("DY乘方1"\\) ON, 2 plan ${planIdOf(2)} \\("DY乘方2"\\) ON\\.`));
    assert.match(seen[1][0], /Not attempted, nothing sent for them \(1\): 3 "DY乘方3"\./);
    assert.equal(hooksNow(), before);
});

test('while a target is being READ (its run has sent nothing yet): the line says nothing had been sent for it — and not that its plan may exist', async () => {
    const before = hooksNow();
    let lines = null;
    let reads = 0;
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: async ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) {
            reads += 1;
            if (reads === 2) lines = await said(); // the run's read of target 2, not the preview's
        }
        return undefined;
    } });
    assert.equal(r.code, 0, r.err);
    assert.equal(mine(lines).length, 1);
    assert.match(mine(lines)[0], /stopped while target 2 of 3 \("DY乘方2"\) was being read: nothing had been sent for it\./);
    assert.doesNotMatch(mine(lines)[0], /MAY EXIST/);
    assert.match(mine(lines)[0], new RegExp(`\\(1\\): 1 plan ${planIdOf(1)}`));
    assert.equal(base(lines).length, 0, 'nothing is in flight');
    assert.equal(createWindow(lines).length, 0, 'the single command opens its window when its request is handed over, not before');
    assert.equal(hooksNow(), before);
});

test('while the FIRST target is being read in the run: nothing has been made, the line says so (none) and lists the other targets as not attempted', async () => {
    let lines = null;
    let reads = 0;
    await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: async ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[0])) { reads += 1; if (reads === 2) lines = await said(); }
        return undefined;
    } });
    assert.match(mine(lines)[0], /stopped while target 1 of 3 \("DY乘方1"\) was being read: nothing had been sent for it\. Made by this batch before that \(0\): none\. Not attempted, nothing sent for them \(2\): 2 "DY乘方2", 3 "DY乘方3"\./);
});

test('in a PREVIEW, and in the preview of targets before a run\'s first create, the batch has no window: nothing is written, so there is nothing to say — and none is left behind', async () => {
    const before = hooksNow();
    const seen = [];
    const pre = await go(overallCompactFlags(), freshOverallBatch(), { override: async ({ method, url }) => { if (method === 'POST' && url.pathname === P.nameExists) seen.push(await said()); return undefined; } });
    assert.equal(pre.code, 0, pre.err);
    assert.equal(seen.length, 3);
    assert.ok(seen.every((lines) => lines.length === 0), 'no hook in a preview');
    const sweep = [];
    let names = 0;
    const run = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: async ({ method, url }) => {
        if (method === 'POST' && url.pathname === P.nameExists) { names += 1; if (names <= 3) sweep.push(await said()); }
        return undefined;
    } });
    assert.equal(run.code, 0, run.err);
    assert.ok(sweep.every((lines) => mine(lines).length === 0), 'no batch line while the targets are only being previewed');
    assert.equal(hooksNow(), before);
});

test('a run that is refused up front or stopped, or that raised an error, leaves no hook behind; neither does a run whose terminal is gone', async () => {
    const before = hooksNow();
    const cases = {
        'refused up front': [freshOverallBatch({ takenNames: new Set(['DY乘方1']) }), RUN],
        'stopped by a refusal': [freshOverallBatch({ createModes: ['ok', 'refuse'] }), RUN],
        'stopped by a wall': [freshOverallBatch({ createModes: ['wall'] }), PAUSE],
        'stopped by a wall without the pause': [freshOverallBatch({ createModes: ['ok', 'wall'] }), RUN],
        'a create whose answer is lost': [freshOverallBatch({ createModes: ['lost'] }), RUN],
        'completed': [freshOverallBatch(), PAUSE],
    };
    for (const [why, [state, extra]] of Object.entries(cases)) {
        await go([...overallCompactFlags(), ...extra], state);
        assert.equal(hooksNow(), before, why);
    }
    let reads = 0;
    await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY乘方2') { reads += 1; if (reads === 2) throw new TypeError('boom'); }
        return undefined;
    } });
    assert.equal(hooksNow(), before, 'a plain error in a target');
    // a hook whose terminal is gone says nothing and throws nothing
    const state = freshOverallBatch();
    const hold = holdNth(state, 'create', 1);
    const run = go([...overallCompactFlags(), ...RUN], state);
    await hold.arrivedWithin();
    for (const hook of interruptRegistry().hooks) {
        await assert.doesNotReject(Promise.resolve().then(() => hook({ write: () => { throw new Error('EPIPE'); } })));
    }
    hold.release();
    assert.equal((await run).code, 0);
    assert.equal(hooksNow(), before);
});

test('the line carries no account, shop, token or request: only the caller\'s names, the plan ids and the commands', async () => {
    const state = freshOverallBatch();
    const hold = holdNth(state, 'create', 2);
    const run = go([...overallCompactFlags(), ...PAUSE, '--aavid', AAVID, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    await hold.arrivedWithin();
    const text = (await said()).join('');
    assert.ok(text.length > 0);
    assert.doesNotMatch(text, new RegExp(`${AAVID}|${SHOP}|FAKE-TOKEN|FAKE-SESSION|gfversion|a_bogus|cookie`, 'i'));
    hold.release();
    await run;
});

test('at the ceiling the line is still one bounded line: 20 targets, the 11th in flight', async () => {
    const state = freshOverallBatch();
    const hold = holdNth(state, 'create', 11);
    const run = go([...overallCompactFlags({ '--products-each': PRODUCTS.slice(0, 20).join(','), '--name-template': `DY${'名'.repeat(40)}{n}` }), ...RUN, '--wait-between', '0'], state);
    assert.equal(await hold.arrivedWithin(), true);
    const line = mine(await said())[0];
    assert.equal(line.indexOf('\n'), line.length - 1);
    assert.ok(line.length < 5000, `${line.length} characters`);
    assert.match(line, /Made by this batch before that \(10\)/);
    assert.match(line, /Not attempted, nothing sent for them \(9\)/);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
});
