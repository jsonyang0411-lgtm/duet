import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import { readPlanForEdit, unplacedSceneReason } from '../src/commands/qianchuan/edit-overall-detail.mjs';
import { SITES } from '../src/sites.mjs';
import { AAVID, GFVERSION, OTHER_PLAN, P1, adDetailOf, fresh, item, makeGo, pageFactory, platform, updatesOf } from './qianchuan-edit-overall-helpers.mjs';

// A plan whose detail NAMES a scene that is neither 0 (a 全域 plan) nor 1 (a 乘方 plan) is in a table this tool has no form for: the whole-form commands refuse it before any write, naming the key and the number
// (S5 of the safety review; plan-edit-schedule and plan-edit-aigc already did, through unplacedReason). A detail with NO scene key keeps the behaviour it always had — there is no evidence about real plans
// without the key. The plan is the 全域 plan of the fake (OTHER_PLAN) with the detail's scene changed. Every id, name and number here is made up.

const withScene = (edit) => () => {
    const s = fresh();
    s.detailBroken = (id) => { const j = adDetailOf(id, s.plans[id], s.catalog); edit(j.data.adDetailInfo); return j; };
    return s;
};
const setAuto = (n) => (info) => { info.autoManageCmd.adlabScene = n; };
const setTop = (n) => (info) => { info.autoManageCmd.adlabScene = 0; info.adlabScene = n; };
const COMMANDS = [
    ['plan-edit-qcpx', planEditQcpx, ['--id', OTHER_PLAN, '--to', 'off']],
    ['plan-edit-form-aigc', planEditFormAigc, ['--id', OTHER_PLAN, '--to', 'off']],
    ['plan-edit-start', planEditStart, ['--id', OTHER_PLAN, '--to', '2026-10-12']],
    ['plan-edit-products', planEditProducts, ['--id', OTHER_PLAN, '--add', P1]],
];

test('unplacedSceneReason: a scene key that is PRESENT and is neither 0 nor 1 is a reason, naming the key and the number; 0, 1, absent, null, a text and a missing autoManageCmd are not (formFacts judges those as it always did)', () => {
    const json = (info) => ({ data: { adDetailInfo: info } });
    assert.match(unplacedSceneReason(json({ autoManageCmd: { adlabScene: 2 } })), /autoManageCmd\.adlabScene is 2/);
    assert.match(unplacedSceneReason(json({ autoManageCmd: { adlabScene: -1 } })), /autoManageCmd\.adlabScene is -1/);
    assert.match(unplacedSceneReason(json({ autoManageCmd: { adlabScene: 0 }, adlabScene: 3 })), /adDetailInfo\.adlabScene is 3/, 'the place that holds the deciding number is named');
    for (const info of [{ autoManageCmd: { adlabScene: 0 } }, { autoManageCmd: { adlabScene: 1 } }, { autoManageCmd: { adlabScene: 1 }, adlabScene: 2 }, { autoManageCmd: {} }, { autoManageCmd: { adlabScene: null } },
        { autoManageCmd: { adlabScene: '2' } }, { autoManageCmd: { adlabScene: 2.5 } }, {}]) {
        assert.equal(unplacedSceneReason(json(info)), null, JSON.stringify(info));
    }
    assert.equal(unplacedSceneReason({ data: {} }), null);
    assert.equal(unplacedSceneReason(null), null);
    const text = unplacedSceneReason(json({ autoManageCmd: { adlabScene: 2 } }));
    assert.match(text, /neither the 全域 table \(adlabScene 0\) nor the 乘方 table \(adlabScene 1\)/);
    assert.match(text, /nothing is sent/);
});

test('readPlanForEdit carries the reason of a placed-nowhere plan (kind uni, the one GET) and none for a plan the tool places', async () => {
    const run = async (edit) => {
        const state = withScene(edit)();
        const factory = pageFactory(platform(state));
        const t = factory.make(SITES.qianchuan);
        return readPlanForEdit(t, { aavid: AAVID, gfversion: GFVERSION }, OTHER_PLAN);
    };
    const two = await run(setAuto(2));
    assert.equal(two.kind, 'uni');
    assert.match(two.sceneReason, /autoManageCmd\.adlabScene is 2/);
    assert.equal((await run(setAuto(0))).sceneReason, null);
    assert.equal((await run((info) => { delete info.autoManageCmd.adlabScene; })).sceneReason, null, 'no scene key: nothing to say, as before');
});

for (const [name, module, argv] of COMMANDS) {
    test(`${name} refuses a plan whose detail names scene 2 or -1: FAILED, notSent, no update, the key and the number named — in a run and in a preview`, async () => {
        const go = makeGo(module, name);
        for (const [label, edit, words] of [['2', setAuto(2), /autoManageCmd\.adlabScene is 2/], ['-1', setAuto(-1), /autoManageCmd\.adlabScene is -1/], ['3 in the top-level place', setTop(3), /adDetailInfo\.adlabScene is 3/]]) {
            const r = await go([...argv, '--execute'], withScene(edit)());
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.equal(item(r, OTHER_PLAN).outcome, 'FAILED', label);
            assert.equal(item(r, OTHER_PLAN).notSent, true, label);
            assert.match(item(r, OTHER_PLAN).detail, words, label);
            assert.deepEqual(updatesOf(r), [], `${label}: nothing written`);
            const p = await go(argv, withScene(edit)());
            assert.equal(item(p, OTHER_PLAN).blocked, true, `${label}: preview`);
            assert.match(item(p, OTHER_PLAN).detail, words, `${label}: preview`);
            assert.deepEqual(updatesOf(p), []);
        }
    });

    test(`${name} on a plan whose detail has NO scene key does what it always did: the 全域 form is written`, async () => {
        const go = makeGo(module, name);
        const r = await go([...argv, '--execute'], withScene((info) => { delete info.autoManageCmd.adlabScene; })());
        assert.equal(r.code, 0, r.err);
        assert.equal(updatesOf(r).length, 1);
        assert.equal(item(r, OTHER_PLAN).outcome, 'VERIFIED_SUCCESS');
    });
}

test('plan-edit-detail says it as a reason of editForm: rebuildable false, the key and the number named; a plan with no scene key is as before', async () => {
    const go = makeGo(planEditDetail, 'plan-edit-detail');
    const r = await go(['--id', OTHER_PLAN], withScene(setAuto(2))());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().editForm.rebuildable, false);
    assert.match(r.json().editForm.reasons.join(' | '), /autoManageCmd\.adlabScene is 2/);
    const none = await go(['--id', OTHER_PLAN], withScene((info) => { delete info.autoManageCmd.adlabScene; })());
    assert.equal(none.json().editForm.rebuildable, true, JSON.stringify(none.json().editForm.reasons));
    const ok = await go(['--id', OTHER_PLAN], withScene(setAuto(0))());
    assert.equal(ok.json().editForm.rebuildable, true);
});
