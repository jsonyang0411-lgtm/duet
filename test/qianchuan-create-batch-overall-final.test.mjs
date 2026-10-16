import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { EXISTING_OVERALL, PATHS2 } from './qianchuan-create-overall-helpers.mjs';
import { P, PRODUCTS, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, pausesOf, withStranger, writeRequests } from './qianchuan-create-batch-overall-helpers.mjs';
import { scratch } from './qianchuan-create-batch-helpers.mjs';

// THE PATHS OF THE BATCH'S ONE COMPARISON (--compare-listings per-batch) that decide its verdict: the baseline read before the first send (a read that fails, a plan in two tables), the final read after the last
// create (a plan changed, a plan filed in a 全域 view, a read that fails for good, rows that are late, a total that lags), and what the batch says when it leaves targets out. Every id, name and number here is
// made up.

const go = makeGoBatchOverall(batch);
const PAUSE = ['--execute', '--pause-after-create'];
const FAST = ['--wait-between', '0'];
const ONCE = ['--compare-listings', 'per-batch'];
const statuses = (r) => r.json().targets.map((t) => t.status);
const rawStatus = (req, status, text = '') => ({ __raw: { sent: true, status, responseURL: req.url.href, contentType: 'text/plain', text, headerNames: [] } });
const isListRead = (req) => req.url.pathname === PATHS2.listSummary || req.url.pathname === P.list;
/** A total one short of the rows for every read of the 乘方 table made while a plan of the run exists, for good. */
const lagForGood = (rows, s) => (Object.keys(s.plans).length > 0 ? rows - 1 : rows);
const SOMEONE = { id: '1000000000000009901', name: '别人新建的乘方计划' };

test('a plan of the account CHANGED in the middle (its budget, by the third create) is named by the final check: CHANGED_WITH_SIDE_EFFECT, not verified, exit 1', async () => {
    const state = freshOverallBatch({ afterCreate: (s) => { if (s.createCalls === 3) s.overallListed.find((row) => row.id === EXISTING_OVERALL).budget = '99900000'; } });
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], state);
    const check = r.json().listingCheck;
    assert.equal(r.code, 1, r.err);
    assert.equal(check.verified, false);
    assert.deepEqual(check.otherPlans.changed.map((c) => [c.id, c.fields]), [[EXISTING_OVERALL, ['budget']]]);
    assert.equal(r.json().items.at(-1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(r.err, /^\[OTHER_PLANS_CHANGED\] after the batch's last create .* changed \(1000000000000000701: /m);
});

test('every plan made is filed by the platform in a 全域 view instead of the 乘方 table: the check says so and the batch is not VERIFIED', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ placement: 'uni' }));
    const check = r.json().listingCheck;
    assert.equal(r.code, 1, r.err);
    assert.equal(check.verified, false);
    assert.ok(check.plans.every((p) => p.listedInUni.length > 0 && p.listedInOverall === false), 'each plan is listed in a 全域 view and not in the 乘方 table');
    assert.ok(check.unmet.some((u) => /the platform put the plan in the 全域 table/.test(u)));
});

test('the final read fails for good with HTTP 515 (not a wall): after its retries the batch still prints what it made, the check says it was NOT made and with which code, exit 1', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: (req, s) => (isListRead(req) && s.createCalls >= 3 && s.pauseCalls >= 3 ? rawStatus(req, 515) : undefined),
    });
    const res = r.json();
    assert.equal(r.code, 1, r.err);
    assert.deepEqual([res.listingCheck.made, res.listingCheck.error.code], [false, 'HTTP_STATUS']);
    assert.equal(res.batchSummary.listingCheck, 'NOT_MADE');
    assert.equal(createsOf(r).length, 3);
    assert.equal(res.batch.readRetries.gaveUp, 1, 'the read was asked again twice and gave up once');
    assert.match(r.err, /^\[BATCH_LISTINGS\] /m);
});

test('a read of the BASELINE that stumbles once (HTTP 515) is asked again after 2.5 s: the batch goes on and is verified', async () => {
    let n = 0;
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: (req) => { if (isListRead(req)) { n += 1; if (n === 1) return rawStatus(req, 515); } return undefined; },
    });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, [2500]);
    assert.equal(r.json().batch.readRetries.retried, 1);
    assert.equal(createsOf(r).length, 3);
});

test('a read of the BASELINE that fails for good (HTTP 515, after its two retries) refuses the batch WITH a result — nothing was sent, every target NOT_ATTEMPTED, the previews are in it, exit 1 — instead of ending in a crash with no output', async () => {
    const file = `${scratch()}/result.json`;
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE, '--out', file], freshOverallBatch(), { override: (req) => (isListRead(req) ? rawStatus(req, 515) : undefined) });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(writeRequests(r), [], 'nothing was sent');
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: the plan listings could not be read \(HTTP_STATUS: /m);
    assert.ok(fs.existsSync(file), '--out was written: there is a result');
    const res = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(res.targets.map((t) => t.status), ['NOT_ATTEMPTED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.ok(res.targets.every((t) => t.result !== undefined), 'each target\'s preview is kept');
    assert.equal(Object.hasOwn(res, 'listingCheck'), false);
    assert.equal(res.batch.readRetries.gaveUp, 1);
});

test('a plan listed in TWO tables before the first send refuses the batch: nothing is sent', async () => {
    const state = freshOverallBatch();
    state.uniListed.push({ id: EXISTING_OVERALL, name: '原有乘方计划甲' });
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(writeRequests(r), []);
    assert.match(r.err, /hold a plan in two tables at once/);
});

test('with a total that lags for good the FINAL read is the whole list by the count (the rows before the first send and the plans made): read once, no wait, verified, and it says settledByCount', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ summaryTotal: lagForGood }));
    const check = r.json().listingCheck;
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, []);
    assert.deepEqual([check.verified, check.reads.reads, check.reads.settledByCount.length], [true, 1, 1]);
});

test('with a total that lags and SOMEBODY ELSE\'s plan listed during the batch (more rows than expected) the old rule holds: the whole schedule of waits, then the check is not verified', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood });
    let first = true;
    const r = await go([...overallCompactFlags(), ...PAUSE, '--wait-between', '1', ...ONCE], state, { onSleep: (ms, s) => { if (first) { first = false; s.overallListed.push(SOMEONE); } } });
    const check = r.json().listingCheck;
    assert.equal(r.code, 1, r.err);
    assert.equal(check.verified, false);
    assert.deepEqual(check.otherPlans.added, [SOMEONE.id], 'the other plan is told as added, never as a deviation');
});

test('a plan DELETED by the platform and somebody else\'s plan listed at the same time make the row COUNT equal the expectation, but the plan is still named missing: the fingerprints decide, not the count', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood, afterCreate: (s) => { if (s.createCalls === 3) s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL).concat([SOMEONE]); } });
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], state);
    const check = r.json().listingCheck;
    assert.equal(r.code, 1, r.err);
    assert.equal(check.verified, false);
    assert.deepEqual(check.otherPlans.missing.map((m) => m.id), [EXISTING_OVERALL]);
});

test('the ROWS are late too (the 乘方 table does not list the plans for the first reads, the lag of 2026-10-12): the final read waits until EVERY plan of the batch is listed, then the check is verified', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ overallLag: 4 }));
    const check = r.json().listingCheck;
    assert.equal(r.code, 0, r.err);
    assert.ok(check.reads.reads > 1, 'the final read was repeated until the plans were listed');
    assert.deepEqual([check.verified, check.plans.map((p) => p.listedInOverall)], [true, [true, true, true]]);
});

test('--skip-unpreviewable with a baseline that refuses: the refusal stands alone — the line that says the others are created as usual is not said, nothing was sent, the left-out target is told in the refusal', async () => {
    const state = freshOverallBatch({ summaryTotal: (rows) => rows + 1 }); // a total that says more than the rows: the baseline is not complete
    state.takenNames.add('DY乘方2');
    const r = await go([...overallCompactFlags(), '--execute', ...FAST, ...ONCE, '--skip-unpreviewable'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(writeRequests(r), []);
    assert.doesNotMatch(r.err, /\[BATCH_SKIPS\]/);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: the plan listings were not all read to their end before the first send/m);
    assert.equal(statuses(r)[1], 'BLOCKED', 'target 2 is shown as the preview found it');
});

test('--skip-unpreviewable: a run that created every other target says which were left out and which plan file runs them — goOn.skippedAgreement — and goOn.agreement is empty because every other target was attempted', async () => {
    const state = freshOverallBatch();
    state.takenNames.add('DY乘方2');
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE, '--skip-unpreviewable'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'SKIPPED', 'CREATED_AND_PAUSED']);
    const goOn = r.json().goOn;
    assert.deepEqual(goOn.skipped.map((s) => s.n), [2]);
    assert.equal(goOn.skippedAgreement.targets.length, 1);
    assert.deepEqual(goOn.agreement.targets, []);
    assert.match(goOn.how, /the targets a run with --skip-unpreviewable left out are in goOn\.skippedAgreement .* run the file you need, not both/);
    assert.equal(r.json().listingCheck.verified, true, 'the comparison is made for the two plans that were made');
    assert.deepEqual(r.json().listingCheck.plans.map((p) => p.n), [1, 3]);
    assert.ok(PRODUCTS.length >= 3);
});

// ---- every way a create can end, and the size of a batch ------------------------------------------------------------------------------------------------------------------------------------------------

for (const mode of ['refuse-applied', 'noid', 'noid-lost', 'lost', 'lost-nothing', 'empty', 'ignored', 'stranger']) {
    for (const pause of [true, false]) {
        test(`per-batch, target 2's create ends as '${mode}' (${pause ? 'with' : 'without'} --pause-after-create): a result is printed, the batch is never exit 0 or VERIFIED, nothing crashes, and the check names only plans that exist`, async () => {
            const state = mode === 'stranger' ? withStranger() : freshOverallBatch();
            state.createModes = [undefined, mode];
            const r = await go([...overallCompactFlags(), ...(pause ? PAUSE : ['--execute']), ...FAST, ...ONCE], state);
            const res = r.json();
            assert.notEqual(r.code, 0, r.err);
            assert.notEqual(res.overall, 'VERIFIED');
            assert.doesNotMatch(r.err, /\[INTERNAL\]/);
            for (const p of res.listingCheck?.plans ?? []) assert.ok(Object.hasOwn(state.plans, p.adId) || p.adId === state.strangerId, `the check names plan ${p.adId}, which exists`);
        });
    }
}

test('per-batch WITHOUT --pause-after-create: every plan is created ON and read back on its own detail, the final check verifies — exit 0, no pause was sent', async () => {
    const r = await go([...overallCompactFlags(), '--execute', ...FAST, ...ONCE], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(r.json().listingCheck.verified, true);
    assert.equal(pausesOf(r).length, 0);
});

test('a batch of 25 targets with --max-targets 25, compared per-batch: every plan created and paused, the one check verified for all 25, the ceiling is in the result', async () => {
    const many = overallCompactFlags({ '--products-each': PRODUCTS.slice(0, 25).join(','), '--max-targets': '25' });
    const r = await go([...many, ...PAUSE, ...FAST, ...ONCE], freshOverallBatch());
    assert.equal(r.code, 0, r.err.slice(-600));
    assert.equal(createsOf(r).length, 25);
    assert.equal(pausesOf(r).length, 25);
    assert.deepEqual([r.json().listingCheck.verified, r.json().listingCheck.plans.length, r.json().batch.ceiling], [true, 25, 25]);
});
