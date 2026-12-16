// Shared by the differential test of the 乘方 work on the plan writes (not a test file: no ".test." in the name): the scenarios in which `qianchuan plan-switch`, `plan-budget`,
// `plan-roi`, `plan-delete` and `plan-rename` are run against the fake 千川 platform of test/qianchuan-plan-helpers.mjs for plans that are NOT 乘方 plans — a plan whose detail says nothing
// about the scene and one that says 全域 (adlabScene 0) — and the digests of what each run sent and said.
//
// The digests in test/qianchuan-overall-upgrade-differential.fixture.json were recorded from the commands as they were at main 6f9a35c, BEFORE the 乘方 work (the source tree of that commit, this
// directory's helpers: only `src/` differs). The test that compares them (qianchuan-overall-upgrade-differential.test.mjs) is the proof that for every plan that is not a 乘方 plan the five
// commands are what they were: every request that left (method, URL with its query, headers, body, order), the result they printed and what they said on stderr are byte-identical, in
// every scenario — a preview, a verified run, each way the platform can answer, each block, the identity check, two plans, ten plans.
//
// TWO EXCEPTIONS, on purpose, both for a sentence that turned out to be false and does not stay in every result to keep a digest:
//   (1) the `evidence` block of a plan-rename result. The first reading of the page code found no caller of the rename wrapper (grade C, "nothing in the store calls it"); the plan detail's header turned
//       out to call it in both builds of the page, so the block was corrected on 2026-10-10 (grade B, callSiteInStore true; plan-rename.mjs says where). For plan-rename the stdout is digested with its
//       evidence block replaced by a marker (an object stays an object, null stays null): the rest of the result — every other field, byte for byte as parsed — is still held.
//   (2) the WORDS of `evidence.basis` of a plan-budget result for a plan that is not a 乘方 plan. They said the 全域 table's cell opens the component OverallEditBudget on an account whose whitelist has
//       pmc_overall_edit_budget_upgrade, "whose save request was not read": the 全域 cell has no such variant, and the 乘方 cell's request was found in the saved page code on 2026-10-09 and accepted
//       on a 乘方 plan on 2026-10-10 (docs/VALIDATION.md section 44), so the basis was corrected (plan-budget.mjs says what it says now). For plan-budget the stdout of a result that has an
//       evidence block with a text `basis` is digested with that one string replaced by a marker: the grade, `seenOnTheWire` and every other field are still held, byte for byte as parsed, and a
//       result without such a block (a block, a usage error) is digested as the bytes it is.
// The entries of the fixture that these two normalisations touch (every plan-rename entry whose output parses; the plan-budget entries that print an evidence basis) were recorded again from the same
// main source tree (6f9a35c) with them; every other entry is the one first recorded.
//
// A SECOND SET OF SCENARIOS, ids `overall-react/…` and `overall-vue/…`, holds the same commands against 乘方 plans (adlabScene 1) and was recorded from main da27c70, BEFORE the commands decided the table by
// the page's SEVEN redirect tests (the six whitelist flags AND the A/B variable qianchuan-chengfang-education-survey on version 1, read from user/info): the proof that the change moved nothing else.
//   - `overall-react/…`: an account where one of the six flags is true (each of the six alone; pmc_overall_list_v2, the live account's, with every command, count and way the platform can answer). The
//     table is decided by the flag, user/info is not asked, so every request that left, the exit code, the verdict and what was said on stderr are byte-identical; the stdout is too, except for the
//     two keys the `overallTable` block gained (`decidedBy`, `abVariable`), which are taken out before it is digested.
//   - `overall-vue/…`: an account whose six flags are false or absent and whose user/info says nothing of the variable (the fake platform's default). The table is the Vue one, as before, but the run reads
//     user/info ONCE more: `userInfoReads` is one more than at da27c70 and the digest of the requests leaves that read out; the stdout is digested without the two new keys, the reason's words (they now say the
//     variable was read and is off) and the count of platform requests.
//   - SET_ASIDE holds nine literals and every one is applied to BOTH groups of the second set (overall-react and overall-vue), in the stdout and the stderr, the words of da27c70 and the new ones alike: the two
//     sentences of what has been run for real on a 乘方 plan that changed on 2026-10-10 after the first real 乘方 create (docs/VALIDATION.md section 49) and again after the second (section 51), in three versions each
//     (da27c70's, the one after the first create, the one after the second) — plan-switch's (the command was left out of the runs of section 44; its --to off request for one plan was sent once, by the pause after the first
//     create, and twice after the second) and plan-delete's (one plan on its own was deleted: once, then twice) — and the reason the note of the Vue branch gives for the table being the Vue one ("pmc_overall_list_v2 is
//     false or absent" at da27c70; "none of the seven tests of the page's redirect is true: …" now, because the table is decided by the seven), which only the overall-vue entries print: those 47 entries were recorded
//     again from da27c70 with the first change (the sentences of the first real create and the Vue reason), and only their outDigest and errDigest moved; after the second real create (docs/VALIDATION.md section 51) the
//     words of that create were added to SET_ASIDE and no entry of the fixture was recorded again: none moved. Every other word is held.
// The one new behaviour — the variable on version 1 on an account whose six flags are false makes the table the React page — has no old behaviour to be compared with: qianchuan-overall-table-survey.test.mjs.
//
// RECORDED AGAIN ON 2026-12-16, plan-switch only, 69 entries (both sets): commit 51cbdca (2026-12-15) made a 推直播间 start follow the live table row, which does not ask
// preCheckOperation, and reworded the note on the way back from a pause (PAUSE_RESTORE_NOTE) and the live preview detail. Those entries were recorded from the source tree after that commit;
// 68 moved only in outDigest / errDigest (the words), and `switch/on-live` also in its requests: 4 → 3, the pre-check gone, still one write and VERIFIED. For the overall-vue entries
// userInfoReads was stored one below the run, as this header says of that group. Every other entry is the one recorded before.
// To record again (after a change that legitimately alters what these commands do for a plan that is not a 乘方 plan): check out the source to compare with into a scratch tree, put this
// directory's `test/` over its `test/`, and run
//   node --import ./test/hermetic.mjs test/qianchuan-overall-upgrade-differential.mjs > test/qianchuan-overall-upgrade-differential.fixture.json
// (with an id prefix as the argument — `overall-` — only the scenarios whose ids start with it are run, for the second set)
// What makes a run reproducible: the clock (Date.now: the request signature's qc-date) and Math.random (the signature's qc-key) are fixed for the length of a scenario; everything else on the
// fake platform is made up and deterministic. Every id, name and number here is made up.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planRename from '../src/commands/qianchuan/plan-rename.mjs';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import * as P from './qianchuan-plan-helpers.mjs';

/** The made-up instant every scenario runs at (ms): 2026-10-09 02:00:00 UTC, i.e. 10:00:00 in Beijing. */
export const FIXED_NOW = Date.UTC(2026, 9, 9, 2, 0, 0);

// SHA-256 as base64url (43 characters): a long run of decimal digits, which a leak scan of the repository would flag, is practically impossible in it (it is common in hex)
const sha = (text) => crypto.createHash('sha256').update(text).digest('base64url');

/** Runs `fn` with Date.now and Math.random fixed (a counter-driven draw), and puts them back. */
async function reproducibly(fn) {
    const realNow = Date.now;
    const realRandom = Math.random;
    let n = 0;
    Date.now = () => FIXED_NOW;
    Math.random = () => { n += 1; return ((n * 0.6180339887498949) % 1) || 0.5; };
    try {
        return await fn();
    } finally {
        Date.now = realNow;
        Math.random = realRandom;
    }
}

const { A, B, C } = P;
const GO = {
    'plan-switch': P.makeGo(planSwitch, 'plan-switch'),
    'plan-budget': P.makeGo(planBudget, 'plan-budget'),
    'plan-roi': P.makeGo(planRoi, 'plan-roi'),
    'plan-delete': P.makeGo(planDelete, 'plan-delete'),
    'plan-rename': P.makeGo(planRename, 'plan-rename'),
};

/** Every way the fake platform can answer a write (qianchuan-plan-helpers.mjs `platform`). */
export const MODES = [
    'ok', 'noresults', 'partial', 'unnamed', 'refuse', 'lost', 'empty', 'wall', 'login', 'ignored', 'stranger', 'sideeffect', 'bignum', 'emptyresults', 'numericid',
    'notlist', 'nullrow', 'flagtext', 'flagerror', 'async', 'asynctext',
];

/** Where the scene of a plan's detail is put: nowhere (the platform said nothing), or autoManageCmd.adlabScene 0 (a live 全域 plan's detail) or 1 (a 乘方 plan's). */
const SCENES = {
    none: null,
    uni: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 0 } }),
    overall: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 1 } }),
};
function withScene(scene, state) {
    if (SCENES[scene] === null) return state;
    state.readBroken = (id) => {
        if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
        const d = P.detailOf(id, state.plans[id]);
        return { ...d, data: { ...d.data, adDetailInfo: SCENES[scene](d.data.adDetailInfo) } };
    };
    return state;
}

/** The scenarios: id -> { command, group, run() }. Each run() makes a fresh fake platform and goes through the real dispatch. `group` is null for the plans that are not 乘方 plans, 'react' / 'vue' for the second set. */
export const SCENARIOS = {};
const add = (id, command, argv, state, options = {}, group = null) => {
    SCENARIOS[id] = { command, group, run: () => GO[command](argv, state(), options) };
};
const custom = (over = {}) => P.plan({ smartBidType: 0, ...over });
/** A run that mixes the two kinds: plan A reads 乘方 (adlabScene 1), plan B 全域 (adlabScene 0). */
function mixedState(whitelist) {
    const state = P.fresh('ok', two(), { whitelist });
    state.readBroken = (id) => {
        const d = P.detailOf(id, state.plans[id]);
        d.data.adDetailInfo.autoManageCmd = { adlabScene: id === A ? 1 : 0 };
        return d;
    };
    return state;
}
const two = (make = custom) => ({ [A]: make(), [B]: make({ name: '测试计划B', budget: '5500000' }) });
const EXPECT = ['--expect-shop-id', P.SHOP, '--expect-aavid', P.AAVID];

// ---- plan-switch -----------------------------------------------------------------------------------------------------------------------
add('switch/off-preview', 'plan-switch', ['--id', A, '--to', 'off'], () => P.fresh('ok', two()));
add('switch/off', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => P.fresh('ok', two()));
add('switch/off-two', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => P.fresh('ok', two()));
add('switch/off-two-preview', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off'], () => P.fresh('ok', two()));
add('switch/off-ten', 'plan-switch', ['--id', Array.from({ length: 10 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`).join(','), '--to', 'off', '--execute'],
    () => P.fresh('ok', Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`10000000000000001${String(i).padStart(2, '0')}`, custom({ name: `测试计划${i}` })]))));
add('switch/off-three-partial', 'plan-switch', ['--id', `${A},${B},${C}`, '--to', 'off', '--execute'], () => P.fresh('partial', { ...two(), [C]: custom({ name: '测试计划C' }) }));
add('switch/on-preview', 'plan-switch', ['--id', A, '--to', 'on'], () => P.fresh('ok', { [A]: custom(P.OFF) }));
add('switch/on', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => P.fresh('ok', { [A]: custom(P.OFF) }));
add('switch/on-live', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => P.fresh('ok', { [A]: custom({ ...P.OFF, marGoal: 2 }) }));
add('switch/on-precheck-fail', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => P.fresh('ok', { [A]: custom(P.OFF) }, { precheck: { [A]: { availableType: 2, optUnavailableReason: '商品已下架' } } }));
add('switch/on-precheck-partial', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => P.fresh('ok', { [A]: custom(P.OFF) }, { precheck: { [A]: { availableType: 3 } } }));
for (const mode of ['error', 'wall', 'garbled', 'nodata']) {
    add(`switch/on-precheck-${mode}`, 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => P.fresh('ok', { [A]: custom(P.OFF) }, { precheckMode: mode }));
}
add('switch/on-two', 'plan-switch', ['--id', `${A},${B}`, '--to', 'on', '--execute'], () => P.fresh('ok', { [A]: custom(P.OFF), [B]: custom({ ...P.OFF, name: '测试计划B' }) }));
add('switch/from-ok', 'plan-switch', ['--id', A, '--to', 'off', '--from', 'on', '--execute'], () => P.fresh('ok', two()));
add('switch/from-drift', 'plan-switch', ['--id', A, '--to', 'off', '--from', 'off', '--execute'], () => P.fresh('ok', two()));
add('switch/identity', 'plan-switch', ['--id', A, '--to', 'off', '--execute', ...EXPECT], () => P.fresh('ok', two()));
add('switch/identity-other', 'plan-switch', ['--id', A, '--to', 'off', '--execute', ...EXPECT], () => P.fresh('ok', two(), { shop: P.OTHER_SHOP }));
add('switch/locked', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => P.fresh('ok', { [A]: custom({ editable: false, lockMessage: '计划审核中' }) }));
add('switch/deleted', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => P.fresh('ok', { [A]: custom(P.DELETED) }));
add('switch/frozen', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => P.fresh('ok', { [A]: custom({ adOptType: 3 }) }));
add('switch/noop', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => P.fresh('ok', { [A]: custom(P.OFF) }));
add('switch/gone', 'plan-switch', ['--id', C, '--to', 'off', '--execute'], () => P.fresh('ok', two()));
add('switch/usage', 'plan-switch', ['--id', A, '--to', 'sideways'], () => P.fresh('ok', two()), { expectMade: 0 });
for (const mode of MODES) add(`switch/mode/${mode}`, 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => P.fresh(mode, two()));
add('switch/uni-off-preview', 'plan-switch', ['--id', A, '--to', 'off'], () => withScene('uni', P.fresh('ok', two())));
add('switch/uni-off', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => withScene('uni', P.fresh('ok', two())));
add('switch/uni-off-two', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => withScene('uni', P.fresh('ok', two())));
add('switch/uni-on', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => withScene('uni', P.fresh('ok', { [A]: custom(P.OFF) })));
add('switch/uni-refuse', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => withScene('uni', P.fresh('refuse', two())));

// ---- plan-budget -----------------------------------------------------------------------------------------------------------------------
add('budget/preview', 'plan-budget', ['--id', A, '--to', '321'], () => P.fresh('ok', two()));
add('budget/ok', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => P.fresh('ok', two()));
add('budget/decimals', 'plan-budget', ['--id', A, '--to', '120.5', '--execute'], () => P.fresh('ok', two()));
add('budget/two', 'plan-budget', ['--id', `${A},${B}`, '--to', '400', '--execute'], () => P.fresh('ok', two()));
add('budget/two-preview', 'plan-budget', ['--id', `${A},${B}`, '--to', '400'], () => P.fresh('ok', two()));
add('budget/ten', 'plan-budget', ['--id', Array.from({ length: 10 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`).join(','), '--to', '400', '--execute'],
    () => P.fresh('ok', Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`10000000000000001${String(i).padStart(2, '0')}`, custom({ name: `测试计划${i}` })]))));
add('budget/three-partial', 'plan-budget', ['--id', `${A},${B},${C}`, '--to', '400', '--execute'], () => P.fresh('partial', { ...two(), [C]: custom({ name: '测试计划C' }) }));
add('budget/from-ok', 'plan-budget', ['--id', A, '--to', '321', '--from', '99', '--execute'], () => P.fresh('ok', two()));
add('budget/from-drift', 'plan-budget', ['--id', A, '--to', '321', '--from', '100', '--execute'], () => P.fresh('ok', two()));
add('budget/identity', 'plan-budget', ['--id', A, '--to', '321', '--execute', ...EXPECT], () => P.fresh('ok', two()));
add('budget/identity-other', 'plan-budget', ['--id', A, '--to', '321', '--execute', ...EXPECT], () => P.fresh('ok', two(), { shop: P.OTHER_SHOP }));
add('budget/total-mode', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => P.fresh('ok', { [A]: custom({ budgetMode: 1 }) }));
add('budget/locked', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => P.fresh('ok', { [A]: custom({ budgetEditable: false, budgetLockMessage: '预算锁定' }) }));
add('budget/deleted', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => P.fresh('ok', { [A]: custom(P.DELETED) }));
add('budget/noop', 'plan-budget', ['--id', A, '--to', '99', '--execute'], () => P.fresh('ok', two()));
add('budget/nobid', 'plan-budget', ['--id', A, '--to', '40', '--execute'], () => P.fresh('ok', { [A]: P.plan({ smartBidType: 7 }) }));
add('budget/usage', 'plan-budget', ['--id', A, '--to', '0'], () => P.fresh('ok', two()), { expectMade: 0 });
for (const mode of MODES) add(`budget/mode/${mode}`, 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => P.fresh(mode, two()));
add('budget/uni-preview', 'plan-budget', ['--id', A, '--to', '321'], () => withScene('uni', P.fresh('ok', two())));
add('budget/uni', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => withScene('uni', P.fresh('ok', two())));
add('budget/uni-two', 'plan-budget', ['--id', `${A},${B}`, '--to', '400', '--execute'], () => withScene('uni', P.fresh('ok', two())));

// ---- plan-roi --------------------------------------------------------------------------------------------------------------------------
const roiPlan = (over = {}) => custom({ ecpRoi2Goal: 2.5, deepExternalAction: 576, ...over });
const roiTwo = () => ({ [A]: roiPlan(), [B]: roiPlan({ name: '测试计划B', ecpRoi2Goal: 3.75 }) });
add('roi/preview', 'plan-roi', ['--id', A, '--to', '2.6'], () => P.fresh('ok', roiTwo()));
add('roi/ok', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh('ok', roiTwo()));
add('roi/items', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh('ok', { [A]: roiPlan({ overallRoiCostItems: [30, 5, 12], deepExternalAction: 6 }) }));
add('roi/items-34', 'plan-roi', ['--id', A, '--to', '3.25', '--execute'], () => P.fresh('ok', { [A]: roiPlan({ overallRoiCostItems: [4, 3] }) }));
add('roi/from-ok', 'plan-roi', ['--id', A, '--to', '2.6', '--from', '2.50', '--execute'], () => P.fresh('ok', roiTwo()));
add('roi/from-drift', 'plan-roi', ['--id', A, '--to', '2.6', '--from', '2.500001', '--execute'], () => P.fresh('ok', roiTwo()));
add('roi/identity', 'plan-roi', ['--id', A, '--to', '2.6', '--execute', ...EXPECT], () => P.fresh('ok', roiTwo()));
add('roi/identity-other', 'plan-roi', ['--id', A, '--to', '2.6', '--execute', ...EXPECT], () => P.fresh('ok', roiTwo(), { shop: P.OTHER_SHOP }));
add('roi/nobid', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh('ok', { [A]: P.plan() }));
add('roi/no-goal', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh('ok', { [A]: roiPlan({ ecpRoi2Goal: null }) }));
add('roi/locked', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh('ok', { [A]: roiPlan({ roiEditable: false, roiLockMessage: '目标锁定' }) }));
add('roi/deleted', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh('ok', { [A]: roiPlan(P.DELETED) }));
add('roi/noop', 'plan-roi', ['--id', A, '--to', '2.50', '--execute'], () => P.fresh('ok', roiTwo()));
add('roi/live-no-items', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => {
    const state = P.fresh('ok', { [A]: roiPlan({ marGoal: 2 }) });
    state.readBroken = (id) => { const d = P.detailOf(id, state.plans[id]); delete d.data.adDetailInfo.overallRoiCostItems; return d; };
    return state;
});
add('roi/usage', 'plan-roi', ['--id', A, '--to', '10000'], () => P.fresh('ok', roiTwo()), { expectMade: 0 });
for (const mode of MODES) add(`roi/mode/${mode}`, 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => P.fresh(mode, roiTwo()));
add('roi/uni-preview', 'plan-roi', ['--id', A, '--to', '2.6'], () => withScene('uni', P.fresh('ok', roiTwo())));
add('roi/uni', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => withScene('uni', P.fresh('ok', roiTwo())));
add('roi/uni-items', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => withScene('uni', P.fresh('ok', { [A]: roiPlan({ overallRoiCostItems: [4, 3] }) })));

// ---- plan-delete -----------------------------------------------------------------------------------------------------------------------
add('delete/preview', 'plan-delete', ['--id', A], () => P.fresh('ok', two()));
add('delete/ok', 'plan-delete', ['--id', A, '--execute'], () => P.fresh('ok', two()));
add('delete/two', 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => P.fresh('ok', two()));
add('delete/two-preview', 'plan-delete', ['--id', `${A},${B}`], () => P.fresh('ok', two()));
add('delete/ten', 'plan-delete', ['--id', Array.from({ length: 10 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`).join(','), '--execute'],
    () => P.fresh('ok', Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`10000000000000001${String(i).padStart(2, '0')}`, custom({ name: `测试计划${i}` })]))));
add('delete/three-partial', 'plan-delete', ['--id', `${A},${B},${C}`, '--execute'], () => P.fresh('partial', { ...two(), [C]: custom({ name: '测试计划C' }) }));
add('delete/name-ok', 'plan-delete', ['--id', A, '--from', '测试计划A', '--execute'], () => P.fresh('ok', two()));
add('delete/name-drift', 'plan-delete', ['--id', A, '--from', '另一个名字', '--execute'], () => P.fresh('ok', two()));
add('delete/identity', 'plan-delete', ['--id', A, '--execute', ...EXPECT], () => P.fresh('ok', two()));
add('delete/identity-other', 'plan-delete', ['--id', A, '--execute', ...EXPECT], () => P.fresh('ok', two(), { shop: P.OTHER_SHOP }));
add('delete/live', 'plan-delete', ['--id', A, '--execute'], () => P.fresh('ok', { [A]: custom({ marGoal: 2 }) }));
add('delete/already', 'plan-delete', ['--id', A, '--execute'], () => P.fresh('ok', { [A]: custom(P.DELETED) }));
add('delete/usage', 'plan-delete', ['--id', `${A},${B}`, '--from', 'x'], () => P.fresh('ok', two()), { expectMade: 0 });
for (const mode of MODES) add(`delete/mode/${mode}`, 'plan-delete', ['--id', A, '--execute'], () => P.fresh(mode, two()));
add('delete/uni-preview', 'plan-delete', ['--id', A], () => withScene('uni', P.fresh('ok', two())));
add('delete/uni', 'plan-delete', ['--id', A, '--execute'], () => withScene('uni', P.fresh('ok', two())));
add('delete/uni-two', 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => withScene('uni', P.fresh('ok', two())));

// ---- plan-rename (its request is the same in every table; only its note about a 乘方 plan moves) -------------------------------------------------
add('rename/preview', 'plan-rename', ['--id', A, '--to', '改名后的测试计划'], () => P.fresh('ok', two()));
add('rename/ok', 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--execute'], () => P.fresh('ok', two()));
add('rename/from-drift', 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--from', '别的名字', '--execute'], () => P.fresh('ok', two()));
add('rename/live', 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--execute'], () => P.fresh('ok', { [A]: custom({ marGoal: 2 }) }));
add('rename/deleted', 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--execute'], () => P.fresh('ok', { [A]: custom(P.DELETED) }));
add('rename/identity', 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--execute', ...EXPECT], () => P.fresh('ok', two()));
for (const mode of ['ok', 'refuse', 'lost', 'empty', 'wall', 'login', 'ignored', 'sideeffect']) {
    add(`rename/mode/${mode}`, 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--execute'], () => P.fresh(mode, two()));
}
add('rename/uni', 'plan-rename', ['--id', A, '--to', '改名后的测试计划', '--execute'], () => withScene('uni', P.fresh('ok', two())));

// ---- the second set: 乘方 plans (adlabScene 1) -----------------------------------------------------------------------------------------------------------------------------------------------
// The six flags of the page's redirect, in the page's order, and a whitelist that has exactly the ones given true (the fake's default has none of them).
const SIX = ['pmc_overall_list_v2', 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'];
const whitelistWith = (...flags) => ({ ...P.DEFAULT_WHITELIST, ...Object.fromEntries(flags.map((name) => [name, true])) });
const overallState = (mode, plans, whitelist, extra = {}) => withScene('overall', P.fresh(mode, plans, { whitelist, ...extra }));
const ten = () => Array.from({ length: 10 }, (_, i) => `10000000000000001${String(i).padStart(2, '0')}`);
const tenPlans = () => Object.fromEntries(ten().map((id, i) => [id, custom({ name: `测试计划${i}` })]));
const react = (id, command, argv, state, options) => add(`overall-react/${id}`, command, argv, state, options, 'react');
const vue = (id, command, argv, state, options) => add(`overall-vue/${id}`, command, argv, state, options, 'vue');

// each of the six flags alone: every command, one run (switch and delete with two plans, where the two tables' bodies differ)
for (const flag of SIX) {
    const wl = () => whitelistWith(flag);
    react(`${flag}/switch`, 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => overallState('ok', two(), wl()));
    react(`${flag}/delete`, 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => overallState('ok', two(), wl()));
    react(`${flag}/budget`, 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState('ok', two(), wl()));
    react(`${flag}/roi`, 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', roiTwo(), wl()));
}
// pmc_overall_list_v2, the live account's flag: every command, preview and run, the counts, the guards, the identity check, every way the platform can answer a write
const LIST = () => whitelistWith('pmc_overall_list_v2');
react('list/switch-off-preview', 'plan-switch', ['--id', A, '--to', 'off'], () => overallState('ok', two(), LIST()));
react('list/switch-off', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => overallState('ok', two(), LIST()));
react('list/switch-off-two', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => overallState('ok', two(), LIST()));
react('list/switch-off-two-preview', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off'], () => overallState('ok', two(), LIST()));
react('list/switch-off-ten', 'plan-switch', ['--id', ten().join(','), '--to', 'off', '--execute'], () => overallState('ok', tenPlans(), LIST()));
react('list/switch-on', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => overallState('ok', { [A]: custom(P.OFF) }, LIST()));
react('list/switch-on-precheck-fail', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => overallState('ok', { [A]: custom(P.OFF) }, LIST(), { precheck: { [A]: { availableType: 2, optUnavailableReason: '商品已下架' } } }));
react('list/switch-from-ok', 'plan-switch', ['--id', A, '--to', 'off', '--from', 'on', '--execute'], () => overallState('ok', two(), LIST()));
react('list/switch-from-drift', 'plan-switch', ['--id', A, '--to', 'off', '--from', 'off', '--execute'], () => overallState('ok', two(), LIST()));
react('list/switch-identity', 'plan-switch', ['--id', A, '--to', 'off', '--execute', ...EXPECT], () => overallState('ok', two(), LIST()));
react('list/switch-identity-other', 'plan-switch', ['--id', A, '--to', 'off', '--execute', ...EXPECT], () => overallState('ok', two(), LIST(), { shop: P.OTHER_SHOP }));
react('list/switch-locked', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => overallState('ok', { [A]: custom({ editable: false, lockMessage: '计划审核中' }) }, LIST()));
react('list/switch-noop', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => overallState('ok', { [A]: custom(P.OFF) }, LIST()));
react('list/switch-mixed', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => mixedState(LIST()), { expectMade: 1 });
react('list/budget-preview', 'plan-budget', ['--id', A, '--to', '321'], () => overallState('ok', two(), LIST()));
react('list/budget-ok', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState('ok', two(), LIST()));
react('list/budget-two', 'plan-budget', ['--id', `${A},${B}`, '--to', '400', '--execute'], () => overallState('ok', two(), LIST()));
react('list/budget-ten', 'plan-budget', ['--id', ten().join(','), '--to', '400', '--execute'], () => overallState('ok', tenPlans(), LIST()));
react('list/budget-from-ok', 'plan-budget', ['--id', A, '--to', '321', '--from', '99', '--execute'], () => overallState('ok', two(), LIST()));
react('list/budget-identity', 'plan-budget', ['--id', A, '--to', '321', '--execute', ...EXPECT], () => overallState('ok', two(), LIST()));
react('list/budget-locked', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState('ok', { [A]: custom({ budgetEditable: false, budgetLockMessage: '预算锁定' }) }, LIST()));
react('list/budget-noop', 'plan-budget', ['--id', A, '--to', '99', '--execute'], () => overallState('ok', two(), LIST()));
react('list/budget-mixed', 'plan-budget', ['--id', `${A},${B}`, '--to', '400', '--execute'], () => mixedState(LIST()), { expectMade: 1 });
react('list/roi-preview', 'plan-roi', ['--id', A, '--to', '2.6'], () => overallState('ok', roiTwo(), LIST()));
react('list/roi-ok', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', roiTwo(), LIST()));
react('list/roi-items', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', { [A]: roiPlan({ overallRoiCostItems: [30, 5, 12], deepExternalAction: 6 }) }, LIST()));
react('list/roi-items-34', 'plan-roi', ['--id', A, '--to', '3.25', '--execute'], () => overallState('ok', { [A]: roiPlan({ overallRoiCostItems: [4, 3] }) }, LIST()));
react('list/roi-identity', 'plan-roi', ['--id', A, '--to', '2.6', '--execute', ...EXPECT], () => overallState('ok', roiTwo(), LIST()));
react('list/roi-no-goal', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', { [A]: roiPlan({ ecpRoi2Goal: null }) }, LIST()));
react('list/roi-locked', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', { [A]: roiPlan({ roiEditable: false, roiLockMessage: '目标锁定' }) }, LIST()));
react('list/roi-noop', 'plan-roi', ['--id', A, '--to', '2.50', '--execute'], () => overallState('ok', roiTwo(), LIST()));
react('list/roi-no-items', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => {
    const state = overallState('ok', { [A]: roiPlan() }, LIST());
    const base = state.readBroken;
    state.readBroken = (id) => { const d = base(id); delete d.data.adDetailInfo.overallRoiCostItems; return d; };
    return state;
});
react('list/delete-preview', 'plan-delete', ['--id', A], () => overallState('ok', two(), LIST()));
react('list/delete-ok', 'plan-delete', ['--id', A, '--execute'], () => overallState('ok', two(), LIST()));
react('list/delete-two', 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => overallState('ok', two(), LIST()));
react('list/delete-ten', 'plan-delete', ['--id', ten().join(','), '--execute'], () => overallState('ok', tenPlans(), LIST()));
react('list/delete-name-ok', 'plan-delete', ['--id', A, '--from', '测试计划A', '--execute'], () => overallState('ok', two(), LIST()));
react('list/delete-name-drift', 'plan-delete', ['--id', A, '--from', '另一个名字', '--execute'], () => overallState('ok', two(), LIST()));
react('list/delete-identity', 'plan-delete', ['--id', A, '--execute', ...EXPECT], () => overallState('ok', two(), LIST()));
react('list/delete-mixed', 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => mixedState(LIST()), { expectMade: 1 });
for (const mode of MODES) {
    react(`list/switch-mode/${mode}`, 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => overallState(mode, two(), LIST()));
    react(`list/budget-mode/${mode}`, 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState(mode, two(), LIST()));
    react(`list/roi-mode/${mode}`, 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState(mode, roiTwo(), LIST()));
    react(`list/delete-mode/${mode}`, 'plan-delete', ['--id', A, '--execute'], () => overallState(mode, two(), LIST()));
}
// the Vue table: six flags false or absent (the fake's default whitelist has none) and a user/info that says nothing of the variable
const NONE = () => P.DEFAULT_WHITELIST;
vue('switch-off-preview', 'plan-switch', ['--id', A, '--to', 'off'], () => overallState('ok', two(), NONE()));
vue('switch-off', 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => overallState('ok', two(), NONE()));
vue('switch-off-two', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => overallState('ok', two(), NONE()));
vue('switch-off-ten', 'plan-switch', ['--id', ten().join(','), '--to', 'off', '--execute'], () => overallState('ok', tenPlans(), NONE()));
vue('switch-on', 'plan-switch', ['--id', A, '--to', 'on', '--execute'], () => overallState('ok', { [A]: custom(P.OFF) }, NONE()));
vue('switch-mixed', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => mixedState(NONE()));
vue('switch-all-false', 'plan-switch', ['--id', `${A},${B}`, '--to', 'off', '--execute'], () => overallState('ok', two(), { ...NONE(), ...Object.fromEntries(SIX.map((name) => [name, false])) }));
vue('budget-preview', 'plan-budget', ['--id', A, '--to', '321'], () => overallState('ok', two(), NONE()));
vue('budget-ok', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState('ok', two(), NONE()));
vue('budget-two', 'plan-budget', ['--id', `${A},${B}`, '--to', '400', '--execute'], () => overallState('ok', two(), NONE()));
vue('budget-mixed', 'plan-budget', ['--id', `${A},${B}`, '--to', '400', '--execute'], () => mixedState(NONE()));
vue('budget-editor-flag', 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState('ok', two(), { ...NONE(), pmc_overall_edit_budget_upgrade: true }));
vue('roi-preview', 'plan-roi', ['--id', A, '--to', '2.6'], () => overallState('ok', roiTwo(), NONE()));
vue('roi-ok', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', roiTwo(), NONE()));
vue('roi-items', 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState('ok', { [A]: roiPlan({ overallRoiCostItems: [30, 5, 12], deepExternalAction: 6 }) }, NONE()));
vue('delete-preview', 'plan-delete', ['--id', A], () => overallState('ok', two(), NONE()));
vue('delete-ok', 'plan-delete', ['--id', A, '--execute'], () => overallState('ok', two(), NONE()));
vue('delete-two', 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => overallState('ok', two(), NONE()));
vue('delete-mixed', 'plan-delete', ['--id', `${A},${B}`, '--execute'], () => mixedState(NONE()));
for (const mode of ['refuse', 'lost', 'empty', 'wall', 'login', 'ignored', 'sideeffect']) {
    vue(`switch-mode/${mode}`, 'plan-switch', ['--id', A, '--to', 'off', '--execute'], () => overallState(mode, two(), NONE()));
    vue(`budget-mode/${mode}`, 'plan-budget', ['--id', A, '--to', '321', '--execute'], () => overallState(mode, two(), NONE()));
    vue(`roi-mode/${mode}`, 'plan-roi', ['--id', A, '--to', '2.6', '--execute'], () => overallState(mode, roiTwo(), NONE()));
    vue(`delete-mode/${mode}`, 'plan-delete', ['--id', A, '--execute'], () => overallState(mode, two(), NONE()));
}

/** The digest of exact bytes: the method, the URL with its query, the headers and the body of each request, in order. */
export const bytesOf = (list) => sha(JSON.stringify(list.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }))));

/**
 * The stdout of a run as it is digested: the bytes as they are — except for plan-rename (see the header), whose evidence block is replaced by a marker before the result is digested, and
 * plan-budget, whose evidence `basis` text is (both as parsed JSON, so the rest is held field by field). The second set of scenarios (`group` 'react' / 'vue', the header says what it holds) is
 * digested as parsed JSON without what the seven-test change added: the two keys of the `overallTable` block (`decidedBy`, `abVariable`) and, for the Vue group, whose run reads user/info once more, the
 * reason's words (`overallTable.why`) and the count of platform requests (`transport.platformRequests`).
 */
export function outDigestOf(command, out, group = null) {
    if (group !== null) {
        let parsed;
        try { parsed = JSON.parse(out); } catch { return sha(out); /* a usage error prints no result */ }
        const block = parsed?.overallTable;
        if (block !== null && typeof block === 'object') {
            delete block.decidedBy;
            delete block.abVariable;
            if (group === 'vue') block.why = '<why>';
        }
        if (group === 'vue' && parsed?.transport !== null && typeof parsed?.transport === 'object') delete parsed.transport.platformRequests;
        return sha(JSON.stringify(parsed));
    }
    if (command !== 'plan-rename' && command !== 'plan-budget') return sha(out);
    let parsed;
    try { parsed = JSON.parse(out); } catch { return sha(out); /* a usage error prints no result */ }
    if (command === 'plan-rename') {
        if (parsed !== null && typeof parsed === 'object' && parsed.evidence !== null && typeof parsed.evidence === 'object') parsed.evidence = '<evidence block>';
        return sha(JSON.stringify(parsed));
    }
    const evidence = parsed?.evidence;
    if (evidence !== null && typeof evidence === 'object' && typeof evidence.basis === 'string') {
        parsed.evidence = { ...evidence, basis: '<evidence basis>' };
        return sha(JSON.stringify(parsed));
    }
    return sha(out);
}

const USER_INFO_PATH = '/ad/api/v1/account/user/info';

/**
 * The sentences of overall-table.mjs OVERALL_RUN that changed on 2026-10-10 after the first real 乘方 create and again after the second (the header says why), as they were at da27c70, as they were after the first create
 * (main 80feaf4) and as they are: the second set digests the stdout and the stderr of a run with them replaced by a marker. No literal contains another (they are applied one after the other, so the order would matter
 * if one did: the test of the set-aside holds that).
 */
export const SET_ASIDE = Object.freeze([
    'nothing in those runs — this command was left out on purpose, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product; its --to off request for ONE plan was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off), and a start (--to on) has never been sent for one',
    'nothing in those runs — this command was left out on purpose, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product; its --to off request for ONE plan was sent once for a 乘方 plan later that day, by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47: VERIFIED_SUCCESS, the plan read back off), and a start (--to on) has never been sent for one',
    'nothing — this command was left out on purpose, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product',
    'two plans deleted in one request with this batch body (both VERIFIED_SUCCESS), and later that day one plan on its own, twice (docs/VALIDATION.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times); three to ten in one request have not been run',
    'two plans deleted in one request with this batch body (both VERIFIED_SUCCESS), and later that day one plan on its own (docs/VALIDATION.md section 49: the plan a 乘方 create had made, VERIFIED_SUCCESS); three to ten in one request have not been run',
    'two plans deleted in one request with this batch body (both VERIFIED_SUCCESS); a delete of one 乘方 plan, and of three to ten in one request, have not been run',
    // (the reason the Vue branch's note gives for being the Vue table: it said "pmc_overall_list_v2 is false or absent", and says none of the seven tests of the page's redirect is true — the independent review of the seven-test change)
    'pmc_overall_list_v2 is false or absent',
    'none of the seven tests of the page\'s redirect is true: qianchuan-chengfang-education-survey is not on version 1 and none of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live is true',
    // (ninth: plan-switch's sentence after the first real start of a 乘方 plan, 2026-10-11, docs/VALIDATION.md section 57)
    'nothing in those runs — this command was left out on purpose then, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product; it ran for real on ONE 乘方 plan on 2026-10-11 (docs/VALIDATION.md section 57: a tool-made test plan whose start lay two weeks ahead and whose product no other plan held): --to on, VERIFIED_SUCCESS — the platform\'s pre-check passed, the plan read on and 不在投放时段, no other plan changed — and --to off, VERIFIED_SUCCESS; before that only its --to off request had gone out for a 乘方 plan, as the pause after a 乘方 create; a start or a pause of two to ten 乘方 plans in one request has not been run',
]);
export const setAside = (text) => SET_ASIDE.reduce((t, words) => t.split(words).join('<what has been run>'), text);

/**
 * The digest record of one scenario run: the readable parts and the digests of the exact bytes — of every request that left, and of what the run printed on stdout and on stderr. For the second set
 * (`group`) the record also holds `userInfoReads`, the number of reads of user/info that left; and for the Vue group, whose run reads user/info once more than it did before the seven-test change, the
 * requests are digested (and counted) without the reads of user/info.
 */
export function digestOf(r, command, group = null) {
    let overall = null;
    try { overall = JSON.parse(r.out).overall ?? null; } catch { /* a usage error prints no result */ }
    const userInfoReads = r.factory.sent.filter((s) => s.path === USER_INFO_PATH).length;
    const sent = group === 'vue' ? r.factory.sent.filter((s) => s.path !== USER_INFO_PATH) : r.factory.sent;
    const writes = sent.filter((s) => P.WRITE_PATHS.includes(s.path));
    return {
        code: r.code, overall, requests: sent.length, writes: writes.length,
        requestsDigest: bytesOf(sent), outDigest: outDigestOf(command, group === null ? r.out : setAside(r.out), group), errDigest: sha(group === null ? r.err : setAside(r.err)),
        ...(group === null ? {} : { userInfoReads }),
    };
}

/** Runs every scenario (or the ones named; or the ones whose id starts with `prefix`) and returns { id: record }; with `withRuns`, { id: { record, run } } so a test can look at the run itself. */
export async function recordAll(only = null, { withRuns = false, prefix = null } = {}) {
    const out = {};
    for (const [id, scenario] of Object.entries(SCENARIOS)) {
        if (only !== null && !only.includes(id)) continue;
        if (prefix !== null && !id.startsWith(prefix)) continue;
        const r = await reproducibly(() => scenario.run());
        const record = digestOf(r, scenario.command, scenario.group);
        out[id] = withRuns ? { record, run: r } : record;
    }
    return out;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = await recordAll(null, { prefix: process.argv[2] ?? null });
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}
