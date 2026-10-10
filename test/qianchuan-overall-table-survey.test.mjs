import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { overallFlagsOf } from '../src/commands/qianchuan/create-reads-overall.mjs';
import * as table from '../src/commands/qianchuan/overall-table.mjs';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import { SITES } from '../src/sites.mjs';
import * as P from './qianchuan-plan-helpers.mjs';

// THE TABLE OF A 商品乘方 PLAN IS CHOSEN BY SEVEN TESTS, not six. The page's redirect to the React 乘方 pages (uni-pmc index~45.9779748b.js @21022 for the list, index~21.106ecf94.js @36650 for the detail
// of a plan; saved page code, read 2026-10-10) is `$getVarSync("qianchuan-chengfang-education-survey")?.version === 1 || whiteList.pmc_overall_list_v2 || isHitPreventAccountStop || isHitOverallProductView ||
// Hit24PurPayROI || create_ad_migrate_product || create_ad_migrate_live`: the six whitelist flags AND an A/B variable that user/info holds (abInfo.parameters, the text $getVarSync is filled from: index~162
// @44449). The creation of a 乘方 plan already decides by all seven (create-reads-overall.mjs overallFlagsOf); plan-switch, plan-budget, plan-roi and plan-delete looked at the six, so on an account whose six
// flags are false and whose variable is on version 1 they built the Vue table's bodies for an account whose table is the React page. They now decide by the same seven tests from the same reads: get-whitelist
// (once) and, ONLY when none of the six flags is true — the tests are an OR, a flag already decides — user/info (once; the account alone in the query, as the creation reads it). Every id, name and number here
// is made up. The differential test (qianchuan-overall-upgrade-differential.test.mjs) holds that every other run is request for request what it was.

const { A, B, AAVID } = P;
const SURVEY = 'qianchuan-chengfang-education-survey';
const SIX = ['pmc_overall_list_v2', 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'];
const ALL_FALSE = Object.fromEntries(SIX.map((name) => [name, false]));
const WHITELIST = `GET ${P.WHITELIST_PATH}`;
const USER_INFO = `GET ${P.USER_INFO_PATH}`;
const DETAIL = `GET ${P.DETAIL_PATH}`;
const ON = { [SURVEY]: { version: 1 } };
/** The clause that the result of the VARIABLE-ONLY path carries (and no other path's result): that path rests on the saved page code. */
const UNSEEN = '(from the saved page code; this path has not been seen on a live account)';

const goSwitch = P.makeGo(planSwitch, 'plan-switch');
const goBudget = P.makeGo(planBudget, 'plan-budget');
const goRoi = P.makeGo(planRoi, 'plan-roi');
const goDelete = P.makeGo(planDelete, 'plan-delete');

/** A fake platform whose plans are 乘方 plans (or 全域: scene 'uni'); `white` are the flags of the whitelist besides the default ones, `ab` the account's A/B parameters (none: user/info has no abInfo). */
function world({ plans, scene = 'overall', white = {}, ab, extra = {} }) {
    const state = P.fresh('ok', plans, { whitelist: { ...P.DEFAULT_WHITELIST, ...white }, ...(ab === undefined ? {} : { abParams: ab }), ...extra });
    const number = scene === 'overall' ? 1 : 0;
    state.readBroken = (id) => {
        if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
        const detail = P.detailOf(id, state.plans[id]);
        detail.data.adDetailInfo.autoManageCmd = { adlabScene: number };
        return detail;
    };
    return state;
}
const custom = (over = {}) => P.plan({ smartBidType: 0, ...over });
const roiPlan = (over = {}) => custom({ ecpRoi2Goal: 2.5, deepExternalAction: 576, overallRoiCostItems: [4, 3], ...over });
const two = () => ({ [A]: custom(), [B]: custom({ name: '测试计划B' }) });
const bodyOf = (r, path) => {
    const w = P.writesOf(r).filter((s) => s.path === path);
    assert.equal(w.length, 1, `one write to ${path}`);
    return w[0].body;
};
const el = (id, yuan) => ({ ID: id, AdId: id, Value: yuan * 100000, AdBudget: yuan * 100000, DeliveryExtra: null });
const text = (value) => JSON.stringify(value);
const sceneNote = (r) => (r.json().notes ?? []).filter((n) => /乘方 plans?\b/.test(n));
const userInfoReads = (r) => r.seen.filter((s) => s === USER_INFO).length;

/** What each command sends for 乘方 plans on the React table and on the Vue table: the pairs that tell the two tables apart. */
const BODIES = {
    switch: { react: `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1}],"optType":2}`, vue: `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":2,"isBatch":true}` },
    delete: { react: `{"objects":[{"objectID":"${A}","type":1},{"objectID":"${B}","type":1}],"optType":3}`, vue: `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":3,"isBatch":true}` },
    budget: { react: text({ UpdateBudgetInfos: [el(A, 321)], ForceAsync: false }), vue: text({ UpdateBudgetInfos: [el(A, 321)], AdsData: [el(A, 321)], ForceAsync: false }) },
    roi: { react: `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`, vue: `{"UpdateRoi2Infos":[{"value":2.6,"ID":"${A}","deepExternalAction":576,"OverallROICostItems":[3,4]}]}` },
};
/** [name, go, argv, plans, the write's path, key of BODIES] for the four commands. */
const COMMANDS = [
    ['plan-switch', goSwitch, ['--id', `${A},${B}`, '--to', 'off', '--execute'], two, P.OP_PATH, 'switch'],
    ['plan-delete', goDelete, ['--id', `${A},${B}`, '--execute'], two, P.OP_PATH, 'delete'],
    ['plan-budget', goBudget, ['--id', A, '--to', '321', '--execute'], () => ({ [A]: custom() }), P.BUDGET_PATH, 'budget'],
    ['plan-roi', goRoi, ['--id', A, '--to', '2.6', '--execute'], () => ({ [A]: roiPlan() }), P.ROI_PATH, 'roi'],
];

// ---- the A/B variable, read from user/info ----------------------------------------------------------------------------------------------------------------------------------------------------------

test('abVariableIs (overall-table.mjs, the one the creation uses too): the variable is on when its entry in abInfo.parameters has the version asked for — nothing else is "on"; an answer of another shape is SCHEMA_MISMATCH', () => {
    const info = (parameters) => ({ abInfo: { parameters: typeof parameters === 'string' ? parameters : JSON.stringify(parameters) } });
    assert.equal(table.abVariableIs(info(ON), SURVEY, 1), true);
    assert.equal(table.abVariableIs(info({ ...ON, other: { version: 1 } }), SURVEY, 1), true);
    for (const off of [{ [SURVEY]: { version: 0 } }, { [SURVEY]: { version: 2 } }, { [SURVEY]: { version: '1' } }, { [SURVEY]: {} }, { [SURVEY]: 1 }, { other: { version: 1 } }, {}]) {
        assert.equal(table.abVariableIs(info(off), SURVEY, 1), false, JSON.stringify(off));
    }
    for (const nothing of [{}, { abInfo: null }, { abInfo: {} }, { abInfo: { parameters: null } }]) assert.equal(table.abVariableIs(nothing, SURVEY, 1), false, JSON.stringify(nothing));
    const bad = (value, pattern) => assert.throws(() => table.abVariableIs(value, SURVEY, 1), (e) => e.code === 'SCHEMA_MISMATCH' && pattern.test(e.message), JSON.stringify(value));
    bad({ abInfo: [] }, /"abInfo" is a list, not an object/);
    bad({ abInfo: { parameters: 7 } }, /"abInfo.parameters" is a number, not a JSON text/);
    bad(info('not json'), /"abInfo.parameters" is not valid JSON/);
    bad(info('[]'), /"abInfo.parameters" is not a JSON object/);
    assert.equal(table.REDIRECT_AB_VARIABLE, SURVEY);
});

test('overallTableFrom with the variable: the React table when ANY of the seven tests is true — the variable is the first of them in the page\'s order — and `via` and the block say which; without a reading the table is decided by the six flags as before', () => {
    const from = (entries, on) => table.overallTableFrom(new Map(entries), on);
    const NO = Object.fromEntries(SIX.map((name) => [name, null]));
    assert.deepEqual(from([], true), { table: 'react', flag: 'pmc_overall_list_v2', flagValue: null, via: [SURVEY], redirectFlags: NO, budgetEditorFlag: null, abVariable: { name: SURVEY, version1: true } });
    assert.deepEqual(from([], false), { table: 'vue', flag: 'pmc_overall_list_v2', flagValue: null, via: [], redirectFlags: NO, budgetEditorFlag: null, abVariable: { name: SURVEY, version1: false } });
    assert.deepEqual(from([], null), { table: 'vue', flag: 'pmc_overall_list_v2', flagValue: null, via: [], redirectFlags: NO, budgetEditorFlag: null, abVariable: null });
    assert.deepEqual(from([['pmc_overall_list_v2', true]]).abVariable, null, 'not read: nothing is said of it');
    assert.deepEqual(from([['Hit24PurPayROI', true]], true).via, [SURVEY, 'Hit24PurPayROI'], 'the page\'s order: the variable first');
    assert.deepEqual(from([['Hit24PurPayROI', true]], false).via, ['Hit24PurPayROI']);
    assert.equal(from([['pmc_overall_list_v2', false]], true).table, 'react', 'a false flag does not outvote the variable');
});

test('viaWords: the tests that were true, in words — a flag "true", the variable "is on version 1" — and the flags\' words are what they always were', () => {
    const words = (via) => table.viaWords({ via });
    assert.equal(words(['pmc_overall_list_v2']), 'pmc_overall_list_v2 true');
    assert.equal(words(['pmc_overall_list_v2', 'Hit24PurPayROI']), 'pmc_overall_list_v2 and Hit24PurPayROI true');
    assert.equal(words([SURVEY]), `${SURVEY} is on version 1`);
    assert.equal(words([SURVEY, 'Hit24PurPayROI']), `${SURVEY} is on version 1 and Hit24PurPayROI true`);
});

// ---- the reads: whitelist once, user/info only when no flag decides ---------------------------------------------------------------------------------------------------------------------------------

test('readOverallTable reads get-whitelist and — only when none of the six flags is true — user/info, each once, with the account alone in the query (the creation app\'s start-up requests; asking user/info in this form is a choice of this tool — the plan-table app sends the gfversion too and the answer is the same text — pinned so that a change is a decision); a flag that is true decides without it', async () => {
    const run = async (state) => {
        const factory = P.pageFactory(P.platform(state));
        const t = factory.make(SITES.qianchuan);
        const info = await table.readOverallTable(t, { aavid: AAVID, gfversion: P.GFVERSION }); // (the account a run holds has the gfversion too: neither start-up request carries it)
        return { info, sent: factory.sent.map((s) => `${s.method} ${s.path}`), state };
    };
    const decided = await run(world({ plans: two(), white: { pmc_overall_list_v2: true }, ab: ON }));
    assert.deepEqual([decided.info.table, decided.info.via, decided.info.abVariable], ['react', ['pmc_overall_list_v2'], null]);
    assert.deepEqual(decided.sent, [WHITELIST], 'a flag decides: the variable is not asked');
    const open = await run(world({ plans: two(), white: ALL_FALSE, ab: ON }));
    assert.deepEqual([open.info.table, open.info.via, open.info.abVariable], ['react', [SURVEY], { name: SURVEY, version1: true }]);
    assert.deepEqual(open.sent, [WHITELIST, USER_INFO]);
    assert.deepEqual(open.state.whitelistQueries, [{ aavid: AAVID }]);
    assert.deepEqual(open.state.userInfoQueries, [{ aavid: AAVID }], 'the account alone: the creation app\'s start-up request (a choice, not a fidelity requirement: the plan-table app sends the gfversion too and the abInfo text is the same)');
    const off = await run(world({ plans: two(), white: ALL_FALSE, ab: { [SURVEY]: { version: 0 } } }));
    assert.deepEqual([off.info.table, off.info.via, off.info.abVariable], ['vue', [], { name: SURVEY, version1: false }]);
    const none = await run(world({ plans: two() }));
    assert.deepEqual([none.info.table, none.info.abVariable], ['vue', { name: SURVEY, version1: false }], 'the default whitelist has none of the six, user/info has no abInfo');
    assert.deepEqual(none.sent, [WHITELIST, USER_INFO]);
});

test('the same decision as the creation, over every combination: each of the six flags alone, all of them, none — with the variable on version 1, on another version, absent and in another variable\'s entry — readOverallTable and overallFlagsOf agree, and user/info is read exactly when no flag is true', async () => {
    const flagSets = [[], ...SIX.map((name) => [name]), SIX, ['isHitOverallProductView', 'Hit24PurPayROI']];
    const abStates = [undefined, ON, { [SURVEY]: { version: 0 } }, { [SURVEY]: { version: 2 } }, { other: { version: 1 } }, {}];
    let combos = 0;
    for (const trueFlags of flagSets) {
        for (const ab of abStates) {
            const white = { ...ALL_FALSE, ...Object.fromEntries(trueFlags.map((name) => [name, true])) };
            const state = world({ plans: two(), white, ab });
            const factory = P.pageFactory(P.platform(state));
            const t = factory.make(SITES.qianchuan);
            const decided = await table.readOverallTable(t, { aavid: AAVID, gfversion: P.GFVERSION });
            const info = ab === undefined ? {} : { abInfo: { parameters: JSON.stringify(ab) } };
            const create = overallFlagsOf({ ...P.DEFAULT_WHITELIST, ...white }, info);
            const label = `${trueFlags.join('+') || 'no flag'} / ${JSON.stringify(ab)}`;
            assert.equal(decided.table, create.table, label);
            assert.equal(decided.abVariable === null ? null : decided.abVariable.version1, trueFlags.length > 0 ? null : create.educationSurvey, `${label}: the variable is read exactly when no flag is true, and as the creation reads it`);
            assert.equal(state.userInfoReads ?? 0, trueFlags.length > 0 ? 0 : 1, `${label}: user/info reads`);
            assert.equal(state.whitelistReads, 1, `${label}: whitelist reads`);
            combos += 1;
        }
    }
    assert.equal(combos, flagSets.length * abStates.length);
});

// ---- the four commands ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('an account whose six flags are all false and whose variable is on version 1 works in the React table: every one of the four commands builds the React body, reads user/info ONCE, and the result says the variable decided', async () => {
    for (const [name, go, argv, plans, path, key] of COMMANDS) {
        const r = await go(argv, world({ plans: plans(), white: ALL_FALSE, ab: ON }));
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(bodyOf(r, path), BODIES[key].react, name);
        assert.equal(userInfoReads(r), 1, `${name}: ONE read of user/info for the run`);
        assert.equal(r.seen.filter((s) => s === WHITELIST).length, 1, `${name}: ONE read of the whitelist`);
        assert.ok(r.seen.indexOf(USER_INFO) > r.seen.indexOf(WHITELIST), `${name}: the variable is asked after the whitelist said no flag decides`);
        const block = r.json().overallTable;
        assert.deepEqual([block.table, block.via, block.decidedBy, block.body, block.abVariable], ['react', [SURVEY], SURVEY, 'react', { name: SURVEY, version1: true }], name);
        assert.match(block.why, new RegExp(`^${SURVEY} is on version 1 in this account's user/info \\(abInfo.parameters, the table the page's \\$getVarSync reads\\) and none of the six whitelist flags ${SIX.join(', ')} is true: the page redirects /uni-prom/overall and the detail of a 乘方 plan to its React app on that test alone \\(uni-pmc index~45\\.9779748b\\.js @21022 / @21493, index~21\\.106ecf94\\.js @36650 / @35563; the variable is the first of the seven tests\\), so the 乘方 table the operator works in is the React page`), name);
        assert.match(sceneNote(r)[0], new RegExp(`this account's 乘方 table is the React page \\(${SURVEY} is on version 1\\)`), name);
        assert.doesNotMatch(block.why, /cannot read/, name);
        // the result says what the header and the help say: this path rests on the saved page code, no live account has shown it
        assert.ok(block.why.endsWith(`whose requests this run builds ${UNSEEN}`), `${name}: the reason ends with the clause: ${block.why.slice(-160)}`);
        assert.ok(sceneNote(r)[0].includes(`this account's 乘方 table is the React page (${SURVEY} is on version 1) ${UNSEEN}: `), `${name}: the note carries the clause: ${sceneNote(r)[0].slice(0, 260)}`);
    }
});

test('an account whose six flags are false and whose variable is NOT on version 1 (version 0, another version, absent, no abInfo at all) keeps the Vue bodies — one read of user/info, and the result says so: the variable was read and is off', async () => {
    for (const ab of [undefined, { [SURVEY]: { version: 0 } }, { [SURVEY]: { version: 2 } }, { other: { version: 1 } }, {}]) {
        for (const [name, go, argv, plans, path, key] of COMMANDS) {
            const r = await go(argv, world({ plans: plans(), white: ALL_FALSE, ab }));
            assert.equal(r.code, 0, `${name}: ${r.err}`);
            assert.equal(bodyOf(r, path), BODIES[key].vue, `${name} ${JSON.stringify(ab)}`);
            assert.equal(userInfoReads(r), 1, name);
            const block = r.json().overallTable;
            assert.deepEqual([block.table, block.via, block.decidedBy, block.body, block.abVariable], ['vue', [], null, 'unchanged', { name: SURVEY, version1: false }], name);
            assert.match(block.why, new RegExp(`${SURVEY}, the seventh test, which user/info holds, is not on version 1 on this account \\(read once for this run\\)$`), name);
            assert.doesNotMatch(block.why, /cannot read/, name);
            assert.ok(!block.why.includes('has not been seen on a live account') && !sceneNote(r)[0].includes('has not been seen on a live account'), `${name}: the Vue table is the old behaviour: nothing unseen is said`);
        }
    }
});

test('NOTHING ELSE MOVES: with a flag true no request is added — whitelist once, no user/info — and the React body is the one the flag always gave; a 全域 run reads neither; a preview reads what a run reads', async () => {
    for (const flag of SIX) {
        for (const [name, go, argv, plans, path, key] of COMMANDS) {
            const r = await go(argv, world({ plans: plans(), white: { ...ALL_FALSE, [flag]: true }, ab: ON }));
            assert.equal(r.code, 0, `${flag} ${name}: ${r.err}`);
            assert.equal(bodyOf(r, path), BODIES[key].react, `${flag} ${name}`);
            assert.equal(userInfoReads(r), 0, `${flag} ${name}: a flag decides, user/info is not read`);
            assert.equal(r.seen.filter((s) => s === WHITELIST).length, 1);
            assert.deepEqual(r.json().overallTable.via, [flag]);
            assert.equal(r.json().overallTable.decidedBy, flag);
            assert.equal(r.json().overallTable.abVariable, null, 'the variable was not asked');
            assert.ok(!r.json().overallTable.why.includes('has not been seen on a live account'), `${flag} ${name}: a flag decided: nothing unseen is said`);
            assert.ok(!sceneNote(r)[0].includes('has not been seen on a live account'), `${flag} ${name}: the note says nothing unseen either`);
        }
    }
    for (const [name, go, argv, plans] of COMMANDS) {
        const uni = await go(argv, world({ plans: plans(), scene: 'uni', white: ALL_FALSE, ab: ON }));
        assert.equal(uni.code, 0, `${name}: ${uni.err}`);
        assert.ok(!uni.seen.includes(WHITELIST) && !uni.seen.includes(USER_INFO), `${name}: a 全域 run reads neither`);
        assert.equal(uni.json().overallTable, undefined);
        const preview = await go(argv.filter((a) => a !== '--execute'), world({ plans: plans(), white: ALL_FALSE, ab: ON }));
        assert.equal(preview.json().overallTable.table, 'react', `${name}: a preview decides the same way`);
        assert.equal(userInfoReads(preview), 1);
        assert.deepEqual(P.writesOf(preview), []);
    }
});

test('several flags true: every one is named in `via`, in the page\'s order, and the first of them decided; no user/info read either', async () => {
    const r = await goRoi(['--id', A, '--to', '2.6'], world({ plans: { [A]: roiPlan() }, white: { ...ALL_FALSE, Hit24PurPayROI: true, pmc_overall_list_v2: true }, ab: ON }));
    assert.equal(r.code, 0, r.err);
    const block = r.json().overallTable;
    assert.deepEqual([block.via, block.decidedBy, block.abVariable], [['pmc_overall_list_v2', 'Hit24PurPayROI'], 'pmc_overall_list_v2', null]);
    assert.equal(userInfoReads(r), 0);
    assert.match(sceneNote(r)[0], /this account's 乘方 table is the React page \(pmc_overall_list_v2 and Hit24PurPayROI true\)/);
});

test('with the identity check the guard\'s own read of user/info is separate: six false flags make two reads of user/info (the guard\'s, the table\'s), a flag that is true one (the guard\'s)', async () => {
    const EXPECT = ['--expect-shop-id', P.SHOP, '--expect-aavid', AAVID];
    const withFlag = await goRoi(['--id', A, '--to', '2.6', '--execute', ...EXPECT], world({ plans: { [A]: roiPlan() }, white: { pmc_overall_list_v2: true } }));
    assert.equal(withFlag.code, 0, withFlag.err);
    assert.equal(withFlag.state.userInfoReads, 1);
    const open = await goRoi(['--id', A, '--to', '2.6', '--execute', ...EXPECT], world({ plans: { [A]: roiPlan() }, white: ALL_FALSE, ab: ON }));
    assert.equal(open.code, 0, open.err);
    assert.equal(open.state.userInfoReads, 2);
    assert.equal(bodyOf(open, P.ROI_PATH), BODIES.roi.react);
});

test('a mixed run (乘方 plans and others) is refused when the VARIABLE decides, as when a flag does — a usage error before any write, naming the variable', async () => {
    const state = () => world({ plans: two(), white: ALL_FALSE, ab: ON });
    const base = state();
    const detail = base.readBroken;
    base.readBroken = (id) => { const d = detail(id); d.data.adDetailInfo.autoManageCmd = { adlabScene: id === A ? 1 : 0 }; return d; };
    const r = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], base);
    assert.equal(r.code, 2, r.err);
    assert.deepEqual(P.writesOf(r), []);
    assert.match(r.err, new RegExp(`this run names 乘方 plans \\(${A}\\) and plans that are not \\(${B}\\); this account's 乘方 table is the React page \\(${SURVEY} is on version 1\\)`));
    assert.match(r.err, /separate runs/);
    assert.equal(userInfoReads(r), 1);
});

// ---- the reads go wrong: the table is unknown, nothing is written --------------------------------------------------------------------------------------------------------------------------------------

test('user/info that answers an error, a wall, the login gone, a lost connection, no data or an abInfo of another shape stops the run before any write when the six flags leave the table open — with the exit code of the failure (76 / 77 stop the run, nothing falls back to the Vue bodies) — and is never read when a flag decides', async () => {
    for (const [extra, code, pattern] of [
        [{ userInfoMode: 'error' }, 1, /服务繁忙/], [{ userInfoMode: 'wall' }, 76, /RISK_CONTROL|wall|429/i], [{ userInfoMode: 'login' }, 77, /登录信息已失效/], [{ userInfoMode: 'lost' }, 1, /CDP_CLOSED/],
        [{ userInfoMode: 'nodata' }, 1, /"data" is missing/], [{ ab: 'not json' }, 1, /SCHEMA_MISMATCH.*"abInfo.parameters" is not valid JSON/s], [{ ab: '[]' }, 1, /SCHEMA_MISMATCH.*"abInfo.parameters" is not a JSON object/s]]) {
        for (const execute of [false, true]) {
            const { ab, ...rest } = extra;
            const state = world({ plans: { [A]: roiPlan() }, white: ALL_FALSE, ab, extra: rest });
            const r = await goRoi(['--id', A, '--to', '2.6', ...(execute ? ['--execute'] : [])], state);
            assert.equal(r.code, code, `${JSON.stringify(extra)} ${execute}: ${r.err}`);
            assert.equal(P.writesOf(r).length, 0);
            assert.deepEqual(state.bodies, []);
            assert.match(r.err + r.out, pattern, JSON.stringify(extra));
        }
        const { ab, ...rest } = extra;
        const decided = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ plans: { [A]: roiPlan() }, white: { pmc_overall_list_v2: true }, ab, extra: rest }));
        assert.equal(decided.code, 0, `a flag decides, user/info is not read: ${decided.err}`);
        const uni = await goRoi(['--id', A, '--to', '2.6', '--execute'], world({ plans: { [A]: roiPlan({ overallRoiCostItems: [] }) }, scene: 'uni', white: ALL_FALSE, ab, extra: rest }));
        assert.equal(uni.code, 0, `a 全域 run never reads it: ${uni.err}`);
    }
});

// ---- the words --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('the help of each of the four commands says the table is decided by the seven tests, that user/info is read when none of the six flags is true, and no longer that the variable cannot be read', () => {
    for (const [name, help] of [['plan-switch', planSwitch.help], ['plan-budget', planBudget.help], ['plan-roi', planRoi.help], ['plan-delete', planDelete.help]]) {
        const flat = help.replace(/\s+/g, ' ');
        assert.doesNotMatch(flat, new RegExp(`${SURVEY}[^.]*cannot read`), name);
        assert.match(flat, new RegExp(`the page also tests an A/B variable ${SURVEY} \\(version 1\\), which the whitelist does not hold but user/info does \\(abInfo.parameters\\)`), name);
        assert.match(flat, /when none of those six flags is true the run reads user\/info once more \(the account alone in the query, as the creation reads it\)/, name);
        assert.match(flat, /none of them true and the variable not on version 1 is the Vue table/, name);
        assert.match(flat, /If the whitelist or user\/info cannot be read, or one of these flags is not true or false, the table is unknown and the run stops before any write\./, name);
    }
});

// ---- the words: what the header and the help of the four commands say about the reads and about what was seen ---------------------------------------------------------------------------------------

/** The text of a source file with its comment markers folded away, to be searched for a sentence. */
const source = (file) => fs.readFileSync(new URL(`../src/commands/qianchuan/${file}`, import.meta.url), 'utf8').replace(/\n\s*(?:\/\/|\*)?\s*/g, ' ');

test('user/info is described as the CREATION app\'s start-up request, not as the only form the page sends: the plan-table app sends aavid + gfversion and the platform answers both forms with the same abInfo text (captures of 2026-09-28)', () => {
    for (const [file, where] of [['overall-table.mjs', 'the header of overall-table.mjs'], ['create-reads.mjs', 'the JSDoc of readUserInfo']]) {
        const text = source(file);
        for (const must of ['the creation app\'s start-up request', 'the plan-table app sends aavid + gfversion', 'answers both forms with the same abInfo text', 'captures of 2026-09-28']) {
            assert.ok(text.includes(must), `${where} says: ${must}`);
        }
    }
    assert.ok(!source('create-reads.mjs').includes('the page\'s own START-UP request (the account alone in the query, no gfversion'), 'the old description, as if it were the page\'s only form, is gone');
});

test('the header of overall-table.mjs cites the third place that tests the same seven (the React remote\'s own back-redirect) and says the variable-only path was never seen on a live account and rests on which $getVarSync the Vue host reads', () => {
    const text = source('overall-table.mjs');
    for (const must of [
        'the React remote\'s own back-redirect', 'async-main.7592535af6.js @211254', 'module 42529', 'so the set is exactly seven', 'comes from the saved page code and has never been seen on a live account: the account of 2026-10-09 / 10 has the flag AND the variable', 'in three places',
        'which one the Vue host\'s redirect test reads depends on a load order the saved files do not hold',
        // the React remote tests the same six flags in ANOTHER order (the OR is order-free), and assigns $getVarSync WITHOUT the guard the two uni-pmc places have
        'the same six flags in another order — pmc_overall_list_v2, Hit24PurPayROI, isHitOverallProductView, isHitPreventAccountStop, create_ad_migrate_product, create_ad_migrate_live',
        'two of uni-pmc with the guard `!window.$getVarSync&&(…)`', 'the React remote WITHOUT the guard (its own table, filled from the same text: async-main @26987, `window.$getVarSync=o.tx`)',
    ]) assert.ok(text.includes(must), `the header says: ${must}`);
    assert.ok(!text.includes('then the six flags in this order'), 'the React remote\'s order is not the Vue host\'s');
    assert.ok(!text.includes('is installed with `!window.$getVarSync&&(…)` in three places'), 'not all three installs carry the guard');
});

test('get-whitelist is described as the CREATION app\'s start-up form too: the plan-table app sends aavid + gfversion and gets the same answer (captures of 2026-09-28) - in the comments of WHITELIST_PATH and readWhitelist', () => {
    const text = source('overall-table.mjs');
    const count = (needle) => text.split(needle).length - 1;
    assert.ok(count('the creation app\'s start-up form') >= 2, 'both comments say whose form the account alone is');
    assert.ok(count('the plan-table app sends aavid + gfversion and gets the same answer') >= 2, 'both comments say what the plan-table app sends');
    assert.ok(!text.includes('the page sends the account alone'), 'the old words, as if it were the page\'s only form, are gone');
    assert.ok(!text.includes('the page\'s own start-up form (the account alone in the query'), 'and so are the second ones');
});

test('the help of each of the four commands says that an abInfo.parameters the page would read as an empty table stops the run (stricter than the page, on purpose) and that the variable-only path was never seen on a live account', () => {
    for (const [name, help] of [['plan-switch', planSwitch.help], ['plan-budget', planBudget.help], ['plan-roi', planRoi.help], ['plan-delete', planDelete.help]]) {
        const flat = help.replace(/\s+/g, ' ');
        assert.ok(flat.includes('An abInfo.parameters that the page would read as an empty table — an empty text, text that is not JSON, JSON that is not an object — stops the run before any write (SCHEMA_MISMATCH), and so does a value that is not a text at all (a number, or an object, which the page would use as its table as it is): stricter than the page, on purpose, because the table is then not known.'), name);
        assert.ok(flat.includes('The path where only the variable decides (the six flags false, the variable on version 1) is read from the saved page code and has never been seen on a live account'), name);
    }
});
