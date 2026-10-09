import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    P, PRODUCTS, compactFlags, createsOf, freshBatch, makeGoBatch, noSecrets, pausesOf, planIdOf, writeRequests,
} from './qianchuan-create-batch-helpers.mjs';
import { copyOf, tamperWith, tamperedBatch } from './qianchuan-create-batch-tamper.mjs';

// What the batch BELIEVES of what the single command says (the review's F2 and F3), end to end through the real dispatcher, the real batch command and the real single command — with the
// single command's result altered on its way to the batch (test/qianchuan-create-batch-tamper.mjs), because a fake platform cannot make the single command say these things today:
//   - a target the batch does not count as a verified success although every row of its run reads VERIFIED_SUCCESS (the batch's own rule is stricter than the rows): the exit code and the
//     overall verdict never read kinder than the stop, even for the LAST (or only) target, which has no later FAILED row to say otherwise;
//   - a run that reports an anomaly (the request that left is not the one previewed, the page may have sent it twice) is not a verified success: the next target would repeat it before anyone
//     read it; the batch stops there and lists what the run could not account for, the target named;
//   - a preview that comes back with an exit code: 76 / 77 / 79 end the run where it is (as a thrown stop does), any other code is not a create a run would send.
// Every id, name and number here is made up.

const batch = await tamperedBatch();
const go = makeGoBatch(batch);
const RUN = ['--execute', '--wait-between', '0'];
const PAUSE = [...RUN, '--pause-after-create'];
const OTHER_PLAN = '1000000000000000999';

/** Alters the result of the n-th EXECUTED run of the single command (the previews are not counted) with `change(copy)`; every other result is left as it is. */
const inRun = (n, change) => {
    let runs = 0;
    return (done, opts) => {
        if (opts.execute !== true) return undefined;
        runs += 1;
        if (runs !== n) return undefined;
        const copy = copyOf(done);
        change(copy);
        return copy;
    };
};
/** The same for the n-th PREVIEW. */
const inPreview = (n, change) => {
    let previews = 0;
    return (done, opts) => {
        if (opts.execute === true) return undefined;
        previews += 1;
        if (previews !== n) return undefined;
        const copy = copyOf(done);
        change(copy);
        return copy;
    };
};
const statuses = (r) => r.json().targets.map((t) => t.status);
const stopLines = (r) => r.err.split('\n').filter((l) => l.startsWith('[BATCH_STOPPED]'));
const pauseNamesAnotherPlan = (done) => { done.result.pauseAfterCreate.planId = OTHER_PLAN; };

// ---- F2: the exit code and the overall verdict never read kinder than the stop ----------------------------------------------------------------------------------------------------------------

test('the LAST target is not counted as verified by the batch\'s rules (its pause block names another plan) although every row of its run reads VERIFIED_SUCCESS: the batch stopped there, so exit 1, overall UNCERTAIN, not complete, said loudly (review F2)', async () => {
    const r = await tamperWith(inRun(3, pauseNamesAnotherPlan), () => go([...compactFlags(), ...PAUSE], freshBatch()));
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'NOT_VERIFIED']);
    assert.ok(res.items.every((i) => i.outcome === 'VERIFIED_SUCCESS'), 'the rows are the single command\'s own, and all of them read VERIFIED_SUCCESS');
    assert.equal(res.items.length, 6);
    assert.equal(res.overall, 'UNCERTAIN', 'a roll-up of VERIFIED rows would have said VERIFIED');
    assert.deepEqual(res.batchSummary, { total: 3, created: 3, paused: 2, notAttempted: 0, blocked: 0, errors: 0, stoppedAt: 3, refusedUpFront: false, complete: false });
    assert.equal(res.targets[2].contradicted, true, 'the run says VERIFIED, the batch does not agree');
    assert.match(res.targets[2].why, /^the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: the pause is not verified/);
    assert.equal(stopLines(r).length, 1, r.err);
    assert.match(stopLines(r)[0], /^\[BATCH_STOPPED\] Stopped at target 3 of 3 \("DY批量3"\): the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: the pause is not verified/);
    assert.match(stopLines(r)[0], new RegExp(`ITS PLAN EXISTS \\(${planIdOf(3)}\\)`));
    assert.match(r.err, /^\[WRITE_UNCERTAIN\] not every target was written and confirmed/m);
    // the contradiction is listed among what the run could not account for, the target named
    assert.deepEqual(res.anomalies, [`target 3: ${res.targets[2].why}`]);
    assert.match(r.err, /^note: target 3: the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success/m);
    // what was sent is what the three targets asked: three creates and three pauses, nothing more, nothing cleaned up
    assert.equal(createsOf(r).length, 3);
    assert.equal(pausesOf(r).length, 3);
    assert.deepEqual(res.goOn.notAttempted, []);
    assert.equal(res.goOn.stoppedTarget.n, 3);
    assert.deepEqual(res.exists.map((e) => [e.n, e.adId]), [1, 2, 3].map((k) => [k, planIdOf(k)]));
    noSecrets(r);
});

test('the same for a batch of ONE target, and without --pause-after-create (a run that counts no write although its rows say VERIFIED): the stop is the only thing that can say it, and it does', async () => {
    const one = await tamperWith(inRun(1, pauseNamesAnotherPlan), () => go([...compactFlags({ '--products-each': PRODUCTS[0] }), ...PAUSE], freshBatch()));
    assert.equal(one.code, 1, one.err);
    assert.equal(one.json().overall, 'UNCERTAIN');
    assert.deepEqual([one.json().batchSummary.stoppedAt, one.json().batchSummary.complete], [1, false]);
    assert.equal(createsOf(one).length, 1);
    const noWrite = await tamperWith(inRun(1, (done) => { done.result.platformWrites = 0; }), () => go([...compactFlags({ '--products-each': PRODUCTS[0] }), ...RUN], freshBatch()));
    assert.equal(noWrite.code, 1, noWrite.err);
    assert.equal(noWrite.json().overall, 'UNCERTAIN');
    assert.match(noWrite.json().targets[0].why, /it counts 0 write\(s\), 1 expected/);
    assert.equal(noWrite.json().targets[0].status, 'NOT_VERIFIED');
});

test('a target in the MIDDLE that the batch does not count: exit 1, the next target is NOT_ATTEMPTED and not one request is made for it', async () => {
    const r = await tamperWith(inRun(2, pauseNamesAnotherPlan), () => go([...compactFlags(), ...PAUSE], freshBatch()));
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 2);
    assert.equal(r.factory.sent.filter((s) => s.path === P.productDetail && JSON.parse(s.body).productIds.includes(PRODUCTS[2])).length, 1, 'the third target was previewed and never read again');
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'FAILED']);
    assert.equal(r.json().overall, 'PARTIAL');
});

test('a batch that is clean does not read UNCERTAIN: when no target stops it the verdict stays VERIFIED, exit 0, and no anomaly is listed (the guard of the two tests above)', async () => {
    const r = await tamperWith(() => undefined, () => go([...compactFlags(), ...PAUSE], freshBatch()));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.overall, res.batchSummary.complete, res.batchSummary.stoppedAt], ['VERIFIED', true, null]);
    assert.equal(res.anomalies, undefined);
    assert.ok(res.targets.every((t) => t.result.sentAsDescribed === true && t.result.anomalies === undefined), 'a clean run of the single command says it sent what it described, and lists no anomaly');
    assert.ok(res.targets.every((t) => t.contradicted === undefined));
});

// ---- F2: a preview that comes back with an exit code --------------------------------------------------------------------------------------------------------------------------------------------

test('a PREVIEW that comes back (not thrown) with exit 76, 77 or 79 ends the run where it is, like a thrown stop: that code, no result, the later targets not previewed, nothing sent', async () => {
    const kinds = {
        76: [{ kind: 'wall', requestSent: false, message: 'a verification wall met by the preview' }, /^\[RISK_CONTROL\] .*a verification wall met by the preview\n(.*\n)*hint: Stop sending requests to this platform and do not retry/m],
        77: [{ kind: 'login', requestSent: false, message: 'the platform says the login is gone' }, /^\[SESSION_EXPIRED\] .*the platform says the login is gone/m],
        79: [null, /^\[IDENTITY_MISMATCH\] .*exit 79/m],
    };
    for (const [code, [stop, words]] of Object.entries(kinds)) {
        for (const extra of [[], ['--execute']]) {
            const r = await tamperWith(inPreview(2, (done) => { done.exitCode = Number(code); if (stop) done.result.stop = { ...stop, writeSent: false }; }), () => go([...compactFlags(), ...extra, '--wait-between', '0'], freshBatch()));
            const label = `exit ${code}${extra.length ? ' in a run' : ' in a preview'}`;
            assert.equal(r.code, Number(code), `${label}: ${r.err}`);
            assert.equal(r.out, '', `${label}: no result`);
            assert.match(r.err, words, label);
            assert.deepEqual(writeRequests(r), [], label);
            assert.equal(r.factory.sent.filter((s) => s.path === P.productDetail).length, 2, `${label}: targets 1 and 2 were previewed, the third never`);
        }
    }
});

test('a PREVIEW that comes back with any other exit code is not a create a run would send: that target is BLOCKED and says so, the others are previewed, a preview exits 0 and a run is refused up front with nothing sent', async () => {
    const preview = await tamperWith(inPreview(2, (done) => { done.exitCode = 1; }), () => go(compactFlags(), freshBatch()));
    assert.equal(preview.code, 0, preview.err);
    const res = preview.json();
    assert.deepEqual(statuses(preview), ['WOULD_CREATE', 'BLOCKED', 'WOULD_CREATE']);
    assert.deepEqual(res.targets[1].blocked, ['the preview of the single command ended with exit 1, not 0']);
    assert.equal(res.batchSummary.executable, false);
    assert.match(preview.err, /^\[PREVIEW_BLOCKED\] a run with --execute would send NOTHING: 1 target\(s\) would be refused/m);
    const run = await tamperWith(inPreview(2, (done) => { done.exitCode = 1; }), () => go([...compactFlags(), ...RUN], freshBatch()));
    assert.equal(run.code, 1, run.err);
    assert.deepEqual(writeRequests(run), []);
    assert.deepEqual(statuses(run), ['NOT_ATTEMPTED', 'BLOCKED', 'NOT_ATTEMPTED']);
    assert.match(run.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 2 \("DY批量2"\): the preview of the single command ended with exit 1, not 0\./m);
});

// ---- F3: a run that reports an anomaly is not a verified success --------------------------------------------------------------------------------------------------------------------------------

const REQUEST_DIFFERS = 'the request the command described (request) is not the request that was sent: they differ in body.budget';
const SENT_TWICE = 'the page\'s network events show the write request more than once (same method, URL and parameters): the page may have sent it twice; what the read-back shows is what counts';

test('a run whose request left differently from the one previewed (sentAsDescribed false, with its anomalies) stops the batch at that target BEFORE the next one repeats it: one create, exit 1, and the anomalies are the batch\'s own, the target named (review F3)', async () => {
    const r = await tamperWith(inRun(1, (done) => { done.result.sentAsDescribed = false; done.result.anomalies = [REQUEST_DIFFERS, SENT_TWICE]; }), () => go([...compactFlags(), ...RUN], freshBatch()));
    assert.equal(r.code, 1, r.err);
    assert.equal(createsOf(r).length, 1, 'the second create was never sent: the next target would have repeated what the first did');
    assert.deepEqual(statuses(r), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    const res = r.json();
    assert.equal(res.overall, 'PARTIAL');
    assert.deepEqual(res.batchSummary.complete, false);
    assert.match(res.targets[0].why, /the request that left is not the request that was previewed \(sentAsDescribed is false\)/);
    // the batch lists what the run could not account for (its own anomalies first, then why the batch does not count the target), each with the target named
    assert.deepEqual(res.anomalies.slice(0, 2), [`target 1: ${REQUEST_DIFFERS}`, `target 1: ${SENT_TWICE}`]);
    assert.equal(res.anomalies.length, 3);
    assert.match(res.anomalies[2], /^target 1: the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: .*sentAsDescribed is false/);
    assert.match(r.err, new RegExp(`^note: target 1: ${REQUEST_DIFFERS.replace(/[()]/g, '\\$&')}$`, 'm'));
    assert.equal(stopLines(r).length, 1);
    assert.deepEqual(res.targets[0].result.anomalies, [REQUEST_DIFFERS, SENT_TWICE], 'the single command\'s own result is kept as it was');
    assert.equal(res.targets[0].result.sentAsDescribed, false);
    assert.deepEqual(res.exists.map((e) => [e.n, e.adId]), [[1, planIdOf(1)]], 'the plan exists and the way back lists it');
    assert.equal(res.goOn.stoppedTarget.n, 1);
    noSecrets(r);
});

test('any anomaly stops the batch, not only a request that differs: "the page may have sent it twice" at the SECOND target — the first is created, the third is not attempted', async () => {
    for (const extra of [RUN, PAUSE]) {
        const r = await tamperWith(inRun(2, (done) => { done.result.anomalies = [SENT_TWICE]; }), () => go([...compactFlags(), ...extra], freshBatch()));
        assert.equal(r.code, 1, r.err);
        assert.deepEqual(statuses(r), [extra === PAUSE ? 'CREATED_AND_PAUSED' : 'CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED'], extra.join(' '));
        assert.equal(createsOf(r).length, 2, extra.join(' '));
        assert.match(r.json().targets[1].why, /^the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: it reports 1 anomaly \(the page's network events show the write request more than once/);
        assert.deepEqual(r.json().anomalies.slice(0, 1), [`target 2: ${SENT_TWICE}`]);
    }
});

test('an anomaly list that is not a list is no clean run either, an empty one is: the batch believes nothing it cannot read', async () => {
    const odd = await tamperWith(inRun(1, (done) => { done.result.anomalies = 'something'; }), () => go([...compactFlags(), ...RUN], freshBatch()));
    assert.equal(odd.code, 1, odd.err);
    assert.deepEqual(statuses(odd), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.match(odd.json().targets[0].why, /its anomalies are not a list/);
    const empty = await tamperWith(inRun(1, (done) => { done.result.anomalies = []; }), () => go([...compactFlags(), ...RUN], freshBatch()));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(statuses(empty), ['CREATED', 'CREATED', 'CREATED']);
    assert.equal(empty.json().anomalies, undefined);
});
