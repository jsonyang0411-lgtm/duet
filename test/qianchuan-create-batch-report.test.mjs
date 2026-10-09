import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { OUTCOME, summarize } from '../src/outcome.mjs';
import { COMPACT_FLAGS, planTargets } from '../src/commands/qianchuan/create-batch-plan.mjs';
import {
    STATUS, anomaliesOf, batchSummaryOf, deletePlan, errorBlock, existsOf, failedBlock, goOnOf, interruptLine, itemsOf, notAttemptedBlock, oneLine, previewBlock, previewStop, readExecuted, readPlan,
    readPreview, refusedLine, rollUpOf, sentBlock, stoppedLine, switchOff, wayBackOf,
} from '../src/commands/qianchuan/create-batch-report.mjs';
import { targetsOf } from '../src/commands/qianchuan/plan-delete.mjs';
import { AWEME, PRODUCTS, fileTarget, planFile } from './qianchuan-create-batch-helpers.mjs';

// What the batch makes of the results of the single command (create-batch-report.mjs): PURE — results in, words and data out. The results here are hand-made in the shape the single command's
// result has (the command's own tests run the real thing); the point is what the batch BELIEVES: VERIFIED only when every condition holds together. Every id, name and number is made up.

const ADID = '1000000000000000201';
const planTargetsOf = (n) => planTargets({ agreement: planFile({ targets: Array.from({ length: n }, (_, i) => fileTarget(i + 1)) }) }).targets;
const [T1, T2, T3] = planTargetsOf(3);

/** The rows of a create (and a pause) the way the single command's result holds them. */
const row = (outcome, extra = {}) => ({ targetKind: 'adId', targetId: 'new-1', outcome, detail: `${outcome} detail`, currentValue: '(not created yet)', desiredValue: 'x', unlocated: false, blocked: false, ...extra });
/** A verified executed result of the single command; `over` replaces fields. */
const verifiedResult = (over = {}) => ({
    executed: true, overall: 'VERIFIED', platformWrites: 1, items: [row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' }, ...over,
});
const verifiedWithPause = (over = {}) => verifiedResult({
    platformWrites: 2, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.VERIFIED_SUCCESS, { targetId: ADID })],
    pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true, planId: ADID }, ...over,
});
const done = (result, exitCode = 0) => ({ exitCode, result });

test('a target is VERIFIED only when everything holds together: exit 0, an executed run, overall VERIFIED, a plan id, the create row VERIFIED_SUCCESS — and, with the pause asked, the pause row and the plan read as off', () => {
    const base = readExecuted(done(verifiedResult()), { pauses: false });
    assert.equal(base.verified, true);
    assert.deepEqual([base.adId, base.planExists, base.planState, base.createVerified, base.platformWrites], [ADID, true, 'on', true, 1]);
    assert.match(base.planStateBasis, /--pause-after-create was not asked: nothing here paused it/);
    const paused = readExecuted(done(verifiedWithPause()), { pauses: true });
    assert.equal(paused.verified, true);
    assert.deepEqual([paused.planState, paused.pauseVerified, paused.platformWrites], ['off', true, 2]);
    // each condition alone, broken
    const broken = {
        'exit 1': readExecuted(done(verifiedResult(), 1), { pauses: false }),
        'not an executed run': readExecuted(done(verifiedResult({ executed: false })), { pauses: false }),
        'overall PARTIAL': readExecuted(done(verifiedResult({ overall: 'PARTIAL' })), { pauses: false }),
        'overall UNCERTAIN': readExecuted(done(verifiedResult({ overall: 'UNCERTAIN' })), { pauses: false }),
        'no plan id': readExecuted(done(verifiedResult({ created: null })), { pauses: false }),
        'an id that is not an id': readExecuted(done(verifiedResult({ created: { adId: '0123' } })), { pauses: false }),
        'an id that is a number': readExecuted(done(verifiedResult({ created: { adId: 1000000000000000201 } })), { pauses: false }),
        'the create row accepted only': readExecuted(done(verifiedResult({ items: [row(OUTCOME.ACCEPTED_UNVERIFIED)] })), { pauses: false }),
        'no writes recorded': readExecuted(done(verifiedResult({ platformWrites: 0 })), { pauses: false }),
        'the pause asked and the result has one write': readExecuted(done(verifiedResult()), { pauses: true }),
        'two rows and the pause block say both writes were made, but the count says one': readExecuted(done(verifiedWithPause({ platformWrites: 1 })), { pauses: true }),
        'the pause row not verified': readExecuted(done(verifiedWithPause({ items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.OBSERVED_DESIRED_STATE)] })), { pauses: true }),
        'the plan read as on': readExecuted(done(verifiedWithPause({ pauseAfterCreate: { status: 'PAUSE_NOT_CONFIRMED', planState: 'on', ok: false } })), { pauses: true }),
        'the pause block says not ok': readExecuted(done(verifiedWithPause({ pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: false } })), { pauses: true }),
        'the pause block names another plan': readExecuted(done(verifiedWithPause({ pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true, planId: '1000000000000000999' } })), { pauses: true }),
        'the pause block names no plan': readExecuted(done(verifiedWithPause({ pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true } })), { pauses: true }),
        'the pause block is missing': readExecuted(done(verifiedWithPause({ pauseAfterCreate: undefined })), { pauses: true }),
        'a result that is nothing': readExecuted({ exitCode: 0, result: null }, { pauses: false }),
        'no result object at all': readExecuted(undefined, { pauses: false }),
        'an exit code that is not a number': readExecuted({ exitCode: '0', result: verifiedResult() }, { pauses: false }),
    };
    for (const [why, read] of Object.entries(broken)) assert.equal(read.verified, false, why);
});

test('the plan state: with the pause asked it is what the pause block says (off / on / unknown); without, a created plan is ON by the platform\'s rule and nothing here paused it', () => {
    for (const planState of ['off', 'on', 'unknown']) {
        assert.equal(readExecuted(done(verifiedWithPause({ pauseAfterCreate: { status: 'X', planState, ok: false } })), { pauses: true }).planState, planState);
    }
    assert.equal(readExecuted(done(verifiedWithPause({ pauseAfterCreate: { status: 'X', planState: 'no-plan', ok: false } })), { pauses: true }).planState, 'unknown', 'no-plan is not a state of a plan that exists');
    assert.equal(readExecuted(done(verifiedWithPause({ pauseAfterCreate: { planState: 'nonsense' } })), { pauses: true }).planState, 'unknown');
    assert.equal(readExecuted(done(verifiedResult({ created: null, platformWrites: 1, items: [row(OUTCOME.INDETERMINATE)] })), { pauses: false }).planState, 'unknown');
});

test('does the plan exist: with an id yes; with no write at all no; the platform\'s own refusal of the create means by its word no; anything else after a write left is unknown', () => {
    const exists = (result, pauses = false) => readExecuted(done(result, 1), { pauses }).planExists;
    assert.equal(exists(verifiedResult({ overall: 'PARTIAL' })), true);
    assert.equal(exists({ executed: true, overall: 'FAILED', platformWrites: 0, items: [row(OUTCOME.FAILED, { notSent: true })], created: null }), false);
    assert.equal(exists({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED)], created: null }), false);
    for (const outcome of [OUTCOME.INDETERMINATE, OUTCOME.ACCEPTED_UNVERIFIED, OUTCOME.OBSERVED_DESIRED_STATE, OUTCOME.CHANGED_WITH_SIDE_EFFECT]) {
        assert.equal(exists({ executed: true, overall: 'UNCERTAIN', platformWrites: 1, items: [row(outcome)], created: null }), 'unknown', outcome);
    }
    assert.equal(exists({ executed: true, overall: 'UNCERTAIN', platformWrites: 1, items: [], created: null }), 'unknown', 'a write left and no row says what became of it');
});

test('the words of a stop: a wall or a login problem speaks for itself, else the first row that is not a verified success, else the pause block\'s reason, else the verdict', () => {
    const words = (result, exitCode = 1) => readExecuted(done(result, exitCode), { pauses: true }).words;
    assert.match(words({ executed: true, overall: 'UNCERTAIN', stop: { kind: 'wall', requestSent: true, message: 'rate limited' }, items: [row(OUTCOME.INDETERMINATE)] }, 76), /^rate limited$/);
    assert.match(words({ executed: true, overall: 'PARTIAL', items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.FAILED, { detail: 'the platform refused the pause' })] }), /the platform refused the pause/);
    assert.match(words({ executed: true, overall: 'FAILED', items: [], pauseAfterCreate: { reason: 'nothing to pause' } }), /nothing to pause/);
    assert.match(words({ executed: true, overall: 'FAILED', items: [] }), /the run ended FAILED \(exit 1\)/);
    assert.match(words({}), /the run ended without a verdict/);
    assert.equal(readExecuted(done(verifiedResult()), { pauses: false }).words, '', 'a verified target has nothing to explain');
    const long = readExecuted(done({ executed: true, overall: 'FAILED', items: [row(OUTCOME.FAILED, { detail: 'x'.repeat(1000) })] }, 1), { pauses: false }).words;
    assert.ok(long.length <= 241, 'bounded');
});

test('a preview is WOULD_CREATE only when it sent nothing, its create row is a preview that is not blocked, no page rule was named and — with the pause — the pause row is a preview too', () => {
    const would = { executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW)], blocked: [] };
    assert.deepEqual(readPreview(done(would), { pauses: false }), { would: true, blocked: [], exitCode: 0 });
    assert.equal(readPreview(done({ ...would, items: [row(OUTCOME.PREVIEW), row(OUTCOME.PREVIEW)] }), { pauses: true }).would, true);
    assert.equal(readPreview(done(would), { pauses: true }).would, false, 'the pause asked and no pause row: not a preview of what will be sent');
    const reasons = readPreview(done({ ...would, blocked: ['计划名称重复，请修改'], items: [row(OUTCOME.PREVIEW, { blocked: true })] }), { pauses: false });
    assert.deepEqual([reasons.would, reasons.blocked], [false, ['计划名称重复，请修改']]);
    assert.equal(readPreview(done({ ...would, items: [row(OUTCOME.PREVIEW, { blocked: true, detail: 'blocked: x; nothing would be sent' })] }), { pauses: false }).blocked[0], 'blocked: x; nothing would be sent');
    assert.equal(readPreview(done({ ...would, executed: true }), { pauses: false }).would, false, 'an executed run is not a preview');
    assert.equal(readPreview(done({ ...would, platformWrites: 1 }), { pauses: false }).would, false);
    assert.equal(readPreview(done({ ...would, items: [row(OUTCOME.FAILED)] }), { pauses: false }).would, false);
    assert.equal(readPreview(done(null), { pauses: false }).would, false);
    assert.match(readPreview(done(null), { pauses: false }).blocked[0], /did not read as a create that a run would send/);
});

test('a run that says it could not account for something is not a verified success: sentAsDescribed false, any anomaly, an anomaly list that is not a list (review F3) — each alone; an empty or absent list and sentAsDescribed true are clean', () => {
    const verifiedWith = (over, pauses = false) => readExecuted(done(pauses ? verifiedWithPause(over) : verifiedResult(over)), { pauses });
    for (const clean of [{}, { anomalies: [] }, { sentAsDescribed: true }, { sentAsDescribed: true, anomalies: [] }]) {
        const read = verifiedWith(clean);
        assert.deepEqual([read.verified, read.contradicted, read.unmet, read.words], [true, false, [], ''], JSON.stringify(clean));
    }
    const differs = verifiedWith({ sentAsDescribed: false });
    assert.deepEqual([differs.verified, differs.contradicted], [false, true]);
    assert.deepEqual(differs.unmet, ['the request that left is not the request that was previewed (sentAsDescribed is false)']);
    assert.equal(differs.words, 'the run reads as VERIFIED (exit 0), but this batch does not count the target as a verified success: the request that left is not the request that was previewed (sentAsDescribed is false)');
    const twice = verifiedWith({ anomalies: ['the page may have sent it twice', 'a second thing'] });
    assert.deepEqual([twice.verified, twice.contradicted, twice.unmet.length], [false, true, 1]);
    assert.match(twice.unmet[0], /^it reports 2 anomalies \(the page may have sent it twice, …\): it could not account for something, and the next target would repeat it before anyone reads it$/);
    assert.match(twice.words, /^the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: it reports 2 anomalies .*before anyone reads it$/, 'the whole sentence, not cut');
    assert.match(verifiedWith({ anomalies: ['one only'] }).unmet[0], /^it reports 1 anomaly \(one only\):/);
    const longOne = verifiedWith({ anomalies: ['x'.repeat(1000)] });
    assert.ok(longOne.unmet[0].length < 330, 'an anomaly is quoted at 140 characters');
    for (const odd of ['something', null, 7, { 0: 'a' }]) {
        const read = verifiedWith({ anomalies: odd });
        assert.deepEqual([read.verified, read.unmet], [false, ['its anomalies are not a list']], JSON.stringify(odd));
    }
    // the same with the pause asked; and an anomaly next to a pause that is not verified is one more thing that is unmet
    assert.equal(verifiedWith({ anomalies: ['x'] }, true).verified, false);
    const both = verifiedWith({ anomalies: ['x'], pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true, planId: '1000000000000000999' } }, true);
    assert.equal(both.unmet.length, 2);
});

test('"contradicted" is a run that reads as a success (exit 0, overall VERIFIED) which the batch does not count — and only that: a run that is itself not a success has its own words', () => {
    const asked = (over, exit = 0, pauses = false) => readExecuted(done(verifiedResult(over), exit), { pauses });
    // each condition of the batch alone, with a run that otherwise reads VERIFIED
    const alone = {
        'no plan id': asked({ created: null }),
        'no write counted': asked({ platformWrites: 0 }),
        'the pause asked and not made': asked({}, 0, true),
    };
    for (const [why, read] of Object.entries(alone)) {
        assert.deepEqual([read.verified, read.contradicted], [false, true], why);
        assert.match(read.words, /^the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: /, why);
    }
    assert.match(alone['no plan id'].words, /it names no plan id/);
    // a row that is not VERIFIED_SUCCESS speaks for itself: its own detail is the explanation, the batch's list says the same in its words
    const accepted = asked({ items: [row(OUTCOME.ACCEPTED_UNVERIFIED)] });
    assert.deepEqual([accepted.verified, accepted.contradicted, accepted.words], [false, true, 'ACCEPTED_UNVERIFIED detail']);
    assert.deepEqual(accepted.unmet, ['the row of the create is not VERIFIED_SUCCESS']);
    assert.match(alone['no write counted'].words, /it counts 0 write\(s\), 1 expected/);
    assert.match(alone['the pause asked and not made'].words, /it counts 1 write\(s\), 2 expected; the pause is not verified/);
    // a run that is not a success itself is not "contradicted": its rows and its stop speak
    for (const read of [asked({ overall: 'PARTIAL' }), asked({}, 1), asked({ executed: false, overall: 'PREVIEW_ONLY' }), asked({ overall: 'FAILED', items: [row(OUTCOME.FAILED, { detail: 'refused' })], created: null }, 1)]) {
        assert.deepEqual([read.verified, read.contradicted], [false, false]);
        assert.doesNotMatch(read.words, /this batch does not count/);
    }
    assert.match(asked({ overall: 'PARTIAL' }).words, /the run ended PARTIAL \(exit 0\)/);
    assert.match(asked({ overall: 'FAILED', items: [row(OUTCOME.FAILED, { detail: 'refused' })], created: null }, 1).words, /^refused$/);
    // a verified run has no explanation, and the explanation of a contradicted one is bounded
    assert.equal(asked({}).words, '');
    assert.ok(asked({ anomalies: ['y'.repeat(900)], sentAsDescribed: false }).words.length <= 401);
});

test('a preview is WOULD_CREATE only when it came back with exit 0: any other exit code is a reason, said first (a preview cannot fail, so the batch cannot read it as a create)', () => {
    const would = { executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW)], blocked: [] };
    for (const code of [1, 2, 76, 77, 79, 130]) {
        const read = readPreview(done(would, code), { pauses: false });
        assert.deepEqual([read.would, read.exitCode, read.blocked], [false, code, [`the preview of the single command ended with exit ${code}, not 0`]], `exit ${code}`);
    }
    const withNames = readPreview(done({ ...would, blocked: ['计划名称重复，请修改'], items: [row(OUTCOME.PREVIEW, { blocked: true })] }, 1), { pauses: false });
    assert.deepEqual(withNames.blocked, ['the preview of the single command ended with exit 1, not 0', '计划名称重复，请修改'], 'the exit code first, then the page\'s words');
    assert.equal(readPreview({ result: would }, { pauses: false }).would, false, 'no exit code at all is not exit 0');
    assert.equal(readPreview(done(would, 0), { pauses: false }).would, true);
});

test('a preview that CAME BACK with the exit code of a stop is turned into the error that stops the run (76 wall, 77 login, 79 another login); any other result is not a stop', () => {
    const stop = (message) => ({ kind: 'wall', requestSent: false, message, writeSent: false });
    const wall = previewStop(done({ stop: stop('a verification wall at 9300000000000001 (see https://x)') }, 76));
    assert.deepEqual([wall.code, wall.exitCode, wall instanceof Error], ['RISK_CONTROL', 76, true]);
    assert.match(wall.message, /^\[RISK_CONTROL\] the preview of a target came back with exit 76, which stops the batch where it is: a verification wall at <digits> \(see https:\/\/x\)$/);
    assert.match(wall.hint, /Stop sending requests to this platform and do not retry/);
    const login = previewStop(done({ stop: { ...stop('the login is gone'), kind: 'login' } }, 77));
    assert.deepEqual([login.code, login.exitCode], ['SESSION_EXPIRED', 77]);
    assert.match(login.message, /exit 77, which stops the batch where it is: the login is gone$/);
    const mismatch = previewStop(done({}, 79));
    assert.deepEqual([mismatch.code, mismatch.exitCode], ['IDENTITY_MISMATCH', 79]);
    assert.match(mismatch.message, /^\[IDENTITY_MISMATCH\] the preview of a target came back with exit 79, which stops the batch where it is$/);
    assert.match(previewStop(done({ stop: stop('x\n[INTERRUPTED] fake\u001b[31m') }, 76)).message, /: x \[INTERRUPTED\] fake \[31m$/, 'one line');
    for (const code of [0, 1, 2, 75, 78, 130, undefined, null, '76']) assert.equal(previewStop({ exitCode: code, result: {} }), null, String(code));
    assert.equal(previewStop(undefined), null);
});

test('the roll-up of the rows never reads kinder than the stop: a batch that stopped is UNCERTAIN at best, even when every row reads VERIFIED_SUCCESS (the last or only target has no later FAILED row)', () => {
    const ok = [row(OUTCOME.VERIFIED_SUCCESS)];
    assert.equal(rollUpOf(ok, { stopped: false }).overall, 'VERIFIED');
    const stopped = rollUpOf(ok, { stopped: true });
    assert.equal(stopped.overall, 'UNCERTAIN');
    assert.deepEqual([stopped.counts.VERIFIED_SUCCESS, stopped.wroteToPlatform], [1, true], 'the rest of the roll-up is the base\'s own');
    assert.equal(rollUpOf([row(OUTCOME.PREVIEW)], { stopped: true }).overall, 'UNCERTAIN', 'a verdict that exits 0 is not one for a batch that stopped');
    assert.equal(rollUpOf([row(OUTCOME.NO_CHANGE_NEEDED)], { stopped: true }).overall, 'UNCERTAIN');
    // what is not kind stays what it is
    for (const [rows, want] of [
        [[row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.FAILED, { notSent: true })], 'PARTIAL'],
        [[row(OUTCOME.FAILED)], 'FAILED'],
        [[row(OUTCOME.INDETERMINATE)], 'UNCERTAIN'],
        [[row(OUTCOME.STATE_CONFLICT)], 'REFUSED'],
    ]) assert.equal(rollUpOf(rows, { stopped: true }).overall, want);
    for (const stopped of [true, false]) assert.equal(rollUpOf([row(OUTCOME.FAILED, { notSent: true })], { stopped }).overall, 'FAILED');
    assert.equal(rollUpOf([row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.FAILED)], { stopped: false }).overall, 'PARTIAL');
    // the base turns UNCERTAIN into exit 1 with a warning of its own: a stopped batch whose rows are all VERIFIED cannot exit 0
    assert.equal(summarize(ok).overall, 'VERIFIED', 'the base alone says VERIFIED');
});

test('what the batch could not account for: each target\'s own anomalies with the target named, and why a target that reads as verified is not counted — in target order, bounded', () => {
    const [a, b, c, d] = planTargetsOf(4);
    const withAnomalies = (target, list) => sentBlock(target, done(verifiedResult({ anomalies: list })), { pauses: false });
    const first = withAnomalies(a, ['the request differs in body.budget', 'sent twice']);
    const clean = sentBlock(b, done(verifiedResult()), { pauses: false });
    const noRun = notAttemptedBlock(c, 'x');
    const failed = failedBlock(d, new Error('boom'), { mayHaveLeft: false });
    assert.equal(first.contradicted, true);
    assert.equal(Object.hasOwn(clean, 'contradicted'), false, 'only a contradicted block says so');
    assert.deepEqual(anomaliesOf([first, clean, noRun, failed]), [
        'target 1: the request differs in body.budget', 'target 1: sent twice', `target 1: ${first.why}`,
    ]);
    assert.deepEqual(anomaliesOf([clean, noRun, failed]), []);
    // a failed run's own anomalies are listed, it being no contradiction
    const refused = sentBlock(c, done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED)], created: null, anomalies: ['one'] }, 1), { pauses: false });
    assert.deepEqual([refused.contradicted, anomaliesOf([refused])], [undefined, ['target 3: one']]);
    // an entry is one bounded line; the list is bounded, and says how many it left out
    const long = anomaliesOf([withAnomalies(a, ['z\nz'.repeat(500)])]);
    assert.ok(long[0].length <= 'target 1: '.length + 601 && !long[0].includes('\n'));
    const many = anomaliesOf([withAnomalies(a, Array.from({ length: 40 }, (_, i) => `a${i}`)), withAnomalies(b, Array.from({ length: 40 }, (_, i) => `b${i}`))]);
    assert.equal(many.length, 51);
    assert.match(many[40], /^target 1: the run reads as VERIFIED \(exit 0\), but this batch does not count the target as a verified success: /, 'after its 40 own entries comes why target 1 is not counted');
    assert.equal(many[41], 'target 2: b0');
    assert.equal(many[49], 'target 2: b8');
    assert.equal(many[50], '(and 32 more anomalies of the targets, not listed here: they are in each target\'s result)', '82 entries (80 own + two contradictions), 50 shown');
});

test('the blocks: what every block has, and what each status adds', () => {
    const pre = previewBlock(T1, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW)], blocked: [] }), { pauses: false });
    assert.deepEqual([pre.n, pre.name, pre.source, pre.index, pre.aweme, pre.products, pre.bid, pre.note, pre.startsAtOnce, pre.status], [1, 'DY文件1', 'agreement', 1, AWEME, [PRODUCTS[0]], 'custom', null, false, STATUS.WOULD_CREATE]);
    const err = errorBlock(T2, Object.assign(new Error('[SCHEMA_MISMATCH] the answer has 9300000000000001 in it'), { code: 'SCHEMA_MISMATCH', exitCode: 1 }), { mask: (t) => t.replace(/\d{6,}/g, '<digits>') });
    assert.deepEqual([err.status, err.exitCode, err.error.code, err.error.message], [STATUS.PREVIEW_ERROR, 1, 'SCHEMA_MISMATCH', '[SCHEMA_MISMATCH] the answer has <digits> in it']);
    const ok = sentBlock(T1, done(verifiedWithPause()), { pauses: true });
    assert.deepEqual([ok.status, ok.adId, ok.planState, ok.createVerified, ok.pauseVerified, ok.planExists], [STATUS.CREATED_AND_PAUSED, ADID, 'off', true, true, true]);
    assert.equal(sentBlock(T1, done(verifiedResult()), { pauses: false }).status, STATUS.CREATED);
    const bad = sentBlock(T2, done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: 'refused: 日预算不满足要求' })], created: null }, 1), { pauses: true });
    assert.deepEqual([bad.status, bad.planExists, bad.createVerified, bad.why, bad.adId], [STATUS.NOT_VERIFIED, false, false, 'refused: 日预算不满足要求', null]);
    assert.equal(Object.hasOwn(ok, 'why'), false, 'a verified target has nothing to explain');
    const walled = sentBlock(T2, done({ executed: true, overall: 'UNCERTAIN', platformWrites: 1, stop: { kind: 'wall', requestSent: true, message: 'verification wall', writeSent: true }, items: [row(OUTCOME.INDETERMINATE)], created: null }, 76), { pauses: false });
    assert.deepEqual(walled.stop, { kind: 'wall', requestSent: true, message: 'verification wall' });
    assert.equal(walled.exitCode, 76);
    const na = notAttemptedBlock(T3, 'the batch stopped at target 2');
    assert.deepEqual([na.status, na.planExists, na.platformWrites, na.why], [STATUS.NOT_ATTEMPTED, false, 0, 'the batch stopped at target 2']);
    const crashed = failedBlock(T2, Object.assign(new Error('boom 9300000000000001'), { code: 'X', exitCode: 1 }), { mayHaveLeft: true, mask: (t) => t.replace(/\d{6,}/g, '<digits>') });
    assert.deepEqual([crashed.status, crashed.planExists, crashed.platformWrites, crashed.why, crashed.error.mayHaveLeft], [STATUS.NOT_VERIFIED, 'unknown', 1, 'boom <digits>', true]);
    const before = failedBlock(T2, new Error('read failed'), { mayHaveLeft: false });
    assert.deepEqual([before.planExists, before.platformWrites], [false, 0]);
});

test('the words of the page that a preview block carries are masked like every other word of the platform: a run of six or more digits becomes <digits> — except the target\'s own product ids (review F4)', () => {
    const words = [`店铺9100000000000001体验分低于60分 账户9300000000000001`, `当前存在1个商品暂不支持投放：${PRODUCTS[0]}（暂不支持）`, `商品详情里没有这些商品：${PRODUCTS[0]}, ${PRODUCTS[1]}`, '计划名称重复，请修改', '短数 12345 不遮'];
    const block = previewBlock(T1, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW, { blocked: true })], blocked: words }), { pauses: false });
    assert.equal(block.status, STATUS.BLOCKED);
    assert.deepEqual(block.blocked, [
        '店铺<digits>体验分低于60分 账户<digits>', `当前存在1个商品暂不支持投放：${PRODUCTS[0]}（暂不支持）`, `商品详情里没有这些商品：${PRODUCTS[0]}, <digits>`, '计划名称重复，请修改', '短数 12345 不遮',
    ], 'T1 holds product 1 only: its id stays, the other product\'s is a number of the platform\'s');
    // every place the batch shows them
    const rows = itemsOf([block], { executed: true });
    assert.equal(rows[0].detail, `blocked: ${block.blocked.join('; ')}; nothing was sent for it`);
    assert.doesNotMatch(rows[0].detail, /9100000000000001|9300000000000001/);
    assert.doesNotMatch(refusedLine([block], null), /9100000000000001|9300000000000001/);
    assert.match(refusedLine([block], null), /target 1 \("DY文件1"\): 店铺<digits>体验分低于60分 账户<digits>\./);
    // a preview that would create has nothing to mask; the reasons of a preview that came back with an exit code are fixed words
    assert.deepEqual(previewBlock(T2, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW)], blocked: [] }), { pauses: false }).blocked, []);
});

test('the rows of the roll-up are re-keyed per target (the single command\'s own key is the same text for every run), carry the target and the plan, and a target nothing was sent for is FAILED with notSent — never a PREVIEW row in a result that sent', () => {
    const verified = sentBlock(T1, done(verifiedWithPause()), { pauses: true });
    const stopped = sentBlock(T2, done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: 'refused' })], created: null }, 1), { pauses: true });
    const na = notAttemptedBlock(T3, 'the batch stopped at target 2');
    const rows = itemsOf([verified, stopped, na], { executed: true });
    assert.deepEqual(rows.map((r) => [r.targetId, r.batchTarget, r.outcome, r.adId]), [
        ['target-1', 1, 'VERIFIED_SUCCESS', ADID], ['target-1:pause', 1, 'VERIFIED_SUCCESS', ADID], ['target-2', 2, 'FAILED', null], ['target-3', 3, 'FAILED', null],
    ]);
    assert.ok(rows.every((r) => r.targetKind === 'adId'));
    assert.deepEqual(rows.map((r) => r.name), ['DY文件1', 'DY文件1', 'DY文件2', 'DY文件3']);
    assert.equal(rows[3].notSent, true);
    assert.match(rows[3].detail, /^NOT_ATTEMPTED: the batch stopped at target 2; nothing was sent for it$/);
    // the base's roll-up of these rows never reads kinder than the worst of them
    assert.equal(summarize(rows).overall, 'PARTIAL');
    // a blocked target in a RUN that sent nothing is FAILED/notSent, in a preview it is the single command's own preview row
    const blocked = previewBlock(T1, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW, { blocked: true })], blocked: ['计划名称重复，请修改'] }), { pauses: false });
    assert.equal(blocked.status, STATUS.BLOCKED);
    const asRun = itemsOf([blocked, na], { executed: true });
    assert.deepEqual(asRun.map((r) => [r.outcome, r.notSent, r.blocked]), [['FAILED', true, true], ['FAILED', true, false]]);
    assert.match(asRun[0].detail, /^blocked: 计划名称重复，请修改; nothing was sent for it$/);
    assert.equal(summarize(asRun).overall, 'FAILED', 'a run that sent nothing and refused every target is FAILED, not a preview');
    const asPreview = itemsOf([blocked], { executed: false });
    assert.deepEqual(asPreview.map((r) => [r.targetId, r.outcome, r.blocked]), [['target-1', 'PREVIEW', true]]);
    // an error in a target's preview, and an error in a run that may have left a write
    const err = errorBlock(T2, Object.assign(new Error('oops'), { code: 'SCHEMA_MISMATCH' }));
    assert.match(itemsOf([err], { executed: true })[0].detail, /^the preview of this target raised an error: oops; nothing was sent for it$/);
    const left = failedBlock(T2, new Error('after the write'), { mayHaveLeft: true });
    const leftRow = itemsOf([left], { executed: true })[0];
    assert.deepEqual([leftRow.outcome, leftRow.notSent], ['INDETERMINATE', undefined]);
    assert.match(leftRow.detail, /after a write request had been handed to the platform .*the plan may exist: look for it by its name/);
    const notLeft = itemsOf([failedBlock(T2, new Error('before'), { mayHaveLeft: false })], { executed: true })[0];
    assert.deepEqual([notLeft.outcome, notLeft.notSent], ['FAILED', true]);
});

test('the batch in numbers: created, paused, not attempted, where it stopped — and for a preview how many would be created, are blocked or raised an error', () => {
    const a = sentBlock(T1, done(verifiedWithPause()), { pauses: true });
    const b = sentBlock(T2, done(verifiedWithPause({ pauseAfterCreate: { status: 'X', planState: 'on', ok: false }, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.FAILED)] }, 1), 1), { pauses: true });
    const c = notAttemptedBlock(T3, 'x');
    assert.deepEqual(batchSummaryOf([a, b, c], { executed: true }), {
        total: 3, created: 2, paused: 1, notAttempted: 1, blocked: 0, errors: 0, stoppedAt: 2, refusedUpFront: false, complete: false,
    });
    assert.equal(batchSummaryOf([a, sentBlock(T2, done(verifiedWithPause()), { pauses: true })], { executed: true }).complete, true);
    assert.equal(batchSummaryOf([a, sentBlock(T2, done(verifiedWithPause()), { pauses: true })], { executed: true }).stoppedAt, null);
    const blocked = previewBlock(T1, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW, { blocked: true })], blocked: ['x'] }), { pauses: false });
    const would = previewBlock(T2, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW)], blocked: [] }), { pauses: false });
    assert.deepEqual(batchSummaryOf([blocked, would], { executed: false }), { total: 2, wouldCreate: 1, blocked: 1, errors: 0, executable: false });
    assert.equal(batchSummaryOf([would], { executed: false }).executable, true);
    assert.equal(batchSummaryOf([blocked, notAttemptedBlock(T3, 'x')], { executed: true }).refusedUpFront, true);
});

test('what exists: every plan with an id, and every plan a write may have made without one — in target order, never a target nothing was sent for', () => {
    const a = sentBlock(T1, done(verifiedResult()), { pauses: false });
    const unknown = sentBlock(T2, done({ executed: true, overall: 'UNCERTAIN', platformWrites: 1, items: [row(OUTCOME.INDETERMINATE)], created: null }, 1), { pauses: false });
    const none = sentBlock(T3, done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED)], created: null }, 1), { pauses: false });
    const exists = existsOf([a, unknown, none, notAttemptedBlock(planTargetsOf(4)[3], 'x')]);
    assert.deepEqual(exists.map((e) => [e.n, e.adId, e.exists, e.planState, e.createVerified]), [[1, ADID, true, 'on', true], [2, null, 'unknown', 'unknown', false]]);
    assert.match(exists[1].find, /qianchuan uni-campaigns --view product — the plan that carries the exact name "DY文件2"/);
    assert.equal(Object.hasOwn(exists[0], 'find'), false);
});

test('the way back: pause the plans that are not read as off, read them, delete them — the delete agreements carry each plan\'s name as the guard, 10 plans at most each; nothing is run', () => {
    const exists = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, name: `计划${i + 1}`, adId: String(1000000000000000400n + BigInt(i)), exists: true, planState: i % 2 === 0 ? 'off' : 'on', createVerified: true, paused: i % 2 === 0 }));
    exists.push({ n: 13, name: '没有号的', adId: null, exists: 'unknown', planState: 'unknown', createVerified: false, paused: false, find: 'qianchuan uni-campaigns --view product — the plan that carries the exact name "没有号的"' });
    const way = wayBackOf(exists);
    assert.deepEqual(way.pause, exists.filter((e) => e.adId && e.planState !== 'off').map((e) => switchOff(e.adId)));
    assert.equal(way.pause.length, 6);
    assert.equal(way.read.length, 12);
    assert.deepEqual(way.delete.slice(0, 2), [`qianchuan plan-delete --id 1000000000000000400 --from '计划1'`, `qianchuan plan-delete --id 1000000000000000401 --from '计划2'`]);
    assert.deepEqual(way.deleteAgreements.map((a) => a.targets.length), [10, 2]);
    assert.deepEqual(way.deleteAgreements[0].targets[0], { id: '1000000000000000400', to: 'deleted', from: '计划1' });
    assert.deepEqual(way.find, [exists[12].find]);
    assert.match(way.note, /a delete cannot be undone and needs --execute/);
    assert.match(way.note, /nothing here was run/);
    assert.equal(switchOff(ADID), `qianchuan plan-switch --id ${ADID} --to off`);
    assert.equal(readPlan(ADID), `qianchuan campaign-detail --id ${ADID}`);
    assert.equal(deletePlan(ADID, 'a "b"'), `qianchuan plan-delete --id ${ADID} --from 'a "b"'`);
});

test('the delete command of the way back is ONE shell word per name: a plan name with $(…), backticks, quotes or a glob pasted into a shell is the name and nothing else (review F6)', () => {
    const names = ['DY批量1', 'DY$(echo hi)`id`', 'it\'s', 'a "b"', '$HOME and ${PATH}', 'back\\slash \\n', 'semi;colon && echo no || echo no', '!bang # not a comment', '*glob? [x] ~', '名字 with  spaces', '\'\'', 'x\ty'];
    for (const name of names) {
        const command = deletePlan(ADID, name);
        const prefix = `qianchuan plan-delete --id ${ADID} --from `;
        assert.ok(command.startsWith(prefix), name);
        const word = command.slice(prefix.length);
        // what a shell makes of the word (printf prints its argument; the shell does what it does with the word first)
        const shell = spawnSync('/bin/sh', ['-c', `printf %s ${word}`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: '/nonexistent' }, timeout: 20_000 });
        assert.equal(shell.status, 0, `${name}: ${shell.stderr}`);
        assert.equal(shell.stdout, oneLine(name, 100), `the shell reads the word as the name: ${JSON.stringify(name)}`);
    }
    assert.equal(deletePlan(ADID, 'it\'s'), `qianchuan plan-delete --id ${ADID} --from 'it'\\''s'`);
    // the way back lists such commands, each one word; the agreement files carry the names as JSON, which no shell reads
    const exists = [{ n: 1, name: 'DY$(echo hi)`id`', adId: ADID, exists: true, planState: 'off', createVerified: true, paused: true }];
    assert.deepEqual(wayBackOf(exists).delete, [`qianchuan plan-delete --id ${ADID} --from 'DY$(echo hi)\`id\`'`]);
    assert.equal(wayBackOf(exists).deleteAgreements[0].targets[0].from, 'DY$(echo hi)`id`');
});

test('the delete agreements of the way back are plan files that qianchuan plan-delete reads — each plan\'s id and its name as the guard — and never hold more than plan-delete takes (10)', () => {
    const exists = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, name: `计划${i + 1}`, adId: String(1000000000000000400n + BigInt(i)), exists: true, planState: 'off', createVerified: true, paused: true }));
    const way = wayBackOf(exists);
    const first = targetsOf({ agreement: planFile(way.deleteAgreements[0]) });
    assert.deepEqual(first.map((t) => [t.id, t.from]), exists.slice(0, 10).map((e) => [e.adId, e.name]));
    assert.deepEqual(targetsOf({ agreement: planFile(way.deleteAgreements[1]) }).map((t) => [t.id, t.from]), exists.slice(10).map((e) => [e.adId, e.name]));
    // one agreement of all 12 would be refused by plan-delete: that is why they are cut at 10
    assert.throws(() => targetsOf({ agreement: planFile({ targets: exists.map((e) => ({ id: e.adId, to: 'deleted', from: e.name })) }) }), (err) => err.exitCode === 2 && /at most 10/.test(err.message));
});

test('the way on: the targets nothing was sent for, written again as a plan file for this command, and what to do about the target that stopped the batch; nothing when nothing stopped it', () => {
    const targets = planTargetsOf(4);
    const blocks = [
        sentBlock(targets[0], done(verifiedResult()), { pauses: false }),
        sentBlock(targets[1], done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED)], created: null }, 1), { pauses: false }),
        notAttemptedBlock(targets[2], 'x'), notAttemptedBlock(targets[3], 'x'),
    ];
    const on = goOnOf(blocks, targets);
    assert.deepEqual(on.notAttempted, [{ n: 3, name: 'DY文件3' }, { n: 4, name: 'DY文件4' }]);
    assert.deepEqual(on.agreement.targets.map((t) => t.name), ['DY文件3', 'DY文件4']);
    assert.deepEqual(on.agreement.targets[0].products, [PRODUCTS[2]]);
    assert.equal(on.stoppedTarget.n, 2);
    assert.equal(on.stoppedTarget.planExists, false);
    assert.match(on.stoppedTarget.advice, /the platform made no plan for it/);
    assert.equal(on.stoppedTarget.agreement.name, 'DY文件2');
    // how to go on: the plan file alone for the targets; the compact form's flags are NOT repeated (create-batch-plan.mjs: a usage error without --products-each, doubled targets with it)
    assert.match(on.how, /run this command again with --agreement <that file> and the options that are not about the targets \(--execute, --pause-after-create, --wait-between, --aavid, the --expect-\* checks …\)/);
    assert.match(on.how, /NOT with --products-each, --name-template or the value flags of the compact form/);
    assert.match(on.how, /never the original targets again \(the first plan file, or --products-each\): the names of the plans that exist are taken/);
    assert.doesNotMatch(on.how, /and the same flags/, 'the old sentence told a compact-form run to repeat the very options that are a usage error on a resumed run');
    for (const flag of COMPACT_FLAGS.filter((f) => f !== 'name-template')) assert.ok(on.how.includes(`--${flag}`), `the text names --${flag}, a flag of the compact form`);
    // the plan file it hands over is a plan file this command reads
    const again = planTargets({ agreement: planFile(on.agreement) });
    assert.deepEqual(again.targets.map((t) => t.req.name), ['DY文件3', 'DY文件4']);
    // a stopped target whose plan may exist: look first
    const unknown = [sentBlock(targets[0], done({ executed: true, overall: 'UNCERTAIN', platformWrites: 1, items: [row(OUTCOME.INDETERMINATE)], created: null }, 1), { pauses: false }), notAttemptedBlock(targets[1], 'x')];
    assert.match(goOnOf(unknown, targets).stoppedTarget.advice, /exists or may exist: read it .* do NOT create it again before looking/);
    assert.equal(goOnOf([sentBlock(targets[0], done(verifiedResult()), { pauses: false })], targets), null);
});

test('the way on when nothing stopped the batch but targets were not attempted (a batch that was refused up front): the targets are listed and there is no stopped target', () => {
    const targets = planTargetsOf(2);
    const on = goOnOf([notAttemptedBlock(targets[0], 'x'), notAttemptedBlock(targets[1], 'x')], targets);
    assert.equal(on.stoppedTarget, null);
    assert.deepEqual(on.notAttempted.map((t) => t.n), [1, 2]);
    assert.deepEqual(on.agreement.targets.map((t) => t.name), ['DY文件1', 'DY文件2']);
});

test('the interrupt line: one line, whose only line break is the last character; where it stopped, what the batch made (ids and states), what it did not attempt, no retry, no clean-up, the commands', () => {
    const made = [{ n: 1, name: '甲', adId: ADID, planState: 'off' }, { n: 2, name: '乙', adId: '1000000000000000202', planState: 'on' }, { n: 3, name: '丙', adId: null, planState: 'unknown' }];
    const rest = [{ n: 5, name: '戊' }, { n: 6, name: '己' }];
    const lines = {
        between: interruptLine({ phase: 'between', n: 3, total: 6, name: null, made, notAttempted: [{ n: 4, name: '丁' }, ...rest] }),
        preparing: interruptLine({ phase: 'preparing', n: 4, total: 6, name: '丁', made, notAttempted: rest }),
        inFlight: interruptLine({ phase: 'in-flight', n: 4, total: 6, name: '丁', made, notAttempted: rest }),
    };
    for (const [phase, line] of Object.entries(lines)) {
        assert.ok(line.startsWith('[INTERRUPTED] plan-create-batch: '), phase);
        assert.equal(line.indexOf('\n'), line.length - 1, `${phase}: one line`);
        assert.match(line, /This tool made no retry and cleans nothing up/, phase);
        assert.match(line, new RegExp(`1 plan ${ADID} \\("甲"\\) off`), phase);
        assert.match(line, /2 plan 1000000000000000202 \("乙"\) ON/, phase);
        assert.match(line, /3 a plan without an id \("丙"\) state unknown/, phase);
        assert.match(line, /qianchuan plan-switch --id <adId> --to off pauses; qianchuan plan-delete --id <adId> --from "<its name>" --execute deletes, and a delete cannot be undone/, phase);
        assert.match(line, /Do NOT run the same plan file again: the names of the plans that exist are taken/, phase);
        assert.match(line, /Made by this batch before that \(3\)/, phase);
    }
    assert.match(lines.between, /stopped between targets \(target 3 of 6 is done; the next has not started\)/);
    assert.match(lines.between, /Not attempted, nothing sent for them \(3\): 4 "丁", 5 "戊", 6 "己"/);
    assert.match(lines.preparing, /stopped while target 4 of 6 \("丁"\) was being read: nothing had been sent for it/);
    assert.doesNotMatch(lines.preparing, /MAY EXIST/);
    assert.match(lines.inFlight, /stopped while target 4 of 6 \("丁"\) was in flight: a write request of it .* handed to the platform, so its plan MAY EXIST and be ON/);
    assert.match(lines.inFlight, /find target 4's plan by its exact name \(qianchuan uni-campaigns --view product\) BEFORE creating anything again/);
    // review F5: it does not claim that lines above say something — there may be none (the write base's window closes with the create's answer; --pause-after-create's exists only when asked
    // for) — and it says why the plan's id is not here and that the platform's list can be late
    assert.doesNotMatch(lines.inFlight, /The lines above say/);
    assert.match(lines.inFlight, /There may be no line above this one: the write base prints its line only while a write request is on its way, --pause-after-create prints its own only when that option was asked for, and the id of a plan whose create has already been answered \(it is being read back\) is held by the single command, not by the batch; /);
    assert.match(lines.inFlight, /BEFORE creating anything again — a 千川 list can show a write only after more than ten seconds, so if the name is not there yet, look again a few seconds later and do not create it again\./);
    for (const phase of ['between', 'preparing']) assert.doesNotMatch(lines[phase], /There may be no line above this one|more than ten seconds/, `${phase}: nothing was sent, nothing to look for`);
    const none = interruptLine({ phase: 'preparing', n: 1, total: 2, name: '甲', made: [], notAttempted: [{ n: 2, name: '乙' }] });
    assert.match(none, /Made by this batch before that \(0\): none\./);
    assert.match(interruptLine({ phase: 'between', n: 2, total: 2, name: null, made, notAttempted: [] }), /Not attempted, nothing sent for them \(0\): none\./);
    // a name with control characters, escapes or a line break cannot break the line
    const nasty = interruptLine({ phase: 'in-flight', n: 1, total: 1, name: '甲\n[INTERRUPTED] fake\u001b[31m\u202e', made: [{ n: 9, name: 'x\r\ny', adId: ADID, planState: 'off' }], notAttempted: [] });
    assert.equal(nasty.indexOf('\n'), nasty.length - 1);
    assert.doesNotMatch(nasty, /[\u001b\u202e\r]/);
});

test('the interrupt line stays bounded at the ceiling: 20 targets with long names are a line of a few thousand characters at most', () => {
    const long = '名'.repeat(500);
    const made = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, name: long, adId: String(1000000000000000500n + BigInt(i)), planState: 'off' }));
    const rest = Array.from({ length: 9 }, (_, i) => ({ n: i + 12, name: long }));
    const line = interruptLine({ phase: 'in-flight', n: 11, total: 20, name: long, made, notAttempted: rest });
    assert.ok(line.length < 4500, `${line.length} characters`);
    assert.equal(line.indexOf('\n'), line.length - 1);
});

test('the loud line of a stop names the target, why, whether its plan exists, what was made and what was not attempted; the line of a refusal says nothing was sent and names the reasons', () => {
    const targets = planTargetsOf(4);
    const blocks = [
        sentBlock(targets[0], done(verifiedWithPause()), { pauses: true }),
        sentBlock(targets[1], done(verifiedWithPause({ pauseAfterCreate: { status: 'X', planState: 'on', ok: false }, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.FAILED, { detail: 'the platform REFUSED the pause' })] }, 1), 1), { pauses: true }),
        notAttemptedBlock(targets[2], 'x'), notAttemptedBlock(targets[3], 'x'),
    ];
    const summary = batchSummaryOf(blocks, { executed: true });
    const line = stoppedLine(blocks, summary);
    assert.ok(line.startsWith('[BATCH_STOPPED] Stopped at target 2 of 4 ("DY文件2"): the platform REFUSED the pause. ITS PLAN EXISTS (1000000000000000201). Created and read back: 2 (1 read as paused). '));
    assert.match(line, /Not attempted, nothing sent for them \(2\): 3 "DY文件3", 4 "DY文件4"\./);
    assert.match(line, /Nothing was retried or cleaned up; the result's exists, wayBack and goOn say what is there and the commands\.$/);
    assert.equal(line.includes('\n'), false);
    const unknown = stoppedLine([sentBlock(targets[0], done({ executed: true, overall: 'UNCERTAIN', platformWrites: 1, items: [row(OUTCOME.INDETERMINATE, { detail: 'the answer was lost' })], created: null }, 1), { pauses: false })], { paused: 0 });
    assert.match(unknown, /the answer was lost\. ITS PLAN MAY EXIST — find it by its exact name before creating anything again\./);
    const refused = stoppedLine([sentBlock(targets[0], done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: 'refused' })], created: null }, 1), { pauses: false })], { paused: 0 });
    assert.match(refused, /refused\. The platform made no plan for it\./);

    const bad = previewBlock(targets[0], done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW, { blocked: true })], blocked: ['计划名称重复，请修改'] }), { pauses: false });
    const err = errorBlock(targets[1], Object.assign(new Error('the read failed'), { code: 'SCHEMA_MISMATCH' }));
    const fine = notAttemptedBlock(targets[2], 'x');
    const refusal = refusedLine([bad, err, fine], null);
    assert.ok(refusal.startsWith('[BATCH_REFUSED] nothing was sent: 2 target(s) cannot be created as they stand — target 1 ("DY文件1"): 计划名称重复，请修改; target 2 ("DY文件2"): the read failed.'));
    assert.match(refusal, /A batch is not started when it is already known that one of its targets would be refused/);
    assert.match(refusedLine([fine], { blocks: true, note: 'the batch has 3 target(s) and the quota has 2 left' }), /The quota refuses the batch: the batch has 3 target\(s\) and the quota has 2 left/);
    const many = refusedLine([bad, err, bad, bad, bad], null);
    assert.match(many, /and 2 more\./);
});

test('oneLine flattens a run of control, escape and bidi characters to one space, trims, and cuts at the limit', () => {
    assert.equal(oneLine('a\r\n\u001b[31mb\u202ec'), 'a [31mb c', 'a RUN of such characters is one space');
    assert.equal(oneLine('a \u0007\u202e b'), 'a   b', 'a space that was there stays');
    assert.equal(oneLine('   x   '), 'x');
    assert.equal(oneLine(null), '');
    assert.equal(oneLine('一二三四五', 3), '一二三…');
    assert.equal([...oneLine('x'.repeat(500))].length, 161);
});
