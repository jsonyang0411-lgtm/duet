import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productCmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { PAUSE_KINDS, PAUSE_OPTION, interruptLine } from '../src/commands/qianchuan/pause-after-create.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import {
    clockOf, makeGoPause, makeHold, product,
} from './qianchuan-pause-helpers.mjs';

// What an interrupt says while `--pause-after-create` has a plan that may be ON: one line of this option's own (src/interrupt.mjs hooks), next to the generic line the write base prints while a write
// request is in flight. The states: the create in flight; the create answered and the pause not yet handed over (a gap with nothing awaited in it — it is looked at through the clock the run reads
// at both ends of it); the pause in flight; the pause answered and no read yet showing the plan off; the create answered without an id. After a read shows the plan off, or when the run is over,
// the option says nothing. Every id, name and number here is made up.

const { PLAN_ID, NAME } = product;
const go = makeGoPause(productCmd, 'plan-create-uni-product');
const argv = [...product.flags(), '--execute', `--${PAUSE_OPTION}`];
const mine = (lines) => lines.filter((l) => l.startsWith(`[INTERRUPTED] --${PAUSE_OPTION}:`));
const base = (lines) => lines.filter((l) => l.startsWith('[INTERRUPTED] a write request of this run was in flight'));
const hooksNow = () => interruptRegistry().hooks.length;
const registrations = () => interruptRegistry().registrations;
const LOOKUP = PAUSE_KINDS.product.lookup;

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

// ---- the words -------------------------------------------------------------------------------------------------------------------------------------------------------------

test('interruptLine: one line for each state the plan may be ON in — what is known, that the pause will NOT be sent by this process, and the exact commands — and nothing for any other state', () => {
    const lines = Object.fromEntries(['create-in-flight', 'create-no-id', 'created', 'pause-in-flight', 'pause-not-confirmed'].map((phase) => [phase, interruptLine({ phase, adId: PLAN_ID, lookup: LOOKUP })]));
    for (const [phase, line] of Object.entries(lines)) {
        assert.ok(line.startsWith(`[INTERRUPTED] --${PAUSE_OPTION}: `), phase);
        assert.equal(line.indexOf('\n'), line.length - 1, `${phase}: one line, its only line break the last character`);
        assert.match(line, /do NOT create again before looking|This tool made no retry/, phase);
    }
    assert.match(lines['create-in-flight'], /the create request of this run was in flight: if the platform applied it, the plan EXISTS and is ON, and the pause .* will NOT be sent by this process/);
    assert.ok(lines['create-in-flight'].includes(LOOKUP));
    assert.ok(lines['create-in-flight'].includes('qianchuan plan-switch --id <its id> --to off'));
    assert.match(lines['create-no-id'], /its answer names no plan id this run could use, so NO pause was sent: THE PLAN MAY BE ON/);
    assert.ok(lines['create-no-id'].includes(LOOKUP));
    assert.match(lines.created, new RegExp(`plan ${PLAN_ID} WAS CREATED \\(the create was answered\\) and its pause has not been handed to the platform; this process is stopping, so it will NOT be sent: THE PLAN IS ON`));
    assert.match(lines['pause-in-flight'], new RegExp(`plan ${PLAN_ID} was created and its pause request was in flight; it may or may not have been applied: THE PLAN MAY BE ON`));
    assert.match(lines['pause-not-confirmed'], new RegExp(`plan ${PLAN_ID} was created and its pause was sent, but no read has shown the plan OFF yet: THE PLAN MAY BE ON`));
    for (const phase of ['created', 'pause-in-flight', 'pause-not-confirmed']) {
        assert.ok(lines[phase].includes(`qianchuan plan-switch --id ${PLAN_ID} --to off`), `${phase}: the exact command that pauses it`);
        assert.ok(lines[phase].includes(`qianchuan campaign-detail --id ${PLAN_ID}`), `${phase}: the command that reads it`);
    }
    assert.equal(interruptLine({ phase: null }), null);
    assert.equal(interruptLine({ phase: 'something-else' }), null);
    assert.equal(interruptLine({}), null);
});

// ---- the states, through a real run ---------------------------------------------------------------------------------------------------------------------------------------

test('the CREATE in flight: the option says the plan may exist and ON and that the pause will not follow, next to the write base\'s own line — and the run goes on as if nothing had been asked', async () => {
    const before = hooksNow();
    const state = product.fresh();
    const hold = makeHold(state, 'create');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    const lines = await said();
    assert.equal(mine(lines).length, 1);
    assert.equal(base(lines).length, 1, 'the write base prints its own generic line for the request in flight');
    assert.equal(mine(lines)[0], interruptLine({ phase: 'create-in-flight', lookup: LOOKUP }));
    assert.match(base(lines)[0], /endpoint: ad\/create/);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(hooksNow(), before, 'both windows are closed at the end');
});

test('BETWEEN the two writes: the create is answered and the pause is not handed over — the option says the plan WAS CREATED, is ON and the pause will not be sent; looked at through the clock the run reads at both ends of the gap', async () => {
    const before = hooksNow();
    const clock = clockOf();
    const at = {};
    // the clock is read right after the create's answer was taken (call 1) and right before the pause is handed over (call 2): the hooks are run in that very turn
    clock.onCall[1] = () => { at.answered = saidNow(); };
    clock.onCall[2] = () => { at.beforePause = saidNow(); };
    const r = await go(argv, product.fresh(), { now: clock });
    assert.equal(r.code, 0, r.err);
    const want = interruptLine({ phase: 'created', adId: PLAN_ID, lookup: LOOKUP });
    assert.deepEqual(at.answered, [want], 'at the create\'s answer: only this option speaks (the write base\'s window for the create is closed)');
    assert.deepEqual(at.beforePause, [want], 'just before the pause is handed over: the same');
    assert.equal(at.answered.length, 1);
    assert.equal(hooksNow(), before);
});

test('the PAUSE in flight: the option says the plan may be ON and gives the commands, next to the write base\'s line for the pause\'s request (its endpoint and the plan)', async () => {
    const before = hooksNow();
    const state = product.fresh();
    const hold = makeHold(state, 'pause');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    const lines = await said();
    assert.deepEqual(mine(lines), [interruptLine({ phase: 'pause-in-flight', adId: PLAN_ID, lookup: LOOKUP })]);
    assert.equal(base(lines).length, 1);
    assert.match(base(lines)[0], /endpoint: batch_update_operation \(pause after create\)\)/);
    assert.match(base(lines)[0], new RegExp(`it covers 1 target\\(s\\): ${PLAN_ID}\\.`));
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before);
});

test('the pause ANSWERED and no read shows the plan off yet: the option says the plan MAY BE ON until a read does (and the write base has nothing in flight)', async () => {
    const before = hooksNow();
    const state = product.fresh();
    const hold = makeHold(state, 'detail');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    const lines = await said();
    assert.deepEqual(lines, [interruptLine({ phase: 'pause-not-confirmed', adId: PLAN_ID, lookup: LOOKUP })]);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before);
});

test('R2 — the pause was SENT but what came of it is UNKNOWN (its answer cannot be read, so no read of the plan was made): an interrupt during the create\'s read-back still says the plan MAY BE ON', async () => {
    const before = hooksNow();
    const state = product.fresh({ pause: 'bignum' });
    const hold = makeHold(state, 'detail'); // the first read of a plan is the CREATE's: the pause's answer could not be read, so the pause was not read back
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    assert.deepEqual(await said(), [interruptLine({ phase: 'pause-not-confirmed', adId: PLAN_ID, lookup: LOOKUP })]);
    hold.release();
    const r = await run;
    assert.equal(r.code, 1);
    assert.equal(r.json().pauseAfterCreate.planState, 'unknown');
    assert.equal(hooksNow(), before, 'and the window is closed when the run is over');
});

test('once a read shows the plan OFF the option says nothing — also while the create\'s own read-back is in flight', async () => {
    const before = hooksNow();
    const state = product.fresh();
    const first = makeHold(state, 'detail');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await first.arrivedWithin(), true, 'the held request reached the platform');
    const second = makeHold(state, 'detail');
    first.release();
    assert.equal(await second.arrivedWithin(), true, 'the held request reached the platform'); // the create's read-back is on its way; the pause's read has shown the plan off
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 1);
    assert.deepEqual(await said(), [], 'nothing is in flight and nothing may be ON');
    assert.equal(hooksNow(), before, 'the window was closed when the read showed the plan off');
    second.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
});

test('a pause that did not work keeps the window open to the end of the run: the plan is ON, and an interrupt during the create\'s read-back says so', async () => {
    const before = hooksNow();
    const state = product.fresh({ pause: 'refuse' });
    const first = makeHold(state, 'detail');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await first.arrivedWithin(), true, 'the held request reached the platform');
    const second = makeHold(state, 'detail');
    first.release();
    assert.equal(await second.arrivedWithin(), true, 'the held request reached the platform');
    assert.deepEqual(await said(), [interruptLine({ phase: 'pause-not-confirmed', adId: PLAN_ID, lookup: LOOKUP })]);
    second.release();
    const r = await run;
    assert.equal(r.code, 1);
    assert.equal(hooksNow(), before, 'and it is closed when the run is over');
});

test('the create answered WITHOUT a usable id: the option says no pause was sent, the plan MAY BE ON, and where to look — while the lookup by name is in flight', async () => {
    const before = hooksNow();
    const state = product.fresh({ write: 'noid' });
    const hold = makeHold(state, 'list');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    const lines = await said();
    assert.deepEqual(lines, [interruptLine({ phase: 'create-no-id', lookup: LOOKUP })]);
    hold.release();
    const r = await run;
    assert.equal(r.code, 1);
    assert.equal(hooksNow(), before);
});

test('the create\'s answer is lost: the plan may exist, so the option keeps speaking until the run is over', async () => {
    const before = hooksNow();
    const state = product.fresh({ write: 'lost' });
    const hold = makeHold(state, 'list');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    assert.deepEqual(await said(), [interruptLine({ phase: 'create-no-id', lookup: LOOKUP })]);
    hold.release();
    await run;
    assert.equal(hooksNow(), before);
});

// ---- no hook is left behind, and none is made for a run that sends nothing ------------------------------------------------------------------------------------------------

test('no run leaves a hook behind — a good run, a pause that failed, a wall, a refused create, a create that never left — and a run that sends nothing makes none', async () => {
    const before = hooksNow();
    for (const [label, state] of [
        ['a good run', product.fresh()], ['a refused pause', product.fresh({ pause: 'refuse' })], ['a wall at the pause', product.fresh({ pause: 'wall' })], ['a wall at the create', product.fresh({ write: 'wall' })],
        ['a refused create', product.fresh({ write: 'refuse' })], ['a create that never left', product.fresh({ write: 'notsent' })], ['a lost create', product.fresh({ write: 'lost' })], ['a pause that is lost', product.fresh({ pause: 'lost' })],
    ]) {
        await go(argv, state, { now: clockOf() });
        assert.equal(hooksNow(), before, label);
    }
    // a run that sends nothing never registers one: a preview, a blocked create, a usage error
    const registered = registrations();
    await go([...product.flags(), `--${PAUSE_OPTION}`], product.fresh());
    await go(argv, product.fresh({ takenNames: new Set([NAME]) }));
    await go([...argv, '--bid', 'sideways'], product.fresh());
    assert.equal(registrations(), registered, 'no hook was registered by any of them');
    assert.equal(hooksNow(), before);
});

test('the interrupt line holds no request, header, cookie, token or page text: only fixed words, the plan id and the commands', async () => {
    const state = product.fresh();
    const hold = makeHold(state, 'pause');
    const run = go([...argv, '--expect-shop-id', product.SHOP, '--expect-aavid', product.AAVID], state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    const lines = await said();
    for (const line of lines) {
        assert.doesNotMatch(line, new RegExp(`${product.AAVID}|${product.SHOP}|FAKE-TOKEN|FAKE-SESSION|objectID|optType|qc-auth|X-CSRFToken`), line);
        assert.doesNotMatch(line, new RegExp(NAME), 'not even the plan\'s name');
    }
    hold.release();
    await run;
});

test('a REFUSED create leaves no window: the platform said no, no plan is expected, and an interrupt during the lookup that follows says nothing of this option', async () => {
    const before = hooksNow();
    const state = product.fresh({ write: 'refuse' });
    const hold = makeHold(state, 'list');
    const run = go(argv, state, { now: clockOf() });
    assert.equal(await hold.arrivedWithin(), true, 'the held request reached the platform');
    assert.deepEqual(mine(await said()), []);
    hold.release();
    const r = await run;
    assert.equal(r.code, 1);
    assert.equal(hooksNow(), before);
});
