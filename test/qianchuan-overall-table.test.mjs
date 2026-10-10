import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as accountFeatures from '../src/commands/qianchuan/account-features.mjs';
import { PATHS as CREATE_PATHS } from '../src/commands/qianchuan/create-reads.mjs';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planRename from '../src/commands/qianchuan/plan-rename.mjs';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import {
    OVERALL_BUDGET_EDITOR_FLAG, OVERALL_LIST_FLAG, REDIRECT_FLAGS, WHITELIST_PATH, overallTableFrom, whitelistFrom,
} from '../src/commands/qianchuan/overall-table.mjs';
import { reactOperationBody } from '../src/commands/qianchuan/plan-common.mjs';
import { budgetBody, reactBudgetBody } from '../src/commands/qianchuan/plan-budget.mjs';
import { reactRoiBody, roiBody } from '../src/commands/qianchuan/plan-roi.mjs';
import { bodyFor } from '../src/commands/qianchuan/plan-switch.mjs';
import * as P from './qianchuan-plan-helpers.mjs';

// What the plan writes send for a 商品乘方 plan: the body of the 乘方 table THIS ACCOUNT works in. The account's whitelist flag pmc_overall_list_v2 chooses it — true is the React page
// (qc-pmc overall-prom, the page /uni-prom/overall is redirected to), false or absent the Vue table. The 全域 plans, and a plan whose detail says nothing about the scene, are written
// with the bodies the commands always built (the differential test, test/qianchuan-overall-upgrade-differential.test.mjs, holds those byte for byte). Every id, name and number here is made up.

const { A, B, C, AAVID } = P;
const SCENE_NUMBER = { overall: 1, uni: 0 };
const WHITELIST = `GET ${P.WHITELIST_PATH}`;
const DETAIL = `GET ${P.DETAIL_PATH}`;

/**
 * A fake platform whose plans are in the scenes `scenes` says (overall = adlabScene 1 in autoManageCmd, uni = 0, anything else: the detail says nothing). `flag` is the value of
 * pmc_overall_list_v2 in the account's whitelist (undefined: the flag is not there).
 */
function world({ scenes, plans, flag, write = 'ok', extra = {} }) {
    const whitelist = { ...P.DEFAULT_WHITELIST, ...(flag === undefined ? {} : { [OVERALL_LIST_FLAG]: flag }) };
    const state = P.fresh(write, plans, { whitelist, ...extra });
    state.readBroken = (id) => {
        if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
        const detail = P.detailOf(id, state.plans[id]);
        const scene = scenes[id];
        if (Object.hasOwn(SCENE_NUMBER, scene)) detail.data.adDetailInfo.autoManageCmd = { adlabScene: SCENE_NUMBER[scene] };
        return detail;
    };
    return state;
}
const custom = (over = {}) => P.plan({ smartBidType: 0, ...over });
const roiPlan = (over = {}) => custom({ ecpRoi2Goal: 2.5, deepExternalAction: 576, overallRoiCostItems: [4, 3], ...over });
const bodyOf = (r, path) => {
    const w = P.writesOf(r).filter((s) => s.path === path);
    assert.equal(w.length, 1, `one write to ${path}`);
    return w[0].body;
};
const el = (id, yuan) => ({ ID: id, AdId: id, Value: yuan * 100000, AdBudget: yuan * 100000, DeliveryExtra: null });
const text = (value) => JSON.stringify(value);
const sceneNote = (r) => (r.json().notes ?? []).filter((n) => /乘方 plans?\b/.test(n));

const goSwitch = P.makeGo(planSwitch, 'plan-switch');
const goBudget = P.makeGo(planBudget, 'plan-budget');
const goRoi = P.makeGo(planRoi, 'plan-roi');
const goDelete = P.makeGo(planDelete, 'plan-delete');
const goRename = P.makeGo(planRename, 'plan-rename');

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the pieces

test('the whitelist path is the one account-features and the creation reads use, and the flag names are the platform\'s', () => {
    assert.equal(WHITELIST_PATH, '/ad/api/v1/account/user/get-whitelist');
    assert.equal(WHITELIST_PATH, accountFeatures.PATH);
    assert.equal(WHITELIST_PATH, CREATE_PATHS.whitelist);
    assert.equal(P.WHITELIST_PATH, WHITELIST_PATH);
    assert.equal(OVERALL_LIST_FLAG, 'pmc_overall_list_v2');
    assert.equal(OVERALL_BUDGET_EDITOR_FLAG, 'pmc_overall_edit_budget_upgrade');
    // the six whitelist flags the page's redirect to the React 乘方 pages tests, in the page's order (uni-pmc index~45.9779748b.js @21022 and index~21.106ecf94.js @36650)
    assert.deepEqual(REDIRECT_FLAGS, ['pmc_overall_list_v2', 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live']);
});

test('whitelistFrom: a map of booleans and whole numbers, kept as a Map (a key such as __proto__ is only a key); an empty map, a text, a null, a list or a fraction is SCHEMA_MISMATCH', () => {
    const map = whitelistFrom({ data: { a: true, b: false, c: 7 } }, 'w');
    assert.ok(map instanceof Map);
    assert.deepEqual([...map], [['a', true], ['b', false], ['c', 7]]);
    const odd = whitelistFrom({ data: JSON.parse('{"__proto__": true, "constructor": false}') }, 'w');
    assert.deepEqual([...odd], [['__proto__', true], ['constructor', false]]);
    for (const data of [{}, null, [], 'x', { a: 'yes' }, { a: null }, { a: [true] }, { a: 1.5 }, { a: {} }]) {
        assert.throws(() => whitelistFrom({ data }, '功能白名单'), (e) => e.code === 'SCHEMA_MISMATCH' && /功能白名单/.test(e.message), JSON.stringify(data));
    }
    assert.throws(() => whitelistFrom({}, 'w'), (e) => e.code === 'SCHEMA_MISMATCH');
});

const NO_FLAGS = Object.fromEntries(REDIRECT_FLAGS.map((name) => [name, null]));
test('overallTableFrom: the page redirects to the React 乘方 pages when ANY of six whitelist flags is true — pmc_overall_list_v2 first — so any one that is true is the React table (and `via` says which); all six false or absent is the Vue table; the values are kept (null for absent); anything but a boolean is SCHEMA_MISMATCH', () => {
    const from = (entries) => overallTableFrom(new Map(entries));
    // (`abVariable` is null: the A/B variable, the seventh test, is not part of these calls — the table is decided by the six flags alone; qianchuan-overall-table-survey.test.mjs holds the variable)
    assert.deepEqual(from([[OVERALL_LIST_FLAG, true]]), { table: 'react', flag: OVERALL_LIST_FLAG, flagValue: true, via: [OVERALL_LIST_FLAG], redirectFlags: { ...NO_FLAGS, [OVERALL_LIST_FLAG]: true }, budgetEditorFlag: null, abVariable: null });
    assert.deepEqual(from([[OVERALL_LIST_FLAG, false]]), { table: 'vue', flag: OVERALL_LIST_FLAG, flagValue: false, via: [], redirectFlags: { ...NO_FLAGS, [OVERALL_LIST_FLAG]: false }, budgetEditorFlag: null, abVariable: null });
    assert.deepEqual(from([['other', true]]), { table: 'vue', flag: OVERALL_LIST_FLAG, flagValue: null, via: [], redirectFlags: NO_FLAGS, budgetEditorFlag: null, abVariable: null });
    assert.deepEqual(from([[OVERALL_BUDGET_EDITOR_FLAG, true]]), { table: 'vue', flag: OVERALL_LIST_FLAG, flagValue: null, via: [], redirectFlags: NO_FLAGS, budgetEditorFlag: true, abVariable: null });
    // every other flag of the redirect makes the React table on its own, whatever pmc_overall_list_v2 says (false, or not in the whitelist)
    for (const name of REDIRECT_FLAGS.slice(1)) {
        for (const list of [false, undefined]) {
            const t = from([...(list === undefined ? [] : [[OVERALL_LIST_FLAG, list]]), [name, true]]);
            assert.deepEqual([t.table, t.flag, t.flagValue, t.via], ['react', OVERALL_LIST_FLAG, list ?? null, [name]], `${name} ${list}`);
            assert.equal(t.redirectFlags[name], true);
        }
        assert.equal(from([[name, false]]).table, 'vue', `${name} false`);
        assert.equal(from([[name, false]]).via.length, 0);
    }
    // several true: all are named, in the page's order
    assert.deepEqual(from([['Hit24PurPayROI', true], ['isHitOverallProductView', true], [OVERALL_LIST_FLAG, true]]).via, [OVERALL_LIST_FLAG, 'isHitOverallProductView', 'Hit24PurPayROI']);
    // a flag of another shape is a changed answer — also one of the five that is not pmc_overall_list_v2
    for (const name of REDIRECT_FLAGS) {
        assert.throws(() => from([[name, 1]]), (e) => e.code === 'SCHEMA_MISMATCH' && new RegExp(name).test(e.message), name);
    }
    assert.throws(() => from([[OVERALL_BUDGET_EDITOR_FLAG, 'x']]), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('reactOperationBody: the React table\'s body of batch_update_operation — objectID before type, no isBatch, one to ten plans, the three optTypes', () => {
    assert.equal(text(reactOperationBody([A], 2)), `{"objects":[{"objectID":"${A}","type":1}],"optType":2}`);
    assert.equal(text(reactOperationBody([A, B], 1)), `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1}],"optType":1}`);
    assert.equal(text(reactOperationBody([A, B, C], 3)), `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1},{"objectID":"${C}","type":1}],"optType":3}`);
    const ten = Array.from({ length: 10 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`);
    assert.equal(JSON.parse(text(reactOperationBody(ten, 2))).objects.length, 10);
    assert.throws(() => reactOperationBody([], 2), RangeError);
    assert.throws(() => reactOperationBody([...ten, A], 2), RangeError);
    assert.throws(() => reactOperationBody([A], 9), TypeError);
});

test('reactBudgetBody: the same elements as budgetBody, ForceAsync from the count, and NO AdsData — the body of the React row budget cell; its input is checked', () => {
    const entry = (id, units) => ({ id, units });
    assert.equal(text(reactBudgetBody([entry(A, 32100000)])), text({ UpdateBudgetInfos: [el(A, 321)], ForceAsync: false }));
    assert.equal(text(reactBudgetBody([entry(A, 32100000), entry(B, 40000000)])), text({ UpdateBudgetInfos: [el(A, 321), el(B, 400)], ForceAsync: false }));
    assert.equal(text(budgetBody([entry(A, 32100000)])), text({ UpdateBudgetInfos: [el(A, 321)], AdsData: [el(A, 321)], ForceAsync: false }), 'the 全域 table\'s body keeps the list twice');
    const ten = Array.from({ length: 10 }, (_, i) => entry(`10000000000000001${String(i).padStart(2, '0')}`, 30000000));
    assert.equal(reactBudgetBody(ten).ForceAsync, false, 'ten plans are one synchronous request');
    assert.equal(reactBudgetBody(ten).UpdateBudgetInfos.length, 10);
    assert.deepEqual(Object.keys(reactBudgetBody(ten)), ['UpdateBudgetInfos', 'ForceAsync']);
    assert.throws(() => reactBudgetBody([]), RangeError);
    assert.throws(() => reactBudgetBody([...ten, entry(A, 30000000)]), RangeError);
    for (const bad of [{ id: 7, units: 30000000 }, { id: A, units: 0 }, { id: A, units: 1.5 }, { id: A, units: 99999999999001 }]) assert.throws(() => reactBudgetBody([bad]), TypeError, JSON.stringify(bad));
});

test('reactRoiBody: ID first, then value, DeepExternalAction (a capital D) and the cost items ASCENDING (numerically) — the React ROI cell\'s body; roiBody keeps the 全域 cell\'s order; the input is checked', () => {
    assert.equal(text(reactRoiBody({ id: A, value: 2.6, deepExternalAction: 576, costItems: [4, 3] })), `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`);
    assert.deepEqual(reactRoiBody({ id: A, value: 2.6, deepExternalAction: 6, costItems: [10, 9, 2] }).UpdateRoi2Infos[0].OverallROICostItems, [2, 9, 10], 'numerically: the cell sorts with (a, b) => a - b');
    assert.deepEqual(reactRoiBody({ id: A, value: 2.6, deepExternalAction: 576, costItems: [] }).UpdateRoi2Infos[0].OverallROICostItems, []);
    const given = [4, 3];
    reactRoiBody({ id: A, value: 2.6, deepExternalAction: 576, costItems: given });
    assert.deepEqual(given, [4, 3], 'the list that was given is not reordered');
    assert.equal(text(roiBody({ id: A, value: 2.6, deepExternalAction: 576, costItems: [3, 4] })), `{"UpdateRoi2Infos":[{"value":2.6,"ID":"${A}","deepExternalAction":576,"OverallROICostItems":[3,4]}]}`);
    for (const bad of [{ id: 7, value: 2.6, deepExternalAction: 576, costItems: [] }, { id: A, value: '2.6', deepExternalAction: 576, costItems: [] }, { id: A, value: Number.NaN, deepExternalAction: 576, costItems: [] },
        { id: A, value: 2.6, deepExternalAction: 57.6, costItems: [] }, { id: A, value: 2.6, deepExternalAction: 576, costItems: null }]) {
        assert.throws(() => reactRoiBody(bad), TypeError, JSON.stringify(bad));
    }
});

test('plan-switch bodyFor: the style chooses the shape — the default and `today` are the row / batch bar bodies of the 全域 table, `react` the React table\'s; a direction it does not know is a TypeError', () => {
    assert.equal(text(bodyFor([A], 'off')), `{"objects":[{"objectID":"${A}","type":1}],"optType":2}`);
    assert.equal(text(bodyFor([A, B], 'off')), `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":2,"isBatch":true}`);
    assert.equal(text(bodyFor([A, B], 'off', 'today')), text(bodyFor([A, B], 'off')));
    assert.equal(text(bodyFor([A, B], 'on', 'react')), `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1}],"optType":1}`);
    assert.equal(text(bodyFor([A], 'off', 'react')), `{"objects":[{"objectID":"${A}","type":1}],"optType":2}`);
    assert.throws(() => bodyFor([A], 'sideways', 'react'), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// plan-switch and plan-delete on a 乘方 plan

test('plan-switch, React table: one plan is the row switch\'s body; two to ten are the batch bar\'s — objectID before type and NO isBatch; one whitelist read, after the plans were read', async () => {
    const one = await goSwitch(['--id', A, '--to', 'off', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.equal(one.code, 0, one.err);
    assert.deepEqual(one.seen, [DETAIL, WHITELIST, `POST ${P.OP_PATH}`, DETAIL]);
    assert.equal(bodyOf(one, P.OP_PATH), `{"objects":[{"objectID":"${A}","type":1}],"optType":2}`);
    assert.equal(one.json().summary.overall, 'VERIFIED');
    const two = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], world({ scenes: { [A]: 'overall', [B]: 'overall' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: true }));
    assert.equal(two.code, 0, two.err);
    assert.equal(two.seen.filter((s) => s === WHITELIST).length, 1, 'the whitelist is read once for the run');
    assert.deepEqual(two.seen.slice(0, 3), [DETAIL, DETAIL, WHITELIST]);
    assert.equal(bodyOf(two, P.OP_PATH), `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1}],"optType":2}`);
    assert.equal(two.json().summary.overall, 'VERIFIED');
    // ten plans: the same shape (the page's own line between the synchronous request and the task is MORE than ten)
    const ids = Array.from({ length: 10 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`);
    const ten = await goSwitch(['--id', ids.join(','), '--to', 'off', '--execute'], world({
        scenes: Object.fromEntries(ids.map((id) => [id, 'overall'])), plans: Object.fromEntries(ids.map((id, i) => [id, custom({ name: `测试计划${i}` })])), flag: true,
    }));
    assert.equal(ten.code, 0, ten.err);
    assert.equal(bodyOf(ten, P.OP_PATH), text({ objects: ids.map((id) => ({ objectID: id, type: 1 })), optType: 2 }));
});

test('plan-switch, a start on the React table: the same body with optType 1, after the platform\'s pre-check', async () => {
    const r = await goSwitch(['--id', A, '--to', 'on', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom(P.OFF) }, flag: true }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [DETAIL, WHITELIST, `POST ${P.PRECHECK_PATH}`, `POST ${P.OP_PATH}`, DETAIL]);
    assert.equal(bodyOf(r, P.OP_PATH), `{"objects":[{"objectID":"${A}","type":1}],"optType":1}`);
    assert.equal(r.json().summary.overall, 'VERIFIED');
});

test('plan-switch, Vue table (the flag false or absent): the bodies the command always sent — for two plans the batch bar\'s with type first and isBatch', async () => {
    for (const flag of [false, undefined]) {
        const one = await goSwitch(['--id', A, '--to', 'off', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag }));
        assert.equal(one.code, 0, one.err);
        assert.equal(bodyOf(one, P.OP_PATH), `{"objects":[{"objectID":"${A}","type":1}],"optType":2}`);
        const two = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], world({ scenes: { [A]: 'overall', [B]: 'overall' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag }));
        assert.equal(two.code, 0, two.err);
        assert.equal(bodyOf(two, P.OP_PATH), `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":2,"isBatch":true}`, `flag ${flag}`);
        assert.equal(two.seen.filter((s) => s === WHITELIST).length, 1, 'the flag is read even when it says Vue: that is how the table is known');
    }
});

test('plan-delete, React table: the row delete\'s body for one plan, the batch bar\'s for two or more — optType 3, objectID before type, no isBatch', async () => {
    const one = await goDelete(['--id', A, '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.equal(one.code, 0, one.err);
    assert.deepEqual(one.seen, [DETAIL, WHITELIST, `POST ${P.OP_PATH}`, DETAIL]);
    assert.equal(bodyOf(one, P.OP_PATH), `{"objects":[{"objectID":"${A}","type":1}],"optType":3}`);
    const two = await goDelete(['--id', `${A},${B}`, '--execute'], world({ scenes: { [A]: 'overall', [B]: 'overall' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: true }));
    assert.equal(two.code, 0, two.err);
    assert.equal(bodyOf(two, P.OP_PATH), `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1}],"optType":3}`);
    const vue = await goDelete(['--id', `${A},${B}`, '--execute'], world({ scenes: { [A]: 'overall', [B]: 'overall' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: false }));
    assert.equal(bodyOf(vue, P.OP_PATH), `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":3,"isBatch":true}`);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// plan-budget and plan-roi on a 乘方 plan

test('plan-budget, React table: the row editor\'s writer — { UpdateBudgetInfos, ForceAsync } and NO AdsData; the Vue table and a 全域 plan keep the list twice', async () => {
    const react = await goBudget(['--id', A, '--to', '321', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.equal(react.code, 0, react.err);
    assert.deepEqual(react.seen, [DETAIL, WHITELIST, `POST ${P.BUDGET_PATH}`, DETAIL]);
    assert.equal(bodyOf(react, P.BUDGET_PATH), text({ UpdateBudgetInfos: [el(A, 321)], ForceAsync: false }));
    assert.equal(react.json().summary.overall, 'VERIFIED');
    const two = await goBudget(['--id', `${A},${B}`, '--to', '400', '--execute'], world({ scenes: { [A]: 'overall', [B]: 'overall' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: true }));
    assert.equal(two.code, 0, two.err);
    assert.equal(bodyOf(two, P.BUDGET_PATH), text({ UpdateBudgetInfos: [el(A, 400), el(B, 400)], ForceAsync: false }));
    const vue = await goBudget(['--id', A, '--to', '321', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: false }));
    assert.equal(bodyOf(vue, P.BUDGET_PATH), text({ UpdateBudgetInfos: [el(A, 321)], AdsData: [el(A, 321)], ForceAsync: false }));
    const uni = await goBudget(['--id', A, '--to', '321', '--execute'], world({ scenes: { [A]: 'uni' }, plans: { [A]: custom() }, flag: true }));
    assert.equal(bodyOf(uni, P.BUDGET_PATH), text({ UpdateBudgetInfos: [el(A, 321)], AdsData: [el(A, 321)], ForceAsync: false }), 'a 全域 plan is written with the 全域 table\'s body whatever the flag says');
    assert.ok(!uni.seen.includes(WHITELIST), 'and nothing is read for it');
});

test('plan-roi, React table: { ID, value, DeepExternalAction, OverallROICostItems } — ID first, the capital D, the items ascending; the Vue table keeps value, ID, deepExternalAction', async () => {
    const react = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: true }));
    assert.equal(react.code, 0, react.err);
    assert.deepEqual(react.seen, [DETAIL, WHITELIST, `POST ${P.ROI_PATH}`, DETAIL]);
    assert.equal(bodyOf(react, P.ROI_PATH), `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`);
    assert.equal(react.json().summary.overall, 'VERIFIED');
    const sent = JSON.parse(bodyOf(react, P.ROI_PATH));
    assert.equal(typeof sent.UpdateRoi2Infos[0].value, 'number');
    assert.equal(sent.UpdateRoi2Infos[0].deepExternalAction, undefined);
    const vue = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: false }));
    assert.equal(bodyOf(vue, P.ROI_PATH), `{"UpdateRoi2Infos":[{"value":2.6,"ID":"${A}","deepExternalAction":576,"OverallROICostItems":[3,4]}]}`);
    const absent = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: undefined }));
    assert.equal(bodyOf(absent, P.ROI_PATH), bodyOf(vue, P.ROI_PATH));
    const uni = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'uni' }, plans: { [A]: roiPlan({ overallRoiCostItems: [] }) }, flag: true }));
    assert.equal(bodyOf(uni, P.ROI_PATH), `{"UpdateRoi2Infos":[{"value":2.6,"ID":"${A}","deepExternalAction":576,"OverallROICostItems":[]}]}`, 'a 全域 plan keeps the 全域 table\'s body');
    // the other deepExternalAction of the plan is the plan\'s own
    const odd = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan({ deepExternalAction: 6, overallRoiCostItems: [30, 5, 12] }) }, flag: true }));
    assert.equal(bodyOf(odd, P.ROI_PATH), `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"DeepExternalAction":6,"OverallROICostItems":[5,12,30]}]}`);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// a 全域 plan, or a plan with no scene, reads no whitelist: the request sequence is what it always was

test('a run without a 乘方 plan reads no whitelist (全域 plans and plans with no scene alike): the request sequence is the one the command always made, and the result has no overallTable', async () => {
    for (const scene of ['uni', null]) {
        const plans = () => ({ [A]: roiPlan({ overallRoiCostItems: [] }), [B]: roiPlan({ overallRoiCostItems: [], name: '测试计划B' }) });
        const scenes = { [A]: scene, [B]: scene };
        const runs = [
            [goSwitch, ['--id', `${A},${B}`, '--to', 'off', '--execute']], [goBudget, ['--id', `${A},${B}`, '--to', '400', '--execute']], [goDelete, ['--id', `${A},${B}`, '--execute']],
            [goRoi, ['--id', A, '--to', '2.6', '--execute']], [goRename, ['--id', A, '--to', '改名后的测试计划', '--execute']],
        ];
        for (const [go, argv] of runs) {
            const r = await go(argv, world({ scenes, plans: plans(), flag: true }));
            assert.equal(r.code, 0, `${scene}: ${r.err}`);
            assert.ok(!r.seen.includes(WHITELIST), `${scene} ${argv[0]}: ${r.seen.join(' | ')}`);
            assert.equal(r.json().overallTable, undefined);
            assert.equal(sceneNote(r).length, 0);
        }
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the result and the preview say which table's body was built, and why

test('the preview and the result name the table, the flag and its value, the plans, and the body style — for the React table and for the Vue table (false, and absent)', async () => {
    const cases = [[true, 'react', 'react'], [false, 'vue', 'unchanged'], [undefined, 'vue', 'unchanged']];
    for (const [flag, table, body] of cases) {
        for (const execute of [false, true]) {
            const r = await goRoi(['--id', A, '--to', '2.6', ...(execute ? ['--execute'] : [])], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag }));
            assert.equal(r.code, 0, r.err);
            const block = r.json().overallTable;
            assert.deepEqual([block.table, block.flag, block.flagValue, block.plans, block.body], [table, 'pmc_overall_list_v2', flag ?? null, [A], body], `${flag} ${execute}`);
            assert.deepEqual(block.via, flag === true ? ['pmc_overall_list_v2'] : [], 'the flags of the page\'s redirect that are true');
            assert.match(block.why, flag === true ? /pmc_overall_list_v2 is true on this account.*React/s : flag === false ? /pmc_overall_list_v2 is false on this account.*Vue/s : /pmc_overall_list_v2 is not in this account's whitelist \(read as false\).*Vue/s);
            // the reason names the page-code places it rests on
            assert.match(block.why, flag === true
                ? /redirects \/uni-prom\/overall and the detail of a 乘方 plan to its React app \(uni-pmc index~45\.9779748b\.js @21022 \/ @21493, index~21\.106ecf94\.js @36650 \/ @35563; the navigator menu, qc_vmok_module 770\.4cd5186a\.js @66424, does the same\).*overall-prom\/page\.eec1419495\.js/s
                : /the 乘方 table is the Vue page \(uni-pmc index~31 \/ 32 \/ 34\), whose cells and batch bar send the bodies this command always sent/);
            // the whitelist is asked once, as the page asks it at start-up: the account alone in the query
            assert.deepEqual(r.state.whitelistQueries, [{ aavid: AAVID }]);
            assert.equal(r.json().request.body.UpdateRoi2Infos[0].ID, A);
            assert.equal(Object.keys(r.json().request.body.UpdateRoi2Infos[0])[0], flag === true ? 'ID' : 'value', 'the preview shows the body of the table it chose');
        }
    }
    const mixedFlag = await goBudget(['--id', A, '--to', '321'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.equal(mixedFlag.json().overallTable.table, 'react');
    assert.deepEqual(Object.keys(mixedFlag.json().request.body), ['UpdateBudgetInfos', 'ForceAsync']);
});

// What a command has and has not been run for on a 乘方 plan (docs/VALIDATION.md section 44, 2026-10-10, and — for the switch and the delete — sections 49 and 51, the two real 乘方 creates of the same day), pinned as text; the notes below and the evidence test use them.
/** The opening every such statement has, and the per-command rest. */
const LIVE_LEAD = 'what has been run for real on a 乘方 plan \\(docs/VALIDATION\\.md section 44, 2026-10-10: test plans this tool had made, paused, with a future start, on an account whose 乘方 table is the React page\\): ';
const liveEnd = (rest) => new RegExp(`${LIVE_LEAD}${rest}$`);
/** Per command, what follows the opening (as regular-expression text). */
const LIVE_REST = {
    switch: 'nothing in those runs — this command was left out on purpose, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product; its --to off request for ONE plan was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create \\(docs/VALIDATION\\.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off\\), and a start \\(--to on\\) has never been sent for one',
    budget: 'one plan, 300 → 400 yuan, with this body \\(VERIFIED_SUCCESS\\); two to ten 乘方 plans in one request have not been run',
    roi: "one plan, goal 2\\.5 → 2\\.6, with this body \\(VERIFIED_SUCCESS; the platform took the goal as a JSON number\\); the batch bar's request is not sent by this command",
    rename: 'one plan renamed \\(VERIFIED_SUCCESS\\)',
    delete: 'two plans deleted in one request with this batch body \\(both VERIFIED_SUCCESS\\), and later that day one plan on its own, twice \\(docs/VALIDATION\\.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times\\); three to ten in one request have not been run',
};
const LIVE = Object.fromEntries(Object.entries(LIVE_REST).map(([key, rest]) => [key, liveEnd(rest)]));
const VUE_NOT_RUN = /no run of this command on a Vue 乘方 table is recorded: the runs of 2026-10-10 \(docs\/VALIDATION\.md section 44\) were on an account whose 乘方 table is the React page/;
const OLD_CLAIM = /no write of this tool has been run against a 乘方 plan|has met a 乘方 plan yet|nothing of this tool has met/;

test('the evidence of a run on a 乘方 plan says whose code the body is (the React table\'s) and that no native request was captured', async () => {
    const react = await goRoi(['--id', A, '--to', '2.6'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: true }));
    assert.equal(react.json().evidence.grade, 'B');
    assert.equal(react.json().evidence.seenOnTheWire, false);
    assert.match(react.json().evidence.basis, /React 乘方 table's ROI cell builds this request \(qc-pmc 266\.ba446374c3\.js module 82464 `d` @194166,/);
    assert.match(react.json().evidence.basis, new RegExp(`${LIVE_LEAD}one plan, goal 2\\.5 → 2\\.6, with this body \\(VERIFIED_SUCCESS; the platform took the goal as a JSON number\\); the batch bar's request is not sent by this command; no native UI request capture of it exists`));
    assert.doesNotMatch(react.json().evidence.basis, OLD_CLAIM);
    const budget = await goBudget(['--id', A, '--to', '321'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.match(budget.json().evidence.basis, /React 乘方 table's row budget cell.*module 97886/s);
    assert.match(budget.json().evidence.basis, new RegExp(`${LIVE_LEAD}one plan, 300 → 400 yuan, with this body \\(VERIFIED_SUCCESS\\); two to ten 乘方 plans in one request have not been run; no native UI request capture of it exists`));
    assert.doesNotMatch(budget.json().evidence.basis, OLD_CLAIM);
    const sw = await goSwitch(['--id', A, '--to', 'off'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.match(sw.json().evidence.basis, /React 乘方 table's row switch/);
    assert.match(sw.json().evidence.basis, new RegExp(`${LIVE_LEAD}nothing in those runs — this command was left out on purpose`));
    const sw2 = await goSwitch(['--id', `${A},${B}`, '--to', 'off'], world({ scenes: { [A]: 'overall', [B]: 'overall' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: true }));
    assert.match(sw2.json().evidence.basis, /React 乘方 table's batch bar/);
    assert.match(sw2.json().evidence.basis, new RegExp(`${LIVE_LEAD}nothing in those runs — this command was left out on purpose`));
    const del = await goDelete(['--id', A], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.match(del.json().evidence.basis, /React 乘方 table's row delete/);
    assert.match(del.json().evidence.basis, new RegExp(`${LIVE_LEAD}${LIVE_REST.delete}; no native UI request capture of it exists`));
    for (const r of [sw, sw2, del]) assert.doesNotMatch(r.json().evidence.basis, OLD_CLAIM);
    // the two real 乘方 creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51) each sent plan-switch's --to off body for ONE 乘方 plan (the pause after the create) and each had the delete of one 乘方 plan on its own: the statements no longer say they were not, nor that it happened once
    assert.doesNotMatch(sw.json().evidence.basis, /nothing — this command was left out/);
    assert.doesNotMatch(del.json().evidence.basis, /a delete of one 乘方 plan, and of three to ten in one request, have not been run/);
    assert.match(sw.json().evidence.basis, /its --to off request for ONE plan was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create \(docs\/VALIDATION\.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off\), and a start \(--to on\) has never been sent for one/);
    assert.match(del.json().evidence.basis, /and later that day one plan on its own, twice \(docs\/VALIDATION\.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times\); three to ten in one request have not been run/);
    assert.doesNotMatch(sw.json().evidence.basis, /was sent once for a 乘方 plan|section 49: VERIFIED_SUCCESS/);
    assert.doesNotMatch(del.json().evidence.basis, /one plan on its own \(docs\/VALIDATION\.md section 49: the plan a 乘方 create had made, VERIFIED_SUCCESS\)/);
    // a 全域 plan\'s evidence is what it was
    const uni = await goRoi(['--id', A, '--to', '2.6'], world({ scenes: { [A]: 'uni' }, plans: { [A]: roiPlan() }, flag: true }));
    assert.doesNotMatch(uni.json().evidence.basis, /React/);
    // the budget\'s evidence by table: the React cell, the Vue 乘方 cell (with the editor flag said), and for a 全域 plan the words it always had
    const vueBudget = await goBudget(['--id', A, '--to', '321'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: false }));
    assert.match(vueBudget.json().evidence.basis, /^the Vue 乘方 table's row budget cell builds this request \(uni-pmc index~31 @73124 UniBudgetCell → module 692226 `VV` @21785 → `pG` @81631, the 全域 table's writer\).*pmc_overall_edit_budget_upgrade the page opens the React editor for a row instead, which posts no AdsData/s);
    assert.match(vueBudget.json().evidence.basis, VUE_NOT_RUN);
    assert.doesNotMatch(vueBudget.json().evidence.basis, OLD_CLAIM);
    const uniBudget = await goBudget(['--id', A, '--to', '321'], world({ scenes: { [A]: 'uni' }, plans: { [A]: custom() }, flag: true }));
    assert.match(uniBudget.json().evidence.basis, /^the plan table's inline budget editor builds exactly this request \(uni-pmc index~36 @60615/);
});

test('every one of the four commands names the table in its result for a 乘方 run — also delete and switch — and none for a 全域 run', async () => {
    const world1 = (flag) => world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag });
    for (const [name, go, argv] of [['plan-switch', goSwitch, ['--id', A, '--to', 'off']], ['plan-delete', goDelete, ['--id', A]], ['plan-budget', goBudget, ['--id', A, '--to', '321']], ['plan-roi', goRoi, ['--id', A, '--to', '2.6']]]) {
        const r = await go(argv, world1(true));
        assert.deepEqual([r.json().overallTable.table, r.json().overallTable.flagValue, r.json().overallTable.plans, r.json().overallTable.body], ['react', true, [A], 'react'], name);
        const vue = await go(argv, world1(false));
        assert.deepEqual([vue.json().overallTable.table, vue.json().overallTable.flagValue, vue.json().overallTable.body], ['vue', false, 'unchanged'], name);
        const uni = await go(argv, world({ scenes: { [A]: 'uni' }, plans: { [A]: roiPlan({ overallRoiCostItems: [] }) }, flag: true }));
        assert.equal(uni.json().overallTable, undefined, name);
    }
});

test('an account whose pmc_overall_list_v2 is false (or not in the whitelist) but another flag of the page\'s redirect is true works in the React table all the same: the React bodies, a result that names the flag that decided and says what the list flag reads, the same note, a mixed run refused naming that flag', async () => {
    for (const other of REDIRECT_FLAGS.slice(1)) {
        for (const list of [false, undefined]) {
            const whitelist = { ...P.DEFAULT_WHITELIST, ...(list === undefined ? {} : { [OVERALL_LIST_FLAG]: list }), [other]: true };
            const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: list, extra: { whitelist } }));
            assert.equal(r.code, 0, `${other} ${list}: ${r.err}`);
            assert.equal(bodyOf(r, P.ROI_PATH), `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`, `${other} ${list}`);
            const block = r.json().overallTable;
            assert.deepEqual([block.table, block.flag, block.flagValue, block.via, block.body], ['react', 'pmc_overall_list_v2', list ?? null, [other], 'react'], `${other} ${list}`);
            assert.match(block.why, new RegExp(`^${other} is true on this account \\(pmc_overall_list_v2 is ${list === false ? 'false' : 'not in the whitelist'}\\): the page redirects /uni-prom/overall and the detail of a 乘方 plan to its React app when ANY of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live is true \\(uni-pmc index~45\\.9779748b\\.js @21022 / @21493, index~21\\.106ecf94\\.js @36650 / @35563; the navigator menu, qc_vmok_module 770\\.4cd5186a\\.js @66424, tests isHitOverallProductView, isHitPreventAccountStop and pmc_overall_list_v2\\)`), `${other} ${list}`);
            assert.match(sceneNote(r)[0], new RegExp(`this account's 乘方 table is the React page \\(${other} true\\)`));
            assert.doesNotMatch(r.json().evidence.basis, /Vue/);
            const mixed = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], world({ scenes: { [A]: 'overall', [B]: 'uni' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: list, extra: { whitelist } }));
            assert.equal(mixed.code, 2, `${other} ${list}`);
            assert.match(mixed.err, new RegExp(`this account's 乘方 table is the React page \\(${other} true\\)`));
            assert.deepEqual(P.writesOf(mixed), []);
        }
    }
    // two flags true: both are named
    const both = await goRoi(['--id', A, '--to', '2.6'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: true, extra: { whitelist: { ...P.DEFAULT_WHITELIST, pmc_overall_list_v2: true, Hit24PurPayROI: true } } }));
    assert.deepEqual(both.json().overallTable.via, ['pmc_overall_list_v2', 'Hit24PurPayROI']);
    assert.match(both.json().overallTable.why, /^pmc_overall_list_v2 and Hit24PurPayROI are true on this account/);
    assert.match(sceneNote(both)[0], /\(pmc_overall_list_v2 and Hit24PurPayROI true\)/);
    // every one of the four commands builds the React body and says the flag that decided
    const whitelist = { ...P.DEFAULT_WHITELIST, isHitOverallProductView: true };
    const reactBodies = {
        'plan-switch': `{"objects":[{"objectID":"${A}","type":1}],"optType":2}`, 'plan-delete': `{"objects":[{"objectID":"${A}","type":1}],"optType":3}`,
        'plan-budget': text({ UpdateBudgetInfos: [el(A, 321)], ForceAsync: false }), 'plan-roi': `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`,
    };
    for (const [name, go, argv, plans, path] of [
        ['plan-switch', goSwitch, ['--id', A, '--to', 'off'], { [A]: custom() }, P.OP_PATH], ['plan-delete', goDelete, ['--id', A], { [A]: custom() }, P.OP_PATH],
        ['plan-budget', goBudget, ['--id', A, '--to', '321'], { [A]: custom() }, P.BUDGET_PATH], ['plan-roi', goRoi, ['--id', A, '--to', '2.6'], { [A]: roiPlan() }, P.ROI_PATH],
    ]) {
        const r = await go([...argv, '--execute'], world({ scenes: { [A]: 'overall' }, plans, flag: undefined, extra: { whitelist } }));
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(bodyOf(r, path), reactBodies[name], name);
        assert.match(sceneNote(r)[0], /this account's 乘方 table is the React page \(isHitOverallProductView true\): /, name);
        assert.deepEqual(r.json().overallTable.via, ['isHitOverallProductView'], name);
    }
});

test('the Vue table is chosen only when NONE of the seven tests is true — the six flags are false or absent AND the A/B variable (qianchuan-chengfang-education-survey, version 1) is not on, read from user/info — and the reason says so', async () => {
    const whitelist = { ...P.DEFAULT_WHITELIST, ...Object.fromEntries(REDIRECT_FLAGS.map((name) => [name, false])) };
    const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: false, extra: { whitelist } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(bodyOf(r, P.ROI_PATH), `{"UpdateRoi2Infos":[{"value":2.6,"ID":"${A}","deepExternalAction":576,"OverallROICostItems":[3,4]}]}`);
    const block = r.json().overallTable;
    assert.deepEqual([block.table, block.flagValue, block.via, block.body], ['vue', false, [], 'unchanged']);
    assert.match(block.why, /^pmc_overall_list_v2 is false on this account: the 乘方 table is the Vue page \(uni-pmc index~31 \/ 32 \/ 34\), whose cells and batch bar send the bodies this command always sent; none of the other flags the page's redirect tests is true either \(isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live\), and the A\/B variable qianchuan-chengfang-education-survey, the seventh test, which user\/info holds, is not on version 1 on this account \(read once for this run\)$/);
    assert.equal(r.seen.filter((x) => x === `GET ${P.USER_INFO_PATH}`).length, 1, 'the variable is asked of user/info: the six flags leave the table open');
    const absent = await goRoi(['--id', A, '--to', '2.6'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: undefined }));
    assert.match(absent.json().overallTable.why, /^pmc_overall_list_v2 is not in this account's whitelist \(read as false\): the 乘方 table is the Vue page.*read once for this run\)$/s);
    const help = planRoi.help.replace(/\s+/g, ' ');
    assert.match(help, /true on any of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live is the React page/);
    assert.match(help, /A\/B variable qianchuan-chengfang-education-survey/);
});

test('a flag of the page\'s redirect that is neither true nor false (a number, whatever its name) stops a 乘方 run before any write — the table is unknown; a 全域 run never reads the whitelist and is not stopped', async () => {
    for (const name of REDIRECT_FLAGS) {
        const whitelist = { ...P.DEFAULT_WHITELIST, [name]: 1 };
        const state = world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: undefined, extra: { whitelist } });
        const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], state);
        assert.equal(r.code, 1, name);
        assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*"${name}" is a number, not a boolean`, 's'), name);
        assert.equal(P.writesOf(r).length, 0, name);
        assert.deepEqual(state.bodies, []);
        const uni = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'uni' }, plans: { [A]: roiPlan({ overallRoiCostItems: [] }) }, flag: undefined, extra: { whitelist } }));
        assert.equal(uni.code, 0, `${name}: ${uni.err}`);
        assert.ok(!uni.seen.includes(WHITELIST));
    }
});

test('plan-roi on a 乘方 plan whose detail carries NO overallRoiCostItems (absent or null) is BLOCKED on either table: a 乘方 plan always has a cost scope, so a missing list is unknown, not empty — sending [] could clear it; a stated list is the plan\'s own (an empty one too); a 全域 plan without the list is written as it always was', async () => {
    for (const flag of [true, false]) {
        for (const missing of ['absent', 'null']) {
            const state = world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag });
            const base = state.readBroken;
            state.readBroken = (id) => { const d = base(id); if (missing === 'absent') delete d.data.adDetailInfo.overallRoiCostItems; else d.data.adDetailInfo.overallRoiCostItems = null; return d; };
            const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], state);
            assert.equal(r.code, 1, `${flag} ${missing}: ${r.err}`);
            const it = r.json().items[0];
            assert.equal(it.outcome, 'FAILED');
            assert.equal(it.blocked, true);
            assert.match(it.detail, /the plan is a 商品乘方 plan and its detail carries no overallRoiCostItems: a 乘方 plan always has a cost scope \(every captured 乘方 detail carried it\), so a missing list is not read as empty — OverallROICostItems: \[\] could clear a scope this tool cannot see/);
            assert.equal(P.writesOf(r).length, 0);
            assert.equal(r.json().state[0].costItems, null, 'the scope is shown as unknown, not as empty');
        }
        const stated = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan({ overallRoiCostItems: [] }) }, flag }));
        assert.equal(stated.code, 0, `${flag}: ${stated.err}`);
        assert.deepEqual(JSON.parse(bodyOf(stated, P.ROI_PATH)).UpdateRoi2Infos[0].OverallROICostItems, []);
    }
    for (const scene of ['uni', null]) {
        const state = world({ scenes: { [A]: scene }, plans: { [A]: roiPlan({ overallRoiCostItems: [] }) }, flag: true });
        const base = state.readBroken;
        state.readBroken = (id) => { const d = base(id); delete d.data.adDetailInfo.overallRoiCostItems; return d; };
        const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], state);
        assert.equal(r.code, 0, `${scene}: ${r.err}`);
        assert.deepEqual(JSON.parse(bodyOf(r, P.ROI_PATH)).UpdateRoi2Infos[0].OverallROICostItems, [], 'as it always was');
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// a run that mixes 乘方 plans and others

test('React table: a run of 乘方 plans and others is a usage error — one request cannot be the page\'s own for both tables; the reads were made, nothing was written, the plans are named', async () => {
    const mixed = () => world({ scenes: { [A]: 'overall', [B]: 'uni' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: true });
    for (const [go, argv, how] of [
        [goSwitch, ['--id', `${A},${B}`, '--to', 'off', '--execute'], /batch bar lists objectID before type and sends no isBatch/],
        [goDelete, ['--id', `${A},${B}`, '--execute'], /batch bar lists objectID before type and sends no isBatch/],
        [goBudget, ['--id', `${A},${B}`, '--to', '400', '--execute'], /row budget editor sends no AdsData/],
    ]) {
        const state = mixed();
        const r = await go(argv, state);
        assert.equal(r.code, 2, `${argv[0]}: ${r.err}`);
        assert.equal(P.writesOf(r).length, 0);
        assert.deepEqual(state.bodies, []);
        assert.match(r.err, new RegExp(`names 乘方 plans \\(${A}\\) and plans that are not \\(${B}\\)`));
        assert.match(r.err, /pmc_overall_list_v2 true/);
        assert.match(r.err, how);
        assert.match(r.err, /separate runs/);
        assert.match(r.err, /nothing was sent/);
        assert.ok(r.seen.includes(WHITELIST), 'the table is read to know that the bodies differ');
        // a preview refuses what a run refuses
        const preview = await go(argv.filter((a) => a !== '--execute'), mixed());
        assert.equal(preview.code, 2);
    }
    // a plan whose detail says nothing is not a 乘方 plan: it is on the other side
    const withNull = world({ scenes: { [A]: 'overall', [B]: null }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: true });
    const r = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], withNull);
    assert.equal(r.code, 2);
    assert.match(r.err, new RegExp(`plans that are not \\(${B}\\)`));
});

test('React table: one 乘方 plan beside one other is fine where there is one plan to a request (plan-roi has only one) — and the Vue table takes a mixed run in one request, as always', async () => {
    const vueMixed = world({ scenes: { [A]: 'overall', [B]: 'uni' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: false });
    const r = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], vueMixed);
    assert.equal(r.code, 0, r.err);
    assert.equal(bodyOf(r, P.OP_PATH), `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":2,"isBatch":true}`);
    assert.deepEqual(r.json().overallTable.plans, [A], 'the note and the block name the 乘方 plan only');
    const b = await goBudget(['--id', `${A},${B}`, '--to', '400', '--execute'], world({ scenes: { [A]: 'overall', [B]: 'uni' }, plans: { [A]: custom(), [B]: custom({ name: '测试计划B' }) }, flag: undefined }));
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(Object.keys(JSON.parse(bodyOf(b, P.BUDGET_PATH))), ['UpdateBudgetInfos', 'AdsData', 'ForceAsync']);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the whitelist read goes wrong: the table is unknown, so nothing is written

test('a whitelist answer that is an error, a wall, the login words, an empty map or has a non-boolean pmc_overall_list_v2 stops the run before any write', async () => {
    for (const [mode, code, pattern] of [['error', 1, /服务繁忙/], ['wall', 76, /RISK_CONTROL|wall|429/i], ['empty', 1, /SCHEMA_MISMATCH/], ['garbled', 1, /pmc_overall_list_v2/]]) {
        for (const execute of [false, true]) {
            const state = world({ scenes: { [A]: 'overall' }, plans: { [A]: roiPlan() }, flag: true, extra: { whitelistMode: mode } });
            const r = await goRoi(['--id', A, '--to', '2.6', ...(execute ? ['--execute'] : [])], state);
            assert.equal(r.code, code, `${mode} ${execute}: ${r.err}`);
            assert.equal(P.writesOf(r).length, 0, `${mode}: nothing written`);
            assert.deepEqual(state.bodies, []);
            assert.match(r.err + r.out, pattern, mode);
        }
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the notes: what is now known, and what each command has and has not been run for (docs/VALIDATION.md section 44, 2026-10-10: two test plans this tool had made, upgraded to 乘方 plans; the account's 乘方
// table is the React page). The sentences are pinned as text: a note that claims more than the record, or less, fails here.

test('each command\'s note for a 乘方 plan on the React table says the page-code place of THIS write and what has been run for real on a 乘方 plan (VALIDATION section 44, 2026-10-10) and what has not — per command', async () => {
    const note = async (go, argv, plans) => {
        const r = await go(argv, world({ scenes: Object.fromEntries(Object.keys(plans).map((id) => [id, 'overall'])), plans, flag: true }));
        assert.equal(r.code, 0, r.err);
        const lines = sceneNote(r);
        assert.equal(lines.length, 1, 'ONE note for the 乘方 plans of the run');
        return lines[0];
    };
    const sw = await note(goSwitch, ['--id', A, '--to', 'off'], { [A]: custom() });
    assert.match(sw, /^plan 1000000000000000001 is a 乘方 plan \(adlabScene 1\): it lives in the 商品乘方 plan table \(page \/uni-prom\/overall\), not in the four 全域 views of qianchuan uni-campaigns \(read it with --scene overall\); /);
    assert.match(sw, /this account's 乘方 table is the React page \(pmc_overall_list_v2 true\)/);
    assert.match(sw, /row switch \(qc-pmc 601\.72eee48d6d\.js module 96551 `S` @126640\) posts \{ objects: \[\{ objectID, type: 1 \}\], optType \}/);
    assert.match(sw, /batch bar \(overall-prom\/page\.eec1419495\.js `iC` @103612\) posts the same list for two to ten plans WITHOUT isBatch and with objectID before type/);
    assert.match(sw, /more than ten plans go to the asynchronous task endpoints/);
    assert.match(sw, LIVE.switch, 'the command plan-switch has not been run against a 乘方 plan (left out on purpose); its --to off request was sent twice, each time by the pause after a create, and a start never');
    const del = await note(goDelete, ['--id', A], { [A]: custom() });
    assert.match(del, /row delete `n3` \(overall-prom\/page\.eec1419495\.js @208412\) posts \{ objects: \[\{ objectID, type: 1 \}\], optType: 3 \}/);
    assert.match(del, /a delete cannot be undone/);
    assert.match(del, LIVE.delete, 'two plans in one request ran, and one plan on its own twice (sections 49 and 51); three to ten did not');
    const roi = await note(goRoi, ['--id', A, '--to', '2.6'], { [A]: roiPlan() });
    assert.match(roi, /row ROI cell \(qc-pmc 266\.ba446374c3\.js module 82464 `d` @194166\) posts \{ UpdateRoi2Infos: \[\{ ID, value, DeepExternalAction, OverallROICostItems \}\] \}/);
    assert.match(roi, /the type of `value` the page's editor emits is not decided offline/);
    assert.match(roi, /took a number on a 乘方 plan/);
    assert.match(roi, LIVE.roi);
    const budget = await note(goBudget, ['--id', A, '--to', '321'], { [A]: custom() });
    assert.match(budget, /row budget cell \(overall-prom\/page\.eec1419495\.js `iW` @122916 → `iH` @122844 → module 97886 `u` of the React remote, async-main\.7592535af6\.js @526285\) posts \{ UpdateBudgetInfos: \[\{ ID, AdId, Value, AdBudget, DeliveryExtra \}\], ForceAsync \} and NO AdsData/);
    assert.match(budget, LIVE.budget, 'one plan ran; two to ten did not');
    for (const n of [sw, del, roi, budget]) {
        assert.doesNotMatch(n, /request is unknown|not in the code store|read the account's flags first|verified live|was run live/, 'what the earlier notes did not know is now known');
        assert.doesNotMatch(n, OLD_CLAIM, 'writes of this tool have met 乘方 plans since 2026-10-10: the notes say per command what ran and what did not');
    }
    // the notes do not claim more than the record: the budget and ROI notes say nothing of a switch or a delete, and only the delete note says "two plans deleted"
    assert.doesNotMatch(budget, /deleted in one request|renamed/);
    assert.doesNotMatch(del, /300 → 400|2\.5 → 2\.6/);
});

test('the help of each of the four commands ends its 乘方 paragraph with what has been run for real on a 乘方 plan and what has not — the same sentences as the notes — and no longer says that no write has been run', () => {
    for (const [name, help, key] of [['plan-switch', planSwitch.help, 'switch'], ['plan-budget', planBudget.help, 'budget'], ['plan-roi', planRoi.help, 'roi'], ['plan-delete', planDelete.help, 'delete']]) {
        const flat = help.replace(/\s+/g, ' ');
        const lead = `W${LIVE_LEAD.slice(1)}`; // the help's sentence starts a sentence: a capital W
        const rest = LIVE_REST[key];
        assert.match(flat, new RegExp(`the table is unknown and the run stops before any write\\. ${lead}${rest}\\.`), name);
        assert.doesNotMatch(flat, /No write of this tool has been run against a 乘方 plan yet/, name);
    }
});

test('the notes on the Vue table keep the page-code place of the Vue cells, and say the React table is not this account\'s', async () => {
    const note = async (go, argv, plans, flag) => {
        const r = await go(argv, world({ scenes: Object.fromEntries(Object.keys(plans).map((id) => [id, 'overall'])), plans, flag }));
        assert.equal(r.code, 0, r.err);
        return sceneNote(r)[0];
    };
    for (const flag of [false, undefined]) {
        const sw = await note(goSwitch, ['--id', A, '--to', 'off'], { [A]: custom() }, flag);
        assert.ok(sw.includes("this account's 乘方 table is the Vue page (none of the seven tests of the page's redirect is true: qianchuan-chengfang-education-survey is not on version 1 and none of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live is true): "), sw);
        assert.match(sw, /计划 cell \(uni-pmc index~29\.0833b515\.js @57053\) hosts the same row switch cell the request is read from \(index~32\.cacf31fe\.js @47761\)/);
        assert.match(sw, LIVE.switch, 'the command plan-switch was left out of the runs of 2026-10-10 on both tables');
        const roi = await note(goRoi, ['--id', A, '--to', '2.6'], { [A]: roiPlan() }, flag);
        assert.match(roi, /saved by `eF` @36087/);
        assert.match(roi, new RegExp(`${VUE_NOT_RUN.source}$`), 'nothing is recorded on a Vue 乘方 table: the runs were on the React table');
        const budget = await note(goBudget, ['--id', A, '--to', '321'], { [A]: custom() }, flag);
        assert.match(budget, /UniBudgetCell \(index~31\.06859b53\.js @73124\)/);
        assert.match(budget, new RegExp(`${VUE_NOT_RUN.source}$`));
        const del = await note(goDelete, ['--id', A], { [A]: custom() }, flag);
        assert.match(del, /AdDeleteModal \(index~31 @60087\)/);
        assert.match(del, new RegExp(`${VUE_NOT_RUN.source} — a delete cannot be undone$`));
        for (const n of [sw, roi, budget, del]) assert.doesNotMatch(n, OLD_CLAIM, 'the old claim is gone');
    }
});

test('plan-budget, React table, several plans: the page\'s batch bar has a 预算 action whose dialog submits through the same builder — the note, the evidence and the help name it; the Vue table does not say it', async () => {
    const plans = { [A]: custom(), [B]: custom({ name: '测试计划B' }) };
    const scenes = { [A]: 'overall', [B]: 'overall' };
    const two = await goBudget(['--id', `${A},${B}`, '--to', '400'], world({ scenes, plans, flag: true }));
    assert.equal(two.code, 0, two.err);
    assert.match(two.json().evidence.basis, /for two to ten plans the batch bar's 预算 action builds the list through the same builder \(`eU` @275990 → the dialog module 5471 of 27\.e82f7d4770\.js @122777\)/);
    const note = sceneNote(two)[0];
    assert.match(note, /the batch bar's 预算 action \(`eU` @275990 of the same page → the dialog module 5471, 27\.e82f7d4770\.js @122777, whose submit is the builder `by` of module 97886\) posts the list of its rows the same way, so a run of two to ten 乘方 plans is that action's request/);
    assert.match(note, LIVE.budget, 'one plan ran for real; the batch bar\'s request (two to ten plans) did not');
    assert.match(planBudget.help, /the batch bar's 预算 action for two to ten plans/);
    const vue = await goBudget(['--id', `${A},${B}`, '--to', '400'], world({ scenes, plans, flag: false }));
    assert.doesNotMatch(vue.json().evidence.basis, /batch bar's 预算 action/);
    assert.doesNotMatch(sceneNote(vue)[0], /batch bar's 预算 action/);
});

test('the help of plan-budget no longer says the whitelist editor\'s request was not read: it was found (module 97886 of the React remote) and is built for a 乘方 plan on the React table; the 全域 table keeps the inline editor', () => {
    const h = planBudget.help.replace(/\s+/g, ' ');
    assert.doesNotMatch(h, /its save request was not read/);
    assert.doesNotMatch(h, /whether that component sends the same request is not known/);
    assert.doesNotMatch(h, /for every kind of plan\): its save request/);
    assert.match(h, /pmc_overall_edit_budget_upgrade the 乘方 table's budget cell opens another editor instead \(the React component `OverallEditBudget` of the separate package `@qianchuan-vmok\/pmc-react`\); its save request was found afterwards \(module 97886 of the React remote: \{ UpdateBudgetInfos, ForceAsync \}, no AdsData\) and a run on a 乘方 plan builds it when the account's 乘方 table is the React page/);
    assert.match(h, /the 全域 table's cell has no such swap and keeps the inline editor and the request above/);
});

test('Vue table with pmc_overall_edit_budget_upgrade true: plan-budget says the page would open the React budget editor there (no AdsData) and that this command still sends the body it always sent', async () => {
    const state = world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: false, extra: { whitelist: { ...P.DEFAULT_WHITELIST, pmc_overall_list_v2: false, pmc_overall_edit_budget_upgrade: true } } });
    const r = await goBudget(['--id', A, '--to', '321', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(bodyOf(r, P.BUDGET_PATH), text({ UpdateBudgetInfos: [el(A, 321)], AdsData: [el(A, 321)], ForceAsync: false }));
    const joined = (r.json().notes ?? []).join(' | ');
    assert.match(joined, /pmc_overall_edit_budget_upgrade is true on this account: on the Vue 乘方 table the page opens the React budget editor for a row, which posts no AdsData/);
    assert.equal(r.json().overallTable.budgetEditorFlag, true);
    const plain = await goBudget(['--id', A, '--to', '321', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: false }));
    assert.doesNotMatch((plain.json().notes ?? []).join(' | '), /pmc_overall_edit_budget_upgrade is true/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// plan-rename: the same body in every table, no whitelist read; its note now names the entry that exists

test('plan-rename on a 乘方 plan reads no whitelist (the body is the same in both tables) and its note names the plan detail\'s header — Vue and React — as the page entry', async () => {
    const r = await goRename(['--id', A, '--to', '改名后的测试计划', '--execute'], world({ scenes: { [A]: 'overall' }, plans: { [A]: custom() }, flag: true }));
    assert.equal(r.code, 0, r.err);
    assert.ok(!r.seen.includes(WHITELIST));
    assert.equal(bodyOf(r, P.NAME_PATH), `{"ad_id":"${A}","text":"改名后的测试计划"}`);
    assert.equal(r.json().overallTable, undefined);
    const [note] = sceneNote(r);
    assert.match(note, /neither plan TABLE has a rename entry; the page renames in the plan DETAIL's header/);
    assert.match(note, /Vue detail: AdDetailTabs~16\.f832b241\.js module 787579 `edit-name` @26803 → index~162 @80567/);
    assert.match(note, /React detail: qc-pmc 601\.72eee48d6d\.js `es` @21711, which posts \{ ad_id, text \} \(K\$t @21961,/);
    assert.match(note, /the page checks the name \(its length, emoji, isOrderNameExist\) before it posts, which this command does not do/);
    assert.match(note, LIVE.rename, 'one rename of a 乘方 plan ran for real on 2026-10-10');
    assert.doesNotMatch(note, OLD_CLAIM);
    assert.doesNotMatch(note, /no page entry|has no caller|not built here|has not been seen/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the limits stay where they were

test('more than ten plans are still a usage error before anything is made (the asynchronous task endpoints are not offered), and a 乘方 plan changes nothing about the argument checks', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`).join(',');
    for (const [go, argv] of [[goSwitch, ['--id', ids, '--to', 'off']], [goBudget, ['--id', ids, '--to', '400']], [goDelete, ['--id', ids]]]) {
        const r = await go(argv, P.fresh('ok'), { expectMade: 0 });
        assert.equal(r.code, 2);
        assert.deepEqual(r.factory.sent, []);
    }
});

test('the header of overall-table.mjs says what has been run for real on a 乘方 plan, the second real plan-create-overall-product (section 51) included', () => {
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/overall-table.mjs', import.meta.url), 'utf8').split('\n').slice(0, 60).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /the record is docs\/VALIDATION\.md section 44, 2026-10-10, and sections 49 and 51 for the later items/);
    assert.match(head, /Later the same day \(section 49, 07:43-07:47\) the first real plan-create-overall-product made a 乘方 plan: the pause after it sent plan-switch's --to off request for that ONE plan \(VERIFIED_SUCCESS, the plan read back off\), and plan-budget, plan-roi, plan-rename and plan-delete then ran on it — the delete of ONE 乘方 plan on its own, VERIFIED_SUCCESS\. The second real plan-create-overall-product \(section 51, 15:38-15:42\) made another 乘方 plan: its pause sent the same request again \(VERIFIED_SUCCESS, the plan read back off\) and plan-delete then deleted that ONE plan on its own again, VERIFIED_SUCCESS; no budget, ROI or name change was made on it\. NOT run: /);
    assert.doesNotMatch(head, /and section 49 for the later items|the first real plan-create-overall-product made a 乘方 plan: the pause after it sent plan-switch's --to off request for that ONE plan \(VERIFIED_SUCCESS, the plan read back off\), and plan-budget, plan-roi, plan-rename and plan-delete then ran on it — the delete of ONE 乘方 plan on its own, VERIFIED_SUCCESS\. NOT run/);
});
