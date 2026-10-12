import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as productCmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import {
    EXTRA_PAUSE_KINDS, PAUSE_KINDS, PAUSE_OPTION, interruptLine, makePauseAfterCreate, pauseRequested,
} from '../src/commands/qianchuan/pause-after-create.mjs';
import { makeGoPause, product } from './qianchuan-pause-helpers.mjs';

// The pause after a create (pause-after-create.mjs) for a plan of a kind the three first create commands do not make: a 商品乘方 plan. PAUSE_KINDS — which the tests and the help of those three pin —
// is not changed; the new kind lives in EXTRA_PAUSE_KINDS. The pause request is plan-switch's for ONE plan, which is the 乘方 table's own (the React row switch and the Vue one send the same body for one
// plan: overall-investigation.md V15, plan-common.mjs reactOperationBody says so), the words differ: where the plan is found without an id, and what has been run.

test('PAUSE_KINDS is what it was (three kinds, frozen); the 乘方 kind is in EXTRA_PAUSE_KINDS, frozen, with its own words', () => {
    assert.deepEqual(Object.keys(PAUSE_KINDS), ['product', 'live', 'shop']);
    assert.ok(Object.isFrozen(PAUSE_KINDS));
    assert.deepEqual(Object.keys(EXTRA_PAUSE_KINDS), ['overall']);
    assert.ok(Object.isFrozen(EXTRA_PAUSE_KINDS) && Object.isFrozen(EXTRA_PAUSE_KINDS.overall));
    const k = EXTRA_PAUSE_KINDS.overall;
    assert.equal(k.marGoal, 1);
    assert.equal(k.readsByName, true, 'the create command looks for a plan with the name this run sent when the answer names none');
    assert.match(k.label, /商品乘方/);
    assert.match(k.lookup, /qianchuan uni-campaigns --scene overall/);
    assert.match(k.lookup, /none of the four 全域 views/, 'a 乘方 plan is not where the 全域 kinds look');
    // the evidence says what the two real creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51) made true: the request WAS sent for a 乘方 plan twice, each time by the pause after a create; the command plan-switch was not run on one, a start never
    assert.match(k.evidence, /it was sent for a 乘方 plan TWICE, each time as the pause after a real run of plan-create-overall-product \(2026-10-10, docs\/VALIDATION\.md sections 49 and 51\): the first \(07:43-07:47\) was handed to the transport 4 ms after the create's answer, answered at \+338 ms \(VERIFIED_SUCCESS\), the plan read OFF at \+1560 ms; the second \(15:38-15:42\) 3 ms after the answer, answered at \+467 ms \(VERIFIED_SUCCESS\), the plan read OFF at \+1699 ms; /);
    assert.match(k.evidence, /the command plan-switch itself ran for real on a 乘方 plan on 2026-10-11 \(section 57: --to on and --to off on a test plan whose start lay two weeks ahead, both VERIFIED_SUCCESS; before that its request had gone out only as the pause after a create, sections 49 and 51\); /);
    assert.doesNotMatch(k.evidence, /and a start \(--to on\) never/);
    assert.doesNotMatch(k.evidence, /has never been run on a 乘方 plan|neither has plan-create-overall-product|ONCE|the one real run/);
    assert.match(k.evidence, /plan-create-overall-product/);
    assert.match(k.evidence, /needs adOptType and marGoal in the plan's detail/);
    assert.match(k.evidence, /sends for one plan/);
    // the plan the pause went to is compared with the name this run sent: only for the kind whose create answer has been seen twice (the first three kinds' answers have been seen many times)
    assert.equal(k.checksName, true);
    for (const [name, kind] of Object.entries(PAUSE_KINDS)) assert.equal(Object.hasOwn(kind, 'checksName'), false, `${name}: the first three create commands do not compare names (their answers have been seen)`);
});

test('pauseRequested accepts the 乘方 kind, still refuses a kind nobody knows, and still takes the option as a flag', () => {
    assert.equal(pauseRequested({ [PAUSE_OPTION]: true }, 'overall'), true);
    assert.equal(pauseRequested({}, 'overall'), false);
    assert.equal(pauseRequested({ [PAUSE_OPTION]: false }, 'overall'), false);
    assert.throws(() => pauseRequested({ [PAUSE_OPTION]: true }, 'sideways'), /not offered for this kind of plan \(sideways\)/);
    assert.throws(() => pauseRequested({ [PAUSE_OPTION]: 'maybe' }, 'overall'), /is a flag \(it takes no value\)/);
});

test('makePauseAfterCreate builds for the 乘方 kind (and for no other unknown one), and the interrupt line it prints names where a 乘方 plan is found', () => {
    const parts = { t: {}, site: {}, account: {}, ctx: {}, execute: false, created: { adId: null }, idsOf: () => ({}), planKey: 'new-1', name: 'x' };
    const pause = makePauseAfterCreate({ ...parts, kind: 'overall' });
    assert.equal(typeof pause.guardSend, 'function');
    assert.throws(() => makePauseAfterCreate({ ...parts, kind: 'sideways' }), /no plan kind sideways/);
    const line = interruptLine({ phase: 'create-in-flight', lookup: EXTRA_PAUSE_KINDS.overall.lookup });
    assert.match(line, /qianchuan uni-campaigns --scene overall/);
});

test('the first three kinds compare no names: a 全域 create whose stored plan carries another name than the one sent (the platform ignored it) is paused and read as it always was — no PAUSED_OTHER_PLAN, the same status', async () => {
    const go = makeGoPause(productCmd, 'plan-create-uni-product');
    const r = await go([...product.flags(), '--execute', `--${PAUSE_OPTION}`], product.fresh({ write: 'ignored' }));
    assert.doesNotMatch(r.err, /PAUSED_OTHER_PLAN/);
    assert.equal(Object.hasOwn(r.json().pauseAfterCreate, 'pausedOtherPlan'), false);
    assert.equal(r.json().pauseAfterCreate.status, 'PAUSED', 'the pause itself worked on the plan the answer named');
    assert.equal(r.json().pauseAfterCreate.planState, 'off');
});

test('the comment of the 乘方 kind says the shape of the create\'s answer was seen twice (docs/VALIDATION.md sections 49 and 51), not once', () => {
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/pause-after-create.mjs', import.meta.url), 'utf8').replace(/\n\s*\/\/ ?/g, ' ').replace(/\s+/g, ' ');
    assert.match(src, /The shape of this create's answer was seen TWICE \(the real runs of 2026-10-10, docs\/VALIDATION\.md sections 49 and 51: the first answer's data held adId and orderId, the second named the plan's adId too\), and the pause is sent for the adId it names/);
    assert.doesNotMatch(src, /seen ONCE|the real run of 2026-10-10, docs\/VALIDATION\.md section 49: adId and orderId/);
});
