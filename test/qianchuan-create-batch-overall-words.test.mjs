import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import * as single from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { OUTCOME } from '../src/outcome.mjs';
import { planOverallTargets } from '../src/commands/qianchuan/create-batch-overall-plan.mjs';
import {
    OVERALL_WORDS, STATUS, UNI_WORDS, anomaliesOf, existsOf, failedBlock, goOnOf, interruptLine, itemsOf, notAttemptedBlock, readExecuted, sentBlock, stoppedLine, wayBackOf,
} from '../src/commands/qianchuan/create-batch-report.mjs';
import { noSecrets } from './qianchuan-create-batch-helpers.mjs';
import { EXISTING_OVERALL, EXISTING_OVERALL_2 } from './qianchuan-create-overall-helpers.mjs';
import {
    PRODUCTS, STRANGER, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, overallOptsOf, pausesOf, planIdOf, singleOverallFlags, withStranger,
} from './qianchuan-create-batch-overall-helpers.mjs';

// What a STOPPED batch of 商品乘方 plans says in its own result (stdout / --out), not only on stderr — the fix round after the independent review of deab60b (S/handoff/batch-review.json, BR-1 …
// BR-8). The scenes of the 全域 batch say what they said (the differential test holds that to the byte); everything here is either the 乘方 scene's words (OVERALL_WORDS) or driven by a fact that
// only a result of plan-create-overall-product has (a pause that went to another plan, other plans the create changed). Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const goSingle = makeGoBatchOverall(single, 'plan-create-overall-product');
const RUN = ['--execute', '--wait-between', '0'];
const PAUSE = [...RUN, '--pause-after-create'];
const SWITCH_ON = `qianchuan plan-switch --id ${STRANGER} --to on`;

const ADID = '1000000000000000201';
const { targets } = planOverallTargets(overallOptsOf({ 'products-each': PRODUCTS.slice(0, 3).join(',') }));
const [T1, T2] = targets;
const row = (outcome, extra = {}) => ({ targetKind: 'adId', targetId: 'new-1', outcome, detail: `${outcome} detail`, currentValue: '(not created yet)', desiredValue: 'x', unlocated: false, blocked: false, ...extra });
const done = (result, exitCode = 0) => ({ exitCode, result });
/** The result plan-create-overall-product has when the create's answer named another plan and --pause-after-create paused THAT plan (the shape the fake run of this file prints). */
const strangerResult = (over = {}) => ({
    executed: true, overall: 'UNCERTAIN', platformWrites: 2, wayBack: null, created: { adId: STRANGER, orderId: '1000000000000000301' },
    items: [row(OUTCOME.ACCEPTED_UNVERIFIED, { detail: 'a later read shows another name' }), row(OUTCOME.VERIFIED_SUCCESS, { targetId: STRANGER, detail: 'the platform acknowledged this target with no reported error, and a re-read shows the requested value', observedValue: 'off' })],
    pauseAfterCreate: { status: 'PAUSED_OTHER_PLAN', planState: 'unknown', ok: false, planId: STRANGER, pausedOtherPlan: { planId: STRANGER, name: 'someone else', restore: SWITCH_ON } },
    ...over,
});

// ---- BR-1: a pause that went to another plan ----------------------------------------------------------------------------------------------------------------------------------------------------

test('BR-1: a result whose --pause-after-create paused ANOTHER plan (PAUSED_OTHER_PLAN) is read as such: no plan id for the target, the paused plan named, the command that switches it on again, the target\'s own plan not paused', () => {
    const read = readExecuted(done(strangerResult(), 1), { pauses: true });
    assert.deepEqual([read.verified, read.adId, read.planExists, read.planState, read.pauseVerified, read.namedAnother], [false, null, 'unknown', 'unknown', false, STRANGER]);
    assert.deepEqual(read.pausedAnotherPlan, { adId: STRANGER, switchOn: SWITCH_ON });
    assert.match(read.planStateBasis, new RegExp(`^the pause went to plan ${STRANGER}, which is not this target's plan; this target's own plan, if the platform made one, was NOT paused and may be ON$`));
    // the same when the single command printed a way back all the same (its create's read-back failed, so it did not see the other name): the pause's own finding is enough
    const withWayBack = readExecuted(done(strangerResult({ wayBack: { pause: 'x', delete: 'y' } }), 1), { pauses: true });
    assert.deepEqual([withWayBack.adId, withWayBack.namedAnother, withWayBack.pausedAnotherPlan?.adId], [null, STRANGER, STRANGER]);
    // a pause that went to the target's own plan is not this: no field, the id is the target's
    const own = readExecuted(done({ ...strangerResult({ wayBack: { pause: 'x', delete: 'y' }, overall: 'VERIFIED' }), pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true, planId: STRANGER }, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.VERIFIED_SUCCESS, { targetId: STRANGER })] }), { pauses: true });
    assert.deepEqual([own.verified, own.adId, own.pausedAnotherPlan, own.namedAnother], [true, STRANGER, null, null]);
    // the plan the pause went to is the one the single command names (pausedOtherPlan.planId; its planId when that is missing); with neither there is nothing to switch on, the target is still not credited
    // with the plan, and nothing is invented
    const onlyPlanId = readExecuted(done(strangerResult({ pauseAfterCreate: { status: 'PAUSED_OTHER_PLAN', planState: 'unknown', ok: false, planId: STRANGER } }), 1), { pauses: true });
    assert.deepEqual(onlyPlanId.pausedAnotherPlan, { adId: STRANGER, switchOn: SWITCH_ON });
    for (const odd of [{}, { planId: 'x1', pausedOtherPlan: { planId: 42 } }, { planId: null, pausedOtherPlan: null }]) {
        const none = readExecuted(done(strangerResult({ pauseAfterCreate: { status: 'PAUSED_OTHER_PLAN', planState: 'unknown', ok: false, ...odd } }), 1), { pauses: true });
        assert.deepEqual([none.pausedAnotherPlan, none.adId, none.namedAnother], [null, null, STRANGER], JSON.stringify(odd));
    }
});

test('BR-1: the block of such a target says so — pausedAnotherPlan with the id and the command — and does not count the pause as the target\'s (pauseVerified false, the id the answer named kept apart)', () => {
    const block = sentBlock(T2, done(strangerResult(), 1), { pauses: true });
    assert.deepEqual([block.status, block.adId, block.planExists, block.pauseVerified, block.createVerified, block.answerNamedAnotherPlan], [STATUS.NOT_VERIFIED, null, 'unknown', false, false, STRANGER]);
    assert.deepEqual(block.pausedAnotherPlan, { adId: STRANGER, switchOn: SWITCH_ON });
    const clean = sentBlock(T1, done({ executed: true, overall: 'VERIFIED', platformWrites: 2, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' }, pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true, planId: ADID } }), { pauses: true });
    assert.equal(Object.hasOwn(clean, 'pausedAnotherPlan'), false, 'only the block it happened to says it');
});

test('BR-1: the rows keep the single command\'s own outcome for that pause (VERIFIED_SUCCESS: a pause of ANOTHER plan was verified) but it is no longer keyed or worded as the target\'s pause', () => {
    const block = sentBlock(T2, done(strangerResult(), 1), { pauses: true });
    const rows = itemsOf([block], { executed: true });
    assert.deepEqual(rows.map((r) => r.targetId), ['target-2', 'target-2:pause-of-another-plan']);
    const [create, other] = rows;
    assert.equal(create.outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.equal(other.outcome, OUTCOME.VERIFIED_SUCCESS, 'the single command\'s own row, kept');
    assert.deepEqual([other.adId, other.pausedPlanId, other.batchTarget, other.name], [null, STRANGER, 2, 'DY乘方2']);
    assert.match(other.detail, new RegExp(`^THIS IS THE PAUSE OF PLAN ${STRANGER}, WHICH IS NOT THIS TARGET'S PLAN \\(the create's answer named it and a read shows it under another name\\); this target's own plan was NOT paused\\. the platform acknowledged this target`));
    assert.ok(!rows.some((r) => r.targetId === 'target-2:pause'), 'no row claims to be target 2\'s pause');
    // the rows of every other block are keyed as before
    const ok = sentBlock(T1, done({ executed: true, overall: 'VERIFIED', platformWrites: 2, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' }, pauseAfterCreate: { status: 'PAUSED', planState: 'off', ok: true, planId: ADID } }), { pauses: true });
    assert.deepEqual(itemsOf([ok], { executed: true }).map((r) => r.targetId), ['target-1', 'target-1:pause']);
});

test('BR-1: the batch-level anomalies name the plan that was paused and the exact command that switches it on again — "if it was on before this run", the batch cannot know', () => {
    const block = sentBlock(T2, done(strangerResult(), 1), { pauses: true });
    const all = anomaliesOf([block]);
    assert.equal(all.length, 1);
    assert.match(all[0], new RegExp(`^target 2: --pause-after-create paused plan ${STRANGER}, which is NOT this target's plan \\(the create's answer named it, and a read shows it under another name\\); this target's own plan, if the platform made one, was not paused and may be ON\\. If plan ${STRANGER} was on before this run, switch it on again: ${SWITCH_ON.replaceAll('-', '\\-')}$`));
    // a target that did not pause another plan adds nothing
    assert.deepEqual(anomaliesOf([sentBlock(T1, done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED)], created: null }, 1), { pauses: true })]), []);
});

test('BR-1: the way back of the stopped target lists the switch-on command (and says it is only for a plan that was on before), exists carries the paused plan, and the target\'s own plan is not offered a pause or a delete by the id of the other', () => {
    const block = sentBlock(T2, done(strangerResult(), 1), { pauses: true });
    const exists = existsOf([block], OVERALL_WORDS);
    assert.deepEqual(exists.map((e) => [e.n, e.adId, e.exists, e.planState]), [[2, null, 'unknown', 'unknown']]);
    assert.deepEqual(exists[0].pausedAnotherPlan, { adId: STRANGER, switchOn: SWITCH_ON });
    const back = wayBackOf(exists);
    assert.deepEqual(back.switchOn, [SWITCH_ON]);
    assert.match(back.switchOnNote, /^plan-switch --to on switches a plan on: use it only for a plan that was on before this run \(this tool cannot know\); the --pause-after-create of the target\(s\) named here went to a plan that is not theirs; nothing here was run$/);
    assert.deepEqual([back.pause, back.delete, back.deleteAgreements], [[], [], []], 'nothing is offered for the id of the other plan');
    assert.ok(!JSON.stringify(back.pause).includes(STRANGER) && !JSON.stringify(back.delete).includes(STRANGER));
    // a way back without such a plan has no such keys: it is the one the 全域 batch and every other 乘方 batch has
    const plain = wayBackOf(existsOf([sentBlock(T1, done({ executed: true, overall: 'VERIFIED', platformWrites: 1, items: [row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' } }), { pauses: false })], OVERALL_WORDS));
    assert.equal(Object.hasOwn(plain, 'switchOn'), false);
    assert.equal(Object.hasOwn(plain, 'switchOnNote'), false);
});

test('BR-1: what the batch hands over to go on, and its loud stderr line, name the paused plan too', () => {
    const block = sentBlock(T2, done(strangerResult(), 1), { pauses: true });
    const rest = notAttemptedBlock(targets[2], 'the batch stopped');
    const on = goOnOf([block, rest], targets.slice(0, 3), OVERALL_WORDS);
    assert.match(on.stoppedTarget.advice, new RegExp(`\\. Its --pause-after-create paused plan ${STRANGER}, which is not its plan: switch plan ${STRANGER} on again if it was on before this run \\(${SWITCH_ON.replaceAll('-', '\\-')}\\)\\.$`));
    const line = stoppedLine([block, rest], { paused: 0 }, OVERALL_WORDS);
    assert.match(line, new RegExp(`THE PAUSE WENT TO PLAN ${STRANGER}, NOT TO ITS PLAN: switch plan ${STRANGER} on again if it was on before this run \\(${SWITCH_ON.replaceAll('-', '\\-')}\\)\\.`));
    assert.equal(line.split('\n').length, 1, 'one line');
});

test('BR-1 end to end: a batch of 乘方 plans whose second create is answered with ANOTHER plan\'s id and runs --pause-after-create: the pause went to that plan — the stdout JSON says so (anomalies, wayBack.switchOn, the row, exists, goOn), the exit code is 1, nothing is pausable by that id, the third target is never sent', async () => {
    const state = withStranger({ createModes: ['ok', 'stranger'] });
    const r = await go([...overallCompactFlags(), ...PAUSE], state);
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    // what happened on the platform: the pause of target 1's own plan, then the pause of the stranger — and nothing for target 3
    assert.deepEqual(state.opBodies.map((b) => b.objects[0].objectID), [planIdOf(1), STRANGER]);
    assert.equal(createsOf(r).length, 2);
    assert.equal(pausesOf(r).length, 2);
    // what the top level says
    assert.deepEqual(res.targets.map((t) => t.status), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(res.overall, 'UNCERTAIN');
    assert.deepEqual(res.items.map((i) => i.targetId), ['target-1', 'target-1:pause', 'target-2', 'target-2:pause-of-another-plan', 'target-3']);
    const other = res.items.find((i) => i.targetId === 'target-2:pause-of-another-plan');
    assert.deepEqual([other.outcome, other.adId, other.pausedPlanId], ['VERIFIED_SUCCESS', null, STRANGER]);
    assert.deepEqual(res.batchSummary, { total: 3, created: 1, paused: 1, notAttempted: 1, blocked: 0, errors: 0, stoppedAt: 2, refusedUpFront: false, complete: false });
    assert.equal(res.anomalies.length >= 1, true);
    assert.ok(res.anomalies.some((a) => a.startsWith(`target 2: --pause-after-create paused plan ${STRANGER}, which is NOT this target's plan`) && a.includes(SWITCH_ON)), JSON.stringify(res.anomalies));
    assert.deepEqual(res.wayBack.switchOn, [SWITCH_ON]);
    assert.deepEqual(res.wayBack.pause, [], 'target 1\'s plan is off; nothing is offered for the stranger');
    assert.deepEqual(res.wayBack.delete, [`qianchuan plan-delete --id ${planIdOf(1)} --from 'DY乘方1'`]);
    assert.equal(res.exists[1].adId, null);
    assert.deepEqual(res.exists[1].pausedAnotherPlan, { adId: STRANGER, switchOn: SWITCH_ON });
    assert.match(res.exists[1].planStateBasis, new RegExp(`^the pause went to plan ${STRANGER}, which is not this target's plan`));
    assert.match(res.goOn.stoppedTarget.advice, new RegExp(SWITCH_ON.replaceAll('-', '\\-')));
    assert.match(r.err, new RegExp(`^\\[BATCH_STOPPED\\] .*THE PAUSE WENT TO PLAN ${STRANGER}, NOT TO ITS PLAN`, 'm'));
    // the single command says the same on its own stderr line, in the same words for the command
    assert.match(r.err, new RegExp(`^\\[PAUSED_OTHER_PLAN\\] \\[2/3\\] .*turn it on again: ${SWITCH_ON.replaceAll('-', '\\-')}`, 'm'));
    const nested = res.targets[1].result.pauseAfterCreate.pausedOtherPlan;
    assert.equal(res.wayBack.switchOn[0], nested.restore, 'the batch\'s command is the single command\'s own');
    noSecrets(r);
});

test('BR-1 end to end: without --pause-after-create the same answer pauses nothing — no switch-on, no paused-plan anomaly; the target\'s plan may exist and the id is only the one the answer named', async () => {
    const state = withStranger({ createModes: ['ok', 'stranger'] });
    const r = await go([...overallCompactFlags(), ...RUN], state);
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.deepEqual(state.opBodies ?? [], []);
    assert.equal(Object.hasOwn(res.wayBack, 'switchOn'), false);
    assert.equal(Object.hasOwn(res.exists[1], 'pausedAnotherPlan'), false);
    assert.ok(!(res.anomalies ?? []).some((a) => /paused plan/.test(a)));
    assert.equal(res.targets[1].answerNamedAnotherPlan, STRANGER);
});

test('BR-1: the single command alone prints what the batch repeats — the pause row is VERIFIED_SUCCESS there too, and its restore is the command the batch lists (the pin that the batch keeps the single command\'s outcome)', async () => {
    const s = await goSingle([...singleOverallFlags(1), '--execute', '--pause-after-create'], withStranger({ createModes: ['stranger'] }));
    const j = s.json();
    assert.equal(j.pauseAfterCreate.status, 'PAUSED_OTHER_PLAN');
    assert.equal(j.items[1].outcome, 'VERIFIED_SUCCESS');
    assert.equal(j.items[1].targetId, STRANGER);
    assert.equal(j.pauseAfterCreate.pausedOtherPlan.restore, SWITCH_ON);
    assert.equal(j.wayBack, null);
});

// ---- BR-2: a stopped target whose plan may exist without a known id may be ON ------------------------------------------------------------------------------------------------------------------------

const FIND_TAIL = '. It MAY BE ON and spending (a new plan is created ON, and nothing is known to have paused it): once found, pause it with qianchuan plan-switch --id <its id> --to off. The lists lag: look again after a minute before concluding there is none.';
const lostPlan = (target) => failedBlock(target, new Error('lost'), { mayHaveLeft: true });

test('BR-2: for a 乘方 target whose plan may exist and has no id, the batch\'s own find text says the plan MAY BE ON, how to find it (by its exact name) and to pause it once found; for a plan with an id there is no find text and no such words', () => {
    const find = existsOf([lostPlan(T2)], OVERALL_WORDS)[0].find;
    assert.ok(find.endsWith(` — the plan that carries the exact name "DY乘方2"${FIND_TAIL}`), find);
    assert.equal(wayBackOf(existsOf([lostPlan(T2)], OVERALL_WORDS)).find[0], find, 'the way back repeats it');
    // a plan whose id is known is read, paused and deleted by its id: nothing to find, nothing to say
    const known = existsOf([sentBlock(T1, done({ executed: true, overall: 'VERIFIED', platformWrites: 1, items: [row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' } }), { pauses: false })], OVERALL_WORDS)[0];
    assert.equal(Object.hasOwn(known, 'find'), false);
});

test('BR-2: the 全域 batch says what it said (UNI_WORDS and the default): the find text, the advice and the loud line are byte for byte the old ones', () => {
    assert.equal(existsOf([lostPlan(T2)], UNI_WORDS)[0].find, 'qianchuan uni-campaigns --view product — the plan that carries the exact name "DY乘方2"');
    assert.equal(existsOf([lostPlan(T2)])[0].find, 'qianchuan uni-campaigns --view product — the plan that carries the exact name "DY乘方2"');
    const rest = notAttemptedBlock(targets[2], 'the batch stopped');
    const advice = 'a plan of this target exists or may exist: read it (the commands in wayBack) and do NOT create it again before looking; once it is dealt with the target may go back into a plan file';
    assert.equal(goOnOf([lostPlan(T2), rest], targets.slice(0, 3), UNI_WORDS).stoppedTarget.advice, advice);
    assert.equal(goOnOf([lostPlan(T2), rest], targets.slice(0, 3)).stoppedTarget.advice, advice);
    assert.match(stoppedLine([lostPlan(T2), rest], { paused: 0 }, UNI_WORDS), /ITS PLAN MAY EXIST — find it by its exact name before creating anything again\. Created and read back: 0\./);
    assert.match(stoppedLine([lostPlan(T2), rest], { paused: 0 }), /ITS PLAN MAY EXIST — find it by its exact name before creating anything again\. Created and read back: 0\./);
});

test('BR-2: what the batch hands over to go on says the plan may be ON when it may exist without an id — and says nothing of the kind when the platform made no plan or the id is known', () => {
    const rest = notAttemptedBlock(targets[2], 'the batch stopped');
    const unknown = goOnOf([lostPlan(T2), rest], targets.slice(0, 3), OVERALL_WORDS).stoppedTarget.advice;
    assert.match(unknown, /do NOT create it again before looking; once it is dealt with the target may go back into a plan file\. It may be ON \(a new plan is created ON, and nothing is known to have paused it\): once found, pause it with qianchuan plan-switch --id <its id> --to off$/);
    const noPlan = sentBlock(T2, done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: 'the platform refused' })], created: null }, 1), { pauses: false });
    assert.equal(noPlan.planExists, false);
    assert.doesNotMatch(goOnOf([noPlan, rest], targets.slice(0, 3), OVERALL_WORDS).stoppedTarget.advice, /may be ON|MAY BE ON/);
    const withId = sentBlock(T2, done({ executed: true, overall: 'PARTIAL', platformWrites: 1, items: [row(OUTCOME.ACCEPTED_UNVERIFIED)], created: { adId: ADID, orderId: '1000000000000000301' }, wayBack: { pause: 'x' } }, 1), { pauses: false });
    assert.equal(withId.planExists, true);
    assert.doesNotMatch(goOnOf([withId, rest], targets.slice(0, 3), OVERALL_WORDS).stoppedTarget.advice, /may be ON|MAY BE ON/);
});

test('BR-2: the loud [BATCH_STOPPED] line of a 乘方 batch says the unknown plan MAY EXIST AND BE ON and to pause it once found; the line stays one line', () => {
    const rest = notAttemptedBlock(targets[2], 'the batch stopped');
    const line = stoppedLine([lostPlan(T2), rest], { paused: 0 }, OVERALL_WORDS);
    assert.match(line, / ITS PLAN MAY EXIST AND BE ON — find it by its exact name before creating anything again, and pause it once found \(qianchuan plan-switch --id <its id> --to off\)\. Created and read back: 0\./);
    assert.equal(line.split('\n').length, 1);
});

test('BR-2 end to end: a 乘方 batch that stops at a create whose plan may exist but has no id (a lost request, an answer with no id) says so in the stdout JSON — exists, wayBack.find, goOn — and on stderr, with and without --pause-after-create; a lost answer whose plan is found by name is a plan WITH an id and says nothing of the kind', async () => {
    for (const mode of ['lost-nothing', 'noid-lost']) {
        for (const extra of [RUN, PAUSE]) {
            const r = await go([...overallCompactFlags(), ...extra], freshOverallBatch({ createModes: ['ok', mode] }));
            const label = `${mode} ${extra.length === 3 ? 'with the pause' : 'no pause'}`;
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            const res = r.json();
            assert.equal(res.targets[1].planExists, 'unknown', label);
            assert.ok(res.exists[1].find.endsWith(` — the plan that carries the exact name "DY乘方2"${FIND_TAIL}`), `${label}: ${res.exists[1].find}`);
            assert.deepEqual(res.wayBack.find, [res.exists[1].find], label);
            assert.match(res.goOn.stoppedTarget.advice, /It may be ON \(a new plan is created ON, and nothing is known to have paused it\): once found, pause it with qianchuan plan-switch --id <its id> --to off$/, label);
            assert.match(r.err, /^\[BATCH_STOPPED\] .* ITS PLAN MAY EXIST AND BE ON — find it by its exact name before creating anything again, and pause it once found \(qianchuan plan-switch --id <its id> --to off\)\./m, label);
        }
    }
    const lost = await go([...overallCompactFlags(), ...RUN], freshOverallBatch({ createModes: ['ok', 'lost'] }));
    assert.equal(lost.json().targets[1].planExists, true);
    assert.ok(!JSON.stringify(lost.json().exists).includes('MAY BE ON'));
    assert.doesNotMatch(lost.json().goOn.stoppedTarget.advice, /may be ON/);
});

// ---- BR-3: the id the answer named is offered as a read; the find text names both plan tables ------------------------------------------------------------------------------------------------------

const READ_STRANGER = `qianchuan campaign-detail --id ${STRANGER}`;
const NAMED_SENTENCE = ` The id the create's answer named (${STRANGER}) is NOT recorded as this target's plan: it may be somebody else's plan, or this target's plan stored under another name; reading it changes nothing: ${READ_STRANGER}.`;

test('BR-3: the find text of a 乘方 target names both plan tables — qianchuan uni-campaigns --scene all --view product — because the plan may be in either (the single command looks in the 乘方 table, then in the 全域 view)', () => {
    assert.equal(OVERALL_WORDS.findPlan, 'qianchuan uni-campaigns --scene all --view product');
    const find = existsOf([failedBlock(T2, new Error('lost'), { mayHaveLeft: true })], OVERALL_WORDS)[0].find;
    assert.ok(find.startsWith('qianchuan uni-campaigns --scene all --view product — the plan that carries the exact name "DY乘方2"'), find);
    assert.doesNotMatch(find, /--scene overall/);
    // the 全域 batch's command is the one it always was
    assert.equal(UNI_WORDS.findPlan, 'qianchuan uni-campaigns --view product');
});

test('BR-3: when the create\'s answer named an id the batch does not record as the target\'s plan, that id is offered as a READ (qianchuan campaign-detail --id <id>) in wayBack.read and in the find text next to the find-by-name — labelled as what it is', () => {
    const block = sentBlock(T2, done(strangerResult({ pauseAfterCreate: undefined, platformWrites: 1, overall: 'UNCERTAIN' }), 1), { pauses: false });
    assert.equal(block.answerNamedAnotherPlan, STRANGER);
    const exists = existsOf([block], OVERALL_WORDS);
    assert.equal(exists[0].answerNamedAnotherPlan, STRANGER);
    assert.ok(exists[0].find.endsWith(`${NAMED_SENTENCE}`), exists[0].find);
    const back = wayBackOf(exists);
    assert.deepEqual(back.read, [READ_STRANGER]);
    assert.deepEqual([back.pause, back.delete, back.deleteAgreements], [[], [], []], 'a read, never a pause or a delete');
    assert.deepEqual(back.find, [exists[0].find]);
    // the reads of the plans with an id keep their order, with the named id in the order of its target
    const ok = sentBlock(T1, done({ executed: true, overall: 'VERIFIED', platformWrites: 1, items: [row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' } }), { pauses: false });
    assert.deepEqual(wayBackOf(existsOf([ok, block], OVERALL_WORDS)).read, [`qianchuan campaign-detail --id ${ADID}`, READ_STRANGER]);
    // a target without such an id has none of it
    assert.equal(Object.hasOwn(existsOf([failedBlock(T2, new Error('lost'), { mayHaveLeft: true })], OVERALL_WORDS)[0], 'answerNamedAnotherPlan'), false);
    assert.deepEqual(wayBackOf(existsOf([failedBlock(T2, new Error('lost'), { mayHaveLeft: true })], OVERALL_WORDS)).read, []);
});

test('BR-3 end to end: a stranger answer (without and with --pause-after-create) and a plan stored under another name (the answer names the plan this run made): the id the answer named is a READ in wayBack.read and in exists[].find, and the find command lists both tables', async () => {
    for (const [why, state, id] of [
        ['a stranger plan', () => withStranger({ createModes: ['ok', 'stranger'] }), STRANGER],
        ['a plan stored under another name', () => freshOverallBatch({ createModes: ['ok', 'ignored'] }), planIdOf(2)],
    ]) {
        for (const extra of [RUN, PAUSE]) {
            const label = `${why} ${extra === PAUSE ? 'with the pause' : 'no pause'}`;
            const r = await go([...overallCompactFlags(), ...extra], state());
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            const res = r.json();
            assert.equal(res.targets[1].answerNamedAnotherPlan, id, label);
            assert.ok(res.wayBack.read.includes(`qianchuan campaign-detail --id ${id}`), `${label}: ${JSON.stringify(res.wayBack.read)}`);
            assert.equal(res.exists[1].answerNamedAnotherPlan, id, label);
            assert.ok(res.exists[1].find.startsWith('qianchuan uni-campaigns --scene all --view product — the plan that carries the exact name "DY乘方2"'), label);
            assert.ok(res.exists[1].find.includes(`reading it changes nothing: qianchuan campaign-detail --id ${id}.`), `${label}: ${res.exists[1].find}`);
            assert.equal(res.wayBack.pause.includes(`qianchuan plan-switch --id ${id} --to off`), false, `${label}: no pause by that id`);
            assert.equal(res.wayBack.delete.some((d) => d.includes(id)), false, `${label}: no delete by that id`);
        }
    }
});

test('BR-3: the interrupt line of a 乘方 batch names the same find command (both plan tables)', () => {
    const line = interruptLine({ phase: 'in-flight', n: 2, total: 3, name: 'DY乘方2', made: [], notAttempted: [], findPlan: OVERALL_WORDS.findPlan });
    assert.match(line, /find target 2's plan by its exact name \(qianchuan uni-campaigns --scene all --view product\) BEFORE creating anything again/);
});

// ---- BR-8: a create that deleted or changed ANOTHER plan of the account ------------------------------------------------------------------------------------------------------------------------------

const GONE = '1000000000000000701';
const MOVED = '1000000000000000702';
const MAYBE = '1000000000000000703';
const otherPlansResult = (otherPlans, over = {}) => ({
    executed: true, overall: 'UNCERTAIN', platformWrites: 1, created: { adId: ADID, orderId: '1000000000000000301' }, wayBack: { pause: 'x' },
    items: [row(OUTCOME.ACCEPTED_UNVERIFIED, { detail: 'a re-read shows the requested value, but 1 other field(s) this request also set read differently — otherPlans: …' })],
    readBack: { otherPlans }, ...over,
});
const compared = (over = {}) => ({ compared: true, complete: true, missing: [], unconfirmed: [], changed: [], added: [], before: { planCount: 3, complete: true }, after: { planCount: 3, complete: true }, ...over });

test('BR-8: the batch-level anomalies name the ids of the plans the create deleted (no longer listed) or changed, the fields that moved, and what to read — from the single command\'s own comparison of the six listings', () => {
    const block = sentBlock(T1, done(otherPlansResult(compared({ missing: [{ id: GONE, listing: 'x' }], changed: [{ id: MOVED, listing: 'x', fields: ['switch', 'budget'], now: 'x' }] })), 1), { pauses: false });
    const all = anomaliesOf([block]);
    assert.equal(all.length, 1);
    assert.equal(all[0], `target 1: the create deleted or changed OTHER plans of the account (the single command compared the six plan listings before and after): no longer listed: ${GONE}; changed: ${MOVED} (switch, budget). `
        + 'The platform may have deleted or paused plans that exclude the new one, or someone changed them meanwhile; this tool cannot undo it. Read each with qianchuan campaign-detail --id <id> and qianchuan uni-campaigns --scene all before doing anything.');
    // only the plans it found are named: a list that is empty says nothing, a comparison that was not made says nothing
    const onlyChanged = anomaliesOf([sentBlock(T1, done(otherPlansResult(compared({ changed: [{ id: MOVED, listing: 'x', fields: ['switch'], now: 'x' }] })), 1), { pauses: false })]);
    assert.match(onlyChanged[0], /OTHER plans of the account \(the single command compared the six plan listings before and after\): changed: 1000000000000000702 \(switch\)\. The platform may have deleted/);
    assert.doesNotMatch(onlyChanged[0], /no longer listed/);
    for (const quiet of [compared(), compared({ added: ['1000000000000000999'] }), { compared: false, complete: false, missing: [], unconfirmed: [], changed: [], added: [] },
        { compared: false, complete: false, missing: [{ id: GONE, listing: 'x' }], unconfirmed: [], changed: [], added: [] }, undefined, null]) {
        assert.deepEqual(anomaliesOf([sentBlock(T1, done(otherPlansResult(quiet), 1), { pauses: false })]), [], JSON.stringify(quiet));
    }
    // a plan that is only "not confirmed" (it is not among rows that stopped short) is named beside the others, as not confirmed — and alone it alarms nothing, as in the single command
    const withMaybe = anomaliesOf([sentBlock(T1, done(otherPlansResult(compared({ missing: [{ id: GONE, listing: 'x' }], unconfirmed: [{ id: MAYBE, listing: 'x' }] })), 1), { pauses: false })]);
    assert.match(withMaybe[0], /no longer listed: 1000000000000000701; not confirmed either way \(not among the rows of a listing that did not end\): 1000000000000000703\. The platform may/);
    assert.deepEqual(anomaliesOf([sentBlock(T1, done(otherPlansResult(compared({ unconfirmed: [{ id: MAYBE, listing: 'x' }] })), 1), { pauses: false })]), []);
});

test('BR-8: more than ten plans are listed ten at a time with how many more; the entry stays one bounded line', () => {
    const ids = Array.from({ length: 14 }, (_, i) => String(1000000000000000800n + BigInt(i)));
    const block = sentBlock(T1, done(otherPlansResult(compared({ missing: ids.map((id) => ({ id, listing: 'x' })) })), 1), { pauses: false });
    const [entry] = anomaliesOf([block]);
    assert.ok(ids.slice(0, 10).every((id) => entry.includes(id)));
    assert.ok(ids.slice(10).every((id) => !entry.includes(id)));
    assert.match(entry, /no longer listed: 1000000000000000800, [\d, ]+ and 4 more\. The platform may/);
    assert.equal(entry.includes('\n'), false);
    assert.ok(entry.length < 900, `${entry.length} characters`);
});

test('BR-8: `why` is never cut in the middle of an id (a run of digits): a cut that would fall inside one moves to its end; text without digits is cut where it was; a run of 40 digits or more is cut as before', () => {
    const detail = (lead) => `${'x'.repeat(lead)} ${GONE} and then more words that go past the end of the line`;
    // 240 characters: the id starts at 231 (after 230 letters and a space) and ends at 250
    const cutInside = readExecuted(done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: detail(230) })], created: null }, 1), { pauses: false }).words;
    assert.ok(cutInside.endsWith(`${GONE}…`), cutInside);
    assert.equal(cutInside.length, 231 + 19 + 1);
    // a cut that falls outside any number is where it was
    const before = readExecuted(done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: `${'x'.repeat(100)} ${GONE} ${'t'.repeat(300)}` })], created: null }, 1), { pauses: false }).words;
    assert.ok(before.includes(GONE) && before.length === 241, `${before.length}`);
    const exact = readExecuted(done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: `${'x'.repeat(220)} ${GONE} and more` })], created: null }, 1), { pauses: false }).words;
    assert.equal(exact, `${'x'.repeat(220)} ${GONE}…`, 'a cut exactly after an id is where it was');
    // an id that runs to the end of the text is not cut at all: the whole text, and no ellipsis that would claim there was more
    const toTheEnd = readExecuted(done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: `${'x'.repeat(230)} ${GONE}` })], created: null }, 1), { pauses: false }).words;
    assert.equal(toTheEnd, `${'x'.repeat(230)} ${GONE}`);
    const longLetters = readExecuted(done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: 'y'.repeat(1000) })], created: null }, 1), { pauses: false }).words;
    assert.equal(longLetters.length, 241);
    const digits = readExecuted(done({ executed: true, overall: 'FAILED', platformWrites: 1, items: [row(OUTCOME.FAILED, { detail: '7'.repeat(500) })], created: null }, 1), { pauses: false }).words;
    assert.equal(digits.length, 240 + 40 + 1, 'a run of digits is followed to its end at most 40 characters on');
    // the same for the words of an error that ended a target's run
    const error = failedBlock(T2, new Error(`${'z'.repeat(285)} ${GONE} tail`), { mayHaveLeft: false });
    assert.ok(error.why.endsWith(`${GONE}…`), error.why);
});

test('BR-8 end to end: a create that makes the platform DELETE an existing plan stops the batch, and the stdout JSON names that plan (anomalies) — and one that PAUSES an existing plan names it with the field that moved; the 全域 comparison of the listings is the single command\'s, the ids are its own', async () => {
    const removed = freshOverallBatch({ afterCreate: (s) => { s.overallListed = s.overallListed.filter((r) => r.id !== EXISTING_OVERALL); } });
    const r = await go([...overallCompactFlags(), ...RUN], removed);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.json().targets.map((t) => t.status), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.ok(r.json().anomalies.some((a) => a.startsWith('target 1: the create deleted or changed OTHER plans of the account') && a.includes(`no longer listed: ${EXISTING_OVERALL}`)), JSON.stringify(r.json().anomalies));
    assert.ok(r.err.split('\n').some((l) => l.startsWith('note: target 1: the create deleted or changed OTHER plans') && l.includes(EXISTING_OVERALL)), 'the batch repeats it as a note on stderr, as it does every anomaly');
    const paused = freshOverallBatch({ afterCreate: (s) => { s.overallListed = s.overallListed.map((row2) => (row2.id === EXISTING_OVERALL_2 ? { ...row2, adOptType: 1 } : row2)); } });
    const p = await go([...overallCompactFlags(), ...PAUSE], paused);
    assert.equal(p.code, 1, p.err);
    assert.ok(p.json().anomalies.some((a) => a.includes(`changed: ${EXISTING_OVERALL_2} (`) && /\(switch/.test(a)), JSON.stringify(p.json().anomalies));
    // a batch that changed nothing else has no such anomaly
    const clean = await go([...overallCompactFlags(), ...RUN], freshOverallBatch());
    assert.equal(clean.json().anomalies, undefined);
});
