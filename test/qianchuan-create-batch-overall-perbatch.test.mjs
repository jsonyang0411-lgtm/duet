import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { interruptLine } from '../src/commands/qianchuan/create-batch-report.mjs';
import { compareListingsOf } from '../src/commands/qianchuan/create-batch-listings.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { LISTINGS, comparePlans, fingerprintOf, listingOf, snapshotOf } from '../src/commands/qianchuan/create-listings-overall.mjs';
import { EXISTING_OVERALL } from './qianchuan-create-overall-helpers.mjs';
import {
    P, PRODUCTS, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, pausesOf, planIdOf, raw, writeRequests,
} from './qianchuan-create-batch-overall-helpers.mjs';

// --compare-listings per-batch: the six plan listings are read ONCE before the first send and ONCE after the last create, patiently, and compared plan by plan; every target reads back its own plan's detail and
// its pause as before and reads no listing. The cost is that a plan that goes away in the middle is seen at the END — the batch is then not VERIFIED. Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const ONCE = ['--compare-listings', 'per-batch'];
const PAUSE = ['--execute', '--pause-after-create'];
const FAST = ['--wait-between', '0'];
const statuses = (r) => r.json().targets.map((t) => t.status);
const LONG_WAITS = [2500, 4000, 6000, 10000, 15000, 20000, 30000];
const listReads = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === P.list).length;

test('--compare-listings: per-target (the default, also spelled) or per-batch for --scene overall; anything else, and any use of it on the 全域 batch, is a usage error before anything is made', async () => {
    const overall = { name: 'overall' };
    assert.equal(compareListingsOf({}, overall), 'per-target');
    assert.equal(compareListingsOf({ 'compare-listings': 'per-target' }, overall), 'per-target');
    assert.equal(compareListingsOf({ 'compare-listings': 'per-batch' }, overall), 'per-batch');
    for (const bad of ['', 'batch', 'per-Batch', 'once', 'per-batch ']) assert.throws(() => compareListingsOf({ 'compare-listings': bad }, overall), /--compare-listings is per-target .* or per-batch/, JSON.stringify(bad));
    for (const v of ['per-batch', 'per-target']) assert.throws(() => compareListingsOf({ 'compare-listings': v }, { name: 'uni' }), /--compare-listings is for --scene overall/, v);
    for (const argv of [[...overallCompactFlags(), '--compare-listings', 'x'], [...overallCompactFlags({ '--scene': 'uni' }), '--compare-listings', 'per-batch']]) {
        const r = await go(argv, freshOverallBatch());
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.factory.sent.length, 0);
        assert.equal(r.factory.made, 0);
    }
});

test('a batch compared per-batch reads the listings ONCE before the first send and ONCE after the last create: every target verified, the check verified, and far fewer listing reads than the same batch compared per target', async () => {
    const once = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch());
    assert.equal(once.code, 0, once.err);
    assert.equal(once.json().overall, 'VERIFIED');
    assert.deepEqual(statuses(once), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.equal(createsOf(once).length, 3);
    assert.equal(pausesOf(once).length, 3);
    const each = await go([...overallCompactFlags(), ...PAUSE, ...FAST], freshOverallBatch());
    assert.equal(each.code, 0, each.err);
    assert.ok(listReads(once) <= listReads(each) / 2, `per-batch ${listReads(once)} listing page reads, per-target ${listReads(each)}`);
    const res = once.json();
    assert.equal(res.batch.compareListings, 'per-batch');
    assert.equal(Object.hasOwn(each.json().batch, 'compareListings'), false);
    assert.equal(Object.hasOwn(each.json(), 'listingCheck'), false);
    const check = res.listingCheck;
    assert.deepEqual([check.mode, check.made, check.verified, check.unmet], ['per-batch', true, true, []]);
    assert.deepEqual(check.plans.map((p) => [p.n, p.adId, p.listedInOverall, p.listedInUni]), [[1, planIdOf(1), true, []], [2, planIdOf(2), true, []], [3, planIdOf(3), true, []]]);
    assert.deepEqual([check.otherPlans.compared, check.otherPlans.complete, check.otherPlans.missing, check.otherPlans.changed, check.otherPlans.added], [true, true, [], [], []], 'the three plans made are excepted, not "added"');
    assert.equal(check.after.planCount, check.baseline.planCount + 3);
    assert.equal(check.reads.settled, true);
    assert.deepEqual([res.batchSummary.listingCheck, res.batchSummary.complete], ['VERIFIED', true]);
    const last = res.items.at(-1);
    assert.deepEqual([last.targetKind, last.targetId, last.outcome], ['batch', 'batch-listings', 'VERIFIED_SUCCESS']);
    // each target read back its own plan and no listing
    for (const t of res.targets) {
        assert.deepEqual([t.result.readBack.placement, t.result.readBack.otherPlans, t.result.readBack.listingReads], [{ deferred: true }, { deferred: true }, null], `target ${t.n}`);
        assert.equal(t.result.reads.planListings.readByBatch, true);
        assert.equal(t.result.reads.planListings.beforeSend.planCount, check.baseline.planCount, 'the baseline is the batch\'s');
        assert.equal(t.createVerified, true);
    }
    assert.ok(!once.err.includes('[BATCH_LISTINGS]'));
    assert.match(once.err, /^note: --compare-listings per-batch: the six plan listings were read once \(\d+ plans\)/m);
});

test('a plan of the account that goes away IN THE MIDDLE of the batch is seen at the END: the batch creates every target, each target is a verified success on its own detail, and the check — hence the batch — is not VERIFIED, with the plan named', async () => {
    const state = freshOverallBatch({ afterCreate: (s) => { if (s.createCalls >= 2) s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } });
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED'], 'the batch did not stop: that is what per-batch gives up');
    assert.equal(createsOf(r).length, 3);
    const res = r.json();
    assert.notEqual(res.overall, 'VERIFIED');
    assert.equal(res.overall, 'UNCERTAIN');
    assert.equal(res.listingCheck.verified, false);
    assert.deepEqual(res.listingCheck.otherPlans.missing.map((m) => m.id), [EXISTING_OVERALL]);
    assert.match(res.listingCheck.unmet.join(' '), new RegExp(`plan ${EXISTING_OVERALL} listed before the first send is no longer listed`));
    assert.equal(res.items.at(-1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual([res.batchSummary.listingCheck, res.batchSummary.complete], ['NOT_VERIFIED', false]);
    assert.match(r.err, /^\[OTHER_PLANS_CHANGED\] after the batch's last create \(the plan listings were compared once, --compare-listings per-batch\), 1 plan listed before the batch's first send is no longer listed \(1000000000000000701\)/m);
    assert.match(r.err, /This batch's verdict is not VERIFIED\./, 'worded for the batch: not "just before the send", not "after the create", not "this run"');
    assert.match(r.err, /^\[BATCH_LISTINGS\] the plan listings, compared once after the last create/m);
    assert.ok(res.anomalies.some((a) => a.startsWith('batch: ')), 'the reason is in the anomalies too');
});

test('a plan the platform never lists (the 商品乘方 table does not show it after the whole schedule of waits) leaves the batch not VERIFIED: each target is verified on its detail, the check is INDETERMINATE and says which plans are not listed', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ placement: 'none' }));
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.deepEqual(r.waits, LONG_WAITS, 'the one read waited the whole schedule, once for the batch');
    const check = r.json().listingCheck;
    assert.equal(check.verified, false);
    assert.deepEqual(check.plans.map((p) => p.listedInOverall), [false, false, false]);
    assert.match(check.unmet.join(' '), /the 商品乘方 table does not list plans 1000000000000000201, 1000000000000000202, 1000000000000000203/);
    assert.equal(r.json().items.at(-1).outcome, 'INDETERMINATE');
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('a baseline that cannot be completed refuses the batch before anything is sent: a listing whose total says more than its rows, read once before the first send', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ summaryTotal: (rows) => rows + 1 }));
    assert.equal(r.code, 1);
    assert.deepEqual(writeRequests(r), []);
    assert.deepEqual(statuses(r), ['NOT_ATTEMPTED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: the plan listings were not all read to their end before the first send: .*; whether the creates delete or change another plan could not be seen afterwards/m);
    assert.equal(Object.hasOwn(r.json(), 'listingCheck'), false);
});

test('a batch that stops (the platform refuses target 2\'s create) still compares the listings for the plan that exists: the check names what was made, the stop is the verdict', async () => {
    const state = freshOverallBatch();
    state.createModes = [undefined, 'refuse'];
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], state);
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    const check = r.json().listingCheck;
    assert.deepEqual([check.verified, check.plans.map((p) => p.adId)], [true, [planIdOf(1)]]);
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m);
    assert.notEqual(r.json().overall, 'VERIFIED');
});

test('a wall met by the final read ends the batch with 76 and the result is still printed — what was made, the way back, and a check that says it was not made', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), { override: (req, s) => (req.url.pathname === P.list && s.createCalls >= 3 && s.pauseCalls >= 3
        ? raw({ sent: true, status: 429, responseURL: req.url.href, contentType: 'application/json', text: '{}', headerNames: [] }) : undefined) });
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    const res = r.json();
    assert.deepEqual([res.listingCheck.made, res.listingCheck.verified, res.listingCheck.error.code], [false, false, 'RISK_CONTROL']);
    assert.equal(res.exists.length, 3);
    assert.equal(res.batchSummary.listingCheck, 'NOT_MADE');
    assert.equal(createsOf(r).length, 3);
});

test('a read of the final comparison that stumbles once (HTTP 515, empty body) is asked again and the check is still verified', async () => {
    let n = 0;
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), { override: (req, s) => {
        if (req.url.pathname !== P.list || s.createCalls < 3 || s.pauseCalls < 3) return undefined;
        n += 1;
        return n === 2 ? raw({ sent: true, status: 515, responseURL: req.url.href, contentType: 'text/plain', text: '', headerNames: [] }) : undefined;
    } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().listingCheck.verified, true);
    assert.equal(r.json().batch.readRetries.retried, 1);
});

test('a target left out (--skip-unpreviewable) does not disturb the comparison: the rows to expect are the baseline and the plans actually made', async () => {
    const state = freshOverallBatch();
    state.takenNames.add('DY乘方2');
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE, '--skip-unpreviewable'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'SKIPPED', 'CREATED_AND_PAUSED']);
    const check = r.json().listingCheck;
    assert.deepEqual([check.verified, check.plans.length, check.after.planCount - check.baseline.planCount], [true, 2, 2]);
});

test('comparePlans excepts every plan of `exceptIds` from "added", and any other new plan is still listed', () => {
    const row = (id, name) => ({ id, name, marGoal: 1, smartBidType: 0, budget: '1', budgetMode: 0, ecpRoi2Goal: 2.5, startTime: '1', endTime: '2', adOptType: 1, goods: [{ id: `30000000000000${id}` }] });
    const snap = (rows) => snapshotOf(LISTINGS.map((l, i) => listingOf({ ...l, rows: i === 0 ? rows : [], total: i === 0 ? rows.length : 0, complete: true })));
    const before = snap([row('1', 'a')]);
    const after = snap([row('1', 'a'), row('2', 'b'), row('3', 'c'), row('4', 'd')]);
    const o = comparePlans(before, after, { exceptIds: ['2', '3'] });
    assert.deepEqual(o.added, ['4']);
    assert.deepEqual(comparePlans(before, after, { exceptId: '2', exceptIds: ['3'] }).added, ['4']);
    assert.deepEqual(comparePlans(before, after, { exceptId: '2' }).added, ['3', '4'], 'the single command\'s own call is unchanged');
    assert.equal(fingerprintOf(row('1', 'a')).id, '1');
});

test('the interrupt line of the final read says the comparison was NOT made, and that the batch\'s creates are over (not that "every target is done": after a stop some were never attempted)', () => {
    const line = interruptLine({ phase: 'listings', n: 3, total: 3, name: null, made: [{ n: 1, name: 'x', adId: '1000000000000000201', planState: 'off' }], notAttempted: [] });
    assert.match(line, /stopped while the plan listings were being read for the batch's one comparison \(the batch's creates are over, nothing more is being sent\): the comparison with the plans listed before the first send was NOT made/);
    assert.doesNotMatch(line, /every target is done/);
    assert.match(line, /Made by this batch before that \(1\): 1 plan 1000000000000000201/);
    assert.ok(line.endsWith('\n') && line.indexOf('\n') === line.length - 1, 'one line');
    assert.ok(PRODUCTS.length >= 3);
});


/** What the batch's own interrupt hook says right now (the lines of the other windows are not of interest here). */
const hookSays = async () => {
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    return lines.filter((l) => l.startsWith('[INTERRUPTED] plan-create-batch:'));
};
const LISTINGS_LINE = /stopped while the plan listings were being read for the batch's one comparison \(the batch's creates are over, nothing more is being sent\): the comparison with the plans listed before the first send was NOT made/;

test('Ctrl-C while the final read of the listings is going on, through the batch\'s own interrupt hook: the line says the listings were being read and the comparison was NOT made — not "being read: nothing had been sent for it", which would contradict the plans it lists as made', async () => {
    const before = interruptRegistry().hooks.length;
    let said = null;
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: async (req, s) => { if (said === null && req.url.pathname === P.list && s.createCalls >= 3 && s.pauseCalls >= 3) said = await hookSays(); return undefined; },
    });
    assert.equal(r.code, 0, r.err);
    assert.ok(said !== null, 'the interrupt came while the final read was going on');
    assert.equal(said.length, 1, 'the batch\'s hook is still registered during the final read');
    assert.match(said[0], LISTINGS_LINE);
    assert.match(said[0], /Made by this batch before that \(3\): 1 plan 1000000000000000201 .* 2 plan 1000000000000000202 .* 3 plan 1000000000000000203/);
    assert.match(said[0], /Not attempted, nothing sent for them \(0\): none/);
    assert.doesNotMatch(said[0], /was being read: nothing had been sent for it/);
    assert.equal(interruptRegistry().hooks.length, before, 'the hook is gone when the batch is');
});

test('the same after a STOP: target 2 is refused, target 3 is never attempted, the final read is made for plan 1, and an interrupt during it names target 3 as not attempted', async () => {
    let summaries = 0;
    let said = null;
    const state = freshOverallBatch({ createModes: ['ok', 'refuse'] });
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], state, {
        // (target 2's own lookup after the refusal reads the 乘方 table first; the batch's final read starts with the second list-summary after the second create)
        override: async (req, s) => { if (said === null && s.createCalls >= 2 && req.url.pathname.endsWith('/list-summary') && (summaries += 1) === 2) said = await hookSays(); return undefined; },
    });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.ok(said !== null && said.length === 1);
    assert.match(said[0], LISTINGS_LINE);
    assert.match(said[0], /Made by this batch before that \(1\): 1 plan 1000000000000000201/);
    assert.match(said[0], /Not attempted, nothing sent for them \(1\): 3 "DY乘方3"/);
});
