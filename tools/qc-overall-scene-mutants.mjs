#!/usr/bin/env node
// tools/qc-overall-scene-mutants.mjs — hand-written mutants of the scene work (`qianchuan uni-campaigns --scene`, the scene columns of the plan row / plan state / plan detail, the plan writes by scene —
// the refusals of plan-edit-schedule / -aigc / -hours, the notes of the lifecycle writes, the 一键起量 commands — and the differential tool), and the runner that applies them one at a time to scratch copies.
//
//   node tools/qc-overall-scene-mutants.mjs                       run every mutant (3 at a time)
//   node tools/qc-overall-scene-mutants.mjs --only C01,O05        some of them
//   node tools/qc-overall-scene-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/qc-overall-scene-mutants.mjs --list                the table, nothing is run
//   node tools/qc-overall-scene-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// A mutant is a change of ONE exact piece of one source file (`find` must occur exactly once in the file, else the mutant is BAD and nothing is run). It is applied to a scratch copy of this working tree —
// in a directory under the temporary folder, never in the working tree — and the test files that cover that file are run against it with the hermetic loader; a failing run (or a timeout) means the mutant
// was KILLED. A mutant that SURVIVES must carry `explained` (why the change cannot be seen by a test: an equivalent change, or a second layer that holds) — a survivor without one is reported as
// UNEXPLAINED and the run ends with exit 1, and so does an explained mutant that gets killed (the explanation is stale). Every run of a test uses an environment that cannot reach the debugging port of
// Chrome or a session. Run it under `nice -n 15`. The runner is the one of tools/w0-tools-mutants.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Q = 'src/commands/qianchuan/';
const SCENE = 'test/qianchuan-plan-scene.test.mjs';
const OVERALL = 'test/qianchuan-uni-campaigns-overall.test.mjs';
const OVERALL_PAGE = 'test/qianchuan-uni-campaigns-overall-page.test.mjs';
const STATS = 'test/qianchuan-uni-campaigns-stats.test.mjs';
const LIVE = 'test/qianchuan-live-lifecycle.test.mjs';
const SHARED = [SCENE, OVERALL, STATS, 'test/qianchuan-plan-state.test.mjs'];

/** [file, tests, id, what the change does, find, replace, explained?] */
const M = (file, tests) => (id, what, find, replace, explained) => ({ id, file: `${Q}${file}`, tests, what, find, replace, explained });
const C = M('common.mjs', SHARED);
const S = M('plan-state.mjs', [SCENE, 'test/qianchuan-plan-state.test.mjs']);
const O = M('overall-campaigns.mjs', [OVERALL, OVERALL_PAGE, STATS]);
const U = M('uni-campaigns.mjs', [OVERALL, OVERALL_PAGE, STATS, SCENE]);
const E = M('plan-edit-schedule.mjs', [SCENE, 'test/qianchuan-plan-edit-schedule.test.mjs']);
const A = M('plan-edit-aigc.mjs', [SCENE, 'test/qianchuan-plan-edit-aigc.test.mjs']);
const L = (file, tests = []) => M(file, [SCENE, ...tests]);
const H = M('plan-edit-hours.mjs', [SCENE, 'test/qianchuan-plan-edit-hours.test.mjs']);
const BOOST = 'test/qianchuan-boost-scene.test.mjs';
const BS = M('boost-start.mjs', [BOOST, 'test/qianchuan-boost-start.test.mjs']);
const BT = M('boost-stop.mjs', [BOOST, 'test/qianchuan-boost-stop.test.mjs']);
const BC = M('boost-common.mjs', [BOOST, 'test/qianchuan-boost-common.test.mjs']);
// (the differential tool lives in tools/: the path is relative to the qianchuan commands directory like every other)
const DF = M('../../../tools/qc-overall-scene-differential.mjs', ['test/qc-overall-scene-differential.test.mjs']);

export const MUTANTS = [
    // ---- common.mjs: the page's kind test (sceneOf) and the plan row
    C('C01', 'the wrapper place comes after the plain one (the page\'s order is broken)',
        `['adlabScene'], ['adDetailInfo', 'autoManageCmd', 'adlabScene'], ['autoManageCmd', 'adlabScene'], ['adDetailInfo', 'adlabScene'],`,
        `['adlabScene'], ['autoManageCmd', 'adlabScene'], ['adDetailInfo', 'autoManageCmd', 'adlabScene'], ['adDetailInfo', 'adlabScene'],`),
    C('C02', 'the fourth place (adDetailInfo.adlabScene) is not read',
        `['autoManageCmd', 'adlabScene'], ['adDetailInfo', 'adlabScene'],\n]);`, `['autoManageCmd', 'adlabScene'],\n]);`),
    C('C03', 'the top-level adlabScene is not read',
        `    ['adlabScene'], ['adDetailInfo', 'autoManageCmd', 'adlabScene'],`, `    ['adDetailInfo', 'autoManageCmd', 'adlabScene'],`),
    C('C04', 'a 0 decides like any other value (the first PRESENT value, not the first non-zero)',
        `places.find(({ value }) => Boolean(value))`, `places.find(({ value }) => value !== undefined && value !== null)`),
    C('C05', 'a deciding value that is not a whole number is passed on as it is',
        `adlabScene = Number.isSafeInteger(decisive.value) ? decisive.value : null;`, `adlabScene = decisive.value;`),
    C('C06', 'no value at all reads 0',
        `else adlabScene = places.some(({ value }) => value === 0) ? 0 : null;`, `else adlabScene = 0;`),
    C('C07', 'inherited properties are read',
        `!Object.hasOwn(v, key)) return undefined;`, `!(key in v)) return undefined;`),
    C('C08', 'strict mode lets a fraction through (typeof number)', `!Number.isSafeInteger(value)) return`, `typeof value !== 'number') return`),
    C('C09', 'the finding counts a null as a problem', `if (value !== undefined && value !== null && !Number.isSafeInteger(value)) return`, `if (value !== undefined && !Number.isSafeInteger(value)) return`),
    C('C10', 'the finding quotes the value', `is \${statsKind(value)}, not a whole number\`;`, `is \${JSON.stringify(value)}, not a whole number\`;`),
    C('C11', 'a number that is neither 0 nor 1 is turned into the scene uni',
        `return { adlabScene, scene: enumName(ADLAB_SCENES, adlabScene) };`, `return { adlabScene, scene: enumName(ADLAB_SCENES, adlabScene) ?? (adlabScene === null ? null : 'uni') };`),
    C('C12', 'the name of scene 1 is spelled differently',
        `export const ADLAB_SCENES = Object.freeze({ 0: 'uni', 1: 'overall' });`, `export const ADLAB_SCENES = Object.freeze({ 0: 'uni', 1: 'Overall' });`),
    C('C13', 'planRow has no scene column',
        `        adlabScene, // the platform's number (null when it gave none) and the scene it names: see sceneOf\n        scene,\n`, `        adlabScene,\n`),
    C('C14', 'planRow reads the scene strictly (a display column can stop a read)',
        `const { adlabScene, scene } = sceneOf(ad);\n    return {\n        id: ad.id,`, `const { adlabScene, scene } = sceneOf(ad, { what: 'plan row' });\n    return {\n        id: ad.id,`),
    C('C15', 'the constant for the 乘方 scene is 2',
        `export const ADLAB_SCENE_OVERALL = 1;`, `export const ADLAB_SCENE_OVERALL = 2;`),
    C('C16', 'the platform\'s number is not in the row (only the name of the scene)',
        `        adlabScene, // the platform's number (null when it gave none) and the scene it names: see sceneOf\n`, ``),
    C('C17', 'the scene columns come first in the row, not after smartBidType',
        `        id: ad.id,\n        name: ad.name ?? null, // a plan without a name is a null, not a missing key: the row keeps its shape\n        marGoal: ad.marGoal ?? null,\n        smartBidType: ad.smartBidType ?? null,\n        adlabScene, // the platform's number (null when it gave none) and the scene it names: see sceneOf\n        scene,\n`,
        `        adlabScene,\n        scene,\n        id: ad.id,\n        name: ad.name ?? null,\n        marGoal: ad.marGoal ?? null,\n        smartBidType: ad.smartBidType ?? null,\n`),
    C('C18', 'sceneProblem finds nothing', `export function sceneProblem(row) {\n    for (const path of SCENE_PLACES) {`, `export function sceneProblem(row) {\n    for (const path of []) {`),
    C('C19', 'strict sceneOf ignores the finding', `        const problem = sceneProblem(row);\n        if (problem !== null) throw mismatch(what, problem);`, `        const problem = sceneProblem(row);\n        if (problem === 'never') throw mismatch(what, problem);`),

    // ---- plan-state.mjs: the state, the helpers
    S('S01', 'the plan state reads the scene strictly (a garbage place stops the read)', `const { adlabScene, scene } = sceneOf(info);`, `const { adlabScene, scene } = sceneOf(info, { what });`),
    S('S02', 'the plan state carries no scene name', `        adlabScene,\n        scene,\n        sceneProblem: sceneProblem(info),`, `        adlabScene,\n        sceneProblem: sceneProblem(info),`),
    S('S03', 'isOverallPlan reads the number, not the derived scene', `state.scene === 'overall';`, `state.adlabScene === 1;`),
    S('S04', 'sceneNotes names every plan of the run, not only the 乘方 ones', `const ids = states.filter(isOverallPlan).map((s) => s.id);`, `const ids = states.map((s) => s.id);`),
    S('S05', 'addSceneNotes always sets the notes (an empty list for a run without a 乘方 plan)', `if (lines.length) outcome.notes = [...(outcome.notes ?? []), ...lines];`, `outcome.notes = [...(outcome.notes ?? []), ...lines];`),
    S('S06', 'the note does not say where to read the plan', `(read \${one ? 'it' : 'them'} with --scene overall); \${entry}`, `(read \${one ? 'it' : 'them'} with --scene uni); \${entry}`),
    S('S07', 'addSceneNotes forgets the notes the run already has', `outcome.notes = [...(outcome.notes ?? []), ...lines];`, `outcome.notes = [...lines];`),
    S('S08', 'isOverallPlan accepts the text "overall" itself', `export const isOverallPlan = (state) => state !== null && typeof state === 'object' && state.scene === 'overall';`, `export const isOverallPlan = (state) => state === 'overall' || (state !== null && typeof state === 'object' && state.scene === 'overall');`),
    S('S09', 'a note names eleven ids before it counts the rest', `ids.length > NOTE_IDS ?`, `ids.length > NOTE_IDS + 1 ?`),
    S('S10', 'a note names five ids before it counts the rest', `const NOTE_IDS = 10;`, `const NOTE_IDS = 5;`),
    S('S11', 'the count of the ids left out is the whole count', `and \${ids.length - NOTE_IDS} more`, `and \${ids.length} more`),
    S('S12', 'the note of one plan is worded as for several', `const one = ids.length === 1;`, `const one = false;`),
    S('S13', 'the plan state keeps no finding about the scene', `sceneProblem: sceneProblem(info),`, `sceneProblem: null,`),

    // ---- overall-campaigns.mjs: the two requests, the reader
    O('O01', 'the list body asks for scene 0', `MarGoal: 1, AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,\n                DataTimeRange`, `MarGoal: 1, AdlabScene: 0, SmartBidType: OVERALL_BID,\n                DataTimeRange`),
    O('O02', 'the list body asks for 放量 (SmartBidType 7)', `AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,\n                DataTimeRange`, `AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: 7,\n                DataTimeRange`),
    O('O03', 'the list body asks for the optional modules', `NeedRequestOptional: false, SophonxDataSetKey: OVERALL_DATASET,`, `NeedRequestOptional: true, SophonxDataSetKey: OVERALL_DATASET,`),
    O('O04', 'the list body is not the new chain', `_origin_ajax_: 1, UseNewChain: true,\n        Params: {`, `_origin_ajax_: 1, UseNewChain: false,\n        Params: {`),
    O('O05', 'the list body asks for the total', `Params: {\n            DiscardTotalNum: true,`, `Params: {\n            DiscardTotalNum: false,`),
    O('O06', 'the list body asks for no metric', `Metrics: [...OVERALL_METRICS], ListAdsModules`, `Metrics: [], ListAdsModules`),
    O('O07', 'the list body asks for one more module', `export const OVERALL_MODULES = Object.freeze([10, 4, 20]);`, `export const OVERALL_MODULES = Object.freeze([10, 4, 20, 25]);`),
    O('O08', 'the list is sorted oldest first', `            OrderBy: { Field: 'create_time', Type: 2 }, PageParams: { Page: page, PageSize: pageSize },\n            Metrics: [...OVERALL_METRICS]`, `            OrderBy: { Field: 'create_time', Type: 1 }, PageParams: { Page: page, PageSize: pageSize },\n            Metrics: [...OVERALL_METRICS]`),
    O('O09', 'the summary body has no AdlabMode', `MarGoal: 1, AdlabMode: 1, AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,\n            UniPromShopFilter`, `MarGoal: 1, AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,\n            UniPromShopFilter`),
    O('O10', 'the summary window starts at the end date', `StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\`,\n        },\n        Metrics: [], aavid,`, `StartTime: \`\${end} 00:00:00\`, EndTime: \`\${end} 23:59:59\`,\n        },\n        Metrics: [], aavid,`),
    O('O11', 'the list window ends on the start date', `                DataTimeRange: { StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\` },\n                UniPromShopFilter: { UniPromShopView: uniPromShopView },\n`, `                DataTimeRange: { StartTime: \`\${start} 00:00:00\`, EndTime: \`\${start} 23:59:59\` },\n                UniPromShopFilter: { UniPromShopView: uniPromShopView },\n`),
    O('O12', 'the list always asks for the first view', `UniPromShopFilter: { UniPromShopView: uniPromShopView },\n            },\n            OrderBy`, `UniPromShopFilter: { UniPromShopView: 1 },\n            },\n            OrderBy`),
    O('O13', 'the summary is read from another field', `'totalNum', what);\n}`, `'total', what);\n}`),
    O('O15', 'a row of another scene is accepted', `if (adlabScene !== ADLAB_SCENE_OVERALL) {\n            throw mismatch`, `if (false) {\n            throw mismatch`),
    O('O16', 'the scene of a row is read leniently', `const { adlabScene } = sceneOf(ad, { what });`, `const { adlabScene } = sceneOf(ad);`),
    O('O17', 'an empty page may not leave out adGoodsMap', `adGoodsMap: data.adGoodsMap ?? {}, pagination`, `adGoodsMap: data.adGoodsMap, pagination`),
    O('O19', 'the pagination must carry a total', `{ totalRequired: false, stats: { metrics, raw } }`, `{ totalRequired: true, stats: { metrics, raw } }`),
    O('O20', 'a list that ran out before the total says nothing', `if (answer.list.length === 0 && rowsSoFar < summaryTotal) {`, `if (false) {`),
    O('O21', 'the rows read so far are not counted', `            rowsSoFar += answer.list.length;\n`, ``),
    O('O22', 'the page reader reports no total (the short-page rule decides)', `return { list: answer.list, total: summaryTotal };`, `return { list: answer.list, total: null };`),
    O('O23', 'the rows are always projected, --raw or not', `project: raw ? null : (ad) =>`, `project: (ad) =>`),
    O('O24', 'the projected row has no figure', `project: raw ? null : (ad) => ({ ...planRow(ad, undefined), stats: ad.stats }),`, `project: raw ? null : (ad) => ({ ...planRow(ad, undefined) }),`),
    O('O25', 'the request asks for a second metric', `export const OVERALL_METRICS = Object.freeze(['stat_cost_for_roi2']);`, `export const OVERALL_METRICS = Object.freeze(['stat_cost_for_roi2', 'total_prepay_and_pay_order_roi2']);`),
    O('O26', 'the platform\'s moduleErrors of a page are dropped', `if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });`, ``),
    O('O27', 'a missing adStatsMap is not said', `if (answer.statsMapMissing) notes.push({ page, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' });`, ``),
    O('O28', 'the list request carries no account query', `site, path: OVERALL_LIST_PATH, method: 'POST', query: accountQuery(account),`, `site, path: OVERALL_LIST_PATH, method: 'POST', query: {},`),
    O('O29', 'a plan id on two pages is not noticed', `rowKey: (ad) => ad.id,\n        // the same columns`, `rowKey: null,\n        // the same columns`),
    O('O30', 'the default page size is 20', `export const OVERALL_DEFAULT_PAGE_SIZE = 100;`, `export const OVERALL_DEFAULT_PAGE_SIZE = 20;`),
    O('O31', 'the page size ceiling is 200', `export const OVERALL_MAX_PAGE_SIZE = 100;`, `export const OVERALL_MAX_PAGE_SIZE = 200;`),
    O('O32', 'the summary asks for scene 0', `MarGoal: 1, AdlabMode: 1, AdlabScene: ADLAB_SCENE_OVERALL,`, `MarGoal: 1, AdlabMode: 1, AdlabScene: 0,`),
    O('O33', 'the list request goes to the summary\'s path', `site, path: OVERALL_LIST_PATH, method: 'POST', query: accountQuery(account),`, `site, path: OVERALL_SUMMARY_PATH, method: 'POST', query: accountQuery(account),`),
    O('O34', 'the scene mismatch quotes no plan', `plan \${String(ad.id)} reads adlabScene`, `a plan reads adlabScene`),
    O('O35', 'an empty page reads a falsy stranger (0, "", false) as an empty map', `adGoodsMap: data.adGoodsMap ?? {}, pagination: data.pagination ?? {}`, `adGoodsMap: data.adGoodsMap || {}, pagination: data.pagination || {}`),

    // ---- uni-campaigns.mjs: the options and the result
    U('U01', 'the default scene is both', `const v = opts.scene ?? 'uni';`, `const v = opts.scene ?? 'all';`),
    U('U02', 'both scenes are read overall first', `all: ['uni', 'overall'] });`, `all: ['overall', 'uni'] });`),
    U('U03', '--bid nobid is accepted with --scene overall', `if (scenes.includes('overall') && opts.bid === 'nobid') {`, `if (false) {`),
    U('U04', '--bid nobid is refused with --scene overall only (not with all)', `if (scenes.includes('overall') && opts.bid === 'nobid') {`, `if (scenes.length === 1 && scenes[0] === 'overall' && opts.bid === 'nobid') {`),
    U('U05', 'the 乘方 listing\'s page size follows the 全域 default', `? listOptions(opts, { defaultPageSize: OVERALL_DEFAULT_PAGE_SIZE, maxPageSize: OVERALL_MAX_PAGE_SIZE }) : null;`, `? listOptions(opts, { defaultPageSize: 20, maxPageSize: OVERALL_MAX_PAGE_SIZE }) : null;`),
    U('U06', 'a 乘方 listing is marked uni', `scene: 'overall', view: VIEWS[view].label, bid: BIDS.custom.label,`, `scene: 'uni', view: VIEWS[view].label, bid: BIDS.custom.label,`),
    U('U07', 'the optional text of --scene all names the 乘方 scene first', `\`uni: \${optionalMode}; overall: \${OPTIONAL_OVERALL}\``, `\`overall: \${OPTIONAL_OVERALL}; uni: \${optionalMode}\``),
    U('U08', 'the result is complete when ANY listing is', `complete: listings.every((l) => l.complete),`, `complete: listings.some((l) => l.complete),`),
    U('U09', 'the result does not say what complete means', `completeMeans: completeMeans(scenes), optional,`, `optional,`),
    U('U10', 'a 乘方 listing says smartBidType 7', `request: { mar_goal: 1, adlabScene: 1, uniPromShopView: VIEWS[view].uniPromShopView, smartBidType: BIDS.custom.smartBidType },`, `request: { mar_goal: 1, adlabScene: 1, uniPromShopView: VIEWS[view].uniPromShopView, smartBidType: BIDS.nobid.smartBidType },`),
    U('U11', 'a 乘方 listing says adlabScene 0', `request: { mar_goal: 1, adlabScene: 1, uniPromShopView`, `request: { mar_goal: 1, adlabScene: 0, uniPromShopView`),
    U('U12', 'a 全域 listing is not marked', `                    scene: 'uni', view: VIEWS[view].label, bid: BIDS[bid].label,`, `                    view: VIEWS[view].label, bid: BIDS[bid].label,`),
    U('U13', 'the result does not list the scenes it read', `goal: 'product', scenes, window: { start, end },`, `goal: 'product', window: { start, end },`),
    U('U14', 'the 乘方 scene reads every view whatever --view says', `            for (const view of views) {\n                const { list, notes, metrics } = await readOverallListing({`, `            for (const view of Object.keys(VIEWS)) {\n                const { list, notes, metrics } = await readOverallListing({`),
    U('U15', 'a 乘方 listing does not say its figures', `statsWindow: { start, end }, statsMetrics: metrics,`, `statsWindow: { start, end },`),
    U('U16', 'a bad --scene is not a usage error', `if (!Object.hasOwn(SCENE_CHOICES, v)) throw usageError(`, `if (false) throw usageError(`),
    U('U17', 'SCENE_CHOICES is read through the prototype', `if (!Object.hasOwn(SCENE_CHOICES, v)) throw`, `if (!(v in SCENE_CHOICES)) throw`),
    U('U18', 'the 全域 scene is skipped when both are asked for', `for (const view of scenes.includes('uni') ? views : []) {`, `for (const view of scenes.length === 1 && scenes[0] === 'uni' ? views : []) {`),
    U('U19', 'the optional text of the 乘方 scene claims list-optional was merged', `const OPTIONAL_OVERALL = 'not asked for the 商品乘方 scene:`, `const OPTIONAL_OVERALL = 'merged (the 商品乘方 scene:`),
    U('U20', 'the paging error of the 乘方 listing is raised late (after the transport exists)', `    const overallPaging = scenes.includes('overall')\n        ? listOptions(opts, { defaultPageSize: OVERALL_DEFAULT_PAGE_SIZE, maxPageSize: OVERALL_MAX_PAGE_SIZE }) : null;\n    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).\n    checkAccountOption(opts);\n    const t = await makeTransport(site, opts, ctx);`,
        `    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).\n    checkAccountOption(opts);\n    const t = await makeTransport(site, opts, ctx);\n    const overallPaging = scenes.includes('overall')\n        ? listOptions(opts, { defaultPageSize: OVERALL_DEFAULT_PAGE_SIZE, maxPageSize: OVERALL_MAX_PAGE_SIZE }) : null;`,
        'an equivalent change: listOptions(opts, …) for the 乘方 listing reads the same --page-size / --limit / --max-pages as the 全域 call before it and caps at the same 100, so it raises exactly when that call has already raised (nothing can reach it first); only the place of the call moves'),
    U('U21', 'the completeness sentence of the default run names the wrong scene', `uni: 'complete says every listing (one view and bid type of the 全域 scene, adlabScene 0) was read to its end.`, `uni: 'complete says every listing (one view and bid type of the 商品乘方 scene, adlabScene 1) was read to its end.`),

    // ---- plan-edit-schedule.mjs / plan-edit-aigc.mjs: the refusals
    E('E01', 'plan-edit-schedule does not refuse a 乘方 plan', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间`, `    if (false) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间`),
    E('E02', 'plan-edit-schedule refuses by the number, not by the derived scene', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间`, `    if (state.adlabScene === 1) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间`),
    E('E03', 'plan-edit-schedule\'s state does not say the scene', `editEditable: s.flags.edit.allowed, adlabScene: s.adlabScene, scene: s.scene,`, `editEditable: s.flags.edit.allowed,`),
    E('E04', 'plan-edit-schedule\'s reason does not say where in the page code', `(uni-pmc index~34.8bde2756.js @35977 \\\`e6\\\`), \``, `(the page), \``),
    E('E05', 'plan-edit-schedule refuses every plan', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间`, `    if (state !== null) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间`),
    E('E06', 'plan-edit-schedule does not block a plan whose scene cannot be read', `    if (typeof state.sceneProblem === 'string') {\n        reasons.push(\`the plan's scene cannot be read`, `    if (false) {\n        reasons.push(\`the plan's scene cannot be read`),
    E('E07', 'plan-edit-schedule\'s state does not carry the finding', `adlabScene: s.adlabScene, scene: s.scene, sceneProblem: s.sceneProblem,`, `adlabScene: s.adlabScene, scene: s.scene,`),
    A('A01', 'plan-edit-aigc does not refuse a 乘方 plan', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan`, `    if (false) {\n        reasons.push(\`the plan is a 乘方 plan`),
    A('A02', 'plan-edit-aigc\'s state does not say the scene', `aigcLockedBecause: s.flags.aigc.because, adlabScene: s.adlabScene, scene: s.scene,`, `aigcLockedBecause: s.flags.aigc.because,`),
    A('A03', 'plan-edit-aigc\'s reason names no banner request', `request their card lists for AdlabScene Default (0) \`\n            + '(uni-pmc index~39.697ffb4c.js @47592 for the 推商品 全店托管 banner`, `request their card lists for the default \`\n            + '(uni-pmc index~39.697ffb4c.js @47592 for the 推商品 全店托管 banner`),
    A('A04', 'plan-edit-aigc refuses a 乘方 plan only when its AIGC reads off', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan`, `    if (isOverallPlan(state) && state.enableAigcCreative === false) {\n        reasons.push(\`the plan is a 乘方 plan`),
    A('A05', 'plan-edit-aigc does not block a plan whose scene cannot be read', `    if (typeof state.sceneProblem === 'string') {\n        reasons.push(\`the plan's scene cannot be read`, `    if (false) {\n        reasons.push(\`the plan's scene cannot be read`),
    A('A06', 'plan-edit-aigc\'s state does not carry the finding', `adlabScene: s.adlabScene, scene: s.scene, sceneProblem: s.sceneProblem,`, `adlabScene: s.adlabScene, scene: s.scene,`),

    // ---- the lifecycle commands: the note and the state keys
    L('plan-switch.mjs', ['test/qianchuan-plan-switch.test.mjs'])('L01', 'plan-switch does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, sceneEntry(overall));\n        return finishWrite({\n            site, command: 'plan-switch',`, `        return finishWrite({\n            site, command: 'plan-switch',`),
    L('plan-switch.mjs', ['test/qianchuan-plan-switch.test.mjs'])('L02', 'plan-switch\'s state has no scene', `kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,\n                })),`, `kind: s.kind,\n                })),`),
    L('plan-switch.mjs', ['test/qianchuan-plan-switch.test.mjs'])('L03', 'plan-switch\'s note does not say where the page entry is', `'PauseAndDeleteBatchModal (index~29 @55669) to the helper the 全域 table\\'s batch bar calls (index~141.620e630c.js @61722, \`p\` @62712)`, `'a dialog to a helper`),
    L('plan-budget.mjs', ['test/qianchuan-plan-budget.test.mjs'])('L04', 'plan-budget does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, sceneEntry(overall));\n        if (overall?.table === 'vue'`, `        if (overall?.table === 'vue'`),
    L('plan-budget.mjs', ['test/qianchuan-plan-budget.test.mjs'])('L05', 'plan-budget\'s state has no scene', `kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,\n                        pageRules:`, `kind: s.kind,\n                        pageRules:`),
    L('plan-roi.mjs', ['test/qianchuan-plan-roi.test.mjs'])('L06', 'plan-roi does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, sceneEntry(overall));\n        const answer = answered === null`, `        const answer = answered === null`),
    L('plan-roi.mjs', ['test/qianchuan-plan-roi.test.mjs'])('L07', 'plan-roi\'s state has no scene', `kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,\n                })),`, `kind: s.kind,\n                })),`),
    L('plan-rename.mjs', ['test/qianchuan-plan-rename.test.mjs'])('L08', 'plan-rename does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, SCENE_ENTRY);\n        return finishWrite({\n            site, command: 'plan-rename',`, `        return finishWrite({\n            site, command: 'plan-rename',`),
    L('plan-rename.mjs', ['test/qianchuan-plan-rename.test.mjs'])('L09', 'plan-rename\'s state has no scene', `kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,\n                })),`, `kind: s.kind,\n                })),`),
    L('plan-rename.mjs', ['test/qianchuan-plan-rename.test.mjs'])('L10', 'plan-rename\'s note claims a table has a rename entry', `'neither plan TABLE has a rename entry;`, `'the 乘方 table has a rename entry;`),
    L('plan-delete.mjs', ['test/qianchuan-plan-delete.test.mjs'])('L11', 'plan-delete does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, sceneEntry(overall));\n        return finishWrite({\n            site, command: 'plan-delete',`, `        return finishWrite({\n            site, command: 'plan-delete',`),
    L('plan-delete.mjs', ['test/qianchuan-plan-delete.test.mjs'])('L12', 'plan-delete\'s state has no scene', `kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,\n                })),`, `kind: s.kind,\n                })),`),
    L('plan-delete.mjs', ['test/qianchuan-plan-delete.test.mjs'])('L13', 'plan-delete\'s note forgets that a delete cannot be undone', `\${VUE_UNRUN} — a delete cannot be undone\`;`, `\${VUE_UNRUN}\`;`),
    L('async-plan-pause.mjs', ['test/qianchuan-async-pause.test.mjs'])('L14', 'async-plan-pause does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, SCENE_ENTRY);\n`, ``),
    L('async-plan-pause.mjs', ['test/qianchuan-async-pause.test.mjs'])('L15', 'async-plan-pause\'s state has no scene', `deleted: s.deleted, adlabScene: s.adlabScene, scene: s.scene })),`, `deleted: s.deleted })),`),
    L('async-plan-delete.mjs', ['test/qianchuan-async-delete.test.mjs'])('L16', 'async-plan-delete does not say the scene of a 乘方 plan', `        addSceneNotes(outcome, states, SCENE_ENTRY);\n`, ``),
    L('async-plan-delete.mjs', ['test/qianchuan-async-delete.test.mjs'])('L17', 'async-plan-delete\'s state has no scene', `deleted: s.deleted, adlabScene: s.adlabScene, scene: s.scene })),`, `deleted: s.deleted })),`),
    L('async-plan-delete-inefficient.mjs', ['test/qianchuan-async-inefficient.test.mjs'])('L18', 'async-plan-delete-inefficient\'s state has no scene', `offered: offered.has(s.id), adlabScene: s.adlabScene, scene: s.scene })),`, `offered: offered.has(s.id) })),`),
    M('campaign-detail.mjs', [SCENE, 'test/qianchuan-detail.test.mjs'])('D01', 'campaign-detail\'s help does not mention the scene', `Beijing time, products, and the scene: adlabScene — the platform's number, by the page's own kind test — and scene, uni | overall, null when the\ndetail says none; a 商品乘方 plan reads overall and is listed by \\\`uni-campaigns --scene overall\\\`); detail adds`, `Beijing time, products); detail adds`),

    // ---- the page's own columns (--overall-columns page, 2026-10-12)
    O('O60', 'the page columns use the dataset of the other view', `1: Object.freeze({ dataset: 'overall_roi_promotion_list_for_product_v2',`, `1: Object.freeze({ dataset: 'overall_roi_unishop_promotion_list_for_product_v2',`),
    O('O61', 'the page body does not say IsOverallRoi', `                    IsOverallRoi: 1, UniPromShopFilter: { UniPromShopView: uniPromShopView },`, `                    UniPromShopFilter: { UniPromShopView: uniPromShopView },`),
    O('O62', 'the page body does not ask for the dimension', `SophonxDataSetKey: view.dataset, Dimensions: ['dynamic_external_action'],`, `SophonxDataSetKey: view.dataset,`),
    O('O63', 'the page body does not ask for the optional part', `DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [...OVERALL_MODULES], OrderBy`, `DiscardTotalNum: true, NeedRequestOptional: false, ListAdsModules: [...OVERALL_MODULES], OrderBy`),
    O('O64', 'the 全店托管 columns keep the _primary twins', `2: Object.freeze({ dataset: 'overall_roi_unishop_promotion_list_for_product_v2', metrics: Object.freeze([...PAGE_UNISHOP]) }),`, `2: Object.freeze({ dataset: 'overall_roi_unishop_promotion_list_for_product_v2', metrics: Object.freeze(PAGE_UNISHOP.flatMap((m) => [m, \`\${m}_primary\`])) }),`),
    O('O65', 'the 商品自选 columns leave the commission column out', `const PAGE_UNISHOP = PAGE_BASE.filter((m) => m !== 'shop_estimated_comission_cost');`, `const PAGE_UNISHOP = PAGE_BASE.filter((m) => m !== 'shop_estimated_comission_cost'); PAGE_BASE.splice(PAGE_BASE.indexOf('shop_estimated_comission_cost'), 1);`),
    O('O66', 'the page columns are asked in the other mode when none is given', `export const overallMetricsOf = ({ uniPromShopView, columns = 'cost' }) => (columns === 'page'`, `export const overallMetricsOf = ({ uniPromShopView, columns = 'page' }) => (columns === 'page'`),
    O('O67', 'the listing reader ignores the columns', `body: overallBody({ aavid: account.aavid, uniPromShopView, start, end, page, pageSize, columns }),`, `body: overallBody({ aavid: account.aavid, uniPromShopView, start, end, page, pageSize }),`),
    U('U60', 'uni-campaigns ignores --overall-columns', `columns: overallColumns,`, `columns: 'cost',`),
    U('U61', 'uni-campaigns defaults to the one-metric request', `const overallColumns = opts['overall-columns'] ?? 'page';`, `const overallColumns = opts['overall-columns'] ?? 'cost';`),
    U('U62', 'a listing does not say its dataset', `...(overallColumns === 'page' ? { statsDataset: OVERALL_PAGE_VIEWS[VIEWS[view].uniPromShopView].dataset } : {}),`, ``),
    // ---- the review round: the 乘方 reader (empty view, the bodies as text, the listing name, what complete means)
    O('O36', 'the list AdFilter lists UniPromShopFilter before DataTimeRange (a key order no deepEqual sees)',
        `                DataTimeRange: { StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\` },\n                UniPromShopFilter: { UniPromShopView: uniPromShopView },\n`,
        `                UniPromShopFilter: { UniPromShopView: uniPromShopView },\n                DataTimeRange: { StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\` },\n`),
    O('O37', 'the list DataTimeRange lists EndTime before StartTime',
        `                DataTimeRange: { StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\` },\n                UniPromShopFilter: { UniPromShopView: uniPromShopView },\n`, `                DataTimeRange: { EndTime: \`\${end} 23:59:59\`, StartTime: \`\${start} 00:00:00\` },\n                UniPromShopFilter: { UniPromShopView: uniPromShopView },\n`),
    O('O38', 'the summary AdFilter lists the window before UniPromShopFilter',
        `            UniPromShopFilter: { UniPromShopView: uniPromShopView },\n            StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\`,\n`,
        `            StartTime: \`\${start} 00:00:00\`, EndTime: \`\${end} 23:59:59\`,\n            UniPromShopFilter: { UniPromShopView: uniPromShopView },\n`),
    O('O39', 'the summary AdFilter lists AdlabScene before AdlabMode', `MarGoal: 1, AdlabMode: 1, AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,`, `MarGoal: 1, AdlabScene: ADLAB_SCENE_OVERALL, AdlabMode: 1, SmartBidType: OVERALL_BID,`),
    O('O40', 'the list Params list NeedRequestOptional before DiscardTotalNum', `DiscardTotalNum: true, NeedRequestOptional: false, SophonxDataSetKey: OVERALL_DATASET,`, `NeedRequestOptional: false, DiscardTotalNum: true, SophonxDataSetKey: OVERALL_DATASET,`),
    O('O41', 'a missing adInfos reads as an empty page whatever the summary promised', `const leftOut = exhausted && (data.adInfos === undefined || data.adInfos === null);`, `const leftOut = (data.adInfos === undefined || data.adInfos === null);`),
    O('O42', 'a missing adInfos is never an empty page (the first live run of a view with no plan fails)', `const leftOut = exhausted && (data.adInfos === undefined || data.adInfos === null);`, `const leftOut = false;`),
    O('O43', 'only an undefined adInfos reads as empty (a null does not)', `const leftOut = exhausted && (data.adInfos === undefined || data.adInfos === null);`, `const leftOut = exhausted && (data.adInfos === undefined);`),
    O('O44', 'any falsy adInfos (0, "", false) reads as an empty page', `const leftOut = exhausted && (data.adInfos === undefined || data.adInfos === null);`, `const leftOut = exhausted && !data.adInfos;`),
    O('O45', 'the page is "expected empty" only when the rows read EXCEED the total (a view whose summary says 0 never qualifies)', `exhausted: rowsSoFar >= summaryTotal`, `exhausted: rowsSoFar > summaryTotal`),
    O('O46', 'every page is "expected empty"', `exhausted: rowsSoFar >= summaryTotal`, `exhausted: true`),
    O('O47', 'the listing is not named for readList (the line-by-line output fails at the second listing)', `name: label, listing: label, ...paging, firstPage: 1,`, `name: label, ...paging, firstPage: 1,`),
    O('O48', 'an empty page that left adInfos out is not given the empty list planPage checks', `? { ...json, data: { ...data, adInfos: rows, adGoodsMap:`, `? { ...json, data: { ...data, adGoodsMap:`),
    O('O49', 'the page reader does not say the rows read reach the total', `what, { raw, exhausted: rowsSoFar >= summaryTotal, metrics }`, `what, { raw, metrics }`),
    O('O14', 'the summary is asked again for every page',
        `            const what = \`\${label} page \${page}\`;\n            const request = buildRequest({\n                site, path: OVERALL_LIST_PATH,`,
        `            const what = \`\${label} page \${page}\`;\n            await readSummaryTotal(t, site, account, { label, uniPromShopView, start, end });\n            const request = buildRequest({\n                site, path: OVERALL_LIST_PATH,`),
    O('O18', 'every page may leave out its maps', `    const shaped = rows.length === 0\n        ? {`, `    const shaped = true\n        ? {`),
    U('U22', 'the completeMeans of --scene overall does not say what its total is', `no listing of this command. '\n        + OVERALL_TOTAL_MEANS,\n`, `no listing of this command.',\n`),
    U('U23', 'the completeMeans of --scene all does not say what the 乘方 total is', `plans are in no listing of this command. ' + OVERALL_TOTAL_MEANS,`, `plans are in no listing of this command.',`),
    U('U24', 'the help does not say what a 乘方 listing is complete against', `A 乘方 listing is complete when the rows read equal the total`, `A 乘方 listing is complete when the rows read are`),
    U('U25', 'the completeMeans claims a table that outgrew the summary is always noticed', `noticed only when a page comes back past that total, not when the total is an exact multiple of the page size.';`, `always noticed.';`),

    // ---- the review round: a plan whose detail places it nowhere (plan-state.mjs unplacedReason; the three writes that exist in the 全域 table only)
    S('S14', 'isUniPlan accepts every scene but overall (a plan with no scene is placed)', `export const isUniPlan = (state) => state !== null && typeof state === 'object' && state.scene === 'uni';`, `export const isUniPlan = (state) => state !== null && typeof state === 'object' && state.scene !== 'overall';`),
    S('S15', 'unplacedReason speaks for a plan whose scene cannot be read as well (two reasons for one fact)', `isOverallPlan(state) || typeof state?.sceneProblem === 'string') return null;`, `isOverallPlan(state)) return null;`),
    S('S16', 'unplacedReason speaks for a 乘方 plan as well (two reasons for one fact)', `if (isUniPlan(state) || isOverallPlan(state) ||`, `if (isUniPlan(state) ||`),
    S('S17', 'unplacedReason says "no adlabScene" for every detail', `    return number === null || number === undefined\n        ? 'its detail carries no adlabScene'`, `    return true\n        ? 'its detail carries no adlabScene'`),
    S('S18', 'unplacedReason speaks for a placed plan', `if (isUniPlan(state) || isOverallPlan(state) ||`, `if (isOverallPlan(state) ||`),
    E('E08', 'plan-edit-schedule does not block a plan its detail places nowhere', `    if (unplaced !== null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 修改投放时间 editor`, `    if (false) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 修改投放时间 editor`),
    E('E09', 'plan-edit-schedule blocks a plan its detail places in the 全域 table', `    if (unplaced !== null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 修改投放时间 editor`, `    if (unplaced === null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 修改投放时间 editor`),
    E('E10', 'plan-edit-schedule\'s reason does not say how the detail places the plan', `the plan cannot be placed in the 全域 table (\${unplaced}): the 修改投放时间 editor`, `the plan cannot be placed in the 全域 table (): the 修改投放时间 editor`),
    A('A07', 'plan-edit-aigc does not block a plan its detail places nowhere', `    if (unplaced !== null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the page builds this request`, `    if (false) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the page builds this request`),
    A('A08', 'plan-edit-aigc blocks a plan its detail places in the 全域 table', `    if (unplaced !== null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the page builds this request`, `    if (unplaced === null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the page builds this request`),
    A('A09', 'plan-edit-aigc\'s reason does not say how the detail places the plan', `the plan cannot be placed in the 全域 table (\${unplaced}): the page builds this request`, `the plan cannot be placed in the 全域 table (): the page builds this request`),
    H('H01', 'plan-edit-hours does not refuse a 乘方 plan', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 每日投放时长 editor`, `    if (false) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 每日投放时长 editor`),
    H('H02', 'plan-edit-hours does not block a plan whose scene cannot be read', `    if (typeof state.sceneProblem === 'string') {\n        reasons.push(\`the plan's scene cannot be read`, `    if (false) {\n        reasons.push(\`the plan's scene cannot be read`),
    H('H03', 'plan-edit-hours does not block a plan its detail places nowhere', `    if (unplaced !== null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 每日投放时长 editor`, `    if (false) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 每日投放时长 editor`),
    H('H04', 'plan-edit-hours blocks a plan its detail places in the 全域 table', `    if (unplaced !== null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 每日投放时长 editor`, `    if (unplaced === null) {\n        reasons.push(\`the plan cannot be placed in the 全域 table (\${unplaced}): the 每日投放时长 editor`),
    H('H05', 'plan-edit-hours\'s state does not say the scene', `hoursLockedBecause: s.flags.hours.because, adlabScene: s.adlabScene, scene: s.scene, sceneProblem: s.sceneProblem,`, `hoursLockedBecause: s.flags.hours.because,`),
    H('H06', 'plan-edit-hours\'s unplaced reason names no page-code place', `the plan cannot be placed in the 全域 table (\${unplaced}): the 每日投放时长 editor is a cell of that table's 投放设置 column (uni-pmc index~37.c33bfa16.js @8841) \``, `the plan cannot be placed in the 全域 table (\${unplaced}): the 每日投放时长 editor is a cell of that table's 投放设置 column \``),
    H('H07', 'plan-edit-hours refuses a 乘方 plan by the number, not by the derived scene', `    if (isOverallPlan(state)) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 每日投放时长 editor`, `    if (state.adlabScene === 1) {\n        reasons.push(\`the plan is a 乘方 plan (adlabScene \${state.adlabScene}): the 商品乘方 plan table has no 每日投放时长 editor`),

    // ---- the review round: the 一键起量 commands and the scene
    BS('B01', 'boost-start looks for a 乘方 plan in the four 全域 views', `            } else if (isOverallPlan(state)) {\n                // The plan is in the 商品乘方 table`, `            } else if (false) {\n                // The plan is in the 商品乘方 table`),
    BS('B02', 'boost-start\'s plan block does not say the scene', `kind: state.kind, adlabScene: state.adlabScene, scene: state.scene, name: state.name,`, `kind: state.kind, name: state.name,`),
    BS('B03', 'boost-start does not say the scene of a 乘方 plan in its notes', `        if (!live) addSceneNotes(outcome, [state], `, `        if (!live) void (outcome, [state], `),
    BS('B04', 'boost-start says the 乘方 plan was not found in the pages (blames the pages, not the table)', `checks.createFlag = 'not read: the plan is a 乘方 plan, in the 商品乘方 table, which the lookup of the create flag (the four 全域 views) does not list';`, `checks.createFlag = 'the plan was not found in the first pages of the plan table lists';`),
    BS('B05', 'boost-start says nothing on stderr when it does not read the create flag of a 乘方 plan', `ctx.note?.('note: the create flag was not read: the plan is a 乘方 plan, in the 商品乘方 table, which the lookup of the create flag does not list (it reads the four 全域 views); the platform decides.');`, `ctx.note?.('note: nothing');`),
    BS('B06', 'boost-start\'s note does not say the row lookup was skipped', `; the row lookup of the create flag was not made (it reads the four 全域 views); \${COMMAND_UNRUN}`, `; \${COMMAND_UNRUN}`),
    BT('B07', 'boost-stop\'s plan block does not say the scene', `kind: before.state.kind, adlabScene: before.state.adlabScene, scene: before.state.scene, deleted:`, `kind: before.state.kind, deleted:`),
    BT('B08', 'boost-stop does not say the scene of a 乘方 plan in its notes', `        if (before.state.kind !== 'live') addSceneNotes(outcome, [before.state], `, `        if (before.state.kind !== 'live') void (outcome, [before.state], `),
    BC('B09', 'the boost note does not say the 全店托管 tab has no such column', `and drops it in the 全店托管 tab (\`t!==g.interfereTool||!b\` @7970)`, `and keeps it in every tab`),
    BC('B10', 'the boost note does not say that the tab of a plan is not told apart', `the plan\\'s detail does not say which tab a plan is in, so a plan of the 全店托管 tab is not kept out`, `the plan\\'s detail says which tab a plan is in`),
    BC('B11', 'the boost note does not say where the page offers 一键起量', `(uni-pmc index~158.c8810c57.js @5341, used by the 乘方 table alone) puts the 调控工具 column`, `(the page) puts the 调控工具 column`),

    // ---- the review round: the notes of the lifecycle writes name the page-code chain (they said "not compared")
    L('plan-switch.mjs', ['test/qianchuan-plan-switch.test.mjs'])('L19', 'plan-switch\'s note is back to "the row form was not compared"', `so the one-plan form this command sends and the form for two or more are '\n        + \`the page's own for a 乘方 plan as for a 全域 plan;`, `so the row form it sends for ONE plan was not compared with the 乘方 table\\'s '\n        + \`as for a 全域 plan;`),
    L('plan-switch.mjs', ['test/qianchuan-plan-switch.test.mjs'])('L20', 'plan-switch\'s note does not name the 计划 cell that hosts the row switch', `计划 cell (uni-pmc index~29.0833b515.js @57053) \`\n        + 'hosts the same row switch cell`, `计划 cell \`\n        + 'hosts the same row switch cell`),
    L('plan-delete.mjs', ['test/qianchuan-plan-delete.test.mjs'])('L21', 'plan-delete\'s note does not name the dialog that posts the one-plan body', `opens AdDeleteModal (index~31 @60087), whose confirm posts exactly the one-plan body of this command`, `opens a dialog whose confirm posts a body that was not compared with this command\\'s one-plan body of this command`),
    L('plan-budget.mjs', ['test/qianchuan-plan-budget.test.mjs'])('L22', 'plan-budget\'s note says the request was not compared', `so the request of this command is the page\\'s own '\n        + \`for a 乘方 plan there`, `so the request of this command was not compared with the page\\'s '\n        + \`for a 乘方 plan there`),
    L('plan-budget.mjs', ['test/qianchuan-plan-budget.test.mjs'])('L23', 'plan-budget\'s note does not name the whitelist flag that swaps the editor', `(with pmc_overall_edit_budget_upgrade the row opens the React editor instead`, `(with a flag the row opens the React editor instead`),
    L('plan-budget.mjs', ['test/qianchuan-plan-budget.test.mjs'])('L24', 'plan-budget\'s Vue note forgets that nothing is recorded on a Vue 乘方 table', `its writer is the React one); \${VUE_UNRUN}\`;`, `its writer is the React one)\`;`),
    L('plan-roi.mjs', ['test/qianchuan-plan-roi.test.mjs'])('L25', 'plan-roi\'s note does not say the 全域 twin cell sends the same body', `, and the one the 全域 table\\'s twin cell sends too '\n        + '(index~26.0ea00338.js \`oo\` @51948);`, `;`),
    L('plan-roi.mjs', ['test/qianchuan-plan-roi.test.mjs'])('L26', 'plan-roi\'s note says the row cell passes a saveApi', `the row cell passes no saveApi (the batch dialog does: index~22.46419a59.js @33363), so its save is this request;`, `the row cell passes a saveApi, so its save is another request;`),
    L('plan-roi.mjs', ['test/qianchuan-plan-roi.test.mjs'])('L27', 'plan-roi\'s note does not name the cell\'s save handler', `(index~32 @41992, saved by \`eF\` @36087)`, `(index~32 @41992)`),
    L('async-plan-pause.mjs', ['test/qianchuan-async-pause.test.mjs'])('L28', 'async-plan-pause\'s note cites the module start for the helper instead of the function', `index~141.620e630c.js @61722, \`p\` @62712 → \`c\` @62300), and the React table`, `index~141.620e630c.js @61722 \`p\` → \`c\`), and the React table`),
    L('async-plan-delete.mjs', ['test/qianchuan-async-delete.test.mjs'])('L29', 'async-plan-delete\'s note cites the module start for the helper instead of the function', `index~141.620e630c.js @61722, \`p\` @62712 → \`c\` @62300), and the React table`, `index~141.620e630c.js @61722 \`p\` → \`c\`), and the React table`),

    // ---- the review round: the differential tool (it did not strip sceneProblem: against the real base export it reported 8 unexpected differences)
    DF('DF01', 'the differential strips adlabScene and scene but not sceneProblem', `const DROP_ANYWHERE = new Set(['adlabScene', 'scene', 'sceneProblem', 'platformRequests', 'basis']);`, `const DROP_ANYWHERE = new Set(['adlabScene', 'scene', 'platformRequests', 'basis']);`),
    DF('DF02', 'the differential does not expect a plan with no scene to be refused by the three scene-only writes', `(schedule|aigc|hours) .* \\| (none|auto1|top1) \\| /.test(key)`, `(schedule|aigc|hours) .* \\| (auto1|top1) \\| /.test(key)`),
    DF('DF03', 'the differential does not take the scene out of a detail it calls "none"', `    if (variant === 'none') {\n        delete info.adlabScene;`, `    if (variant === 'never') {\n        delete info.adlabScene;`),
    DF('DF04', 'the differential compares with the none run whatever reference it is given', `\${head} | \${reference} | \${mode}`, `\${head} | none | \${mode}`),
];

// ---- the runner (tools/w0-tools-mutants.mjs)

function parse(argv) {
    const opts = { jobs: 3, timeout: 240000, only: null, scratch: null, list: false, check: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--jobs') opts.jobs = Number(argv[++i]);
        else if (a === '--timeout') opts.timeout = Number(argv[++i]);
        else if (a === '--only') opts.only = String(argv[++i]).split(',');
        else if (a === '--scratch') opts.scratch = argv[++i];
        else if (a === '--list') opts.list = true;
        else if (a === '--check') opts.check = true;
        else throw new Error(`unknown argument ${a}`);
    }
    if (!(Number.isInteger(opts.jobs) && opts.jobs >= 1 && opts.jobs <= 6)) throw new Error('--jobs is 1 to 6');
    return opts;
}

/** The environment a test run gets: nothing of it reaches the debugging port of Chrome, a session file or the home directory. */
const safeEnv = (home) => {
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (name.startsWith('DY_')) delete env[name];
    // (the runner of tests sets this in every test process; a `node --test` that finds it takes itself for one of those and runs its files without a runner: every mutant would "survive")
    delete env.NODE_TEST_CONTEXT;
    return { ...env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'no-session.json'), HOME: home, USERPROFILE: home };
};

/** The process groups of the test runs under way: a mutant that makes a test hang is killed with everything the run started, and so are they all when this runner is stopped. */
const running = new Set();
const killGroup = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } };
const stopAll = () => { for (const pid of running) killGroup(pid); process.exit(130); };

function runTests(cwd, tests, timeout, home) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, ['--import', './test/hermetic.mjs', '--test', ...tests], { cwd, env: safeEnv(home), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
        running.add(child.pid);
        let out = '';
        child.stdout.on('data', (b) => { out += b; });
        child.stderr.on('data', (b) => { out += b; });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; killGroup(child.pid); }, timeout);
        child.on('close', (code) => {
            clearTimeout(timer);
            killGroup(child.pid);
            running.delete(child.pid);
            const failed = /^ℹ fail (\d+)$/m.exec(out);
            const first = /^✖ (.+?) \(\d/m.exec(out);
            resolve({ code, timedOut, fails: failed ? Number(failed[1]) : null, firstFailure: first ? first[1].slice(0, 110) : null });
        });
    });
}

/** The real path of `p`, also when it does not exist yet (the real path of the nearest directory that does, plus the rest). */
function realish(p) {
    const rest = [];
    for (let at = path.resolve(p); ;) {
        try { return path.join(fs.realpathSync(at), ...rest); } catch { /* not there yet */ }
        const up = path.dirname(at);
        if (up === at) return path.resolve(p);
        rest.unshift(path.basename(at));
        at = up;
    }
}
/** Is `dir` the directory `root` or somewhere below it (the real paths, so a link into it counts)? */
export function isInside(dir, root) {
    const at = realish(dir);
    const top = realish(root);
    return at === top || at.startsWith(`${top}${path.sep}`);
}

const occurrences = (text, piece) => { let n = 0; for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) n += 1; return n; };

/**
 * @param {string[]} argv
 * @param {{ mutants?: object[] }} [deps] another table (tests); the command line passes none
 * @returns {Promise<number>} 0 when every mutant was killed or is an explained survivor, else 1
 */
export async function main(argv, deps = {}) {
    const table = deps.mutants ?? MUTANTS;
    const opts = parse(argv);
    const chosen = table.filter((m) => opts.only === null || opts.only.includes(m.id));
    if (opts.only !== null && chosen.length !== opts.only.length) throw new Error('--only names a mutant that is not in the table');
    if (new Set(table.map((m) => m.id)).size !== table.length) throw new Error('two mutants have one id');
    if (opts.list) {
        for (const m of table) console.log(`${m.id}  ${m.file.replace(Q, '')}  ${m.what}${m.explained ? '  [explained survivor]' : ''}`);
        return 0;
    }
    if (opts.check) {
        let bad = 0;
        for (const m of chosen) {
            const n = occurrences(fs.readFileSync(path.join(ROOT, m.file), 'utf8'), m.find);
            if (n !== 1) { bad += 1; console.log(`${m.id} BAD: the piece to change occurs ${n} times`); }
            else if (m.find === m.replace) { bad += 1; console.log(`${m.id} BAD: the change changes nothing`); }
        }
        console.log(`${chosen.length} mutants checked, ${bad} bad`);
        return bad === 0 ? 0 : 1;
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stopAll);
    try { return await runAll(opts, chosen, table); } finally { for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stopAll); }
}

async function runAll(opts, chosen, table) {
    const scratch = opts.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dy-scene-mutants-'));
    if (isInside(scratch, ROOT)) throw new Error('the scratch directory is inside the working tree');
    fs.mkdirSync(scratch, { recursive: true });
    const slots = [];
    for (let k = 0; k < Math.min(opts.jobs, chosen.length); k += 1) {
        const slot = path.join(scratch, `slot-${k}`);
        fs.rmSync(slot, { recursive: true, force: true });
        fs.cpSync(ROOT, slot, { recursive: true, filter: (src) => !/(^|\/)(\.git|node_modules|\.claude)(\/|$)/.test(src) });
        fs.mkdirSync(path.join(slot, 'home'), { recursive: true });
        slots.push(slot);
    }
    const results = [];
    const queue = [...chosen];
    const started = Date.now();
    await Promise.all(slots.map(async (slot) => {
        for (let m = queue.shift(); m !== undefined; m = queue.shift()) {
            const file = path.join(slot, m.file);
            const pristine = fs.readFileSync(file, 'utf8');
            const count = occurrences(pristine, m.find);
            let result;
            if (count !== 1) {
                result = { id: m.id, status: 'BAD', note: `the piece to change occurs ${count} times, not once` };
            } else {
                fs.writeFileSync(file, pristine.replace(m.find, () => m.replace));
                try {
                    const r = await runTests(slot, m.tests, opts.timeout, path.join(slot, 'home'));
                    const killed = r.timedOut || r.code !== 0 || (r.fails ?? 0) > 0;
                    result = { id: m.id, status: killed ? 'KILLED' : 'SURVIVED', by: r.timedOut ? 'timeout' : r.firstFailure, fails: r.fails, explained: m.explained };
                } finally { fs.writeFileSync(file, pristine); }
            }
            results.push(result);
            const tag = result.status === 'SURVIVED' ? (m.explained ? 'SURVIVED (explained)' : 'SURVIVED (UNEXPLAINED)') : result.status;
            console.log(`${m.id.padEnd(4)} ${tag.padEnd(24)} ${result.by ?? result.note ?? ''}`);
        }
    }));
    results.sort((a, b) => a.id.localeCompare(b.id));
    const count = (s) => results.filter((r) => r.status === s).length;
    const unexplained = results.filter((r) => r.status === 'SURVIVED' && !r.explained);
    const stale = results.filter((r) => r.status === 'KILLED' && table.find((m) => m.id === r.id).explained);
    const bad = results.filter((r) => r.status === 'BAD');
    console.log(`\n${results.length} mutants: ${count('KILLED')} killed, ${count('SURVIVED')} survived (${count('SURVIVED') - unexplained.length} explained, ${unexplained.length} not), ${bad.length} could not be applied; ${Math.round((Date.now() - started) / 1000)} s`);
    if (unexplained.length) console.log(`UNEXPLAINED survivors: ${unexplained.map((r) => r.id).join(', ')}`);
    if (stale.length) console.log(`explained mutants that were killed (the explanation is stale): ${stale.map((r) => r.id).join(', ')}`);
    if (bad.length) console.log(`BAD: ${bad.map((r) => r.id).join(', ')}`);
    fs.writeFileSync(path.join(scratch, 'results.json'), JSON.stringify(results, null, 1));
    console.log(`results: ${path.join(scratch, 'results.json')}`);
    return unexplained.length || stale.length || bad.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}
