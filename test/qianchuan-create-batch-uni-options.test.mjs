import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { P, checkAnswer, compactFlags, createsOf, diagnosisAnswer, freshBatch, makeGoBatch, pausesOf, writeRequests } from './qianchuan-create-batch-helpers.mjs';

// THE OPTIONS OF 2026-10-16 ON THE 全域 BATCH. --skip-unpreviewable, --read-retries and --max-targets are options of the whole command; without them the 全域 batch is what it was (the differential test
// against main 981b019 holds that, byte for byte), and with them it does what they say. Every id, name and number here is made up.

const go = makeGoBatch(batch);
const statuses = (r) => r.json().targets.map((t) => t.status);
const PAUSE = ['--execute', '--pause-after-create', '--wait-between', '0'];
const NAME_CHECK_BROKEN = { status_code: -1, message: "Cannot read properties of undefined (reading 'status')" };
/** Answers the second name check with the platform's exception, once. */
const brokenOnce = () => { let n = 0; return (req) => { if (req.url.pathname === P.checkText) { n += 1; if (n === 2) return NAME_CHECK_BROKEN; } return undefined; }; };

test('--skip-unpreviewable on the 全域 batch: the target whose name is taken is SKIPPED, the others are created and paused, the batch is never VERIFIED and exits 1', async () => {
    const state = freshBatch();
    state.takenNames.add('DY批量2');
    const r = await go([...compactFlags(), ...PAUSE, '--skip-unpreviewable'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'SKIPPED', 'CREATED_AND_PAUSED']);
    assert.equal(createsOf(r).length, 2);
    assert.equal(pausesOf(r).length, 2);
    assert.notEqual(r.json().overall, 'VERIFIED');
    assert.equal(r.json().batch.skipUnpreviewable, true);
    assert.deepEqual(r.json().goOn.skipped.map((s) => s.n), [2]);
});

test('--skip-unpreviewable does not skip a batch the quota refuses: the quota is read for EVERY target (3 targets, 1 place left), nothing is sent, and the refusal says the quota refuses it', async () => {
    const state = freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '2' }), check: checkAnswer({ totalQuota: '2', usedQuota: '1' }) } });
    state.takenNames.add('DY批量2');
    const r = await go([...compactFlags(), ...PAUSE, '--skip-unpreviewable'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(writeRequests(r), []);
    assert.match(r.err, /the quota refuses the batch|The quota refuses the batch|refused before anything is created/);
});

test('--read-retries 2 on the 全域 batch (its default is 0): a name check that answers -1 once is asked again after 2.5 s and the preview is clean, the result counts the retry', async () => {
    const r = await go([...compactFlags(), '--read-retries', '2'], freshBatch(), { override: brokenOnce() });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().batch.readRetries.retried, 1);
    assert.deepEqual(r.waits, [2500]);
});

test('--read-retries 0, and no option at all, on the 全域 batch: the same stumble ends that target\'s preview as it always did (PREVIEW_ERROR, exit 1) and the result has no readRetries', async () => {
    for (const extra of [[], ['--read-retries', '0']]) {
        const r = await go([...compactFlags(), ...extra], freshBatch(), { override: brokenOnce() });
        assert.equal(r.code, 1, extra.join(' '));
        assert.deepEqual(statuses(r), ['WOULD_CREATE', 'PREVIEW_ERROR', 'WOULD_CREATE']);
        assert.equal(Object.hasOwn(r.json().batch, 'readRetries'), false);
        assert.deepEqual(r.waits, []);
    }
});

test('--max-targets on the 全域 batch is in the result as the ceiling, and its error names the ceiling of the run and where it came from', async () => {
    const r = await go([...compactFlags(), '--max-targets', '2'], freshBatch());
    assert.equal(r.code, 2);
    assert.match(r.err, /the batch has 3 targets; at most 2 per run \(a judgment, not a platform limit: .* For more plans run more batches\. The ceiling of this run, 2, was set with --max-targets \(the default is 20\): whoever raises it takes the judgment above over\.\)/);
    const ok = await go([...compactFlags(), '--max-targets', '30'], freshBatch());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().batch.ceiling, 30);
    const plain = await go([...compactFlags()], freshBatch());
    assert.equal(plain.json().batch.ceiling, 20);
});
