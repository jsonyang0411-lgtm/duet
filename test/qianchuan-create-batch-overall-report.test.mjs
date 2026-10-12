import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTCOME } from '../src/outcome.mjs';
import { agreementTarget, planTargets } from '../src/commands/qianchuan/create-batch-plan.mjs';
import { overallAgreementTarget, planOverallTargets } from '../src/commands/qianchuan/create-batch-overall-plan.mjs';
import {
    FIND_PLAN, OVERALL_WORDS, STATUS, UNI_WORDS, errorBlock, existsOf, failedBlock, goOnOf, interruptLine, itemsOf, notAttemptedBlock, previewBlock, readExecuted, sentBlock, wayBackOf,
} from '../src/commands/qianchuan/create-batch-report.mjs';
import { fileTarget, planFile } from './qianchuan-create-batch-helpers.mjs';
import { PRODUCTS, U1, U2, overallFileTarget, overallOptsOf } from './qianchuan-create-batch-overall-helpers.mjs';

// What the batch says about a batch of 商品乘方 plans (create-batch-report.mjs): the same pure functions as for the 全域 batch, with the few words that are the scene's — what a block shows of its target
// (pairs, not one 抖音号), the command that finds a 乘方 plan, the plan file a stopped batch hands over and how to run it, the line an interrupt prints. The results here are hand-made in the shape the
// single command's result has (the command's own tests run the real thing). Every id, name and number is made up.

const ADID = '1000000000000000201';
const { targets } = planOverallTargets(overallOptsOf({ 'products-each': PRODUCTS.slice(0, 4).join(',') }));
const [T1, T2, T3, T4] = targets;
const row = (outcome, extra = {}) => ({ targetKind: 'adId', targetId: 'new-1', outcome, detail: `${outcome} detail`, currentValue: '(not created yet)', desiredValue: 'x', unlocated: false, blocked: false, ...extra });
const verifiedResult = (over = {}) => ({ executed: true, overall: 'VERIFIED', platformWrites: 1, items: [row(OUTCOME.VERIFIED_SUCCESS)], created: { adId: ADID, orderId: '1000000000000000301' }, ...over });
const done = (result, exitCode = 0) => ({ exitCode, result });

const OLD_GO_ON_HOW = 'save goOn.agreement as a plan file and run this command again with --agreement <that file> and the options that are not about the targets (--execute, --pause-after-create, --wait-between, --aavid, '
    + 'the --expect-* checks …); NOT with --products-each, --name-template or the value flags of the compact form (--aweme --bid --budget --roi --start --end --qcpx --aigc): the file holds the values of '
    + 'each target, those flags are a usage error without --products-each, and with it the products would be expanded again beside the file\'s targets (a product or a name that is in both is a usage error); '
    + 'never the original targets again (the first plan file, or --products-each): the names of the plans that exist are taken';

test('the words of the 全域 batch are what they were (UNI_WORDS): the command that finds a plan, the plan file entry, the way to go on', () => {
    assert.equal(UNI_WORDS.findPlan, 'qianchuan uni-campaigns --view product');
    assert.equal(FIND_PLAN, UNI_WORDS.findPlan);
    assert.equal(UNI_WORDS.agreementTarget, agreementTarget);
    assert.equal(UNI_WORDS.goOnHow, OLD_GO_ON_HOW);
    assert.equal(Object.isFrozen(UNI_WORDS), true);
});

test('the words of the 乘方 batch (OVERALL_WORDS): the 乘方 table\'s command finds a plan, the plan file entry is the 乘方 target, and the way to go on says --scene overall and a pair', () => {
    assert.equal(OVERALL_WORDS.findPlan, 'qianchuan uni-campaigns --scene all --view product');
    assert.equal(OVERALL_WORDS.agreementTarget, overallAgreementTarget);
    assert.ok(OVERALL_WORDS.goOnHow.startsWith('save goOn.agreement as a plan file and run this command again with --scene overall --agreement <that file> and the options that are not about the targets ('));
    assert.match(OVERALL_WORDS.goOnHow, /\(a pair or a name that is in both is a usage error\)/);
    assert.doesNotMatch(OVERALL_WORDS.goOnHow, /a product or a name/);
    // the rest of the sentence is the 全域 one, word for word
    assert.equal(OVERALL_WORDS.goOnHow.replace('--scene overall --agreement', '--agreement').replace('(a pair or a name', '(a product or a name'), OLD_GO_ON_HOW);
    assert.equal(Object.isFrozen(OVERALL_WORDS), true);
});

test('the block of a 乘方 target shows its pairs, its products and its bid type — the 抖音号 only inside the pairs — and nothing of the 全域 block\'s aweme', () => {
    const pre = previewBlock(T1, done({ executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW)], blocked: [] }), { pauses: false });
    assert.deepEqual(Object.keys(pre).slice(0, 10), ['n', 'name', 'source', 'index', 'pairs', 'products', 'bid', 'note', 'startsAtOnce', 'status']);
    assert.deepEqual([pre.n, pre.name, pre.source, pre.index, pre.pairs, pre.products, pre.bid, pre.note, pre.startsAtOnce, pre.status],
        [1, 'DY乘方1', 'products-each', 1, [{ productId: PRODUCTS[0], awemeUid: U1 }], [PRODUCTS[0]], 'custom', null, false, STATUS.WOULD_CREATE]);
    assert.equal(Object.hasOwn(pre, 'aweme'), false);
    const err = errorBlock(T2, Object.assign(new Error('[SCHEMA_MISMATCH] the answer has 9300000000000001 in it'), { code: 'SCHEMA_MISMATCH', exitCode: 1 }), { mask: (t) => t.replace(/\d{6,}/g, '<digits>') });
    assert.deepEqual([err.status, err.pairs, err.products, err.bid], [STATUS.PREVIEW_ERROR, [{ productId: PRODUCTS[1], awemeUid: U1 }], [PRODUCTS[1]], 'custom']);
    const sent = sentBlock(T1, done(verifiedResult()), { pauses: false });
    assert.deepEqual([sent.status, sent.adId, sent.pairs.length, sent.products], [STATUS.CREATED, ADID, 1, [PRODUCTS[0]]]);
    const failed = failedBlock(T3, new Error('boom'), { mayHaveLeft: true });
    assert.deepEqual([failed.status, failed.pairs, failed.products], [STATUS.NOT_VERIFIED, [{ productId: PRODUCTS[2], awemeUid: U1 }], [PRODUCTS[2]]]);
    const never = notAttemptedBlock(T4, 'because');
    assert.deepEqual([never.status, never.pairs, never.products, never.bid], [STATUS.NOT_ATTEMPTED, [{ productId: PRODUCTS[3], awemeUid: U1 }], [PRODUCTS[3]], 'custom']);
    // a target with several pairs shows all of them
    const many = planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: [`${PRODUCTS[0]}:${U1}`, `${PRODUCTS[0]}:${U2}`, `${PRODUCTS[1]}:${U1}`] })] }) }).targets[0];
    const block = notAttemptedBlock(many, 'x');
    assert.deepEqual(block.pairs.map((p) => `${p.productId}:${p.awemeUid}`), [`${PRODUCTS[0]}:${U1}`, `${PRODUCTS[0]}:${U2}`, `${PRODUCTS[1]}:${U1}`]);
    assert.deepEqual(block.products, [PRODUCTS[0], PRODUCTS[1]]);
    // the rows of the roll-up are keyed by target as for any batch
    assert.deepEqual(itemsOf([sent, never], { executed: true }).map((i) => [i.targetId, i.batchTarget, i.name, i.outcome]), [['target-1', 1, 'DY乘方1', 'VERIFIED_SUCCESS'], ['target-4', 4, 'DY乘方4', 'FAILED']]);
});

test('the reasons a preview gives keep the product ids of the target (its own) and mask every other run of six digits — the 抖音号\'s user id and the platform\'s numbers among them', () => {
    const would = { executed: false, platformWrites: 0, items: [row(OUTCOME.PREVIEW, { blocked: true })], blocked: [`商品 ${PRODUCTS[0]} 的投放类型检查列出了 9300000000000001；抖音号 ${U1} 不在商品 ${PRODUCTS[0]} 的多抖音号列表里`] };
    const block = previewBlock(T1, done(would), { pauses: false });
    assert.equal(block.status, STATUS.BLOCKED);
    assert.equal(block.blocked.length, 1);
    assert.ok(block.blocked[0].includes(PRODUCTS[0]), 'the product id of the target stays');
    assert.ok(!block.blocked[0].includes('9300000000000001'));
    assert.ok(!block.blocked[0].includes(U1), 'the 抖音号 id is masked');
    assert.match(block.blocked[0], /商品 1000000000000000101 的投放类型检查列出了 <digits>；抖音号 <digits> 不在商品 1000000000000000101 的多抖音号列表里/);
});

test('where a 乘方 plan is looked for: a plan that MAY exist and has no id is found with the 乘方 table\'s command, and the way back lists it — the 全域 batch\'s find command is unchanged', () => {
    const unknown = failedBlock(T2, new Error('lost'), { mayHaveLeft: true });
    const ok = sentBlock(T1, done(verifiedResult()), { pauses: false });
    const overall = existsOf([ok, unknown], OVERALL_WORDS);
    assert.deepEqual(overall.map((e) => [e.n, e.exists, e.adId]), [[1, true, ADID], [2, 'unknown', null]]);
    assert.equal(Object.hasOwn(overall[0], 'find'), false);
    assert.match(overall[1].find, / — the plan that carries the exact name "DY乘方2"\. It MAY BE ON and spending \(a new plan is created ON, and nothing is known to have paused it\): once found, pause it with qianchuan plan-switch --id <its id> --to off\. The lists lag: look again after a minute before concluding there is none\.$/);
    assert.deepEqual(wayBackOf(overall).find, [overall[1].find]);
    assert.equal(existsOf([ok, unknown])[1].find, 'qianchuan uni-campaigns --view product — the plan that carries the exact name "DY乘方2"', 'by default it is the 全域 batch\'s');
    assert.deepEqual(existsOf([ok, unknown], UNI_WORDS), existsOf([ok, unknown]));
});

test('the targets a stopped batch hands over: the 乘方 plan file entries, and a way to go on that says --scene overall — and that file is one this batch reads and runs', () => {
    const made = sentBlock(T1, done(verifiedResult()), { pauses: false });
    const stopped = failedBlock(T2, new Error('lost'), { mayHaveLeft: true });
    const rest = [notAttemptedBlock(T3, 'stopped'), notAttemptedBlock(T4, 'stopped')];
    const on = goOnOf([made, stopped, ...rest], targets, OVERALL_WORDS);
    assert.deepEqual(on.notAttempted, [{ n: 3, name: 'DY乘方3' }, { n: 4, name: 'DY乘方4' }]);
    assert.deepEqual(on.agreement.targets, [overallAgreementTarget(T3), overallAgreementTarget(T4)]);
    assert.deepEqual(on.stoppedTarget.agreement, overallAgreementTarget(T2));
    assert.equal(on.stoppedTarget.n, 2);
    assert.equal(on.how, OVERALL_WORDS.goOnHow);
    assert.match(on.how, /with --scene overall --agreement <that file>/);
    for (const entry of on.agreement.targets) {
        assert.equal(Object.hasOwn(entry, 'products'), false, 'not a 全域 entry');
        assert.equal(typeof entry.product, 'string');
        assert.equal(typeof entry.aweme, 'string');
    }
    // the file the result hands over is a plan file of this scene: it is read and gives the same requests
    const again = planOverallTargets({ agreement: planFile({ targets: [on.stoppedTarget.agreement, ...on.agreement.targets] }) });
    assert.deepEqual(again.targets.map((t) => t.req), [T2, T3, T4].map((t) => t.req));
    // by default (and for UNI_WORDS) it is the 全域 batch's way to go on, with the 全域 plan file entries
    const uniTargets = planTargets({ agreement: planFile({ targets: [fileTarget(1), fileTarget(2)] }) }).targets;
    const uniBlocks = [sentBlock(uniTargets[0], done(verifiedResult()), { pauses: false }), notAttemptedBlock(uniTargets[1], 'stopped')];
    const uniOn = goOnOf(uniBlocks, uniTargets);
    assert.equal(uniOn.how, OLD_GO_ON_HOW);
    assert.deepEqual(uniOn.agreement.targets, [agreementTarget(uniTargets[1])]);
    assert.deepEqual(goOnOf(uniBlocks, uniTargets, UNI_WORDS), uniOn);
});

test('the interrupt line of a 乘方 batch names the 乘方 table\'s command where it tells the reader to find the plan; by default it names the 全域 one', () => {
    const state = { phase: 'in-flight', n: 2, total: 3, name: 'DY乘方2', made: [{ n: 1, name: 'DY乘方1', adId: ADID, planState: 'on' }], notAttempted: [{ n: 3, name: 'DY乘方3' }] };
    const overall = interruptLine({ ...state, findPlan: OVERALL_WORDS.findPlan });
    assert.match(overall, /find target 2's plan by its exact name \(qianchuan uni-campaigns --scene all --view product\) BEFORE creating anything again/);
    assert.doesNotMatch(overall, /\(qianchuan uni-campaigns --view product\)/);
    assert.equal(overall.indexOf('\n'), overall.length - 1, 'one line');
    const byDefault = interruptLine(state);
    assert.match(byDefault, /find target 2's plan by its exact name \(qianchuan uni-campaigns --view product\) BEFORE creating anything again/);
    assert.equal(byDefault, interruptLine({ ...state, findPlan: FIND_PLAN }));
    // the other phases do not mention the command
    for (const phase of ['between', 'preparing']) assert.equal(interruptLine({ ...state, phase, findPlan: OVERALL_WORDS.findPlan }), interruptLine({ ...state, phase }));
});

// ---- a plan the create's answer named that is not the plan this run made ------------------------------------------------------------------------------------------------------------------------

test('a plan the answer named that plan-create-overall-product says is not this run\'s (it prints no way back: wayBack null) is NOT counted as the plan this target made: no id, the plan MAY exist, found by name — and no pause or delete for the other plan, only a read of the id the answer named', () => {
    const otherPlan = verifiedResult({ items: [row(OUTCOME.ACCEPTED_UNVERIFIED)], overall: 'UNCERTAIN', wayBack: null });
    const read = readExecuted(done(otherPlan, 1), { pauses: false });
    assert.deepEqual([read.verified, read.adId, read.planExists, read.planState, read.namedAnother], [false, null, 'unknown', 'unknown', ADID]);
    assert.match(read.unmet.join(' '), new RegExp(`the plan the create's answer named \\(${ADID}\\) is not the plan this run made: the single command prints no way back for it`));
    assert.doesNotMatch(read.unmet.join(' '), /it names no plan id/);
    const block = sentBlock(T2, done(otherPlan, 1), { pauses: false });
    assert.deepEqual([block.status, block.adId, block.planExists, block.answerNamedAnotherPlan], [STATUS.NOT_VERIFIED, null, 'unknown', ADID]);
    const exists = existsOf([block], OVERALL_WORDS);
    assert.deepEqual(exists.map((e) => [e.n, e.adId, e.exists]), [[2, null, 'unknown']]);
    assert.match(exists[0].find, / — the plan that carries the exact name "DY乘方2"\. It MAY BE ON and spending/);
    const back = wayBackOf(exists);
    assert.deepEqual([back.pause, back.delete, back.deleteAgreements, back.find.length], [[], [], [], 1], `no pause or delete for ${ADID}`);
    assert.deepEqual(back.read, [`qianchuan campaign-detail --id ${ADID}`], 'the one command for the id the answer named is a READ (BR-3): reading changes nothing');
    assert.ok(!JSON.stringify([back.pause, back.delete, back.deleteAgreements]).includes(ADID));
    assert.ok(!JSON.stringify(itemsOf([block], { executed: true })).includes(`"adId":"${ADID}"`), 'the rows do not carry the other plan\'s id as this target\'s');
    // the same with the pause: the pause went to that plan, and the batch does not call the target paused or the plan its own
    const withPause = verifiedResult({
        platformWrites: 2, items: [row(OUTCOME.VERIFIED_SUCCESS), row(OUTCOME.VERIFIED_SUCCESS, { targetId: ADID })], overall: 'UNCERTAIN', wayBack: null,
        pauseAfterCreate: { status: 'PAUSED_OTHER_PLAN', planState: 'unknown', ok: false, planId: ADID },
    });
    const paused = readExecuted(done(withPause, 1), { pauses: true });
    assert.deepEqual([paused.verified, paused.adId, paused.planExists, paused.pauseVerified, paused.namedAnother], [false, null, 'unknown', false, ADID]);
});

test('every other result keeps its plan: the answer\'s id is the target\'s plan whenever the single command prints a way back for it (an object) or says nothing about one (a result without the key, as the 全域 command\'s hand-made ones in the other tests)', () => {
    for (const wayBack of [{ pause: 'qianchuan plan-switch --id x --to off', delete: 'qianchuan plan-delete …' }, undefined]) {
        const read = readExecuted(done(verifiedResult({ wayBack })), { pauses: false });
        assert.deepEqual([read.verified, read.adId, read.planExists, read.namedAnother], [true, ADID, true, null], JSON.stringify(wayBack));
    }
    // a result without an id has no id to be wrong about
    assert.equal(readExecuted(done(verifiedResult({ created: null, wayBack: null }), 1), { pauses: false }).namedAnother, null);
    assert.equal(Object.hasOwn(sentBlock(T1, done(verifiedResult({ wayBack: {} })), { pauses: false }), 'answerNamedAnotherPlan'), false);
});
