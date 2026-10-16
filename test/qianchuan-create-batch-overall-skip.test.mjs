import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { AAVID, SHOP, noSecrets } from './qianchuan-create-batch-helpers.mjs';
import {
    P, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, pausesOf, planIdOf, writeRequests,
} from './qianchuan-create-batch-overall-helpers.mjs';

// --skip-unpreviewable: a target whose PREVIEW does not pass — BLOCKED by a page rule or the platform, or raised an error the read retries did not cure — is left out and listed, and the others are created as usual;
// without the option one such target refuses the whole batch (what the batch always did). A batch that left a target out is never VERIFIED and never exits 0. Nothing is sent for a skipped target, not a
// write and not a read beyond its preview. Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const SKIP = ['--skip-unpreviewable'];
const RUN = ['--execute'];
const PAUSE = ['--execute', '--pause-after-create'];
const statuses = (r) => r.json().targets.map((t) => t.status);
const taken = (...names) => { const state = freshOverallBatch(); for (const n of names) state.takenNames.add(n); return state; };

test('without the option ONE target that would be refused refuses the batch: nothing is sent (the behavior the option changes)', async () => {
    const r = await go([...overallCompactFlags(), ...RUN], taken('DY乘方2'));
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['NOT_ATTEMPTED', 'BLOCKED', 'NOT_ATTEMPTED']);
    assert.deepEqual(writeRequests(r), []);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent/m);
    assert.equal(Object.hasOwn(r.json().batch, 'skipUnpreviewable'), false);
    assert.equal(Object.hasOwn(r.json().batchSummary, 'skipped'), false);
});

test('with the option the target that would be refused is SKIPPED and the others are created: two creates and two pauses, the skipped one asked for nothing more, exit 1 and a verdict that is not VERIFIED', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...SKIP], taken('DY乘方2'));
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'SKIPPED', 'CREATED_AND_PAUSED']);
    assert.equal(createsOf(r).length, 2);
    assert.equal(pausesOf(r).length, 2);
    const res = r.json();
    assert.equal(res.platformWrites, 4);
    assert.notEqual(res.overall, 'VERIFIED');
    assert.equal(res.overall, 'PARTIAL');
    assert.deepEqual([res.batchSummary.total, res.batchSummary.created, res.batchSummary.paused, res.batchSummary.skipped, res.batchSummary.notAttempted, res.batchSummary.complete], [3, 2, 2, 1, 0, false]);
    assert.equal(res.batch.skipUnpreviewable, true);
    const skipped = res.targets[1];
    assert.deepEqual([skipped.n, skipped.name, skipped.status, skipped.wasStatus, skipped.planExists, skipped.platformWrites], [2, 'DY乘方2', 'SKIPPED', 'BLOCKED', false, 0]);
    assert.match(skipped.why, /^skipped \(--skip-unpreviewable\): its preview says it would be refused: .*计划名称重复/);
    assert.ok(skipped.blocked.length >= 1, 'the preview\'s reasons are kept');
    // the rows: the skipped target is a FAILED row that was not sent, and says so
    const row = res.items.find((i) => i.targetId === 'target-2');
    assert.deepEqual([row.outcome, row.notSent], ['FAILED', true]);
    assert.match(row.detail, /skipped \(--skip-unpreviewable\).*nothing was sent for it/);
    // what exists: the two plans; the skipped target has none
    assert.deepEqual(res.exists.map((e) => [e.n, e.adId, e.planState]), [[1, planIdOf(1), 'off'], [3, planIdOf(2), 'off']]);
    assert.equal(res.wayBack.delete.length, 2);
    // the way on: the skipped target as a plan file for this scene
    assert.deepEqual(res.goOn.skipped.map((s) => [s.n, s.name, s.wasStatus]), [[2, 'DY乘方2', 'BLOCKED']]);
    assert.equal(res.goOn.skippedAgreement.targets.length, 1);
    assert.equal(res.goOn.skippedAgreement.targets[0].name, 'DY乘方2');
    assert.deepEqual(res.goOn.notAttempted, []);
    assert.equal(res.goOn.stoppedTarget, null);
    assert.match(r.err, /^\[BATCH_SKIPS\] --skip-unpreviewable: 1 target\(s\) will NOT be created — target 2 \("DY乘方2"\): /m);
    assert.match(r.err, /1 left out \(--skip-unpreviewable: see goOn\.skipped\)/);
    noSecrets(r);
});

test('the pace follows the targets that are created: nothing is waited for before the first of them, even when target 1 is the one left out', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...SKIP], taken('DY乘方1'));
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['SKIPPED', 'CREATED', 'CREATED']);
    assert.deepEqual(r.waits, [2500], 'one wait: between the two plans that were created');
});

test('a target whose preview RAISES an error that the read retries do not cure is skipped too (wasStatus PREVIEW_ERROR) — the first batch\'s name check that answered -1 for good', async () => {
    let n = 0;
    const r = await go([...overallCompactFlags(), ...RUN, ...SKIP, '--wait-between', '0'], freshOverallBatch(), { override: (req) => {
        if (req.url.pathname !== P.checkText) return undefined;
        n += 1;
        return n >= 2 && n <= 4 ? { status_code: -1, message: "Cannot read properties of undefined (reading 'status')" } : undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'SKIPPED', 'CREATED']);
    assert.equal(r.json().targets[1].wasStatus, 'PREVIEW_ERROR');
    assert.match(r.json().targets[1].why, /its preview raised an error: .*-1/);
    assert.equal(createsOf(r).length, 2);
    assert.equal(r.json().batch.readRetries.gaveUp, 1);
    assert.equal(r.json().goOn.skipped[0].wasStatus, 'PREVIEW_ERROR');
});

test('when no target would be created the run is refused as before: nothing is sent, [BATCH_REFUSED], and nothing is skipped (there is nothing left to create)', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...SKIP], taken('DY乘方1', 'DY乘方2', 'DY乘方3'));
    assert.equal(r.code, 1);
    assert.deepEqual(writeRequests(r), []);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: 3 target\(s\) cannot be created as they stand/m);
    assert.doesNotMatch(r.err, /\[BATCH_SKIPS\]/);
    assert.deepEqual(statuses(r), ['BLOCKED', 'BLOCKED', 'BLOCKED']);
});

test('a preview with the option: the targets that would be refused are shown as they are (BLOCKED), the batch is executable when one would be created, and a note says what a run would do', async () => {
    const r = await go([...overallCompactFlags(), ...SKIP], taken('DY乘方2'));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(statuses(r), ['WOULD_CREATE', 'BLOCKED', 'WOULD_CREATE']);
    assert.equal(r.json().batchSummary.executable, true);
    assert.match(r.err, /^\[PREVIEW_SKIPS\] a run with --execute would leave out 1 target\(s\) whose preview does not pass \(--skip-unpreviewable\) and create 2/m);
    assert.doesNotMatch(r.err, /\[PREVIEW_BLOCKED\]/);
    // without the option the same preview says it would send nothing
    const plain = await go(overallCompactFlags(), taken('DY乘方2'));
    assert.equal(plain.json().batchSummary.executable, false);
    assert.match(plain.err, /^\[PREVIEW_BLOCKED\]/m);
});

test('with the option and nothing to skip the run is the same run: every target created, VERIFIED, exit 0, goOn null — only batch.skipUnpreviewable and batchSummary.skipped 0 tell the option was on', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...SKIP], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.equal(r.json().batchSummary.skipped, 0);
    assert.equal(r.json().goOn, null);
    assert.equal(r.json().batchSummary.complete, true);
    assert.doesNotMatch(r.err, /BATCH_SKIPS/);
});

test('a skip and a stop in one run: target 1 skipped, target 2 stopped by the platform\'s refusal, target 3 not attempted — goOn names the skipped target and the not attempted one apart', async () => {
    const state = taken('DY乘方1');
    state.createModes = ['refuse']; // (the modes count the creates that are SENT: target 2's is the first)
    const r = await go([...overallCompactFlags(), ...RUN, ...SKIP, '--wait-between', '0'], state);
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['SKIPPED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.deepEqual(r.json().goOn.skipped.map((s) => s.n), [1]);
    assert.deepEqual(r.json().goOn.notAttempted.map((s) => s.n), [3]);
    assert.equal(r.json().goOn.stoppedTarget.n, 2);
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m);
    assert.equal(createsOf(r).length, 1, 'only target 2 was ever sent');
});

test('a wall, a lost login and another login still end the run at once with the option on: skipping is for previews that did not pass, never for a stop', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...SKIP], freshOverallBatch(), { override: (req) => (req.url.pathname === P.checkText && req.url.searchParams.get('text') === 'DY乘方2' ? { __raw: { sent: true, status: 429, responseURL: req.url.href, contentType: 'application/json', text: '{}', headerNames: [] } } : undefined) });
    assert.equal(r.code, 76);
    assert.deepEqual(writeRequests(r), []);
    assert.ok(![AAVID, SHOP].some((x) => (r.out + r.err).includes(x)));
});
