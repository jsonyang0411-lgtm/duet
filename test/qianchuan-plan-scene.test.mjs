import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ADLAB_SCENES, ADLAB_SCENE_OVERALL, planRow, sceneOf, sceneProblem } from '../src/commands/qianchuan/common.mjs';
import { addSceneNotes, isOverallPlan, isUniPlan, planStateFrom, sceneNotes, unplacedReason } from '../src/commands/qianchuan/plan-state.mjs';
import { planDetail } from '../src/commands/qianchuan/campaign-detail.mjs';
import * as campaignDetail from '../src/commands/qianchuan/campaign-detail.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import * as planRename from '../src/commands/qianchuan/plan-rename.mjs';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import * as planEditAigc from '../src/commands/qianchuan/plan-edit-aigc.mjs';
import * as planEditHours from '../src/commands/qianchuan/plan-edit-hours.mjs';
import { blockReasons as hoursBlockReasons } from '../src/commands/qianchuan/plan-edit-hours.mjs';
import { blockReasons as scheduleBlockReasons } from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import { blockReasons as aigcBlockReasons } from '../src/commands/qianchuan/plan-edit-aigc.mjs';
import { editStateFrom } from '../src/commands/qianchuan/plan-edit-common.mjs';
import { fingerprint } from '../tools/acceptance-qc-run1.mjs';
import * as P from './qianchuan-plan-helpers.mjs';
import * as E from './qianchuan-plan-edit-helpers.mjs';

// The scene of a plan (全域, adlabScene 0, or 商品乘方, adlabScene 1): the page's own kind test (uni-pmc index~144.5409ecb1.js @13867), the additive columns it adds to the plan
// row, the plan state and the plan detail, and what each plan write does with a 乘方 plan. Every id, name and number here is made up.

const { A, B } = P;

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// sceneOf: the page's rule

test('the names of the platform\'s AdlabScene values: 0 is uni, 1 is overall (frozen), and the constant for the 乘方 scene is 1', () => {
    assert.deepEqual({ ...ADLAB_SCENES }, { 0: 'uni', 1: 'overall' });
    assert.ok(Object.isFrozen(ADLAB_SCENES));
    assert.equal(ADLAB_SCENE_OVERALL, 1);
});

test('each of the four places the page reads decides by itself: 1 is overall, 0 is uni', () => {
    const places = [
        (v) => ({ adlabScene: v }),
        (v) => ({ adDetailInfo: { autoManageCmd: { adlabScene: v } } }),
        (v) => ({ autoManageCmd: { adlabScene: v } }),
        (v) => ({ adDetailInfo: { adlabScene: v } }),
    ];
    places.forEach((at, i) => {
        assert.deepEqual(sceneOf(at(1)), { adlabScene: 1, scene: 'overall' }, `place ${i}`);
        assert.deepEqual(sceneOf(at(0)), { adlabScene: 0, scene: 'uni' }, `place ${i}`);
        assert.deepEqual(sceneOf(at(1), { what: 'x' }), { adlabScene: 1, scene: 'overall' }, `place ${i}, strict`);
    });
});

test('the page\'s `a || b || c || d`: the FIRST value that is not false-ish is the scene, in the page\'s order — a 0 beside a 1 reads 1 from either side', () => {
    assert.deepEqual(sceneOf({ adlabScene: 0, autoManageCmd: { adlabScene: 1 } }), { adlabScene: 1, scene: 'overall' });
    assert.deepEqual(sceneOf({ adlabScene: 1, autoManageCmd: { adlabScene: 0 } }), { adlabScene: 1, scene: 'overall' });
    // a number that is neither 0 nor 1 decides (the page: 1 === 2 is false) and is KEPT, never turned into a scene
    assert.deepEqual(sceneOf({ adlabScene: 2, autoManageCmd: { adlabScene: 1 } }), { adlabScene: 2, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: 0, autoManageCmd: { adlabScene: 2 } }), { adlabScene: 2, scene: null });
    assert.deepEqual(sceneOf({ adDetailInfo: { autoManageCmd: { adlabScene: 3 } }, autoManageCmd: { adlabScene: 1 } }), { adlabScene: 3, scene: null }, 'the wrapper path comes before the plain one');
    assert.deepEqual(sceneOf({ adlabScene: 0, adDetailInfo: { adlabScene: 1 } }), { adlabScene: 1, scene: 'overall' }, 'the fourth place is read when the first three say nothing');
    assert.deepEqual(sceneOf({ adlabScene: -1 }), { adlabScene: -1, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: 99 }), { adlabScene: 99, scene: null });
});

test('no value at all is null (the platform gave none), not 全域: a row without the field, an empty autoManageCmd, nothing to read', () => {
    for (const row of [{}, { id: 1 }, { autoManageCmd: {} }, { autoManageCmd: null }, { adlabScene: null }, { adlabScene: undefined }, { adDetailInfo: {} }, null, undefined, [], 'text', 7]) {
        assert.deepEqual(sceneOf(row), { adlabScene: null, scene: null }, JSON.stringify(row));
    }
    assert.deepEqual(sceneOf({ adlabScene: null, autoManageCmd: { adlabScene: 0 } }), { adlabScene: 0, scene: 'uni' }, 'a 0 anywhere is the platform saying 0');
});

test('lenient (a listing row): something that is not a whole number reads as nothing — the display column never stops a read; a false-ish one does not decide', () => {
    assert.deepEqual(sceneOf({ adlabScene: '1' }), { adlabScene: null, scene: null }, 'text "1" is not the number 1: 1 === "1" is false on the page too');
    assert.deepEqual(sceneOf({ adlabScene: true }), { adlabScene: null, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: 1.5 }), { adlabScene: null, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: {} }), { adlabScene: null, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: [1] }), { adlabScene: null, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: '', autoManageCmd: { adlabScene: 1 } }), { adlabScene: 1, scene: 'overall' }, '"" is false-ish: the next place decides');
    assert.deepEqual(sceneOf({ adlabScene: false, autoManageCmd: { adlabScene: 1 } }), { adlabScene: 1, scene: 'overall' });
    assert.deepEqual(sceneOf({ adlabScene: 'x', autoManageCmd: { adlabScene: 1 } }), { adlabScene: null, scene: null }, 'a truthy stranger decides, as on the page, and is unreadable: never the 1 behind it');
});

test('strict (`what` given — the check of every row of a 乘方 listing): a place that holds something other than a whole number is SCHEMA_MISMATCH naming the place and the KIND, never the value', () => {
    const cases = [
        [{ adlabScene: 'secret-31' }, /"adlabScene" is text, not a whole number/],
        [{ adlabScene: 8123456.5 }, /"adlabScene" is a number, not a whole number/],
        [{ adlabScene: true }, /"adlabScene" is a boolean, not a whole number/],
        [{ adlabScene: '' }, /"adlabScene" is text, not a whole number/],
        [{ adlabScene: false }, /"adlabScene" is a boolean, not a whole number/],
        [{ adlabScene: [] }, /"adlabScene" is a list, not a whole number/],
        [{ adlabScene: {} }, /"adlabScene" is an object, not a whole number/],
        [{ autoManageCmd: { adlabScene: 'secret-31' } }, /"autoManageCmd\.adlabScene" is text, not a whole number/],
        [{ adDetailInfo: { adlabScene: 'secret-31' } }, /"adDetailInfo\.adlabScene" is text, not a whole number/],
        [{ adDetailInfo: { autoManageCmd: { adlabScene: 'secret-31' } } }, /"adDetailInfo\.autoManageCmd\.adlabScene" is text, not a whole number/],
        [{ adlabScene: 1, autoManageCmd: { adlabScene: 'secret-31' } }, /"autoManageCmd\.adlabScene" is text/], // a stranger BEHIND a 1 is still a stranger
        [{ adlabScene: 1e300 }, /"adlabScene" is a number, not a whole number/],
    ];
    for (const [row, message] of cases) {
        assert.throws(() => sceneOf(row, { what: '计划 7 的状态' }), (e) => {
            assert.equal(e.code, 'SCHEMA_MISMATCH');
            assert.match(e.message, message);
            assert.match(e.message, /^\[SCHEMA_MISMATCH\] 计划 7 的状态:/);
            assert.ok(!e.message.includes('secret-31') && !e.message.includes('8123456'), 'no value in the message');
            return true;
        }, JSON.stringify(row));
    }
    for (const fine of [{}, { adlabScene: null }, { adlabScene: 0 }, { adlabScene: 1 }, { autoManageCmd: { adlabScene: 2 } }, { adlabScene: -3 }]) {
        assert.doesNotThrow(() => sceneOf(fine, { what: 'x' }), JSON.stringify(fine));
    }
});

test('sceneProblem: the first place that is present and not a whole number, as a sentence naming the place and the KIND — null when every present place is readable, or when there is none', () => {
    assert.equal(sceneProblem({ adlabScene: 'secret-31' }), '"adlabScene" is text, not a whole number');
    assert.equal(sceneProblem({ adlabScene: 1, autoManageCmd: { adlabScene: 1.5 } }), '"autoManageCmd.adlabScene" is a number, not a whole number', 'a stranger behind a 1 is still a stranger');
    assert.equal(sceneProblem({ adlabScene: [], autoManageCmd: { adlabScene: 'x' } }), '"adlabScene" is a list, not a whole number', 'the first one, in the page\'s order');
    assert.equal(sceneProblem({ adDetailInfo: { adlabScene: true } }), '"adDetailInfo.adlabScene" is a boolean, not a whole number');
    for (const fine of [{}, null, undefined, 'text', 7, [], { adlabScene: null }, { adlabScene: 0 }, { adlabScene: 1 }, { adlabScene: -4 }, { autoManageCmd: { adlabScene: 9 } }, { autoManageCmd: null }]) {
        assert.equal(sceneProblem(fine), null, JSON.stringify(fine));
    }
    assert.ok(!String(sceneProblem({ adlabScene: 8123456.5 })).includes('8123456'), 'no value');
    // strict sceneOf throws exactly this sentence
    assert.throws(() => sceneOf({ adlabScene: 'x' }, { what: 'w' }), (e) => e.message.includes('"adlabScene" is text, not a whole number'));
});

test('only OWN properties count (nothing inherited), and the name table is the table\'s own entries', () => {
    assert.deepEqual(sceneOf(Object.create({ adlabScene: 1 })), { adlabScene: null, scene: null });
    assert.deepEqual(sceneOf({ autoManageCmd: Object.create({ adlabScene: 1 }) }), { adlabScene: null, scene: null });
    const polluted = JSON.parse('{"__proto__": {"adlabScene": 1}, "autoManageCmd": {"constructor": 1}}');
    assert.deepEqual(sceneOf(polluted), { adlabScene: null, scene: null });
    assert.deepEqual(sceneOf({ adlabScene: 1 }).scene, 'overall');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the additive columns

const ad = (over = {}) => ({
    id: '7001', name: 'plan', marGoal: 1, smartBidType: 0, budget: '1000000', budgetMode: 0, ecpRoi2Goal: 2.5, adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    createTime: '1700000', modifyTime: '1700001', ...over,
});
const COLUMNS = ['id', 'name', 'marGoal', 'smartBidType', 'adlabScene', 'scene', 'status', 'budget', 'budgetYuan', 'budgetMode', 'roi2Goal', 'externalAction', 'startTime', 'endTime', 'createTime', 'modifyTime', 'products'];

test('planRow: adlabScene and scene are two added columns after smartBidType — every other column is where it was, with the value it had', () => {
    assert.deepEqual(Object.keys(planRow(ad())), COLUMNS);
    const row = planRow(ad({ adlabScene: 1 }));
    assert.deepEqual([row.adlabScene, row.scene], [1, 'overall']);
    assert.deepEqual([planRow(ad({ adlabScene: 0 })).adlabScene, planRow(ad({ adlabScene: 0 })).scene], [0, 'uni']);
    assert.deepEqual([planRow(ad()).adlabScene, planRow(ad()).scene], [null, null], 'no value from the platform: null, not 0');
    assert.deepEqual([planRow(ad({ adlabScene: 4 })).adlabScene, planRow(ad({ adlabScene: 4 })).scene], [4, null], 'another number is kept, never guessed');
    assert.deepEqual([planRow(ad({ adlabScene: 'x' })).adlabScene, planRow(ad({ adlabScene: 'x' })).scene], [null, null], 'a display column never throws');
    const { adlabScene: _a, scene: _s, ...rest } = planRow(ad({ adlabScene: 1 }));
    const { adlabScene: _b, scene: _t, ...base } = planRow(ad());
    assert.deepEqual(rest, base, 'nothing else changes with the scene');
});

test('planDetail (campaign-detail\'s projection): the `plan` block carries the scene of the detail (autoManageCmd.adlabScene); `detail.autoManage` is still the platform\'s whole block', () => {
    const detail = (auto) => ({ status_code: 0, data: { adDetailInfo: { id: '7001', name: 'p', marGoal: 1, smartBidType: 0, adOptType: 0, ...(auto === undefined ? {} : { autoManageCmd: auto }) } } });
    for (const [auto, scene, number] of [[{ adlabScene: 1, enableAutoManage: true }, 'overall', 1], [{ adlabScene: 0 }, 'uni', 0], [{}, null, null], [undefined, null, null], [{ adlabScene: 5 }, null, 5]]) {
        const projected = planDetail(detail(auto), '7001', 'x');
        assert.deepEqual([projected.plan.adlabScene, projected.plan.scene], [number, scene], JSON.stringify(auto));
        assert.deepEqual(projected.detail.autoManage, auto ?? null);
    }
    const top = planDetail({ status_code: 0, data: { adDetailInfo: { id: '7001', marGoal: 1, adlabScene: 1 } } }, '7001', 'x');
    assert.deepEqual([top.plan.adlabScene, top.plan.scene], [1, 'overall']);
});

test('campaign-detail through the command: a 乘方 plan\'s `plan` says overall, a 全域 plan\'s says uni, a detail without the field says null; the help says so', async () => {
    const go = P.makeGo(campaignDetail, 'campaign-detail');
    for (const [variant, expected] of [['none', [null, null]], ['uni', [0, 'uni']], ['overall', [1, 'overall']], ['overallTop', [1, 'overall']]]) {
        const r = await go(['--id', A], sceneState(variant));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([r.json().plan.adlabScene, r.json().plan.scene], expected, variant);
    }
    assert.match(campaignDetail.help.replace(/\s+/g, ' '), /and the scene: adlabScene — the platform's number, by the page's own kind test — and scene, uni \| overall, null when the detail says none; a 商品乘方 plan reads overall and is listed by `uni-campaigns --scene overall`/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// planStateFrom: additive, lenient, with the finding kept

/** An ad-detail's `adDetailInfo` with every place of the scene taken out (the top level and autoManageCmd). */
const noScene = (info) => {
    const { adlabScene: _top, ...rest } = info;
    if (rest.autoManageCmd && typeof rest.autoManageCmd === 'object') {
        const { adlabScene: _nested, ...auto } = rest.autoManageCmd;
        rest.autoManageCmd = auto;
    }
    return rest;
};
/** The detail of a plan as the lifecycle tests build it, with the scene put where `variant` says. */
const VARIANTS = {
    none: (info) => noScene(info),
    uni: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 0 } }),
    overall: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 1 } }),
    overallTop: (info) => ({ ...info, adlabScene: 1 }),
};
const withScene = (variant, detail) => ({ ...detail, data: { ...detail.data, adDetailInfo: VARIANTS[variant](detail.data.adDetailInfo) } });
/** A fresh state for a lifecycle command whose detail reads as `variant` (the state's own read hook replaces the detail answer). */
function sceneState(variant, plans = { [A]: P.plan({ smartBidType: 0 }), [B]: P.plan({ name: '测试计划B', smartBidType: 0, budget: '5500000' }) }, write = 'ok') {
    const state = P.fresh(write, plans);
    state.readBroken = (id) => (Object.hasOwn(state.plans, id) ? withScene(variant, P.detailOf(id, state.plans[id])) : { status_code: 40004, message: '计划不存在' });
    return state;
}
function editSceneState(variant, plans = { [A]: E.editPlan(), [B]: E.editPlan({ name: '测试计划B' }) }, write = 'ok') {
    const state = E.fresh(write, plans);
    state.readBroken = (id) => (Object.hasOwn(state.plans, id) ? withScene(variant, E.editDetailOf(id, state.plans[id])) : { status_code: 40004, message: '计划不存在' });
    return state;
}

test('planStateFrom: adlabScene and scene are added to the state, from the detail\'s autoManageCmd (or the top level); no field is null; the rest of the state is what it was', () => {
    const plain = planStateFrom(P.detailOf(A, P.plan()), A, 'x');
    assert.deepEqual([plain.adlabScene, plain.scene], [null, null]);
    for (const [variant, expected] of [['uni', [0, 'uni']], ['overall', [1, 'overall']], ['overallTop', [1, 'overall']]]) {
        const state = planStateFrom(withScene(variant, P.detailOf(A, P.plan())), A, 'x');
        assert.deepEqual([state.adlabScene, state.scene], expected, variant);
        const { adlabScene: _a, scene: _s, ...rest } = state;
        const { adlabScene: _b, scene: _t, ...base } = plain;
        assert.deepEqual(rest, base, `${variant}: nothing else of the state moved`);
    }
    assert.deepEqual(Object.keys(plain).slice(Object.keys(plain).indexOf('kind'), Object.keys(plain).indexOf('kind') + 5), ['kind', 'adlabScene', 'scene', 'sceneProblem', 'awemeId']);
    // a number that is neither 0 nor 1 is kept
    const oddDetail = P.detailOf(A, P.plan());
    oddDetail.data.adDetailInfo.autoManageCmd = { adlabScene: 7 };
    const odd = planStateFrom(oddDetail, A, 'x');
    assert.deepEqual([odd.adlabScene, odd.scene], [7, null]);
});

test('planStateFrom reads the scene LEAVING the finding: a detail whose adlabScene is not a whole number does not stop the read — the scene is null and sceneProblem says why (no value quoted)', () => {
    for (const bad of ['secret-31', true, 1.5, [], {}]) {
        const detail = P.detailOf(A, P.plan());
        detail.data.adDetailInfo.autoManageCmd = { adlabScene: bad };
        const state = planStateFrom(detail, A, '计划 A 的状态');
        assert.deepEqual([state.adlabScene, state.scene], [null, null], JSON.stringify(bad));
        assert.match(state.sceneProblem, /^"autoManageCmd\.adlabScene" is (text|a boolean|a number|a list|an object), not a whole number$/, JSON.stringify(bad));
        assert.ok(!state.sceneProblem.includes('secret-31'));
        assert.equal(state.switch, 'on', 'the rest of the state is read as usual');
    }
    assert.equal(planStateFrom(P.detailOf(A, P.plan()), A, 'x').sceneProblem, null);
    assert.equal(planStateFrom(withScene('overall', P.detailOf(A, P.plan())), A, 'x').sceneProblem, null);
});

test('the edit state (plan-edit-common) is planStateFrom\'s plus the edit fields: it carries the scene', () => {
    const state = editStateFrom(withScene('overall', E.editDetailOf(A, E.editPlan())), A, 'x', ['schedule', 'aigc']);
    assert.deepEqual([state.adlabScene, state.scene], [1, 'overall']);
    assert.equal(state.scheduleType, 2);
    const fixture = editStateFrom(E.editDetailOf(A, E.editPlan()), A, 'x', ['aigc']);
    assert.deepEqual([fixture.adlabScene, fixture.scene], [0, 'uni'], 'the fixture\'s plan carries scene 0, like a live 全域 plan\'s detail');
    const bare = editStateFrom(withScene('none', E.editDetailOf(A, E.editPlan())), A, 'x', ['aigc']);
    assert.deepEqual([bare.adlabScene, bare.scene], [null, null], 'a detail with the scene taken out carries none');
});

test('isOverallPlan is true only for the scene overall; sceneNotes says ONE sentence for the 乘方 plans of a run (and nothing for any other); addSceneNotes adds it to the run\'s notes', () => {
    assert.equal(isOverallPlan({ scene: 'overall' }), true);
    for (const v of [{ scene: 'uni' }, { scene: null }, {}, null, undefined, 'overall', 1, { scene: 'Overall' }, { adlabScene: 1 }]) assert.equal(isOverallPlan(v), false, JSON.stringify(v));
    const states = [{ id: '7001', scene: 'overall', adlabScene: 1 }, { id: '7002', scene: 'uni', adlabScene: 0 }, { id: '7003', scene: null, adlabScene: null }, { id: '7004', scene: 'overall', adlabScene: 1 }];
    const [one] = sceneNotes(states.slice(0, 3), 'THE ENTRY');
    assert.equal(sceneNotes(states.slice(0, 3), 'THE ENTRY').length, 1);
    assert.equal(one, 'plan 7001 is a 乘方 plan (adlabScene 1): it lives in the 商品乘方 plan table (page /uni-prom/overall), not in the four 全域 views of qianchuan uni-campaigns (read it with --scene overall); THE ENTRY');
    const two = sceneNotes(states, 'THE ENTRY');
    assert.deepEqual(two, ['plans 7001, 7004 are 乘方 plans (adlabScene 1): they live in the 商品乘方 plan table (page /uni-prom/overall), not in the four 全域 views of qianchuan uni-campaigns (read them with --scene overall); THE ENTRY']);
    assert.deepEqual(sceneNotes(states.slice(1, 3), 'x'), [], 'no 乘方 plan, no note');
    assert.deepEqual(sceneNotes([], 'x'), []);
    // a big run names ten ids and counts the rest
    const many = Array.from({ length: 13 }, (_, i) => ({ id: `80${i + 10}`, scene: 'overall', adlabScene: 1 }));
    const [big] = sceneNotes(many, 'E');
    assert.match(big, /^plans 8010, 8011, 8012, 8013, 8014, 8015, 8016, 8017, 8018, 8019 and 3 more \(state lists the scene of every plan\) are 乘方 plans \(adlabScene 1\): they live in/);
    assert.ok(!big.includes('8020'));
    const exactly = sceneNotes(many.slice(0, 10), 'E')[0];
    assert.ok(exactly.includes('8019') && !/more/.test(exactly), 'ten ids are all named');
    const eleven = sceneNotes(many.slice(0, 11), 'E')[0];
    assert.match(eleven, /^plans 8010, 8011, 8012, 8013, 8014, 8015, 8016, 8017, 8018, 8019 and 1 more \(state lists the scene of every plan\) are 乘方 plans/, 'the eleventh is counted, not named');
    assert.ok(!eleven.includes('8020'));
    const run = { notes: ['kept'] };
    addSceneNotes(run, states, 'E');
    assert.equal(run.notes.length, 2);
    assert.equal(run.notes[0], 'kept');
    assert.match(run.notes[1], /^plans 7001, 7004 are 乘方 plans/);
    const quiet = {};
    addSceneNotes(quiet, states.slice(1, 3), 'E');
    assert.deepEqual(quiet, {}, 'a run with no 乘方 plan gets no notes key');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the acceptance runners' fingerprints do not move

const FINGERPRINT_KEYS = ['name', 'marGoal', 'smartBidType', 'budget', 'budgetMode', 'roi2Goal', 'startTime', 'endTime', 'products', 'switch'];

test('the acceptance runners\' fingerprint of a plan row reads fixed columns and none of the new ones: the same plan gives one fingerprint whatever its scene, and the key set is pinned', () => {
    const rows = [planRow({ ...ad(), goods: null }), planRow({ ...ad({ adlabScene: 0 }), goods: null }), planRow({ ...ad({ adlabScene: 1 }), goods: null }), planRow({ ...ad({ adlabScene: 9 }), goods: null })];
    assert.equal(new Set(rows.map(fingerprint)).size, 1);
    assert.deepEqual(Object.keys(JSON.parse(fingerprint(rows[0]))), FINGERPRINT_KEYS);
    // and equal to the fingerprint of the row as it was before the scene columns existed
    for (const row of rows) {
        const { adlabScene: _a, scene: _s, ...legacy } = row;
        assert.equal(fingerprint(row), fingerprint(legacy));
    }
    assert.deepEqual(JSON.parse(fingerprint(rows[2])), { name: 'plan', marGoal: 1, smartBidType: 0, budget: '1000000', budgetMode: 0, roi2Goal: 2.5, startTime: null, endTime: null, products: '', switch: 'on' });
});

test('the runners read uni-campaigns\' `listings[].complete` and `.rows` only: both are where they were in the new result, for the default run and with --view/--bid/--max-pages/--no-optional as the runners pass them', async () => {
    const uniCampaigns = await import('../src/commands/qianchuan/uni-campaigns.mjs');
    const { pageFactory, runCommand } = await import('./qianchuan-write-helpers.mjs');
    const answer = (ads) => ({
        status_code: 0, message: 'success',
        data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 20, totalNum: String(ads.length) } },
    });
    const handler = ({ url, body }) => (url.pathname.endsWith('/list-required') ? answer(body.uniPromShopView === 1 && body.smartBidType === 0 ? [ad({ id: '11', adlabScene: 0 }), ad({ id: '12' })] : []) : answer([]));
    for (const view of ['product', 'shop']) {
        for (const bid of ['custom', 'nobid']) {
            const factory = pageFactory(handler);
            const r = await runCommand(['--view', view, '--bid', bid, '--max-pages', '6', '--no-optional'], uniCampaigns, 'uni-campaigns', factory);
            assert.equal(r.code, 0, r.err);
            const json = r.json();
            assert.equal(json.listings.length, 1);
            assert.equal(typeof json.listings[0].complete, 'boolean');
            assert.ok(Array.isArray(json.listings[0].rows));
            if (view === 'product' && bid === 'custom') assert.deepEqual(json.listings[0].rows.map((row) => fingerprint(row)).length, 2);
        }
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the plan writes, by scene

const writeAndRequests = (r) => r.factory.sent.map((s) => ({ method: s.method, path: s.path, query: s.query, body: s.body, headers: s.headers.map(([k]) => k) }));
const onlyWrites = (r, paths) => writeAndRequests(r).filter((s) => paths.includes(s.path));

const LIFECYCLE = [
    {
        name: 'plan-switch', module: planSwitch, argv: ['--id', A, '--to', 'off'], path: P.OP_PATH,
        body: { objects: [{ objectID: A, type: 1 }], optType: 2 },
    },
    {
        name: 'plan-switch (two plans)', command: 'plan-switch', module: planSwitch, argv: ['--id', `${A},${B}`, '--to', 'off'], path: P.OP_PATH,
        body: { objects: [{ type: 1, objectID: A }, { type: 1, objectID: B }], optType: 2, isBatch: true },
    },
    {
        name: 'plan-budget', module: planBudget, argv: ['--id', A, '--to', '321'], path: P.BUDGET_PATH,
        body: { UpdateBudgetInfos: [{ ID: A, AdId: A, Value: 32100000, AdBudget: 32100000, DeliveryExtra: null }], AdsData: [{ ID: A, AdId: A, Value: 32100000, AdBudget: 32100000, DeliveryExtra: null }], ForceAsync: false },
    },
    {
        name: 'plan-roi', module: planRoi, argv: ['--id', A, '--to', '2.6'], path: P.ROI_PATH,
        body: { UpdateRoi2Infos: [{ value: 2.6, ID: A, deepExternalAction: 576, OverallROICostItems: [] }] },
    },
    {
        name: 'plan-rename', module: planRename, argv: ['--id', A, '--to', '改名后的测试计划'], path: P.NAME_PATH,
        body: { ad_id: A, text: '改名后的测试计划' },
    },
    {
        name: 'plan-delete', module: planDelete, argv: ['--id', A], path: P.OP_PATH,
        body: { objects: [{ objectID: A, type: 1 }], optType: 3 },
    },
];
const commandOf = (c) => c.command ?? c.name;

// The reads a run makes when it holds a 乘方 plan (overall-table.mjs readOverallTable): the account's table decides the body — the whitelist and, because none of the six flags of the page's redirect is true
// in the fake platform's default whitelist, user/info for the A/B variable that is the seventh test. The table is the Vue one (the variable is not on in the fake's user/info) and the body is the one the
// command always built; the 乘方 runs differ from the others by these two reads and nothing else.
const isWhitelistRead = (s) => s.path === P.WHITELIST_PATH;
const isUserInfoRead = (s) => s.path === P.USER_INFO_PATH;
const withoutTableReads = (requests) => requests.filter((s) => !isWhitelistRead(s) && !isUserInfoRead(s));

test('THE DIFFERENTIAL: each lifecycle write sends exactly the same request for a plan whose detail says nothing about the scene, says 全域 (0), or says 乘方 (1, nested or top-level) — and it is the request the command always sent; a 乘方 run reads the account\'s whitelist and user/info once more', async () => {
    for (const c of LIFECYCLE) {
        const go = P.makeGo(c.module, commandOf(c));
        const sentBy = {};
        for (const variant of Object.keys(VARIANTS)) {
            const r = await go([...c.argv, '--execute'], sceneState(variant));
            assert.equal(r.code, 0, `${c.name} ${variant}: ${r.err}`);
            assert.equal(r.json().summary.overall, 'VERIFIED', `${c.name} ${variant}`);
            const writes = onlyWrites(r, [c.path]);
            assert.equal(writes.length, 1, `${c.name} ${variant}: one write`);
            assert.equal(writes[0].method, 'POST');
            assert.deepEqual(JSON.parse(writes[0].body), c.body, `${c.name} ${variant}: the body the command always built`);
            assert.deepEqual(writes[0].query, { aavid: P.AAVID, gfversion: P.GFVERSION });
            sentBy[variant] = writeAndRequests(r);
            // the whitelist is read once by a run that holds a 乘方 plan and by no other, and user/info once after it (the default whitelist of the fake has none of the six flags); rename reads neither
            // (its body is the same in every table)
            const expected = ['overall', 'overallTop'].includes(variant) && commandOf(c) !== 'plan-rename' ? 1 : 0;
            assert.equal(sentBy[variant].filter(isWhitelistRead).length, expected, `${c.name} ${variant}: ${expected} whitelist read(s)`);
            assert.equal(sentBy[variant].filter(isUserInfoRead).length, expected, `${c.name} ${variant}: ${expected} user/info read(s)`);
        }
        for (const variant of ['uni', 'overall', 'overallTop']) {
            // everything that left — the detail reads, the write — is the same, byte for byte, except the signature headers' values (not compared: time and a random key) and the table reads
            assert.deepEqual(withoutTableReads(sentBy[variant]).map((s) => [s.method, s.path, s.query, s.body, s.headers]), sentBy.none.map((s) => [s.method, s.path, s.query, s.body, s.headers]), `${c.name} ${variant}: the same requests as for no scene`);
        }
    }
});

test('a preview sends no write for any scene and reads the same plans', async () => {
    for (const c of LIFECYCLE) {
        const go = P.makeGo(c.module, commandOf(c));
        const reads = [];
        for (const variant of Object.keys(VARIANTS)) {
            const r = await go(c.argv, sceneState(variant));
            assert.equal(r.code, 0, `${c.name} ${variant}: ${r.err}`);
            assert.equal(r.json().executed, false);
            assert.equal(onlyWrites(r, P.WRITE_PATHS).length, 0, `${c.name} ${variant}`);
            reads.push(withoutTableReads(r.factory.sent).map((s) => `${s.method} ${s.path}?${new URLSearchParams(s.query)}`));
        }
        assert.ok(reads.every((x) => JSON.stringify(x) === JSON.stringify(reads[0])), `${c.name}: the same reads`);
    }
});

test('the result of every lifecycle command says the plan\'s scene in its state (preview and run alike); a 乘方 plan gets one note, any other plan none', async () => {
    for (const c of LIFECYCLE) {
        const go = P.makeGo(c.module, commandOf(c));
        for (const execute of [false, true]) {
            for (const [variant, scene, number] of [['none', null, null], ['uni', 'uni', 0], ['overall', 'overall', 1], ['overallTop', 'overall', 1]]) {
                const r = await go([...c.argv, ...(execute ? ['--execute'] : [])], sceneState(variant));
                assert.equal(r.code, 0, `${c.name} ${variant}: ${r.err}`);
                const j = r.json();
                const mine = j.state.find((s) => s.id === A);
                assert.deepEqual([mine.adlabScene, mine.scene], [number, scene], `${c.name} ${variant} ${execute ? 'run' : 'preview'}: state`);
                const sceneLines = (j.notes ?? []).filter((n) => /乘方 plans?\b/.test(n));
                const named = c.argv[1].split(','); // every plan of the run reads as the variant says
                assert.equal(sceneLines.length, scene === 'overall' ? 1 : 0, `${c.name} ${variant}: ONE note for the 乘方 plans of the run`);
                if (scene === 'overall') {
                    const expected = named.length === 1
                        ? `^plan ${A} is a 乘方 plan \\(adlabScene 1\\): it lives in the 商品乘方 plan table \\(page /uni-prom/overall\\), not in the four 全域 views of qianchuan uni-campaigns \\(read it with --scene overall\\); `
                        : `^plans ${A}, ${B} are 乘方 plans \\(adlabScene 1\\): they live in the 商品乘方 plan table \\(page /uni-prom/overall\\), not in the four 全域 views of qianchuan uni-campaigns \\(read them with --scene overall\\); `;
                    assert.match(sceneLines[0], new RegExp(expected), c.name);
                    assert.match(r.err, new RegExp(`note: plans? ${A}`), `${c.name}: the note is also said on stderr`);
                } else {
                    assert.doesNotMatch(r.err, /乘方 plan/, `${c.name} ${variant}: nothing is said of a plan that is not a 乘方 plan`);
                }
            }
        }
    }
});

test('each command\'s note says what the page has for ITS write on the account\'s 乘方 table (the fake platform\'s whitelist lacks pmc_overall_list_v2: the Vue table), with the page-code place, and what has been run for real on a 乘方 plan (docs/VALIDATION.md section 44, 2026-10-10: nothing recorded on a Vue table; plan-switch never; rename: one plan); rename names the entry it found', async () => {
    const entry = async (c) => {
        const go = P.makeGo(c.module, commandOf(c));
        const r = await go(c.argv, sceneState('overall'));
        return r.json().notes.find((n) => /乘方 plans?\b/.test(n)).split(/\(read (?:it|them) with --scene overall\); /)[1];
    };
    const by = Object.fromEntries(await Promise.all(LIFECYCLE.map(async (c) => [c.name, await entry(c)])));
    const VUE = "this account's 乘方 table is the Vue page (none of the seven tests of the page's redirect is true: qianchuan-chengfang-education-survey is not on version 1 and none of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live is true): ";
    for (const name of ['plan-switch', 'plan-budget', 'plan-roi', 'plan-delete']) assert.ok(by[name].startsWith(VUE), `${name}: ${by[name].slice(0, 200)}`);
    assert.match(by['plan-switch'], /the start \/ pause this command sends has a page entry there: the 乘方 table's 计划 cell \(uni-pmc index~29\.0833b515\.js @57053\) hosts the same row switch cell the request is read from \(index~32\.cacf31fe\.js @47761\), and its batch bar 开启 \/ 暂停 \(index~34\.8bde2756\.js @35977 `e6`, in the 全店托管 tab too\) goes through the confirm dialog PauseAndDeleteBatchModal \(index~29 @55669\) to the helper the 全域 table's batch bar calls \(index~141\.620e630c\.js @61722, `p` @62712\) — so the one-plan form this command sends and the form for two or more are the page's own for a 乘方 plan as for a 全域 plan; what has been run for real on a 乘方 plan \(docs\/VALIDATION\.md section 44, 2026-10-10: test plans this tool had made, paused, with a future start, on an account whose 乘方 table is the React page\): nothing in those runs — this command was left out on purpose, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product; its --to off request for ONE plan was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create \(docs\/VALIDATION\.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off\), and a start \(--to on\) has never been sent for one$/);
    assert.match(by['plan-budget'], /it has this write as a row cell: its 投放设置 cell \(uni-pmc index~32\.cacf31fe\.js @19078\) holds UniBudgetCell \(index~31\.06859b53\.js @73124\), whose edit panel \(index~31 @69940\) calls VV \(index~161\.faf99eb4\.js @21786\), the function the 全域 table's panel calls too — so the request of this command is the page's own for a 乘方 plan there \(with pmc_overall_edit_budget_upgrade the row opens the React editor instead: its writer is the React one\); no run of this command on a Vue 乘方 table is recorded: the runs of 2026-10-10 \(docs\/VALIDATION\.md section 44\) were on an account whose 乘方 table is the React page$/);
    assert.match(by['plan-roi'], /it has this write as a row cell: its 投放设置 cell \(uni-pmc index~32\.cacf31fe\.js @19078\) holds the inline ROI cell \(index~32 @41992, saved by `eF` @36087\) that sends \{ UpdateRoi2Infos: \[\{ value, ID, deepExternalAction, OverallROICostItems \}\] \} — the body this command sends, and the one the 全域 table's twin cell sends too \(index~26\.0ea00338\.js `oo` @51948\); the row cell passes no saveApi \(the batch dialog does: index~22\.46419a59\.js @33363\), so its save is this request; its batch bar 修改ROI目标 \(OptType 28\) is another request this command does not send; no run of this command on a Vue 乘方 table is recorded: the runs of 2026-10-10 \(docs\/VALIDATION\.md section 44\) were on an account whose 乘方 table is the React page$/);
    assert.match(by['plan-delete'], /the delete this command sends has a page entry there: the 乘方 table's 操作 cell \(UniOperation, uni-pmc index~31\.06859b53\.js @61762\) lists 删除 for a 推商品 row and opens AdDeleteModal \(index~31 @60087\), whose confirm posts exactly the one-plan body of this command \(\{ objects: \[\{ objectID, type: 1 \}\], optType: 3 \}\); its batch bar 删除 \(index~34\.8bde2756\.js @35977 `e6`\) goes through PauseAndDeleteBatchModal \(index~29\.0833b515\.js @55669\) to the helper the 全域 table's batch bar calls \(index~141\.620e630c\.js @61722, `p` @62712\), the request this command sends for two or more plans; no run of this command on a Vue 乘方 table is recorded: the runs of 2026-10-10 \(docs\/VALIDATION\.md section 44\) were on an account whose 乘方 table is the React page — a delete cannot be undone$/);
    assert.match(by['plan-rename'], /^neither plan TABLE has a rename entry; the page renames in the plan DETAIL's header, in both builds of that page — Vue detail: AdDetailTabs~16\.f832b241\.js module 787579 `edit-name` @26803 → index~162 @80567 \(the wrapper `Y`: POST \/ad\/api\/pmc\/v1\/ad\/name\/update \{ ad_id, text \}\); React detail: qc-pmc 601\.72eee48d6d\.js `es` @21711, which posts \{ ad_id, text \} \(K\$t @21961, the same endpoint\) — so the body of this command is the page's own for a 乘方 plan on either table; the page checks the name \(its length, emoji, isOrderNameExist\) before it posts, which this command does not do \(the platform decides\); what has been run for real on a 乘方 plan \(docs\/VALIDATION\.md section 44, 2026-10-10: test plans this tool had made, paused, with a future start, on an account whose 乘方 table is the React page\): one plan renamed \(VERIFIED_SUCCESS\)$/);
    // (the entry is the same sentence for one plan and for two; only the lead of the note differs)
    assert.equal(by['plan-switch (two plans)'], by['plan-switch']);
});

test('a run with a 乘方 plan and a 全域 plan in one request says the scene of each in its state and one note for the 乘方 one only', async () => {
    const go = P.makeGo(planSwitch, 'plan-switch');
    const state = sceneState('uni');
    state.readBroken = (id) => withScene(id === B ? 'overall' : 'uni', P.detailOf(id, state.plans[id]));
    const r = await go(['--id', `${A},${B}`, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().state.map((s) => [s.id, s.scene]), [[A, 'uni'], [B, 'overall']]);
    assert.deepEqual((r.json().notes ?? []).filter((n) => /乘方 plan/.test(n)).map((n) => n.slice(0, 60)), [`plan ${B} is a 乘方 plan (adlabScene 1): it lives in the 商品乘方 plan table`.slice(0, 60)], 'the note names the 乘方 plan only');
    assert.ok(!(r.json().notes ?? []).some((n) => n.includes(A)), 'and not the 全域 one');
    assert.equal(onlyWrites(r, [P.OP_PATH]).length, 1, 'one request for both plans');
});

test('a detail whose adlabScene is garbage does NOT stop a lifecycle write (they judge by nothing of it): the same request goes out, the state says the scene is null, no note', async () => {
    for (const c of LIFECYCLE) {
        const go = P.makeGo(c.module, commandOf(c));
        const mk = (garbage) => {
            const state = sceneState('none');
            state.readBroken = (id) => { const d = P.detailOf(id, state.plans[id]); if (garbage) d.data.adDetailInfo.autoManageCmd = { adlabScene: 'secret-31' }; return d; };
            return state;
        };
        const plain = await go([...c.argv, '--execute'], mk(false));
        const odd = await go([...c.argv, '--execute'], mk(true));
        assert.equal(odd.code, 0, `${c.name}: ${odd.err}`);
        assert.equal(odd.json().summary.overall, 'VERIFIED', c.name);
        assert.deepEqual(onlyWrites(odd, [c.path]).map((w) => w.body), [JSON.stringify(c.body)], `${c.name}: the request it always sent`);
        assert.deepEqual(odd.factory.sent.map((x) => [x.method, x.path, x.query, x.body]), plain.factory.sent.map((x) => [x.method, x.path, x.query, x.body]), `${c.name}: the same requests as for a plan with no scene`);
        assert.deepEqual(odd.json().state.map((x) => [x.adlabScene, x.scene]), plain.json().state.map(() => [null, null]));
        assert.ok(!odd.out.includes('secret-31') && !odd.err.includes('secret-31'));
        assert.doesNotMatch(odd.err, /乘方 plan/);
    }
});

// ---- plan-edit-schedule: refuses a 乘方 plan

const SCHEDULE_TO = '2026-11-03';
const scheduleGo = E.makeGo(planEditSchedule, 'plan-edit-schedule');
const scheduleBody = (id) => JSON.stringify({ forceAsync: false, adsData: [{ adId: id, schedule: { scheduleType: 2, endTime: E.bj(SCHEDULE_TO, '23:59:59') } }] });
const run = (go, argv, state) => go(argv, state);

test('plan-edit-schedule REFUSES a 乘方 plan: nothing is written (only the detail is read), the plan FAILS with the page-code reason, exit 1 — whichever place carries the scene', async () => {
    for (const variant of ['overall', 'overallTop']) {
        const r = await run(scheduleGo, ['--id', E.A, '--to', SCHEDULE_TO, '--execute'], editSceneState(variant));
        assert.equal(r.code, 1, `${variant}: ${r.err}`);
        assert.deepEqual(onlyWrites(r, [E.SCHEDULE_PATH]), [], `${variant}: no schedule request`);
        assert.ok(r.factory.sent.length > 0 && r.factory.sent.every((s) => s.method === 'GET' && s.path === E.DETAIL_PATH), `${variant}: only the detail was read`);
        assert.equal(r.json().platformWrites, 0);
        const it = r.json().items[0];
        assert.equal(it.outcome, 'FAILED');
        assert.equal(it.blocked, true);
        assert.match(it.detail, /^blocked \(the plan is a 乘方 plan \(adlabScene 1\): the 商品乘方 plan table has no 修改投放时间 — its batch bar offers 开启 \/ 暂停 \/ 删除 \/ 预算 \/ 修改ROI目标 and nothing for the delivery time \(uni-pmc index~34\.8bde2756\.js @35977 `e6`\), and the editor exists only in the 全域 table's 更多 menu of 控成本 plans \(index~39\.697ffb4c\.js @69793\), so this tool does not send a request the page never builds for it; the plan's own edit page \(\/uni-creation\/overall-product\) is not built here\); nothing was sent for it$/);
        assert.deepEqual(r.json().state.map((s) => [s.id, s.adlabScene, s.scene]), [[E.A, 1, 'overall']]);
        assert.deepEqual(r.json().restore, []);
    }
});

test('plan-edit-schedule BLOCKS a plan whose scene it cannot read (an adlabScene that is not a whole number): nothing is written, the reason says what is wrong, and the state carries the finding', async () => {
    const state = editSceneState('none');
    state.readBroken = (id) => { const d = E.editDetailOf(id, state.plans[id]); d.data.adDetailInfo.autoManageCmd.adlabScene = 'secret-31'; return d; };
    const r = await run(scheduleGo, ['--id', E.A, '--to', SCHEDULE_TO, '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(onlyWrites(r, [E.SCHEDULE_PATH]), []);
    const it = r.json().items[0];
    assert.equal(it.outcome, 'FAILED');
    assert.match(it.detail, /^blocked \(the plan's scene cannot be read \("autoManageCmd\.adlabScene" is text, not a whole number\): this tool cannot tell whether it is a 乘方 plan, which the page offers no 修改投放时间 for, so it sends nothing for it\); nothing was sent for it$/);
    assert.deepEqual(r.json().state.map((x) => [x.adlabScene, x.scene, x.sceneProblem]), [[null, null, '"autoManageCmd.adlabScene" is text, not a whole number']]);
    assert.ok(!r.out.includes('secret-31') && !r.err.includes('secret-31'));
});

test('plan-edit-schedule previews a 乘方 plan as blocked (nothing would be sent), and a long-term request is refused the same way', async () => {
    const preview = await run(scheduleGo, ['--id', E.A, '--to', SCHEDULE_TO], editSceneState('overall'));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().items[0].blocked, true);
    assert.match(preview.json().items[0].detail, /乘方 plan \(adlabScene 1\)/);
    assert.equal(preview.json().request, undefined, 'no request is described for a run that would send nothing');
    const longTerm = await run(scheduleGo, ['--id', E.A, '--to', 'long-term', '--execute'], editSceneState('overall'));
    assert.equal(longTerm.code, 1);
    assert.deepEqual(onlyWrites(longTerm, [E.SCHEDULE_PATH]), []);
});

test('plan-edit-schedule: a 乘方 plan that already reads the requested end needs no write (NO_CHANGE_NEEDED, nothing sent), as every write-only block does', async () => {
    const r = await run(scheduleGo, ['--id', E.A, '--to', '2026-10-20', '--execute'], editSceneState('overall'));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items[0].outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(onlyWrites(r, [E.SCHEDULE_PATH]), []);
});

test('plan-edit-schedule in a run of two: the 乘方 plan fails, the 全域 plan is written as usual', async () => {
    const state = editSceneState('uni');
    state.readBroken = (id) => withScene(id === E.B ? 'overall' : 'uni', E.editDetailOf(id, state.plans[id]));
    const r = await run(scheduleGo, ['--id', `${E.A},${E.B}`, '--to', SCHEDULE_TO, '--execute'], state);
    assert.equal(r.code, 1, r.err);
    const byId = Object.fromEntries(r.json().items.map((it) => [it.targetId, it.outcome]));
    assert.equal(byId[E.A], 'VERIFIED_SUCCESS');
    assert.equal(byId[E.B], 'FAILED');
    const writes = onlyWrites(r, [E.SCHEDULE_PATH]);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].body, scheduleBody(E.A), 'the request names the 全域 plan only');
});

test('plan-edit-schedule THE DIFFERENTIAL: a plan whose detail says scene 0 — the fixture\'s default and the explicit variant alike — sends the request the command always built', async () => {
    const sent = {};
    for (const variant of ['default', 'uni']) {
        const r = await run(scheduleGo, ['--id', E.A, '--to', SCHEDULE_TO, '--execute'], variant === 'default' ? E.fresh() : editSceneState(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        const writes = onlyWrites(r, [E.SCHEDULE_PATH]);
        assert.equal(writes.length, 1);
        assert.equal(writes[0].body, scheduleBody(E.A), `${variant}: the body`);
        assert.deepEqual(writes[0].query, { aavid: E.AAVID, gfversion: E.GFVERSION });
        sent[variant] = writeAndRequests(r).map((s) => [s.method, s.path, s.query, s.body, s.headers]);
    }
    assert.deepEqual(sent.uni, sent.default);
});

test('plan-edit-schedule\'s unit blockReasons: the scene overall is blocked with its own reason, a scene that cannot be read with its own, one the detail does not place with its own — scene 0 is not blocked by the scene', () => {
    const reasonsFor = (over) => scheduleBlockReasons({ ...editStateFrom(E.editDetailOf(E.A, E.editPlan()), E.A, 'x', ['schedule']), ...over }, { to: { kind: 'date', date: SCHEDULE_TO } });
    assert.deepEqual(reasonsFor({}), []);
    assert.deepEqual(reasonsFor({ scene: 'uni', adlabScene: 0 }), []);
    assert.equal(reasonsFor({ scene: null, adlabScene: 7 }).length, 1, 'a number that is neither 0 nor 1 is not a 乘方 plan — and not a plan the detail places in the 全域 table either: not guessed, blocked');
    assert.match(reasonsFor({ scene: null, adlabScene: 7 })[0], /^the plan cannot be placed in the 全域 table \(its detail says adlabScene 7, which is neither 0 \(全域\) nor 1 \(商品乘方\)\): /);
    assert.equal(reasonsFor({ scene: 'overall', adlabScene: 1 }).length, 1);
    assert.match(reasonsFor({ scene: 'overall', adlabScene: 1 })[0], /乘方 plan \(adlabScene 1\)/);
    assert.equal(reasonsFor({ scene: 'overall', adlabScene: 1, marGoal: 2 }).length, 2, 'the scene reason is one more reason, it does not replace the kind rule');
    assert.equal(reasonsFor({ sceneProblem: '"adlabScene" is text, not a whole number' }).length, 1, 'a scene that cannot be read blocks');
    assert.match(reasonsFor({ sceneProblem: 'P' })[0], /^the plan's scene cannot be read \(P\): this tool cannot tell whether it is a 乘方 plan, which the page offers no 修改投放时间 for, so it sends nothing for it$/);
    assert.deepEqual(reasonsFor({ sceneProblem: null }), [], 'no finding, no block');
    assert.deepEqual(reasonsFor({ adlabScene: 1 }), [], 'only the derived scene decides');
});

test('plan-edit-schedule\'s help and header say it', () => {
    const h = planEditSchedule.help.replace(/\s+/g, ' ');
    assert.match(h, /So is a 乘方 plan \(adlabScene 1, the plans of `qianchuan uni-campaigns --scene overall`\): the 商品乘方 plan table has no 修改投放时间/);
    assert.match(h, /a 乘方 plan that already reads the requested end is NO_CHANGE_NEEDED, any other is FAILED with that reason/);
    assert.match(h, /The plan's scene is read from its detail \(state\.scene: uni \| overall\): only a plan whose detail places it in the 全域 table \(scene uni: adlabScene 0, which a 全域 plan's detail carries\) is written; a detail that says no scene, one that says a number that is neither 0 nor 1 and one whose adlabScene is not a whole number cannot place the plan and BLOCK it \(a plan that already reads the requested end is NO_CHANGE_NEEDED all the same\)/);
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/plan-edit-schedule.mjs', import.meta.url), 'utf8');
    assert.match(src, /A 乘方 PLAN \(adlabScene 1, plan-state\.mjs `scene` 'overall'\) has NO such entry/);
});

// ---- plan-edit-aigc: refuses a 乘方 plan (the page has no card for it)

const aigcGo = E.makeGo(planEditAigc, 'plan-edit-aigc');

test('plan-edit-aigc REFUSES a 乘方 plan: nothing is written, the plan FAILS with the page-code reason, exit 1 — nested or top-level scene', async () => {
    for (const variant of ['overall', 'overallTop']) {
        const r = await run(aigcGo, ['--id', E.A, '--to', 'on', '--execute'], editSceneState(variant));
        assert.equal(r.code, 1, `${variant}: ${r.err}`);
        assert.deepEqual(onlyWrites(r, [E.AIGC_PATH]), [], `${variant}: no AIGC request`);
        assert.equal(r.json().platformWrites, 0);
        const it = r.json().items[0];
        assert.equal(it.outcome, 'FAILED');
        assert.equal(it.blocked, true);
        assert.match(it.detail, /^blocked \(the plan is a 乘方 plan \(adlabScene 1\): the two banners this request is copied from request their card lists for AdlabScene Default \(0\) \(uni-pmc index~39\.697ffb4c\.js @47592 for the 推商品 全店托管 banner, index~38\.5d245cbc\.js @41745 for the 推直播间 banner\), and the 商品乘方 plan table \(index~34\.8bde2756\.js\) never calls the card's wrapper; the plan drawer calls the same endpoint twice more \(AdDetailTabs~5\.20b825ea\.js @5791 \/ @6297 the info-bar switch of a 全店托管 控成本 plan, AdDetailTabs~9\.e2e72fc3\.js @39830 the 素材-tab tip\), and the saved page code does not decide whether the page offers AIGC ON for a 乘方 商品自选 plan — nothing is sent: this is this tool's caution, not a recorded rule of the page or the platform\); nothing was sent for it$/);
        assert.doesNotMatch(it.detail, /the page never builds|only from the cards of two banners/, 'the wrapper has four call sites: the old reason was not shown');
        assert.deepEqual(r.json().state.map((s) => [s.id, s.adlabScene, s.scene]), [[E.A, 1, 'overall']]);
    }
    const preview = await run(aigcGo, ['--id', E.A, '--to', 'on'], editSceneState('overall'));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().items[0].blocked, true);
});

test('plan-edit-aigc BLOCKS a plan whose scene it cannot read: nothing is written, the reason says what is wrong, and the state carries the finding', async () => {
    const state = editSceneState('none');
    state.readBroken = (id) => { const d = E.editDetailOf(id, state.plans[id]); d.data.adDetailInfo.autoManageCmd.adlabScene = 7.5; return d; };
    const r = await run(aigcGo, ['--id', E.A, '--to', 'on', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(onlyWrites(r, [E.AIGC_PATH]), []);
    assert.match(r.json().items[0].detail, /^blocked \(the plan's scene cannot be read \("autoManageCmd\.adlabScene" is a number, not a whole number\): this tool cannot tell whether it is a 乘方 plan, which the page has no AIGC card for, so it sends nothing for it\); nothing was sent for it$/);
    assert.deepEqual(r.json().state.map((x) => [x.scene, x.sceneProblem]), [[null, '"autoManageCmd.adlabScene" is a number, not a whole number']]);
});

test('plan-edit-aigc: a 乘方 plan whose AIGC already reads on needs no write (NO_CHANGE_NEEDED); one that reads off is refused — a refusal never depends on the AIGC state', async () => {
    const on = await run(aigcGo, ['--id', E.A, '--to', 'on', '--execute'], editSceneState('overall', { [E.A]: E.editPlan({ enableAigc: true }) }));
    assert.equal(on.code, 0, on.err);
    assert.equal(on.json().items[0].outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(onlyWrites(on, [E.AIGC_PATH]), []);
    const off = await run(aigcGo, ['--id', E.A, '--to', 'on', '--execute'], editSceneState('overall', { [E.A]: E.editPlan({ enableAigc: false }) }));
    assert.equal(off.code, 1);
    assert.equal(off.json().items[0].outcome, 'FAILED');
});

test('plan-edit-aigc THE DIFFERENTIAL: a plan whose detail says scene 0 — the fixture\'s default and the explicit variant alike — sends the request the command always built (the card\'s body, the plan\'s own id)', async () => {
    const sent = {};
    for (const variant of ['default', 'uni']) {
        const r = await run(aigcGo, ['--id', E.A, '--to', 'on', '--execute'], variant === 'default' ? E.fresh() : editSceneState(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        const writes = onlyWrites(r, [E.AIGC_PATH]);
        assert.equal(writes.length, 1);
        assert.deepEqual(JSON.parse(writes[0].body), { UpdateAigcCreativeInfos: [{ ID: E.A, EnableAigcCreative: true }] });
        sent[variant] = writeAndRequests(r).map((s) => [s.method, s.path, s.query, s.body, s.headers]);
    }
    assert.deepEqual(sent.uni, sent.default);
});

test('plan-edit-aigc\'s unit blockReasons: the scene overall, a scene that cannot be read and one the detail does not place each have their own reason — scene 0 is not blocked by the scene; its help and header say it', () => {
    const base = editStateFrom(E.editDetailOf(E.A, E.editPlan()), E.A, 'x', ['aigc']);
    assert.deepEqual(aigcBlockReasons(base), []);
    assert.deepEqual(aigcBlockReasons({ ...base, scene: 'uni', adlabScene: 0 }), []);
    assert.equal(aigcBlockReasons({ ...base, scene: null, adlabScene: 7 }).length, 1, 'a number that is neither 0 nor 1 places the plan nowhere: blocked');
    assert.match(aigcBlockReasons({ ...base, scene: null, adlabScene: 7 })[0], /^the plan cannot be placed in the 全域 table \(its detail says adlabScene 7, which is neither 0 \(全域\) nor 1 \(商品乘方\)\): /);
    assert.equal(aigcBlockReasons({ ...base, scene: 'overall', adlabScene: 1 }).length, 1);
    for (const aigc of [true, false]) assert.equal(aigcBlockReasons({ ...base, enableAigcCreative: aigc, scene: 'overall', adlabScene: 1 }).length, 1, `the refusal does not depend on the AIGC state (${aigc})`);
    assert.equal(aigcBlockReasons({ ...base, scene: 'overall', adlabScene: 1, smartBidType: 7 }).length, 2, 'one more reason beside the bid-type one');
    assert.equal(aigcBlockReasons({ ...base, sceneProblem: 'P' }).length, 1, 'a scene that cannot be read blocks');
    assert.match(aigcBlockReasons({ ...base, sceneProblem: 'P' })[0], /^the plan's scene cannot be read \(P\): this tool cannot tell whether it is a 乘方 plan, which the page has no AIGC card for, so it sends nothing for it$/);
    assert.deepEqual(aigcBlockReasons({ ...base, sceneProblem: null }), []);
    const h = planEditAigc.help.replace(/\s+/g, ' ');
    assert.match(h, /So is a 乘方 plan \(adlabScene 1, the plans of `qianchuan uni-campaigns --scene overall`\): both banners request their card lists for AdlabScene Default \(0\)/);
    assert.match(h, /a 乘方 plan whose AIGC already reads on is NO_CHANGE_NEEDED/);
    assert.match(h, /The plan's scene is read from its detail \(state\.scene: uni \| overall\): only a plan whose detail places it in the 全域 table \(scene uni: adlabScene 0, which a 全域 plan's detail carries\) is written; a detail that says no scene, one that says a number that is neither 0 nor 1 and one whose adlabScene is not a whole number cannot place the plan and BLOCK it \(a plan whose AIGC already reads on is NO_CHANGE_NEEDED all the same\)/);
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/plan-edit-aigc.mjs', import.meta.url), 'utf8');
    assert.match(src, /A 乘方 PLAN \(adlabScene 1, plan-state\.mjs `scene` 'overall'\) has NO such card/);
    assert.match(src, /`open_aigc`\n\/\/ occurs in index~38 and index~39 only, and in the plan table's own code the wrapper `aB` \(module 64406\) has exactly their two call sites \(index~38 @43685, index~39 @49099\)\. The wrapper has TWO MORE call sites in the\n\/\/ plan DRAWER/);
    assert.match(src, /AdDetailTabs~5\.20b825ea\.js @5791 \/ @6297/);
    assert.match(src, /AdDetailTabs~9\.e2e72fc3\.js @39830/);
    assert.match(src, /The saved code therefore does\n\/\/ not decide whether the page offers AIGC ON for a 乘方 商品自选 plan: a 乘方 plan is BLOCKED here \(nothing sent\), whatever its AIGC state reads, out of CAUTION/);
    assert.doesNotMatch(src, /has exactly their two call sites \(index~38 @43685, index~39 @49099\)\. So a 乘方 plan is BLOCKED|the page has no request of its own to turn it off|The page itself never reads that flag/, 'the old header sentences are gone');
});

// ---- the writes the page offers ONLY in the 全域 table (修改投放时间, the AIGC card, the daily hours): a plan whose detail places it NOWHERE is not written either

const hoursGo = E.makeGo(planEditHours, 'plan-edit-hours');
const livePlan = (over = {}) => E.editPlan({ marGoal: 2, smartBidType: 7, dailyDeliverySeconds: '28800', deliverySeconds: '5400', ecpRoi2Goal: undefined, ...over });
const withAuto = (adlabScene) => (info) => ({ ...noScene(info), autoManageCmd: { ...(noScene(info).autoManageCmd ?? {}), adlabScene } });
/** [name, the change to the detail, [adlabScene, scene] the state then says, how the reason says the detail places the plan, whether the autoManageCmd block survives (plan-edit-aigc reads its AIGC flag from it: without the block the state cannot be read at all — a SCHEMA_MISMATCH that stops the run before any block)] */
const NOT_PLACED = [
    ['no scene field anywhere', noScene, [null, null], 'its detail carries no adlabScene', true],
    ['autoManageCmd null', (info) => ({ ...noScene(info), autoManageCmd: null }), [null, null], 'its detail carries no adlabScene', false],
    ['no autoManageCmd at all', (info) => { const { autoManageCmd: _gone, ...rest } = noScene(info); return rest; }, [null, null], 'its detail carries no adlabScene', false],
    ['autoManageCmd.adlabScene null', withAuto(null), [null, null], 'its detail carries no adlabScene', true],
    ['autoManageCmd.adlabScene 2', withAuto(2), [2, null], 'its detail says adlabScene 2, which is neither 0 (全域) nor 1 (商品乘方)', true],
    ['autoManageCmd.adlabScene -1', withAuto(-1), [-1, null], 'its detail says adlabScene -1, which is neither 0 (全域) nor 1 (商品乘方)', true],
    ['top-level adlabScene 2', (info) => ({ ...noScene(info), adlabScene: 2 }), [2, null], 'its detail says adlabScene 2, which is neither 0 (全域) nor 1 (商品乘方)', true],
];
/** A fake platform whose detail answers are the fixture's with `change` applied to adDetailInfo. */
function editStateWith(change, plans = { [E.A]: E.editPlan(), [E.B]: E.editPlan({ name: '测试计划B' }) }, write = 'ok') {
    const state = E.fresh(write, plans);
    state.readBroken = (id) => {
        if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
        const detail = E.editDetailOf(id, state.plans[id]);
        detail.data.adDetailInfo = change(detail.data.adDetailInfo);
        return detail;
    };
    return state;
}
const SCENE_ONLY_WRITES = [
    { name: 'plan-edit-schedule', go: scheduleGo, argv: ['--id', E.A, '--to', SCHEDULE_TO, '--execute'], path: E.SCHEDULE_PATH, plan: () => E.editPlan(), editor: /the 修改投放时间 editor exists only in that table \(the 更多 menu of its batch bar, uni-pmc index~39\.697ffb4c\.js @69793\)/, noChange: { argv: ['--id', E.A, '--to', '2026-10-20', '--execute'], plan: () => E.editPlan() } },
    { name: 'plan-edit-aigc', go: aigcGo, argv: ['--id', E.A, '--to', 'on', '--execute'], path: E.AIGC_PATH, plan: () => E.editPlan(), editor: /the page builds this request from the cards of that table's two banners \(uni-pmc index~39\.697ffb4c\.js @47592, index~38\.5d245cbc\.js @41745\)/, noChange: { argv: ['--id', E.A, '--to', 'on', '--execute'], plan: () => E.editPlan({ enableAigc: true }) } },
    { name: 'plan-edit-hours', go: hoursGo, argv: ['--id', E.A, '--to', '6', '--execute'], path: E.HOURS_PATH, plan: () => livePlan(), editor: /the 每日投放时长 editor is a cell of that table's 投放设置 column \(uni-pmc index~37\.c33bfa16\.js @8841\)/, noChange: { argv: ['--id', E.A, '--to', '8', '--execute'], plan: () => livePlan() } },
];

test('plan-edit-schedule, plan-edit-aigc and plan-edit-hours BLOCK a plan whose detail places it nowhere (no adlabScene, or a number that is neither 0 nor 1): nothing is written, only the detail is read, the reason says what the detail lacks, the state says the scene is not known', async () => {
    for (const c of SCENE_ONLY_WRITES) {
        for (const [name, change, [number, scene], how, keepsAuto] of NOT_PLACED) {
            if (c.name === 'plan-edit-aigc' && !keepsAuto) continue; // (its state cannot be read without the block: a SCHEMA_MISMATCH, tested elsewhere)
            const r = await run(c.go, c.argv, editStateWith(change, { [E.A]: c.plan() }));
            const at = `${c.name} / ${name}`;
            assert.equal(r.code, 1, `${at}: ${r.err}`);
            assert.deepEqual(onlyWrites(r, [c.path]), [], `${at}: no write request`);
            assert.ok(r.factory.sent.length > 0 && r.factory.sent.every((s) => s.method === 'GET' && s.path === E.DETAIL_PATH), `${at}: only the detail was read`);
            assert.equal(r.json().platformWrites, 0, at);
            const it = r.json().items[0];
            assert.equal(it.outcome, 'FAILED', at);
            assert.equal(it.blocked, true, at);
            assert.match(it.detail, new RegExp(`^blocked \\(the plan cannot be placed in the 全域 table \\(${how.replace(/[().]/g, '\\$&')}\\): `), at);
            assert.match(it.detail, c.editor, at);
            assert.match(it.detail, /and a 全域 plan's detail carries autoManageCmd\.adlabScene 0 \(seen live, docs\/VALIDATION\.md section 36\), so this tool cannot tell that the page (offers it|has this card) for this plan and sends nothing for it\); nothing was sent for it$/, at);
            assert.deepEqual(r.json().state.map((s) => [s.adlabScene, s.scene, s.sceneProblem]), [[number, scene, null]], `${at}: the state says what the detail said`);
        }
    }
});

test('the same three commands on a plan whose detail says scene 0 (what a 全域 plan\'s detail carries): written as they always were — the request is the page\'s own, byte for byte', async () => {
    const bodies = {
        'plan-edit-schedule': scheduleBody(E.A),
        'plan-edit-aigc': JSON.stringify({ UpdateAigcCreativeInfos: [{ ID: E.A, EnableAigcCreative: true }] }),
        'plan-edit-hours': JSON.stringify({ adsData: [{ adId: E.A, dailyDeliverySeconds: 21600 }] }),
    };
    for (const c of SCENE_ONLY_WRITES) {
        const r = await run(c.go, c.argv, editStateWith(withAuto(0), { [E.A]: c.plan() }));
        assert.equal(r.code, 0, `${c.name}: ${r.err}`);
        assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS', c.name);
        const writes = onlyWrites(r, [c.path]);
        assert.equal(writes.length, 1, c.name);
        assert.equal(writes[0].body, bodies[c.name], `${c.name}: the body`);
        assert.deepEqual(r.json().state.map((s) => [s.adlabScene, s.scene, s.sceneProblem]), [[0, 'uni', null]], c.name);
    }
});

test('a plan that already reads what is asked needs no write whatever the scene says: NO_CHANGE_NEEDED for a plan placed nowhere, exactly as for a 乘方 plan (the block is about a WRITE)', async () => {
    for (const c of SCENE_ONLY_WRITES) {
        for (const [name, change] of [NOT_PLACED[0], NOT_PLACED[3]]) {
            const r = await run(c.go, c.noChange.argv, editStateWith(change, { [E.A]: c.noChange.plan() }));
            assert.equal(r.code, 0, `${c.name} / ${name}: ${r.err}`);
            assert.equal(r.json().items[0].outcome, 'NO_CHANGE_NEEDED', `${c.name} / ${name}`);
            assert.deepEqual(onlyWrites(r, [c.path]), [], `${c.name} / ${name}`);
        }
    }
});

test('a preview says the same: blocked, no request described', async () => {
    for (const c of SCENE_ONLY_WRITES) {
        const r = await run(c.go, c.argv.filter((a) => a !== '--execute'), editStateWith(noScene, { [E.A]: c.plan() }));
        assert.equal(r.code, 0, `${c.name}: ${r.err}`);
        assert.equal(r.json().items[0].blocked, true, c.name);
        assert.match(r.json().items[0].detail, /^blocked \(the plan cannot be placed in the 全域 table/, c.name);
        assert.equal(r.json().request, undefined, `${c.name}: no request is described for a run that would send nothing`);
    }
});

test('in a run of two the plan placed nowhere fails and the 全域 plan is written as usual (plan-edit-schedule)', async () => {
    const state = E.fresh();
    state.readBroken = (id) => {
        const detail = E.editDetailOf(id, state.plans[id]);
        detail.data.adDetailInfo = (id === E.B ? noScene : withAuto(0))(detail.data.adDetailInfo);
        return detail;
    };
    const r = await run(scheduleGo, ['--id', `${E.A},${E.B}`, '--to', SCHEDULE_TO, '--execute'], state);
    assert.equal(r.code, 1, r.err);
    const byId = Object.fromEntries(r.json().items.map((it) => [it.targetId, it.outcome]));
    assert.equal(byId[E.A], 'VERIFIED_SUCCESS');
    assert.equal(byId[E.B], 'FAILED');
    assert.equal(onlyWrites(r, [E.SCHEDULE_PATH]).length, 1);
    assert.equal(onlyWrites(r, [E.SCHEDULE_PATH])[0].body, scheduleBody(E.A));
});

test('isUniPlan is true only for the scene uni; unplacedReason says why a plan is placed in no table — and says nothing for a plan the other two checks already stop (overall, or a scene that cannot be read) or one that is placed', () => {
    assert.equal(isUniPlan({ scene: 'uni' }), true);
    for (const v of [{ scene: 'overall' }, { scene: null }, {}, null, undefined, 'uni', 0, { adlabScene: 0 }, { scene: 'Uni' }]) assert.equal(isUniPlan(v), false, JSON.stringify(v));
    assert.equal(unplacedReason({ scene: null, adlabScene: null, sceneProblem: null }), 'its detail carries no adlabScene');
    assert.equal(unplacedReason({ scene: null, adlabScene: 7, sceneProblem: null }), 'its detail says adlabScene 7, which is neither 0 (全域) nor 1 (商品乘方)');
    assert.equal(unplacedReason({ scene: null, adlabScene: -1 }), 'its detail says adlabScene -1, which is neither 0 (全域) nor 1 (商品乘方)');
    assert.equal(unplacedReason({ scene: null, adlabScene: undefined }), 'its detail carries no adlabScene', 'a state that has no such key');
    assert.equal(unplacedReason({ scene: 'uni', adlabScene: 0, sceneProblem: null }), null, 'placed');
    assert.equal(unplacedReason({ scene: 'overall', adlabScene: 1, sceneProblem: null }), null, 'isOverallPlan says its own reason');
    assert.equal(unplacedReason({ scene: null, adlabScene: null, sceneProblem: '"adlabScene" is text, not a whole number' }), null, 'a scene that cannot be read says its own reason');
    assert.equal(unplacedReason({ scene: 'uni', adlabScene: 0, sceneProblem: 'P' }), null);
});

test('the unit blockReasons of the three commands: scene uni is not blocked by the scene; overall, an unreadable scene and an unplaced one each add ONE reason (and no more than one of the last two); the kind rules stay', () => {
    const base = (tags) => editStateFrom(E.editDetailOf(E.A, E.editPlan()), E.A, 'x', tags);
    const live = () => editStateFrom(E.editDetailOf(E.A, livePlan()), E.A, 'x', ['hours']);
    const cases = [
        ['plan-edit-schedule', (over) => scheduleBlockReasons({ ...base(['schedule']), ...over }, { to: { kind: 'date', date: SCHEDULE_TO } })],
        ['plan-edit-aigc', (over) => aigcBlockReasons({ ...base(['aigc']), ...over })],
        ['plan-edit-hours', (over) => hoursBlockReasons({ ...live(), ...over })],
    ];
    for (const [name, reasonsFor] of cases) {
        assert.deepEqual(reasonsFor({}), [], `${name}: the fixture plan carries scene 0`);
        assert.deepEqual(reasonsFor({ scene: 'uni', adlabScene: 0 }), [], name);
        assert.equal(reasonsFor({ scene: null, adlabScene: null }).length, 1, `${name}: no scene`);
        assert.equal(reasonsFor({ scene: null, adlabScene: 7 }).length, 1, `${name}: a number that is neither 0 nor 1`);
        assert.match(reasonsFor({ scene: null, adlabScene: null })[0], /^the plan cannot be placed in the 全域 table \(its detail carries no adlabScene\): /, name);
        assert.match(reasonsFor({ scene: null, adlabScene: 7 })[0], /^the plan cannot be placed in the 全域 table \(its detail says adlabScene 7, which is neither 0 \(全域\) nor 1 \(商品乘方\)\): /, name);
        assert.equal(reasonsFor({ scene: 'overall', adlabScene: 1 }).length, 1, `${name}: overall`);
        assert.equal(reasonsFor({ scene: null, adlabScene: null, sceneProblem: 'P' }).length, 1, `${name}: a scene that cannot be read is ONE reason, not two`);
        assert.equal(reasonsFor({ scene: 'overall', adlabScene: 1, sceneProblem: 'P' }).length, 2, `${name}: overall and unreadable (a stranger behind the 1) are two findings`);
        assert.deepEqual(reasonsFor({ sceneProblem: null }), [], name);
        assert.deepEqual(reasonsFor({ adlabScene: 1 }), [], `${name}: only the derived scene decides, not the number beside it`);
    }
    assert.equal(cases[2][1]({ scene: 'overall', adlabScene: 1, marGoal: 1 }).length, 2, 'plan-edit-hours: the scene reason is one more reason beside the kind rule');
});

test('plan-edit-hours REFUSES a 乘方 plan like the other two scene-only writes: nothing written, the reason names the page-code places, the state says the scene (and the finding)', async () => {
    for (const variant of ['overall', 'overallTop']) {
        const r = await run(hoursGo, ['--id', E.A, '--to', '6', '--execute'], editSceneState(variant, { [E.A]: livePlan() }));
        assert.equal(r.code, 1, `${variant}: ${r.err}`);
        assert.deepEqual(onlyWrites(r, [E.HOURS_PATH]), [], variant);
        assert.ok(r.factory.sent.every((s) => s.method === 'GET' && s.path === E.DETAIL_PATH), `${variant}: only the detail was read`);
        const it = r.json().items[0];
        assert.equal(it.outcome, 'FAILED');
        assert.match(it.detail, /^blocked \(the plan is a 乘方 plan \(adlabScene 1\): the 商品乘方 plan table has no 每日投放时长 editor — its 投放设置 cell holds the budget and the ROI cells only \(uni-pmc index~32\.cacf31fe\.js @19078\), the daily-hours cell is part of the 全域 table's \(index~37\.c33bfa16\.js @8841\), and the 乘方 table's 推直播间 batch bar is 开启 \/ 暂停 only \(index~161\.faf99eb4\.js @66216\), so this tool does not send a request the page never builds for it\); nothing was sent for it$/);
        assert.deepEqual(r.json().state.map((s) => [s.id, s.adlabScene, s.scene, s.sceneProblem]), [[E.A, 1, 'overall', null]]);
    }
    const state = editStateWith(noScene, { [E.A]: livePlan() });
    state.readBroken = (id) => { const d = E.editDetailOf(id, state.plans[id]); d.data.adDetailInfo.autoManageCmd.adlabScene = 'secret-31'; return d; };
    const odd = await run(hoursGo, ['--id', E.A, '--to', '6', '--execute'], state);
    assert.equal(odd.code, 1, odd.err);
    assert.deepEqual(onlyWrites(odd, [E.HOURS_PATH]), []);
    assert.match(odd.json().items[0].detail, /^blocked \(the plan's scene cannot be read \("autoManageCmd\.adlabScene" is text, not a whole number\): this tool cannot tell whether it is a 乘方 plan, which the page offers no 每日投放时长 editor for, so it sends nothing for it\); nothing was sent for it$/);
    assert.deepEqual(odd.json().state.map((x) => [x.adlabScene, x.scene, x.sceneProblem]), [[null, null, '"autoManageCmd.adlabScene" is text, not a whole number']]);
    assert.ok(!odd.out.includes('secret-31') && !odd.err.includes('secret-31'));
});

test('the helps and headers of the three commands say that a plan the detail places nowhere is blocked', () => {
    for (const [mod, file, must] of [
        [planEditSchedule, 'plan-edit-schedule', /修改投放时间/], [planEditAigc, 'plan-edit-aigc', /AIGC/], [planEditHours, 'plan-edit-hours', /每日投放时长/],
    ]) {
        const h = mod.help.replace(/\s+/g, ' ');
        assert.match(h, /only a plan whose detail places it in the 全域 table \(scene uni: adlabScene 0, which a 全域 plan's detail carries\) is written; a detail that says no scene, one that says a number that is neither 0 nor 1 and one whose adlabScene is not a whole number cannot place the plan and BLOCK it/, file);
        assert.match(h, must, file);
        const src = fs.readFileSync(new URL(`../src/commands/qianchuan/${file}.mjs`, import.meta.url), 'utf8');
        assert.match(src, /A plan whose detail places it NOWHERE/, `${file}: the header says it too`);
    }
});

test('the edit commands that go through the plan edit form still refuse a 乘方 plan on their own (edit-form-body.mjs supportReasons): the scene work did not touch that', () => {
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/edit-form-body.mjs', import.meta.url), 'utf8');
    assert.match(src, /if \(facts\.adlabScene === 1\) reasons\.push\('the plan is a 乘方 plan \(adlabScene 1\)/);
});

// ---- the async variants (more than ten plans)

test('the asynchronous pause and delete: the plans are written exactly as before whatever their scene, the state says the scene of each, and each 乘方 plan gets one note', async () => {
    const A_ = await import('./qianchuan-async-platform.mjs');
    const pause = await import('../src/commands/qianchuan/async-plan-pause.mjs');
    const del = await import('../src/commands/qianchuan/async-plan-delete.mjs');
    for (const [name, module, path, body] of [
        ['async-plan-pause', pause, A_.OPT_PATH, (ids) => ({ forceAsync: true, adsData: ids.map((adId) => ({ adId, isPause: true })) })],
        ['async-plan-delete', del, A_.DEL_PATH, (ids) => ({ forceAsync: true, adsData: ids.map((adId) => ({ adId })) })],
    ]) {
        const go = A_.makeGo(module, name);
        const ids = A_.idsOf(12);
        const sentBy = {};
        for (const variant of ['none', 'uni', 'overall']) {
            const state = A_.fresh();
            // the 3rd plan of the twelve reads as the scene of the variant, the others carry none
            state.detailPatch = (id, detail) => { if (id === ids[2]) detail.data.adDetailInfo = VARIANTS[variant](detail.data.adDetailInfo); };
            const r = await go(['--id', ids.join(','), '--execute', '--expect-shop-id', A_.SHOP], state);
            assert.equal(r.code, 0, `${name} ${variant}: ${r.err}`);
            const writes = A_.writesOf(r);
            assert.equal(writes.length, 1);
            assert.equal(writes[0].path, path);
            assert.deepEqual(JSON.parse(writes[0].body), body(ids), `${name} ${variant}: the request of the batch bar's asynchronous branch`);
            sentBy[variant] = r.factory.sent.map((s) => [s.method, s.path, s.query, s.body, s.headers.map(([k]) => k)]);
            const states = r.json().state;
            assert.equal(states.length, 12);
            assert.deepEqual(states.map((s) => s.scene), ids.map((id) => (id === ids[2] ? ({ none: null, uni: 'uni', overall: 'overall' })[variant] : null)), `${name} ${variant}`);
            assert.deepEqual(states.filter((s) => s.id === ids[2]).map((s) => s.adlabScene), [({ none: null, uni: 0, overall: 1 })[variant]]);
            const lines = (r.json().notes ?? []).filter((n) => /乘方 plan/.test(n));
            assert.equal(lines.length, variant === 'overall' ? 1 : 0, `${name} ${variant}: notes`);
            if (variant === 'overall') {
                assert.match(lines[0], new RegExp(`^plan ${ids[2]} is a 乘方 plan \\(adlabScene 1\\): `));
                assert.match(lines[0], /the asynchronous task for more than ten plans has a page entry in both builds of the 乘方 table: the Vue table's batch bar \(uni-pmc index~34\.8bde2756\.js @35977 `e6`\) runs the same helper as the 全域 table's \(index~141\.620e630c\.js @61722, `p` @62712 → `c` @62300\), and the React table's batch bar \(overall-prom\/page\.eec1419495\.js `iC` @103612\) calls `iI` @103241 for more than ten rows, which posts \{ forceAsync: true, adsData \} to the same two endpoints — the body this command sends; this command has not been run against a 乘方 plan \(the 乘方 writes of 2026-10-10, docs\/VALIDATION\.md section 44, were other commands\)/);
                assert.doesNotMatch(lines[0], /no write of this tool has been run/);
            }
        }
        assert.deepEqual(sentBy.uni, sentBy.none, `${name}: scene 0 sends what no scene sends`);
        assert.deepEqual(sentBy.overall, sentBy.none, `${name}: so does a 乘方 plan`);
    }
});

test('async-plan-delete-inefficient: the state says the scene too (the plans come from the platform\'s own 低效计划 list; nothing it sends changes)', async () => {
    const I = await import('./qianchuan-async-inefficient-platform.mjs');
    const del = await import('../src/commands/qianchuan/async-plan-delete-inefficient.mjs');
    const go = I.makeGo(del, 'async-plan-delete-inefficient');
    const ids = I.idsOf(12);
    const state = I.fresh('ok', { count: 12, offered: 12 });
    state.detailPatch = (id, detail) => { if (id === ids[0]) detail.data.adDetailInfo = VARIANTS.overall(detail.data.adDetailInfo); };
    const r = await go(['--id', ids.join(',')], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().state.map((s) => s.scene), ids.map((id) => (id === ids[0] ? 'overall' : null)));
    assert.deepEqual(r.json().state.map((s) => s.adlabScene), ids.map((id) => (id === ids[0] ? 1 : null)));
});
