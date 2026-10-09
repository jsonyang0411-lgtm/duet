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
// To record again (after a change that legitimately alters what these commands do for a plan that is not a 乘方 plan): check out the source to compare with into a scratch tree, put this
// directory's `test/` over its `test/`, and run
//   node --import ./test/hermetic.mjs test/qianchuan-overall-upgrade-differential.mjs > test/qianchuan-overall-upgrade-differential.fixture.json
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

/** Where the scene of a plan's detail is put: nowhere (the platform said nothing), or autoManageCmd.adlabScene 0 (a live 全域 plan's detail). */
const SCENES = {
    none: null,
    uni: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 0 } }),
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

/** The scenarios: id -> { command, run() }. Each run() makes a fresh fake platform and goes through the real dispatch. */
export const SCENARIOS = {};
const add = (id, command, argv, state, options = {}) => {
    SCENARIOS[id] = { command, run: () => GO[command](argv, state(), options) };
};
const custom = (over = {}) => P.plan({ smartBidType: 0, ...over });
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

/** The digest of exact bytes: the method, the URL with its query, the headers and the body of each request, in order. */
export const bytesOf = (list) => sha(JSON.stringify(list.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }))));

/**
 * The stdout of a run as it is digested: the bytes as they are — except for plan-rename (see the header), whose evidence block is replaced by a marker before the result is digested, and
 * plan-budget, whose evidence `basis` text is (both as parsed JSON, so the rest is held field by field).
 */
export function outDigestOf(command, out) {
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

/** The digest record of one scenario run: the readable parts and the digests of the exact bytes — of every request that left, and of what the run printed on stdout and on stderr. */
export function digestOf(r, command) {
    let overall = null;
    try { overall = JSON.parse(r.out).overall ?? null; } catch { /* a usage error prints no result */ }
    const writes = r.factory.sent.filter((s) => P.WRITE_PATHS.includes(s.path));
    return {
        code: r.code, overall, requests: r.factory.sent.length, writes: writes.length,
        requestsDigest: bytesOf(r.factory.sent), outDigest: outDigestOf(command, r.out), errDigest: sha(r.err),
    };
}

/** Runs every scenario (or the ones named) and returns { id: record }; with `withRuns`, { id: { record, run } } so a test can look at the run itself. */
export async function recordAll(only = null, { withRuns = false } = {}) {
    const out = {};
    for (const [id, scenario] of Object.entries(SCENARIOS)) {
        if (only !== null && !only.includes(id)) continue;
        const r = await reproducibly(() => scenario.run());
        out[id] = withRuns ? { record: digestOf(r, scenario.command), run: r } : digestOf(r, scenario.command);
    }
    return out;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = await recordAll();
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}
