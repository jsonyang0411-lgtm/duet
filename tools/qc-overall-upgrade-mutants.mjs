#!/usr/bin/env node
// tools/qc-overall-upgrade-mutants.mjs — hand-written mutants of the 乘方 work on the plan writes (the table the account works in and the bodies of plan-switch / plan-budget / plan-roi / plan-delete
// for a 乘方 plan; the two conversion writes plan-upgrade-overall and plan-downgrade-uni and their shared module), and the runner that applies them one at a time to scratch copies.
//
//   node tools/qc-overall-upgrade-mutants.mjs                       run every mutant (3 at a time)
//   node tools/qc-overall-upgrade-mutants.mjs --only T01,U05        some of them
//   node tools/qc-overall-upgrade-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/qc-overall-upgrade-mutants.mjs --list                the table, nothing is run
//   node tools/qc-overall-upgrade-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// A mutant is a change of ONE exact piece of one source file (`find` must occur exactly once in the file, else the mutant is BAD and nothing is run) that weakens ONE rule. It is applied to a scratch copy
// of this working tree — in a directory under the temporary folder, never in the working tree — and the test files named for it are run against it with the hermetic loader; a failing run (or a timeout)
// means the mutant was KILLED, and the first failing test is the one that killed it. A mutant that SURVIVES must carry `explained` (why the change cannot be seen by a test: an equivalent change, or a second
// layer that holds) — a survivor without one is reported as UNEXPLAINED and the run ends with exit 1, and so does an explained mutant that gets killed (the explanation is stale). Every run of a test uses an
// environment that cannot reach the debugging port of Chrome or a session. Run it under `nice -n 15`. The runner is the one of tools/qc-overall-scene-mutants.mjs (and tools/w0-tools-mutants.mjs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Q = 'src/commands/qianchuan/';
const TABLE = 'test/qianchuan-overall-table.test.mjs';
const DIFF = 'test/qianchuan-overall-upgrade-differential.test.mjs';
const COMMON = 'test/qianchuan-plan-convert-common.test.mjs';
const UP = 'test/qianchuan-plan-upgrade-overall.test.mjs';
const DOWN = 'test/qianchuan-plan-downgrade-uni.test.mjs';
const SCENE = 'test/qianchuan-plan-scene.test.mjs';
const SWITCH = 'test/qianchuan-plan-switch.test.mjs';
const BUDGET = 'test/qianchuan-plan-budget.test.mjs';
const ROI = 'test/qianchuan-plan-roi.test.mjs';
const DELETE = 'test/qianchuan-plan-delete.test.mjs';
const RENAME = 'test/qianchuan-plan-rename.test.mjs';
const SURVEY = 'test/qianchuan-overall-table-survey.test.mjs';
const CREATE_READS = 'test/qianchuan-create-overall-reads.test.mjs';

/** [file, tests, id, what the change does, find, replace, explained?] */
const M = (file, tests) => (id, what, find, replace, explained) => ({ id, file: `${Q}${file}`, tests, what, find, replace, explained });
const T = M('overall-table.mjs', [TABLE, DIFF]);
const P = M('plan-common.mjs', [TABLE]);
const W = (file, tests) => M(file, [TABLE, DIFF, ...tests]);
const CC = M('plan-convert-common.mjs', [COMMON, UP, DOWN]);
const U = M('plan-upgrade-overall.mjs', [UP]);
const D = M('plan-downgrade-uni.mjs', [DOWN]);
const TV = M('overall-table.mjs', [TABLE, DIFF, SCENE]);
const T7 = M('overall-table.mjs', [TABLE, DIFF, SURVEY]);
const TA = M('overall-table.mjs', [SURVEY, CREATE_READS, TABLE]);
const TC = M('create-reads-overall.mjs', [SURVEY, CREATE_READS, 'test/qianchuan-create-overall-command.test.mjs']);
const Y = M('create-reads.mjs', [SURVEY, CREATE_READS, 'test/qianchuan-create-overall-command.test.mjs']);
const PV = M('plan-common.mjs', [SWITCH, BUDGET, ROI, DELETE, RENAME]);

export const MUTANTS = [
    // ---- overall-table.mjs: the flag, the table, the guard, the block of the result
    T('T01', 'the flag read is another flag', `export const OVERALL_LIST_FLAG = 'pmc_overall_list_v2';`, `export const OVERALL_LIST_FLAG = 'pmc_overall_list_v1';`),
    T('T02', 'an absent flag reads as the React table', `const flagsTrue = REDIRECT_FLAGS.filter((name) => redirectFlags[name] === true);`, `const flagsTrue = REDIRECT_FLAGS.filter((name) => redirectFlags[name] !== false);`),
    T('T03', 'a false flag reads as the React table', `const flagsTrue = REDIRECT_FLAGS.filter((name) => redirectFlags[name] === true);`, `const flagsTrue = REDIRECT_FLAGS.filter((name) => redirectFlags[name] !== null);`),
    T('T04', 'an absent flag is reported as false (the value is not kept)', `if (!flags.has(name)) return null;`, `if (!flags.has(name)) return false;`),
    T('T05', 'an empty whitelist is accepted', `if (entries.length === 0) throw mismatch(what, '"data" holds no flag, but every captured account had hundreds');`, `if (entries.length === 0) return new Map();`),
    T('T06', 'a flag that is text is accepted', `if (typeof value !== 'boolean' && !(typeof value === 'number' && Number.isSafeInteger(value))) {`, `if (false) {`),
    T('T07', 'a numeric pmc_overall_list_v2 is read as a boolean', `    if (typeof v !== 'boolean') throw mismatch(\`千川功能白名单 \${name}\`, \`"\${name}" is \${kind(v)}, not a boolean\`);\n    return v;`, `    return v;`),
    T('T08', 'a run without a 乘方 plan reads the whitelist too', `    const ids = overallIds(states);\n    if (ids.length === 0) return null;`, `    const ids = overallIds(states);`),
    T('T09', 'a mixed run is not refused under the React table', `if (style === 'react' && others.length > 0) {`, `if (false) {`),
    T('T10', 'a mixed run is refused under the Vue table too', `if (style === 'react' && others.length > 0) {`, `if (others.length > 0) {`),
    T('T11', 'a run of 乘方 plans only is refused under the React table', `const others = states.filter((s) => !isOverallPlan(s)).map((s) => s.id);`, `const others = states.map((s) => s.id);`),
    T('T12', 'the refusal does not say separate runs', `one request cannot be the page\\'s own for both. Give them in separate runs; nothing was sent'`, `one request cannot be the page\\'s own for both; nothing was sent'`),
    T('T13', 'the refusal is not a usage error', `throw usageError(\n            \`\${command}: this run names 乘方 plans`, `throw new Error(\n            \`\${command}: this run names 乘方 plans`),
    T('T14', 'the result block always says the body is the React one', `body: info.style === 'react' ? 'react' : 'unchanged',`, `body: 'react',`),
    T('T15', 'the reason for an absent flag is worded as for a false one', `\${info.flagValue === false ? 'false on this account' : 'not in this account\\'s whitelist (read as false)'}`, `\${info.flagValue === false ? 'false on this account' : 'false on this account'}`),
    T('T16', 'the whitelist read carries gfversion too', `accountGet(site, { aavid: account.aavid }, WHITELIST_PATH)`, `accountGet(site, account, WHITELIST_PATH)`),
    T('T17', 'the whitelist path is another path', `export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';`, `export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist-v2';`),
    T('T18', 'the budget editor flag is not kept in the table', `budgetEditorFlag: flagValue(flags, OVERALL_BUDGET_EDITOR_FLAG), abVariable:`, `budgetEditorFlag: null, abVariable:`),
    T('T19', 'the result block leaves the plans out', `plans: info.ids, body:`, `plans: [], body:`),
    T('T20', 'the table is chosen before the whitelist is read for the run (the read is made twice)', `    const table = await readOverallTable(t, account);`, `    await readOverallTable(t, account);\n    const table = await readOverallTable(t, account);`),
    T('T21', 'the React reason does not name the redirect', `the page redirects /uni-prom/overall and the detail of a 乘方 plan to its React app`, `the page shows a 乘方 plan`),
    T('T22', 'overallIds takes the plans whose adlabScene is a number', `export const overallIds = (states) => states.filter(isOverallPlan).map((s) => s.id);`, `export const overallIds = (states) => states.filter((s) => s.adlabScene !== null).map((s) => s.id);`),

    // ---- plan-common.mjs: the React table's batch_update_operation body
    P('P01', 'the React body lists type before objectID', `return { objects: ids.map((id) => ({ objectID: id, type: OBJECT_TYPE_AD })), optType };\n}\n\n/** Which`, `return { objects: ids.map((id) => ({ type: OBJECT_TYPE_AD, objectID: id })), optType };\n}\n\n/** Which`),
    P('P02', 'the React body carries isBatch for several plans', `return { objects: ids.map((id) => ({ objectID: id, type: OBJECT_TYPE_AD })), optType };\n}\n\n/** Which`, `return { objects: ids.map((id) => ({ objectID: id, type: OBJECT_TYPE_AD })), optType, ...(ids.length > 1 ? { isBatch: true } : {}) };\n}\n\n/** Which`),
    P('P03', 'the React body takes eleven plans', `if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PLANS) throw new RangeError(\`reactOperationBody takes`, `if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PLANS + 1) throw new RangeError(\`reactOperationBody takes`),
    P('P04', 'the React body accepts any optType', `if (!Object.values(OPT_TYPES).includes(optType)) throw new TypeError(\`reactOperationBody:`, `if (false) throw new TypeError(\`reactOperationBody:`),
    P('P05', 'the React body type is not the plan type', `return { objects: ids.map((id) => ({ objectID: id, type: OBJECT_TYPE_AD })), optType };\n}\n\n/** Which`, `return { objects: ids.map((id) => ({ objectID: id, type: 2 })), optType };\n}\n\n/** Which`),

    // ---- plan-switch.mjs
    W('plan-switch.mjs', [SWITCH, SCENE])('S01', 'a 乘方 run on the React table builds the 全域 body', `    return style === 'react' ? reactOperationBody(ids, optType) : operationBody(ids, optType);`, `    return operationBody(ids, optType);`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S02', 'every run builds the React body', `    return style === 'react' ? reactOperationBody(ids, optType) : operationBody(ids, optType);`, `    return reactOperationBody(ids, optType);`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S03', 'the request does not pass the style to bodyFor', `bodyFor(accepted.map((p) => p.id), to, overall?.style)`, `bodyFor(accepted.map((p) => p.id), to)`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S04', 'the evidence does not know the style', `evidenceOf(to, described, overall?.style)`, `evidenceOf(to, described)`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S05', 'the table is never chosen (no whitelist read)', `const overall = await chooseOverallBody(t, account, states, { command: 'plan-switch', difference: 'its batch bar lists objectID before type and sends no isBatch, which the 全域 table\\'s batch bar does not' });`, `const overall = null;`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S06', 'the result has no overallTable block', `                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),`, `                ...{},`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S07', 'the note is the one for the Vue table whatever the table', `addSceneNotes(outcome, states, sceneEntry(overall));`, `addSceneNotes(outcome, states, sceneEntry(null));`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S08', 'the notes of the two tables are swapped', `    if (info?.table === 'react') {`, `    if (info?.table !== 'react') {`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S09', 'the refusal of a mixed run does not say how the bodies differ', `difference: 'its batch bar lists objectID before type and sends no isBatch, which the 全域 table\\'s batch bar does not'`, `difference: 'its batch bar differs'`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S10', 'the React evidence is the 全域 one', `    if (style === 'react') {\n        return {\n            grade: 'B', request: caller,`, `    if (false) {\n        return {\n            grade: 'B', request: caller,`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S11', 'the React row evidence names the plan table', `one plan: the React 乘方 table's row switch builds exactly this`, `one plan: the plan table's row switch builds exactly this`),
    W('plan-switch.mjs', [SWITCH, SCENE])('S12', 'the React batch evidence names the plan table', `plans: the React 乘方 table's batch bar builds this shape — objectID before type, no isBatch`, `plans: the plan table's batch bar builds this shape — objectID before type, no isBatch`),

    // ---- plan-delete.mjs
    W('plan-delete.mjs', [DELETE, SCENE])('D01', 'a 乘方 run on the React table builds the 全域 body', `overall?.style === 'react' ? reactOperationBody(ids, OPT_TYPES.delete) : operationBody(ids, OPT_TYPES.delete)`, `operationBody(ids, OPT_TYPES.delete)`),
    W('plan-delete.mjs', [DELETE, SCENE])('D02', 'every run builds the React body', `overall?.style === 'react' ? reactOperationBody(ids, OPT_TYPES.delete) : operationBody(ids, OPT_TYPES.delete)`, `reactOperationBody(ids, OPT_TYPES.delete)`),
    W('plan-delete.mjs', [DELETE, SCENE])('D03', 'the evidence does not know the style', `evidenceOf(described, overall?.style)`, `evidenceOf(described)`),
    W('plan-delete.mjs', [DELETE, SCENE])('D04', 'the table is never chosen (no whitelist read)', `const overall = await chooseOverallBody(t, account, states, { command: 'plan-delete', difference: 'its batch bar lists objectID before type and sends no isBatch, which the 全域 table\\'s batch bar does not' });`, `const overall = null;`),
    W('plan-delete.mjs', [DELETE, SCENE])('D05', 'the result has no overallTable block', `                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),`, `                ...{},`),
    W('plan-delete.mjs', [DELETE, SCENE])('D06', 'the note is the one for the Vue table whatever the table', `addSceneNotes(outcome, states, sceneEntry(overall));`, `addSceneNotes(outcome, states, sceneEntry(null));`),
    W('plan-delete.mjs', [DELETE, SCENE])('D07', 'the notes of the two tables are swapped', `    if (info?.table === 'react') {`, `    if (info?.table !== 'react') {`),
    W('plan-delete.mjs', [DELETE, SCENE])('D08', 'the React evidence is the 全域 one', `    if (style === 'react') {\n        return {\n            grade: 'B', request: caller, seenOnTheWire: false,`, `    if (false) {\n        return {\n            grade: 'B', request: caller, seenOnTheWire: false,`),
    W('plan-delete.mjs', [DELETE, SCENE])('D09', 'the React row evidence names the plan table', `one plan: the React 乘方 table's row delete builds exactly this`, `one plan: the plan table's row delete builds exactly this`),
    W('plan-delete.mjs', [DELETE, SCENE])('D10', 'the React note forgets that a delete cannot be undone', `plans go to batch_delete_ad with forceAsync, which this command does not offer); a delete cannot be undone; what has been`, `plans go to batch_delete_ad with forceAsync, which this command does not offer); what has been`),

    // ---- plan-budget.mjs
    W('plan-budget.mjs', [BUDGET, SCENE])('B01', 'a 乘方 run on the React table builds the 全域 body', `overall?.style === 'react' ? reactBudgetBody(entries) : budgetBody(entries)`, `budgetBody(entries)`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B02', 'every run builds the React body', `overall?.style === 'react' ? reactBudgetBody(entries) : budgetBody(entries)`, `reactBudgetBody(entries)`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B03', 'the React body carries AdsData', `    return { UpdateBudgetInfos: budgetElements(entries, 'reactBudgetBody'), ForceAsync: entries.length > 10 };`, `    const list = budgetElements(entries, 'reactBudgetBody');\n    return { UpdateBudgetInfos: list, AdsData: list, ForceAsync: entries.length > 10 };`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B04', 'the React body asks for the asynchronous task', `    return { UpdateBudgetInfos: budgetElements(entries, 'reactBudgetBody'), ForceAsync: entries.length > 10 };`, `    return { UpdateBudgetInfos: budgetElements(entries, 'reactBudgetBody'), ForceAsync: true };`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B05', 'the editor-flag note is said on every Vue table', `overall?.table === 'vue' && overall.budgetEditorFlag === true`, `overall?.table === 'vue'`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B06', 'the editor-flag note is never said', `overall?.table === 'vue' && overall.budgetEditorFlag === true`, `false`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B07', 'the table is never chosen (no whitelist read)', `const overall = await chooseOverallBody(t, account, states, { command: 'plan-budget', difference: 'its row budget editor sends no AdsData, which the 全域 table\\'s does' });`, `const overall = null;`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B08', 'the result has no overallTable block', `                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),`, `                ...{},`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B09', 'the note is the one for the Vue table whatever the table', `addSceneNotes(outcome, states, sceneEntry(overall));`, `addSceneNotes(outcome, states, sceneEntry(null));`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B10', 'the notes of the two tables are swapped', `    if (info?.table === 'react') {`, `    if (info?.table !== 'react') {`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B11', 'the evidence of a React run is the 全域 one', `basis: overall?.style === 'react'`, `basis: false`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B12', 'the evidence of a Vue 乘方 run is the 全域 one', `                        : overall !== null`, `                        : false`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B13', 'the refusal of a mixed run does not say how the bodies differ', `difference: 'its row budget editor sends no AdsData, which the 全域 table\\'s does'`, `difference: 'it differs'`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B14', 'the React body takes eleven plans', `    if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_PLANS) throw new RangeError(\`\${name} takes 1 to \${MAX_PLANS} plans\`);`, `    if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_PLANS + 1) throw new RangeError(\`\${name} takes 1 to \${MAX_PLANS} plans\`);`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B15', 'the React note does not name the batch bar action of several plans', `the batch bar\\'s 预算 action (\`eU\` @275990 of the same page`, `the dialog (\`eU\` @275990 of the same page`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B16', 'the React evidence does not name the batch bar action of several plans', `for two to ten plans the batch bar\\'s 预算 action builds the list through the same builder`, `for two to ten plans the list is built`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B17', 'the help does not name the batch bar action of several plans', `and the batch bar\\'s 预算 action for two to ten plans (`, `and the dialog for two to ten plans (`),

    // ---- plan-roi.mjs
    W('plan-roi.mjs', [ROI, SCENE])('R01', 'a 乘方 run on the React table builds the 全域 body', `overall?.style === 'react' ? reactRoiBody(parts) : roiBody(parts)`, `roiBody(parts)`),
    W('plan-roi.mjs', [ROI, SCENE])('R02', 'every run builds the React body', `overall?.style === 'react' ? reactRoiBody(parts) : roiBody(parts)`, `reactRoiBody(parts)`),
    W('plan-roi.mjs', [ROI, SCENE])('R03', 'the React body puts value before ID', `return { UpdateRoi2Infos: [{ ID: id, value, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`, `return { UpdateRoi2Infos: [{ value, ID: id, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`),
    W('plan-roi.mjs', [ROI, SCENE])('R04', 'the React body spells deepExternalAction with a small d', `return { UpdateRoi2Infos: [{ ID: id, value, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`, `return { UpdateRoi2Infos: [{ ID: id, value, deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`),
    W('plan-roi.mjs', [ROI, SCENE])('R05', 'the React body leaves the items in the order given', `OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`, `OverallROICostItems: [...costItems] }] };`),
    W('plan-roi.mjs', [ROI, SCENE])('R06', 'the React body sorts the items as text', `OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`, `OverallROICostItems: [...costItems].sort() }] };`),
    W('plan-roi.mjs', [ROI, SCENE])('R07', 'the React body carries the scene', `return { UpdateRoi2Infos: [{ ID: id, value, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`, `return { UpdateRoi2Infos: [{ ID: id, value, AdlabScene: 1, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };`),
    W('plan-roi.mjs', [ROI, SCENE])('R08', 'the table is never chosen (no whitelist read)', `const overall = await chooseOverallBody(t, account, states, { command: 'plan-roi', difference: 'its ROI cell sends the ID first and DeepExternalAction, which the 全域 table\\'s cell does not' });`, `const overall = null;`),
    W('plan-roi.mjs', [ROI, SCENE])('R09', 'the result has no overallTable block', `                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),`, `                ...{},`),
    W('plan-roi.mjs', [ROI, SCENE])('R10', 'the note is the one for the Vue table whatever the table', `addSceneNotes(outcome, states, sceneEntry(overall));`, `addSceneNotes(outcome, states, sceneEntry(null));`),
    W('plan-roi.mjs', [ROI, SCENE])('R11', 'the notes of the two tables are swapped', `    if (info?.table === 'react') {`, `    if (info?.table !== 'react') {`),
    W('plan-roi.mjs', [ROI, SCENE])('R12', 'the evidence of a React run is the 全域 one', `basis: overall?.style === 'react'`, `basis: false`),
    W('plan-roi.mjs', [ROI, SCENE])('R13', 'the React note forgets that the type of value is open', `the type of \`value\` the page\\'s editor emits is not decided offline `, `the type of \`value\` is a number `),

    // ---- plan-convert-common.mjs: the two bodies, the upgrade info, the plan state, the accounts, the answer
    CC('C01', 'the upgrade body asks for scene 0', `{ ID: id, value, AdlabScene: 1, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [...items].sort((a, b) => a - b) }`, `{ ID: id, value, AdlabScene: 0, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [...items].sort((a, b) => a - b) }`),
    CC('C02', 'the downgrade body asks for scene 1', `{ ID: id, value, AdlabScene: 0, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [] }`, `{ ID: id, value, AdlabScene: 1, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [] }`),
    CC('C03', 'the goal type is another action', `export const OVERALL_DEEP_EXTERNAL_ACTION = 576;`, `export const OVERALL_DEEP_EXTERNAL_ACTION = 326;`),
    CC('C04', 'the upgrade body puts value before ID', `{ ID: id, value, AdlabScene: 1,`, `{ value, ID: id, AdlabScene: 1,`),
    CC('C05', 'the upgrade body leaves the items in the order given', `OverallROICostItems: [...items].sort((a, b) => a - b) }] };`, `OverallROICostItems: [...items] }] };`),
    CC('C06', 'the upgrade body sorts the items as text', `OverallROICostItems: [...items].sort((a, b) => a - b) }] };`, `OverallROICostItems: [...items].sort() }] };`),
    CC('C07', 'the downgrade body carries cost items', `AdlabScene: 0, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [] }] };`, `AdlabScene: 0, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [3, 4] }] };`),
    CC('C08', 'the upgrade body takes no items', `!Array.isArray(items) || items.length === 0 || !items.every((n) => Number.isSafeInteger(n))`, `!Array.isArray(items) || !items.every((n) => Number.isSafeInteger(n))`),
    CC('C09', 'a goal that is text is taken', `typeof id !== 'string' || id === '' || typeof value !== 'number' || !Number.isFinite(value)`, `typeof id !== 'string' || id === ''`),
    CC('C10', 'a scene that is neither 0 nor 1 is said to be missing', `return state.adlabScene === null || state.adlabScene === undefined ? '(no scene: the detail carries no adlabScene)'`, `return true ? '(no scene: the detail carries no adlabScene)'`),
    CC('C11', 'a scene problem is not in the scene text', `if (typeof state.sceneProblem === 'string') return`, `if (false) return`),
    CC('C12', 'every plan has an entry in the upgrade info', `const found = Object.hasOwn(map, id);`, `const found = true;`),
    CC('C13', 'the entry items keep the platform order', `out.items = [...raw].sort((a, b) => a - b);`, `out.items = [...raw];`),
    CC('C14', 'an entry about another plan is accepted', `if (entry.adId !== undefined && entry.adId !== null && String(entry.adId) !== id) throw`, `if (false) throw`),
    CC('C15', 'items that are not whole numbers are accepted', `if (!raw.every((n) => Number.isSafeInteger(n))) throw`, `if (false) throw`),
    CC('C16', 'items that are not a list are accepted', `if (!Array.isArray(raw)) throw`, `if (false) throw`),
    CC('C17', 'a map that is not an object is accepted', `if (!isObject(map)) throw`, `if (false) throw`),
    CC('C18', 'the shop flag of the entry is not read', `out.isUniPromShop = optionalBool(entry, 'isUniPromShop', what, at);`, `out.isUniPromShop = null;`),
    CC('C19', 'the multi-aweme flag of the entry is not read', `out.isUniPromShopMultiAweme = optionalBool(entry, 'isUniPromShopMultiAweme', what, at);`, `out.isUniPromShopMultiAweme = null;`),
    CC('C20', 'the bid type of the entry is not read', `out.smartBidType = optionalInt(entry, 'smartBidType', what, at);`, `out.smartBidType = null;`),
    CC('C21', 'the goal kind of the entry is not read', `out.marGoal = optionalInt(entry, 'marGoal', what, at);`, `out.marGoal = null;`),
    CC('C22', 'the upgrade-info query puts AdID first', `{ MarGoal: String(marGoal), AdID: id }`, `{ AdID: id, MarGoal: String(marGoal) }`),
    CC('C23', 'the upgrade-info path is another path', `export const UPGRADE_INFO_PATH = '/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad';`, `export const UPGRADE_INFO_PATH = '/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ads';`),
    CC('C24', 'the upgrade-info query asks for MarGoal 1 whatever the plan is', `{ MarGoal: String(marGoal), AdID: id }`, `{ MarGoal: '1', AdID: id }`, 'equivalent: the upgrade command asks only for a plan whose marGoal is 1 (every other kind is blocked before the read), so the literal 1 and the plan\'s own marGoal are the same value'),
    CC('C25', 'the account count is the number of creatives', `count: decidable ? accounts.size : 0`, `count: decidable ? creatives.length : 0`),
    CC('C26', 'a creative that names no account is left out of the count', `        if (uid === null) decidable = false;\n        else accounts.add(uid);`, `        if (uid !== null) accounts.add(uid);`),
    CC('C27', 'a plan with no creatives is decidable', `let decidable = creatives.length > 0;`, `let decidable = true;`),
    CC('C28', 'an account given as a number names none', `typeof v === 'string' && v !== '' ? v : Number.isSafeInteger(v) ? String(v) : null`, `typeof v === 'string' && v !== '' ? v : null`),
    CC('C29', 'an empty text names an account', `(typeof v === 'string' && v !== '' ? v : Number.isSafeInteger(v)`, `(typeof v === 'string' ? v : Number.isSafeInteger(v)`),
    CC('C30', 'the AnchorForbid limit type is another number', `const ANCHOR_FORBID = 1;`, `const ANCHOR_FORBID = 2;`),
    CC('C31', 'the AnchorForbid reason is not masked', `anchorForbid = typeof limit.reason === 'string' ? safeText(limit.reason, [id]) : '';`, `anchorForbid = typeof limit.reason === 'string' ? limit.reason : '';`),
    CC('C32', 'an AnchorForbid limit without a reason is no limit', `safeText(limit.reason, [id]) : '';`, `safeText(limit.reason, [id]) : null;`),
    CC('C33', 'a twin that is not an object is accepted', `if (twin !== undefined && twin !== null && !isObject(twin)) throw`, `if (false) throw`),
    CC('C34', 'the twin scene is not checked to be a whole number', `adlabScene: Number.isSafeInteger(twin.adlabScene) ? twin.adlabScene : null`, `adlabScene: twin.adlabScene`),
    CC('C35', 'no plan is a shop plan', `shopPlan: Boolean(info.uniPromShopId),`, `shopPlan: false,`),
    CC('C36', 'no plan has the multi flag', `multiFlag: Boolean(info.isMultiAwemeUid),`, `multiFlag: false,`),
    CC('C37', 'the schedule type is not read', `scheduleType: Number.isSafeInteger(info.scheduleType) ? info.scheduleType : null,`, `scheduleType: null,`),
    CC('C38', 'the start time is not read', `startSeconds: digitsOrNull(info.startTime),`, `startSeconds: null,`),
    CC('C39', 'the end time is not read', `endSeconds: digitsOrNull(info.endTime),`, `endSeconds: null,`),
    CC('C40', 'the creatives of the plan detail are not looked at', `awemeSpread: awemeSpreadOf(info.createMultiProductsCreative),`, `awemeSpread: awemeSpreadOf(undefined),`),
    CC('C41', 'the edit form detail of another plan is accepted', `if (String(info.id) !== id) throw`, `if (false) throw`),
    CC('C42', 'creatives that are not a list in the edit form detail are accepted', `if (list !== undefined && list !== null && !Array.isArray(list)) throw`, `if (false) throw`),
    CC('C43', 'the edit form detail is asked without the page query', `adDetailQuery(id)`, `{ adId: id }`),
    CC('C44', 'an edit permission that is not stated is not a lock', `} else if (state.flags.edit.allowed !== true) {`, `} else if (false) {`),
    CC('C45', 'an AnchorForbid limit does not block', `if (state.anchorForbid !== null) {`, `if (false) {`),
    CC('C46', 'an answer without a results list is no anomaly', `if (!Array.isArray(results) || results.length === 0) extra.push(`, `if (false) extra.push(`),
    CC('C47', 'an answer with two results is no anomaly', `else if (results.length !== 1) extra.push(`, `else if (results.length > 2) extra.push(`),
    CC('C48', 'an answer with an anomaly stays trustworthy', `return { ...parsed, anomalies: [...parsed.anomalies, ...extra], trustworthy: false };`, `return { ...parsed, anomalies: [...parsed.anomalies, ...extra] };`),

    // ---- plan-upgrade-overall.mjs
    U('U01', 'any --from is accepted', `if (opts.from !== undefined && opts.from !== 'uni') throw usageError(`, `if (false) throw usageError(`),
    U('U02', 'an agreement target may ask for any "to"', `if (t.to !== 'overall') throw usageError(`, `if (false) throw usageError(`),
    U('U03', 'an agreement target may approve any "from"', `if (t.from !== null && t.from !== 'uni') throw usageError(`, `if (false) throw usageError(`),
    U('U04', 'an agreement and --id may be given together', `if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');`, `if (false) throw usageError('give --agreement or --id/--from, not both');`),
    U('U05', '--roi is ignored', `const roi = opts.roi === undefined ? null : parseRoi(opts.roi, { label: '--roi' });`, `const roi = null;`),
    U('U06', 'two plans are taken', `parseIdList(opts.id, { name: 'id', max: 1 })`, `parseIdList(opts.id, { name: 'id', max: 2 })`),
    U('U07', 'the goal of --roi is not the goal sent', `if (roi !== null) return { text: roi.text, number: roi.number, from: '--roi', problem: null };`, `if (false) return { text: roi.text, number: roi.number, from: '--roi', problem: null };`),
    U('U08', 'a goal of 0 is kept', `if (text === '0') return { text: text, number: 0,`, `if (false) return { text: text, number: 0,`),
    U('U09', 'a plan without a goal is not blocked for it', `if (text === null) return { text: null, number: null, from: own, problem:`, `if (false) return { text: null, number: null, from: own, problem:`),
    U('U10', 'a goal that cannot be written exactly is sent', `if (String(number) !== text) return { text, number: null,`, `if (false) return { text, number: null,`),
    U('U11', 'the whitelist flag is not asked for', `    if (entry !== true) {`, `    if (false) {`),
    U('U12', 'an absent whitelist flag is enough', `    if (entry !== true) {`, `    if (entry === false) {`),
    U('U13', 'a deleted plan is not blocked', `if (state.deleted) reasons.push(`, `if (false) reasons.push(`),
    U('U14', 'a plan of another kind is not blocked', `    if (state.marGoal !== MAR_GOAL_PRODUCT) {`, `    if (false) {`),
    U('U15', 'a scene that cannot be read is not blocked', `    if (typeof state.sceneProblem === 'string') {`, `    if (false) {`),
    U('U16', 'a plan the detail places nowhere is not blocked', `    if (unplaced !== null) {`, `    if (false) {`),
    U('U17', 'a 放量 plan is not blocked', `    if (state.smartBidType !== CUSTOM) {`, `    if (false) {`),
    U('U18', 'a 乘方 twin is not blocked', `    if (state.brother !== null && state.brother.adlabScene === 1) {`, `    if (false) {`),
    U('U19', 'a twin of any scene blocks', `state.brother !== null && state.brother.adlabScene === 1`, `state.brother !== null`),
    U('U20', 'the platform edit lock does not block', `reasons.push(...editLockReasons(state, '升级乘方',`, `[].push(...editLockReasons(state, '升级乘方',`),
    U('U21', 'the platform lock on the ROI goal does not block', `    if (state.roiEditable === false) {`, `    if (false) {`),
    U('U22', 'a lock on the ROI goal that is not stated is not a lock', `    } else if (state.roiEditable !== true) {`, `    } else if (false) {`),
    U('U23', 'the goal problem does not block', `if (goal.problem !== null) reasons.push(goal.problem);`, `if (false) reasons.push(goal.problem);`),
    U('U24', 'an upgrade info without the plan does not block as such', `    if (!info.found) {`, `    if (false) {`),
    U('U25', 'an empty map is worded as an answer with other entries', `reasons.push(info.mapEntries === 0`, `reasons.push(info.mapEntries === 99`),
    U('U26', 'an entry without items does not block', `    if (info.items === null || info.items.length === 0) {`, `    if (false) {`),
    U('U27', 'a shop plan does not block', `    if (info.isUniPromShop === true) {`, `    if (false) {`),
    U('U28', 'a multi-抖音号 shop plan does not block', `    if (info.isUniPromShopMultiAweme === true) {`, `    if (false) {`),
    U('U29', 'a bid type other than 控成本 in the upgrade info does not block', `    if (info.smartBidType !== null && info.smartBidType !== CUSTOM) {`, `    if (false) {`),
    U('U30', 'a goal kind other than 推商品 in the upgrade info does not block', `    if (info.marGoal !== null && info.marGoal !== MAR_GOAL_PRODUCT) {`, `    if (false) {`),
    U('U31', 'the long confirm text is said for the short case', `&& (state.marGoal === 2 || live)`, `&& (state.marGoal === 2 || !live)`),
    U('U32', 'the note that nothing is started is not said', `            extraNotes.push(NOT_STARTED_NOTE);`, `            void NOT_STARTED_NOTE;`),
    U('U33', 'the note about the suggested goal is never said', `if (accountFlags[COMMISSION_FREE_FLAG] !== true && goal.from !== '--roi') {`, `if (false) {`),
    U('U34', 'the note about the suggested goal is said with --roi too', `!== true && goal.from !== '--roi') {`, `!== true) {`),
    U('U35', 'the note about a goal that is not compared is not said', `if (ownGoal !== null && target.roi !== null && ownGoal !== target.roi.text) {`, `if (false) {`),
    U('U36', 'the note about a plan that turned on is not said', `if (lastRow !== null && state.switch === 'off' && lastRow.switch === 'on') {`, `if (false) {`),
    U('U37', 'the note about a plan that turned on is said for a plan that was on', `if (lastRow !== null && state.switch === 'off' && lastRow.switch === 'on') {`, `if (lastRow !== null && lastRow.switch === 'on') {`),
    U('U38', 'a deleted 乘方 plan needs no change', `const noChange = isOverallPlan(state) && !state.deleted;`, `const noChange = isOverallPlan(state);`),
    U('U39', 'the upgrade info is read for a blocked plan', `if (!noChange && early.length === 0) {`, `if (!noChange) {`),
    U('U40', 'the upgrade info is read for a plan that is a 乘方 plan already', `if (!noChange && early.length === 0) {`, `if (early.length === 0) {`),
    U('U41', 'the items are the detail\'s own', `const items = actionable ? info.items : null;`, `const items = actionable ? state.overallRoiCostItems : null;`),
    U('U42', 'the goal is not checked in the read-back', `matches: (row) => goalOfRow(row) === goal.text,`, `matches: () => true,`),
    U('U43', 'the items are not checked in the read-back', `matches: (row) => Array.isArray(row.overallRoiCostItems) && row.overallRoiCostItems.length > 0,`, `matches: () => true,`),
    U('U44', 'the read-back is not patient', `verify: patientVerify(readBackOnce, stillBefore, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { readBackReads = n; } }),`, `verify: async (asked) => { const map = await readBackOnce(asked); readBackReads = 1; return map; },`),
    U('U45', 'the read-back never waits', `const stillBefore = (p, observed) => observed !== undefined && sceneText(observed) === p.current && sceneText(observed) !== p.desired;`, `const stillBefore = () => false;`),
    U('U46', 'the read-back waits after a refusal too', `refused: () => refusal.refused,`, `refused: () => false,`),
    U('U47', 'the run offers a restore', `restorable: false, maxTargets: 1,`, `restorable: true, maxTargets: 1,`),
    U('U48', 'the verdict reads the scene number, not the scene text', `readValue: (row) => sceneText(row),`, `readValue: (row) => row.scene,`),
    U('U49', 'the request carries another goal than the one previewed', `upgradeBody({ id: accepted[0].id, value: goal.number, items })`, `upgradeBody({ id: accepted[0].id, value: 1, items })`),
    U('U50', 'the compare-and-set re-read answers a constant', `conflictCheck: async () => sceneText(await readConvertState(t, account, target.id)),`, `conflictCheck: async () => 'uni',`),
    U('U51', 'the approved scene is ignored', `approvedCurrent: target.from === null ? undefined : target.from,`, `approvedCurrent: undefined,`),
    U('U52', 'the result has no evidence', `evidence: describedIds.length ? {`, `evidence: false ? {`),
    U('U53', 'the result says the plan is started', `startsPausedPlan: false,`, `startsPausedPlan: true,`),
    U('U54', 'the way back names the wrong command', `plan-downgrade-uni --id \${state.id} --roi <净成交ROI目标> --from overall`, `plan-upgrade-overall --id \${state.id} --roi <净成交ROI目标> --from overall`),
    U('U55', 'the result does not say the account\'s table flag', `[OVERALL_LIST_FLAG]: flagValue(flags, OVERALL_LIST_FLAG)`, `[OVERALL_LIST_FLAG]: null`),
    U('U56', 'the result has no platformEffects', `platformEffects: effects,`, `platformEffects: [],`),
    U('U57', 'the read-back always says the items are the ones sent', `itemsAsSent: items === null ? null : sameItems(lastRow.overallRoiCostItems, items),`, `itemsAsSent: true,`),
    U('U58', 'the read-back always says how many reads it took', `...(readBackReads > 1 ? { reads: readBackReads } : {}),`, `reads: readBackReads,`),
    U('U59', 'the account option is not checked first', `    checkAccountOption(opts);\n    const [target] = targetsOf(opts);`, `    const [target] = targetsOf(opts);`),
    U('U60', 'the preview does not say what a run would do', `previewDetail: \`a run sends ONE update_uni_promotion_roi request that upgrades this plan in place`, `previewDetail: \`a run sends a request that upgrades this plan in place`),
    U('U61', 'the goal type is expected to stay (a watched field)', `const EXPECT_FIELDS = ['deepExternalAction', 'adDeliveryType', 'adDeliveryName', 'modifyTime'];`, `const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];\nWATCH_FIELDS.push('deepExternalAction');`),
    U('U62', 'the modifyTime is a watched field', `const EXPECT_FIELDS = ['deepExternalAction', 'adDeliveryType', 'adDeliveryName', 'modifyTime'];`, `const EXPECT_FIELDS = ['deepExternalAction', 'adDeliveryType', 'adDeliveryName'];\nWATCH_FIELDS.push('modifyTime');`),
    U('U63', 'a change of name is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    U('U64', 'a change of budget is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    U('U65', 'a change of budgetMode is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    U('U66', 'a change of budgetModeView is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    U('U67', 'a change of smartBidType is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    U('U68', 'a change of adOptType is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    U('U69', 'a change of scheduleType is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'startSeconds', 'endSeconds'];`),
    U('U70', 'a change of startSeconds is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'endSeconds'];`),
    U('U71', 'a change of endSeconds is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds'];`),

    U('U72', 'the goal of a plan that needs no write is looked at all the same (a 乘方 plan with an odd goal fails the run)', `const goal = noChange ? { text: null, number: null, from: null, problem: null } : goalOf(state, target.roi);`, `const goal = goalOf(state, target.roi);`),
    U('U73', 'the goal of a 乘方 plan that needs no write is read strictly for the note (an odd goal fails the run)', `const ownGoal = noChange && target.roi !== null ? readableGoalText(state) : null;`, `const ownGoal = noChange && target.roi !== null ? roiText(state, \`计划 \${state.id} 的ROI目标\`) : null;`),

    // ---- plan-downgrade-uni.mjs
    D('G01', '--roi is not required', `if (opts.roi === undefined) {`, `if (false) {`),
    D('G02', 'any --from is accepted', `if (opts.from !== undefined && opts.from !== 'overall') throw usageError(`, `if (false) throw usageError(`),
    D('G03', 'an agreement target may ask for any "to"', `if (t.to !== 'uni') throw usageError(`, `if (false) throw usageError(`),
    D('G04', 'an agreement target may approve any "from"', `if (t.from !== null && t.from !== 'overall') throw usageError(`, `if (false) throw usageError(`),
    D('G05', 'an agreement and --id may be given together', `if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');`, `if (false) throw usageError('give --agreement or --id/--from, not both');`),
    D('G06', 'two plans are taken', `parseIdList(opts.id, { name: 'id', max: 1 })`, `parseIdList(opts.id, { name: 'id', max: 2 })`),
    D('G07', 'a deleted plan is not blocked', `if (state.deleted) reasons.push(`, `if (false) reasons.push(`),
    D('G08', 'a plan of another kind is not blocked', `    if (state.marGoal !== MAR_GOAL_PRODUCT) {`, `    if (false) {`),
    D('G09', 'a scene that cannot be read is not blocked', `    if (typeof state.sceneProblem === 'string') {`, `    if (false) {`),
    D('G10', 'a plan the detail places nowhere is not blocked', `    if (unplaced !== null) {`, `    if (false) {`),
    D('G11', 'a 乘方 全店托管 plan with several 抖音号 is not blocked', `    if (state.shopPlan && state.multiFlag) {`, `    if (false) {`),
    D('G12', 'a shop plan OR a multi plan counts as a shop plan with several 抖音号', `    if (state.shopPlan && state.multiFlag) {`, `    if (state.shopPlan || state.multiFlag) {`),
    D('G13', 'the platform edit lock does not block', `reasons.push(...editLockReasons(state, '切换为全域投放',`, `[].push(...editLockReasons(state, '切换为全域投放',`),
    D('G14', 'a spread that cannot be told does not block', `    if (!spread.decidable) {`, `    if (false) {`),
    D('G15', 'two accounts do not block', `    if (spread.count > 1) {`, `    if (spread.count > 2) {`),
    D('G16', 'a shop plan with several 抖音号 is also read for its accounts', `        if (!noChange && !shopMulti) {`, `        if (!noChange) {`),
    D('G17', 'the second read is made for a plan that is blocked anyway', `            } else if (early.length === 0) {`, `            } else {`),
    D('G18', 'the second read is never made', `            } else if (early.length === 0) {`, `            } else if (false) {`),
    D('G19', 'a deleted 全域 plan needs no change', `const noChange = isUniPlan(state) && !state.deleted;`, `const noChange = isUniPlan(state);`),
    D('G20', 'the goal is not checked in the read-back', `matches: (row) => goalOfRow(row) === goal.text,`, `matches: () => true,`),
    D('G21', 'the cost items are not checked in the read-back', `matches: (row) => Array.isArray(row.overallRoiCostItems) && row.overallRoiCostItems.length === 0,`, `matches: () => true,`),
    D('G22', 'the read-back is not patient', `verify: patientVerify(readBackOnce, stillBefore, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { readBackReads = n; } }),`, `verify: async (asked) => { const map = await readBackOnce(asked); readBackReads = 1; return map; },`),
    D('G23', 'the read-back never waits', `const stillBefore = (p, observed) => observed !== undefined && sceneText(observed) === p.current && sceneText(observed) !== p.desired;`, `const stillBefore = () => false;`),
    D('G24', 'the read-back waits after a refusal too', `refused: () => refusal.refused,`, `refused: () => false,`),
    D('G25', 'the run offers a restore', `restorable: false, maxTargets: 1,`, `restorable: true, maxTargets: 1,`),
    D('G26', 'the verdict reads the scene number, not the scene text', `readValue: (row) => sceneText(row),`, `readValue: (row) => row.scene,`),
    D('G27', 'the request carries another goal than the one previewed', `downgradeBody({ id: accepted[0].id, value: goal.number })`, `downgradeBody({ id: accepted[0].id, value: 1 })`),
    D('G28', 'the compare-and-set re-read answers a constant', `conflictCheck: async () => sceneText(await readConvertState(t, account, target.id)),`, `conflictCheck: async () => 'overall',`),
    D('G29', 'the approved scene is ignored', `approvedCurrent: target.from === null ? undefined : target.from,`, `approvedCurrent: undefined,`),
    D('G30', 'the result has no evidence', `evidence: describedIds.length ? {`, `evidence: false ? {`),
    D('G31', 'the result does not say how the accounts were counted', `                awemeCheck,\n`, ``),
    D('G32', 'the accounts of the plan detail are said to come from the edit form', `awemeCheck = { read: 'ad-detail-plus', ...state.awemeSpread };`, `awemeCheck = { read: 'adDetail', ...state.awemeSpread };`),
    D('G33', 'the note about a plan that turned on is not said', `if (lastRow !== null && state.switch === 'off' && lastRow.switch === 'on') {`, `if (false) {`),
    D('G34', 'the note about a plan that turned on is said for a plan that was on', `if (lastRow !== null && state.switch === 'off' && lastRow.switch === 'on') {`, `if (lastRow !== null && lastRow.switch === 'on') {`),
    D('G35', 'the result has no platformEffects', `platformEffects: platformEffects(),`, `platformEffects: [],`),
    D('G36', 'the way back names the wrong command', `plan-upgrade-overall --id \${state.id} --from uni`, `plan-downgrade-uni --id \${state.id} --from uni`),
    D('G37', 'the read-back always says how many reads it took', `...(readBackReads > 1 ? { reads: readBackReads } : {}),`, `reads: readBackReads,`),
    D('G38', 'the account option is not checked first', `    checkAccountOption(opts);\n    const [target] = targetsOf(opts);`, `    const [target] = targetsOf(opts);`),
    D('G39', 'the preview does not say what a run would do', `previewDetail: \`a run sends ONE update_uni_promotion_roi request that switches`, `previewDetail: \`a run sends a request that switches`),
    D('G40', 'a plan with one account in many creatives counts them', `    if (spread.count > 1) {`, `    if (spread.elements > 1) {`),
    D('G41', 'the platform lock on the ROI goal is not one of the conditions: it is made one', `reasons.push(...editLockReasons(state, '切换为全域投放',`, `if (state.roiEditable === false) reasons.push('the ROI goal is locked'); reasons.push(...editLockReasons(state, '切换为全域投放',`),
    D('G42', 'a change of name is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    D('G43', 'a change of budget is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    D('G44', 'a change of budgetMode is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    D('G45', 'a change of budgetModeView is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    D('G46', 'a change of smartBidType is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    D('G47', 'a change of adOptType is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'scheduleType', 'startSeconds', 'endSeconds'];`),
    D('G48', 'a change of scheduleType is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'startSeconds', 'endSeconds'];`),
    D('G49', 'a change of startSeconds is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'endSeconds'];`),
    D('G50', 'a change of endSeconds is not watched', `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];`, `const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds'];`),

    // ---- after the two reviews (2026-10-10): the page's whole redirect rule, flags read before the write, the locks a detail does not state, the enumeration of the cost items, the shop test, a plan read as deleted, the words
    T('T23', 'only pmc_overall_list_v2 decides the table (the other five flags of the page\'s redirect are ignored)', `const flagsTrue = REDIRECT_FLAGS.filter((name) => redirectFlags[name] === true);`, `const flagsTrue = [OVERALL_LIST_FLAG].filter((name) => redirectFlags[name] === true);`),
    T('T24', 'the redirect flag isHitPreventAccountStop is not tested', `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`, `Object.freeze([OVERALL_LIST_FLAG, 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`),
    T('T25', 'the redirect flag isHitOverallProductView is not tested', `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`, `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`),
    T('T26', 'the redirect flag Hit24PurPayROI is not tested', `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`, `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'create_ad_migrate_product', 'create_ad_migrate_live'])`),
    T('T27', 'the redirect flag create_ad_migrate_product is not tested', `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`, `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_live'])`),
    T('T28', 'the redirect flag create_ad_migrate_live is not tested', `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live'])`, `Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product'])`),
    T('T29', 'a redirect flag that is a number is read as not true (the changed answer is not noticed)', `const redirectFlags = Object.fromEntries(REDIRECT_FLAGS.map((name) => [name, flagValue(flags, name)]));`, `const redirectFlags = Object.fromEntries(REDIRECT_FLAGS.map((name) => [name, flags.has(name) ? flags.get(name) === true : null]));`),
    T('T30', 'the result block leaves out the flags that decided', `flagValue: info.flagValue, via: info.via, decidedBy: info.via[0] ?? null,`, `flagValue: info.flagValue, decidedBy: info.via[0] ?? null,`),
    T('T31', 'the refusal of a mixed run names pmc_overall_list_v2 whatever flag decided', `the React page (\${viaWords(table)}) and \${difference}: \``, `the React page (\${table.flag} true) and \${difference}: \``),
    T('T32', 'the reason for another flag says the list flag is false when it is absent and the reverse', `(\${info.flag} is \${info.flagValue === false ? 'false' : 'not in the whitelist'})`, `(\${info.flag} is \${info.flagValue === false ? 'not in the whitelist' : 'false'})`),
    T('T33', 'the Vue reason does not say the A/B variable was read and is off', `: \`and the A/B variable \${REDIRECT_AB_VARIABLE}, the seventh test, which user/info holds, is not on version 1 on this account (read once for this run)\`);`, `: 'and nothing else is tested');`),
    T7('T34', 'the help does not say that user/info is read for the variable', `and when none of those six flags is true the run reads user/info once more (the account alone in the query, as the creation reads it) for the variable:`, `and when none of those six flags is true the run reads nothing more for the variable:`),
    T('T35', 'the help says the list flag alone chooses the React page', `true on any of \${REDIRECT_FLAGS.join(', ')} is the React page`, `true on \${OVERALL_LIST_FLAG} is the React page`),
    T('T36', 'the Vue reason does not list the other flags', `none of the other flags the page's redirect tests is true either (\${REDIRECT_FLAGS.slice(1).join(', ')}), `, `none of the other flags the page's redirect tests is true either, `),
    T('T37', 'the React reason for several flags says "is" for them all', `\${info.via.length > 1 ? 'are' : 'is'} true on this account\${listSaid}`, `is true on this account\${listSaid}`),

    // ---- overall-table.mjs: the SEVENTH test of the page's redirect, the A/B variable qianchuan-chengfang-education-survey on version 1 (user/info's abInfo.parameters)
    T7('T40', 'the variable is never asked: the six flags alone decide, as before', `return overallTableFrom(flags, abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1));`, `return byFlags;`),
    T7('T41', 'user/info is read although a flag already decides', `    if (byFlags.via.length > 0) return byFlags;`, `    if (byFlags.via.length > 0) { await readUserInfo(t, account); return byFlags; }`),
    T7('T42', 'user/info is read twice for a run', `abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1)`, `abVariableIs((await readUserInfo(t, account), await readUserInfo(t, account)), REDIRECT_AB_VARIABLE, 1)`),
    T7('T43', 'the variable is asked for another version', `abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1)`, `abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 2)`),
    T7('T44', 'the variable is read as off whatever user/info says', `abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1)`, `(await readUserInfo(t, account), false)`),
    T7('T45', 'the table does not use the reading of the variable', `table: tableOfTests(flagsTrue.length > 0, surveyOn),`, `table: tableOfTests(flagsTrue.length > 0, null),`),
    T7('T46', 'a reading of the variable that is off is taken for on', `(flagTrue || surveyOn === true ? 'react' : 'vue')`, `(flagTrue || surveyOn !== null ? 'react' : 'vue')`),
    T7('T47', 'the variable is not one of the tests of the shared decision', `(flagTrue || surveyOn === true ? 'react' : 'vue')`, `(flagTrue ? 'react' : 'vue')`),
    T7('T48', '`via` leaves the variable out', `via: [...(surveyOn === true ? [REDIRECT_AB_VARIABLE] : []), ...flagsTrue],`, `via: [...flagsTrue],`),
    T7('T49', '`via` names the variable after the flags (the page tests it first)', `via: [...(surveyOn === true ? [REDIRECT_AB_VARIABLE] : []), ...flagsTrue],`, `via: [...flagsTrue, ...(surveyOn === true ? [REDIRECT_AB_VARIABLE] : [])],`),
    T7('T50', 'the block does not keep what was read of the variable', `abVariable: surveyOn === null ? null : { name: REDIRECT_AB_VARIABLE, version1: surveyOn },`, `abVariable: null,`),
    T7('T51', 'the block says the variable was on whatever was read', `{ name: REDIRECT_AB_VARIABLE, version1: surveyOn }`, `{ name: REDIRECT_AB_VARIABLE, version1: true }`),
    T7('T52', 'the block never says which test decided', `decidedBy: info.via[0] ?? null,`, `decidedBy: null,`),
    T7('T53', 'the block names the last of the tests that were true as the one that decided', `decidedBy: info.via[0] ?? null,`, `decidedBy: info.via.at(-1) ?? null,`),
    T7('T54', 'the block leaves out what was read of the variable', `decidedBy: info.via[0] ?? null, abVariable: info.abVariable,`, `decidedBy: info.via[0] ?? null,`),
    T7('T55', 'a mixed run is not refused when the variable decides', `if (style === 'react' && others.length > 0) {`, `if (style === 'react' && others.length > 0 && !table.via.includes(REDIRECT_AB_VARIABLE)) {`),
    T7('T56', 'the words of the tests say the variable is true like a flag', `parts.push(`+"`${REDIRECT_AB_VARIABLE} is on version 1`"+`);`, `parts.push(`+"`${REDIRECT_AB_VARIABLE} true`"+`);`),
    T7('T57', 'the words of the tests leave the flags out when the variable is named', `if (flagNames.length > 0) parts.push(`, `if (flagNames.length > 0 && parts.length === 0) parts.push(`),
    T7('T58', 'the reason of the variable is the flag\'s', `if (info.via.length === 1 && info.via[0] === REDIRECT_AB_VARIABLE) {`, `if (false) {`),
    T7('T59', 'the Vue reason says the variable was not asked although it was', `+ (info.abVariable === null`, `+ (true`),
    T7('T60', 'the help says nothing of the variable', `(version 1), which the whitelist does not hold but user/info does (abInfo.parameters)):`, `):`),
    // the A/B variable's test (abVariableIs, shared with the creation: its own tests are the creation's reads and the seven-test file)
    TA('T61', 'any version of the variable sends the page to the React table', `&& !Array.isArray(entry) && entry.version === version;`, `&& !Array.isArray(entry);`),
    TA('T62', 'the variable is the first parameter, whatever its name', `const entry = Object.hasOwn(parsed, name) ? parsed[name] : undefined;`, `const entry = Object.values(parsed)[0];`),
    TA('T63', 'an abInfo of another shape is taken for none', `if (typeof ab !== 'object' || Array.isArray(ab)) throw mismatch(what,`, `if (false) throw mismatch(what,`),
    TA('T64', 'a parameters text that is not text is read as JSON all the same', `if (typeof text !== 'string') throw mismatch(what,`, `if (false) throw mismatch(what,`),
    TA('T65', 'parameters that are not JSON mean no variable', `throw mismatch(what, '"abInfo.parameters" is not valid JSON');`, `return false;`),
    TA('T66', 'parameters that are not a JSON object mean no variable', `throw mismatch(what, '"abInfo.parameters" is not a JSON object');`, `return false;`),
    TA('T67', 'the plan writes decide by the six flags alone again (the table is read from the whitelist only)', `    const table = await readOverallTable(t, account);`, `    const table = overallTableFrom(await readWhitelist(t, account));`),
    TC('T68', 'the creation decides by the six flags alone again', `flags.table = tableOfTests(REDIRECT_FLAGS.some((name) => flags[name]), flags.educationSurvey);`, `flags.table = REDIRECT_FLAGS.some((name) => flags[name]) ? 'react' : 'vue';`),
    // the read of user/info (create-reads.mjs readUserInfo, the creation's own start-up request)
    Y('Y01', 'user/info is asked in the plan-table app\'s form, with the gfversion as well as the account (a choice of this tool, pinned so that a change is a decision — the answer is the same text)', `accountGet(site, { aavid: account.aavid }, PATHS.userInfo)`, `accountGet(site, account, PATHS.userInfo)`),
    Y('Y02', 'the creation\'s account facts do not keep user/info for the picker and the flags', `if (keep !== null) keep.info = info;`, `if (keep !== null) keep.info = {};`),
    // ---- user/info that fails is never swallowed (the independent review of f586adc, fidelity S1: the login gone, a lost connection, an answer without data)
    T7('T69', 'a login that is gone, met reading user/info, falls back to the Vue bodies', `return overallTableFrom(flags, abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1));`, `try { return overallTableFrom(flags, abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1)); } catch (err) { if (err?.code === 'SESSION_EXPIRED') return overallTableFrom(flags, false); throw err; }`),
    T7('T70', 'a lost connection, met reading user/info, falls back to the Vue bodies', `return overallTableFrom(flags, abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1));`, `try { return overallTableFrom(flags, abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1)); } catch (err) { if (err?.code === 'CDP_CLOSED') return overallTableFrom(flags, false); throw err; }`),
    Y('Y03', 'an answer of user/info without data is read as an empty object', `return objectField(await readJson(t, site, accountGet(site, { aavid: account.aavid }, PATHS.userInfo), { what }), 'data', what);`, `return (await readJson(t, site, accountGet(site, { aavid: account.aavid }, PATHS.userInfo), { what })).data ?? {};`),
    // ---- the words of the decision (the independent review of f586adc, fidelity S2-S5): what is known and what is not
    T7('T71', 'the header cites another place for the third test of the same seven', `qc-pmc async-main.7592535af6.js @211254`, `qc-pmc async-main.7592535af6.js @211255`),
    T7('T72', 'the header says the variable-only path was seen on a live account', `has never been seen on a live account: the account of 2026-10-09 / 10 has the flag AND the variable`, `has been seen on a live account: the account of 2026-10-09 / 10 has the flag AND the variable`),
    T7('T73', 'the help leaves the strictness about abInfo.parameters out', `An abInfo.parameters that the page would read as an empty table`, `An abInfo.parameters`),
    T7('T74', 'the help does not say the strictness is on purpose', `stricter than the page, on purpose, because the table is then not known`, `as the page does`),
    T('T75', 'the Vue branch says six tests, not seven', `none of the seven tests of the page\'s redirect is true:`, `none of the six flags of the page\'s redirect is true:`),
    T('T76', 'the Vue branch leaves the variable out', `is not on version 1 and none of \${REDIRECT_FLAGS.join(', ')} is true\`;`, `is not on version 1\`;`),
    Y('Y04', 'the JSDoc of readUserInfo calls user/info the page\'s own start-up request again', `GET user/info: the creation app\'s start-up request`, `GET user/info: the page\'s own START-UP request`),
    D('D12', 'the help names the one flag again for the detail page', `the React detail page when any of the seven tests of the page\'s redirect is true`, `the React detail page on an account whose whitelist flag pmc_overall_list_v2 is true`),
    D('D13', 'the header names the one flag again for the detail page', `pmc_overall_list_v2 is true on this account, and it is one of the seven tests that redirect`, `the flag pmc_overall_list_v2 true redirects`),
    // ---- the second look at the words (the verification review of caba128, V2-V5)
    T7('T77', 'the reason of the variable-only table leaves the unseen clause out', `, whose requests this run builds\${unseenWords(info)}\`;`, `, whose requests this run builds\`;`),
    T7('T78', 'the unseen clause is said of a table a flag decided', `(info.table === 'react' && info.via.length === 1 && info.via[0] === REDIRECT_AB_VARIABLE ? \` \${VARIABLE_ONLY_UNSEEN}\` : '')`, `(info.table === 'react' ? \` \${VARIABLE_ONLY_UNSEEN}\` : '')`),
    T7('T79', 'the unseen clause says less', `(from the saved page code; this path has not been seen on a live account)'`, `(from the saved page code)'`),
    M('plan-switch.mjs', [SURVEY])('T80', 'the React note of plan-switch leaves the unseen clause out', `React page (\${viaWords(info)})\${unseenWords(info)}: `, `React page (\${viaWords(info)}): `),
    M('plan-delete.mjs', [SURVEY])('T81', 'the React note of plan-delete leaves the unseen clause out', `React page (\${viaWords(info)})\${unseenWords(info)}: `, `React page (\${viaWords(info)}): `),
    M('plan-budget.mjs', [SURVEY])('T82', 'the React note of plan-budget leaves the unseen clause out', `React page (\${viaWords(info)})\${unseenWords(info)}: `, `React page (\${viaWords(info)}): `),
    M('plan-roi.mjs', [SURVEY])('T83', 'the React note of plan-roi leaves the unseen clause out', `React page (\${viaWords(info)})\${unseenWords(info)}: `, `React page (\${viaWords(info)}): `),
    T7('T84', 'the header says the React remote tests the six flags in the Vue host\'s order', `the same six flags in another order`, `the six flags in this order`),
    T7('T85', 'the header says all three installs of $getVarSync carry the guard', `and the React remote WITHOUT the guard`, `and the React remote`),
    T7('T86', 'the comment of WHITELIST_PATH calls the account alone the page\'s form', `The account alone in the query is the creation app\'s start-up form; the plan-table app sends aavid + gfversion and gets the same answer (captures of 2026-09-28).`, `The page sends the account alone.`),
    T7('T87', 'the comment of readWhitelist calls the account alone the page\'s own form', `One get-whitelist request, the creation app\'s start-up form`, `One get-whitelist request, the page\'s own start-up form`),
    T7('T88', 'the help leaves the values that are not a text out of the strictness', `, and so does a value that is not a text at all (a number, or an object, which the page would use as its table as it is)`, ``),
    W('plan-switch.mjs', [SWITCH, SCENE])('S13', 'the React note of plan-switch names pmc_overall_list_v2 whatever flag decided', `React page (\${viaWords(info)})`, `React page (pmc_overall_list_v2 true)`),
    W('plan-delete.mjs', [DELETE, SCENE])('D11', 'the React note of plan-delete names pmc_overall_list_v2 whatever flag decided', `React page (\${viaWords(info)})`, `React page (pmc_overall_list_v2 true)`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B18', 'the React note of plan-budget names pmc_overall_list_v2 whatever flag decided', `React page (\${viaWords(info)})`, `React page (pmc_overall_list_v2 true)`),
    W('plan-roi.mjs', [ROI, SCENE])('R14', 'the React note of plan-roi names pmc_overall_list_v2 whatever flag decided', `React page (\${viaWords(info)})`, `React page (pmc_overall_list_v2 true)`),
    W('plan-roi.mjs', [ROI, SCENE])('R15', 'a 乘方 plan whose detail has no list is not blocked', `if (isOverallPlan(state) && state.overallRoiCostItems === null) {`, `if (false) {`),
    W('plan-roi.mjs', [ROI, SCENE])('R16', 'every plan whose detail has no list is blocked (a 全域 plan too)', `if (isOverallPlan(state) && state.overallRoiCostItems === null) {`, `if (state.overallRoiCostItems === null) {`),
    W('plan-roi.mjs', [ROI, SCENE])('R17', 'the state block shows an empty scope for a 乘方 plan whose detail has no list', `(s.marGoal === MAR_GOAL_LIVE || isOverallPlan(s)) && s.overallRoiCostItems === null ? null : sortedCostItems(s)`, `s.marGoal === MAR_GOAL_LIVE && s.overallRoiCostItems === null ? null : sortedCostItems(s)`),
    W('plan-budget.mjs', [BUDGET, SCENE])('B19', 'the help says again that the whitelist editor\'s request was not read', `its save request was found afterwards (module 97886 of the React remote`, `its save request was not read (module 97886 of the React remote`),
    CC('C49', 'an edit permission that is not stated is worded as one that reads false', `if (state.flags.edit.allowed === false) {`, `if (state.flags.edit.allowed !== true) {`),
    CC('C50', 'the platform\'s words in a lock that states no boolean are dropped', `\${because ? \`; the platform says: \${because}\` : ''}`, ``),
    CC('C51', 'the enumeration of the cost items has a 0', `Object.freeze({ 1: 'StarMaterial',`, `Object.freeze({ 0: 'Unknown', 1: 'StarMaterial',`),
    CC('C52', 'the enumeration of the cost items lacks the fourth', `, 4: 'NoCommission' });`, ` });`),
    CC('C53', 'a lock that is not stated is worded as greying where the reverse disables', `the page \${action} the \${button} button unless it reads true`, `the page disables the \${button} button unless it reads true`),
    U('U74', 'the whitelist flags of the result are read after the request (lazily)', `const accountFlags = {\n            [UPGRADE_WHITELIST_FLAG]: flagValue(flags, UPGRADE_WHITELIST_FLAG), [COMMISSION_FREE_FLAG]: flagValue(flags, COMMISSION_FREE_FLAG), [OVERALL_LIST_FLAG]: flagValue(flags, OVERALL_LIST_FLAG),\n        };`, `const accountFlags = {\n            get [UPGRADE_WHITELIST_FLAG]() { return flagValue(flags, UPGRADE_WHITELIST_FLAG); }, get [COMMISSION_FREE_FLAG]() { return flagValue(flags, COMMISSION_FREE_FLAG); }, get [OVERALL_LIST_FLAG]() { return flagValue(flags, OVERALL_LIST_FLAG); },\n        };`),
    U('U75', 'the confirm texts are worked out after the request', `const effects = platformEffects(state, flags);`, `const effects = { toJSON: () => platformEffects(state, flags) };`),
    U('U76', 'a plan whose detail names a shop is not blocked', `    if (state.shopPlan) {`, `    if (false) {`),
    U('U77', 'a plan whose detail names no shop is blocked', `    if (state.shopPlan) {`, `    if (!state.shopPlan) {`),
    U('U78', 'cost items outside the enumeration do not block', `if (info.items !== null && info.items.some((n) => !Object.hasOwn(COST_ITEMS, n))) {`, `if (false) {`),
    U('U79', 'cost items inside the enumeration block', `info.items.some((n) => !Object.hasOwn(COST_ITEMS, n))`, `info.items.some((n) => Object.hasOwn(COST_ITEMS, n))`),
    U('U80', 'a plan that reads deleted after the write is accepted', `matches: (row) => row.deleted !== true,`, `matches: () => true,`),
    U('U81', 'a plan that reads deleted after the write is the expected one', `matches: (row) => row.deleted !== true,`, `matches: (row) => row.deleted === true,`),
    U('U82', 'the unstated ROI lock is worded as disabling where the page greys', `'greys', 'AdDetailTabs~5.20b825ea.js \`el\` @12500, \`ef\` @14524'`, `'disables', 'AdDetailTabs~5.20b825ea.js \`el\` @12500, \`ef\` @14524'`),
    U('U83', 'a named flag false is a refusal the read-back does not wait for', `refused: () => refusal.refused,`, `refused: () => refusal.refused || answered?.results?.[0]?.flag === false,`),
    U('U84', 'the help says again that a refused write is not waited for (no word of the flag false answer)', `a write the platform refused with an error status is not waited for; an answer that names`, `and a write the platform refused is not waited for; an answer that names`),
    U('U85', 'the help does not say that a lock that is not stated blocks', `true), an AnchorForbid limit, operation.roi2GoalOperation.editable false or not stated);`, `true), an AnchorForbid limit, operation.roi2GoalOperation.editable false);`),
    U('U86', 'the help does not say that the preview does not bind the run (the goal without --roi and the items are read again)', `The preview and the run are separate runs: the goal (without --roi) and the cost items are read again when the run is made — give --roi to pin the goal; the body that left is`, `The preview and the run are the same run: the goal (without --roi) and the cost items are read again when the run is made — give --roi to pin the goal; the body that left is`),
    D('G51', 'a plan that reads deleted after the write is accepted', `matches: (row) => row.deleted !== true,`, `matches: () => true,`),
    D('G52', 'a named flag false is a refusal the read-back does not wait for', `refused: () => refusal.refused,`, `refused: () => refusal.refused || answered?.results?.[0]?.flag === false,`),
    D('G53', 'the help says again that a refused write is not waited for (no word of the flag false answer)', `a write the platform refused with an error status is not waited for; an answer that names`, `and a write the platform refused is not waited for; an answer that names`),
    D('G54', 'the help does not say that a lock that is not stated blocks', `(operation.editOperation.editable false or not stated (the page disables the button unless it reads true))`, `(operation.editOperation.editable false)`),
    W('plan-rename.mjs', [RENAME, DIFF])('N01', 'the rename evidence is grade C again', `grade: 'B', seenOnTheWire: false, callSiteInStore: true,`, `grade: 'C', seenOnTheWire: false, callSiteInStore: true,`),
    W('plan-rename.mjs', [RENAME, DIFF])('N02', 'the rename evidence says nothing calls the wrapper', `seenOnTheWire: false, callSiteInStore: true,`, `seenOnTheWire: false, callSiteInStore: false,`),
    W('plan-rename.mjs', [RENAME, DIFF])('N03', 'the rename evidence does not say the plan tables have no rename entry', `; the plan TABLES have no rename entry; `, `; `),
    W('plan-rename.mjs', [RENAME, DIFF])('N04', 'the rename help says grade C again', `Its native request-source evidence is grade B: the header's rename posts it`, `Its native request-source evidence is grade C: the header's rename posts it`),
    W('plan-rename.mjs', [RENAME, DIFF])('N05', 'the rename availability says grade C again', `\${availability('grade B (the plan detail\\'s header builds`, `\${availability('grade C (the plan detail\\'s header builds`),
    M('async-plan-pause.mjs', [SCENE, 'test/qianchuan-async-pause.test.mjs'])('A01', 'the note of async-plan-pause does not name the React batch bar\'s asynchronous call', `calls \`iI\` @103241 for more than ten rows, which posts `, `calls the same helper, which posts `),
    M('async-plan-delete.mjs', [SCENE, 'test/qianchuan-async-delete.test.mjs'])('A02', 'the note of async-plan-delete does not name the React batch bar\'s asynchronous call', `calls \`iI\` @103241 for more than ten rows, which posts `, `calls the same helper, which posts `),
    // ---- the statements of what the live run of 2026-10-10 (docs/VALIDATION.md section 44) covered and did not (series V): each weakens ONE such statement back to what the text said before, or past the record
    TV('V01', 'the lead of every live-run statement names an offline section', `run for real on a 乘方 plan (docs/VALIDATION.md section 44, 2026-10-10:`, `run for real on a 乘方 plan (docs/VALIDATION.md section 43, 2026-10-09:`),
    TV('V02', 'plan-switch is said to have been run on a 乘方 plan', `switch: 'nothing in those runs — this command was left out on purpose,`, `switch: 'one plan paused (VERIFIED_SUCCESS) — this command was not left out,`),
    TV('V03', 'the budget statement says two to ten plans were run too', `two to ten 乘方 plans in one request have not been run',`, `two to ten 乘方 plans in one request were run too',`),
    TV('V04', 'the delete statement says three to ten plans in one request were run too', `three to ten in one request have not been run',`, `three to ten in one request were run too',`),
    TV('V05', 'the ROI statement does not say the platform took the goal as a JSON number', `(VERIFIED_SUCCESS; the platform took the goal as a JSON number)`, `(VERIFIED_SUCCESS)`),
    TV('V06', 'the Vue statement says a run on a Vue table is recorded', `no run of this command on a Vue 乘方 table is recorded:`, `a run of this command on a Vue 乘方 table is recorded:`),
    M('overall-table.mjs', [TABLE, SCENE, 'test/qianchuan-boost-scene.test.mjs'])('V07', 'the async pair and the 一键起量 pair are said to have been run on a 乘方 plan', `'this command has not been run against a 乘方 plan (the 乘方 writes`, `'this command has been run against a 乘方 plan (the 乘方 writes`),
    TV('V08', 'the shared help leaves out what has been run', `What has been \${OVERALL_RUN_LEAD}: \${run}.\n`, `\n`),
    PV('V09', 'the availability helper says again that other variants remain unverified', `Not run for real: \${notRun}. See docs/QIANCHUAN-CRUD.md.`, `Other variants remain unverified. See docs/QIANCHUAN-CRUD.md.`),
    PV('V10', 'the availability helper leaves out what was run', `the section of docs/VALIDATION.md that records an item is named after it): \${ran}. Not run for real:`, `the section of docs/VALIDATION.md that records an item is named after it): Not run for real:`),
    U('V11', 'the upgrade help says again that it was never executed', `Really executed on 2026-10-10 (docs/VALIDATION.md section 44; an authorized run on two`, `Never executed against the real platform (docs/VALIDATION.md section 44; an authorized run on two`),
    U('V12', 'the upgrade help forgets that the platform did not start the plan', `the platform did not start either paused plan; the upgraded plan was listed`, `the upgraded plan was listed`),
    U('V13', 'the upgrade evidence says again that no answer was captured', `and the platform accepted and applied it on 2026-10-10 — three runs`, `and no answer of this write has been captured — three runs`),
    U('V14', 'the upgrade effects call the listing change an inference again', `(observed on 2026-10-10, docs/VALIDATION.md section 44: it appeared`, `(an inference, not observed; docs/VALIDATION.md section 44: it appeared`),
    D('V15', 'the downgrade help says again that it was never executed', `Really executed once on 2026-10-10 (docs/VALIDATION.md section 44; an authorized run on a 乘方 test plan`, `Never executed against the real platform (docs/VALIDATION.md section 44; an authorized run on a 乘方 test plan`),
    D('V16', 'the downgrade help says again that a 乘方 plan\'s creatives may name no account', `The plan detail is the page header's own source: a 乘方 plan's creatives name their\naccount in it (seen on 2026-10-10, docs/VALIDATION.md section 44: the first read decided, one creative, one account), the one captured 全域 plan's do not;`, `The plan detail is the page header's own source but may name\nno account on a creative (the only one captured, a 全域 plan's, does not):`),
    D('V17', 'the downgrade evidence says again that no answer was captured', `and the platform accepted and applied it once on 2026-10-10`, `and no answer of this write has been captured, once on 2026-10-10`),
    // ---- the corrections of statements about the page that the full page code contradicted (series V, continued): each puts the old sentence back
    M('plan-edit-aigc.mjs', ['test/qianchuan-plan-edit-aigc.test.mjs', SCENE])('V18', 'the AIGC help says again that the page has no request to turn AIGC off', `the banner cards this request is copied from offer ON only (the page's own turn-OFF requests are not sent by this command: see "No way back")`, `the page offers to turn AIGC动态创意 ON; it has no request to turn it off (see "No way back")`),
    M('plan-edit-aigc.mjs', ['test/qianchuan-plan-edit-aigc.test.mjs', SCENE])('V19', 'the AIGC note says again that the page never reads the permission flag', `(the page reads this flag only in the plan drawer\\'s info-bar switch, not in the banner cards this request is copied from)`, `(the page itself never reads this flag — no reference to it in its front-end code)`),
    M('plan-edit-aigc.mjs', ['test/qianchuan-plan-edit-aigc.test.mjs', SCENE])('V20', 'the AIGC block reason says again that the page builds the request only from two banners and never for a 乘方 plan', `the two banners this request is copied from request their card lists for AdlabScene Default (0) `, `the page builds this request only from the cards of two banners whose card lists are requested for AdlabScene Default (0) `),
    M('plan-edit-qcpx.mjs', ['test/qianchuan-plan-edit-qcpx.test.mjs'])('V21', 'the QCPX block reason says again that the page never reads the permission flag', `; the edit form's switch does not read that flag (the plan drawer's info-bar switch does, for 全店托管 plans), this tool treats false as a lock out of caution\`]`, `; the page never reads that flag, this tool treats false as a lock out of caution\`]`),
    M('plan-edit-form-aigc.mjs', ['test/qianchuan-plan-edit-form-aigc.test.mjs'])('V22', 'the form-AIGC block reason says again that the page never reads the permission flag', `; the edit form does not read that flag (the plan drawer's info-bar switch does, for 全店托管 plans), this tool treats false as a lock out of caution\`);`, `; the page never reads that flag, this tool treats false as a lock out of caution\`);`),
    M('edit-form-body.mjs', ['test/qianchuan-edit-form-body.test.mjs'])('V23', 'the 放量 refusal says again that the platform does not allow editing 放量 plans', `so this refusal is a gap of this tool (that form path was never built), not a recorded rule of the platform\``, `and the first acceptance run found that the platform does not allow 放量 plans to be edited\``),
    M('boost-common.mjs', ['test/qianchuan-boost-scene.test.mjs'])('V24', 'the 一键起量 note says again that the request is the page\'s own for a plan of the 商品自选 tab on this account', `so on the Vue table the request is the page\\'s own for a plan of the 商品自选 tab; '`, `so the request is the page\\'s own for a plan of the 商品自选 tab; '`),
    // what the two real 乘方 creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51) made true of plan-switch's and plan-delete's statements
    TV('V25', 'the delete statement leaves out the one plan on its own', `, and later that day one plan on its own, twice (docs/VALIDATION.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times)`, ``),
    TV('V26', 'the switch statement leaves out the pause after a create', `; its --to off request for ONE plan was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off)`, ``),
    TV('V27', 'the switch statement says a start was sent for a 乘方 plan too', `and a start (--to on) has never been sent for one'`, `and a start (--to on) was sent for one too'`),
    TV('V28', 'the switch statement says the command itself was run on a 乘方 plan', `nothing in those runs — this command was left out on purpose`, `this command was run on a 乘方 plan in those runs, not left out`),
    M('plan-delete.mjs', [DELETE, 'test/qianchuan-plan-state.test.mjs'])('V29', 'the delete help lists one 乘方 plan on its own as not run', `'a plan with spend, a 推直播间 plan (refused by this command), three to ten 乘方 plans in one request,`, `'a plan with spend, a 推直播间 plan (refused by this command), one 乘方 plan on its own, three to ten 乘方 plans in one request,`),
    M('plan-delete.mjs', [DELETE])('V30', 'the delete help leaves the one 乘方 plan on its own out of what ran', `and one 乘方 test plan on its own, twice (sections 49 and 51: the plan a 乘方 create had made each time); each read back`, `; each read back`),
    M('plan-delete.mjs', [DELETE])('V31', 'the delete header lists one 乘方 plan on its own as not run', `NOT run for real: a plan with spend, 推直播间 plans (refused by this command), three to ten 乘方 plans in one request,`, `NOT run for real: a plan with spend, 推直播间 plans (refused by this command), one 乘方 plan on its own, three to ten 乘方 plans in one request,`),
    M('plan-switch.mjs', [SWITCH])('V32', 'the switch help leaves out that its --to off request was sent for a 乘方 plan twice', `; its --to off request for ONE plan was sent twice for a 乘方 plan, each time by the pause after a 乘方 create — sections 49 and 51, VERIFIED_SUCCESS both times — and a start never)')}`, `)')}`),
    M('plan-switch.mjs', [SWITCH])('V33', 'the switch header leaves out that its --to off request was sent for a 乘方 plan twice', `; its --to off request for ONE plan was sent twice for a\n// 乘方 plan, each time by the pause after a 乘方 create — sections 49 and 51, VERIFIED_SUCCESS both times — and a start never).`, `).`),
    // the second real create (section 51): each statement that now says twice, put back to once, and what the second record added, left out
    TV('V34', 'the switch statement says the pause was sent once', `was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times`, `was sent once for a 乘方 plan later that day, by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47: VERIFIED_SUCCESS`),
    TV('V35', 'the switch statement leaves the second record out', `(docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off)`, `(docs/VALIDATION.md section 49, 07:43-07:47: VERIFIED_SUCCESS both times, the plan read back off)`),
    TV('V36', 'the switch statement says only the first pause was VERIFIED_SUCCESS', `VERIFIED_SUCCESS both times, the plan read back off)`, `VERIFIED_SUCCESS the first time, the plan read back off)`),
    TV('V37', 'the delete statement says the one plan on its own was deleted once', `one plan on its own, twice (docs/VALIDATION.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times)`, `one plan on its own (docs/VALIDATION.md section 49: the plan a 乘方 create had made, VERIFIED_SUCCESS)`),
    TV('V38', 'the delete statement leaves the second record out', `docs/VALIDATION.md sections 49 and 51: the plan a 乘方 create had made each time`, `docs/VALIDATION.md section 49: the plan a 乘方 create had made each time`),
    TV('V39', 'the header paragraph of the table decision leaves the second real create out', ` The second real plan-create-overall-product (section 51, 15:38-15:42) made another\n// 乘方 plan: its pause sent the same request again (VERIFIED_SUCCESS, the plan read back off) and plan-delete then deleted that ONE plan on its own again, VERIFIED_SUCCESS; no budget, ROI or name change was made on it.`, ``),
    TV('V40', 'the header paragraph of the table decision says budget, ROI and name were changed on the second plan too', `no budget, ROI or name change was made on it.`, `plan-budget, plan-roi and plan-rename ran on it too.`),
    TV('V41', 'the header paragraph of the table decision names the first record alone', `and sections 49 and 51 for the later items`, `and section 49 for the later items`),
    M('plan-delete.mjs', [DELETE])('V42', 'the delete header leaves the second record out of its sections', `sections 21, 23, 33, 35, 37, 38, 39, 44, 49 and 51, each on test plans`, `sections 21, 23, 33, 35, 37, 38, 39, 44 and 49, each on test plans`),
    M('plan-delete.mjs', [DELETE])('V43', 'the delete header says the one plan on its own was deleted once', `and one 乘方 test plan on its own, twice (sections 49 and 51, 2026-10-10: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times).`, `and one 乘方 test plan on its own (section 49, 2026-10-10: the plan a 乘方 create had made, VERIFIED_SUCCESS).`),
    M('plan-switch.mjs', [SWITCH])('V44', 'the switch header says the pause was sent once', `was sent twice for a\n// 乘方 plan, each time by the pause after a 乘方 create — sections 49 and 51, VERIFIED_SUCCESS both times`, `was sent once for a\n// 乘方 plan, by the pause after a 乘方 create — section 49, VERIFIED_SUCCESS`),
    M('plan-switch.mjs', [SWITCH])('V45', 'the switch help says the pause was sent once', `was sent twice for a 乘方 plan, each time by the pause after a 乘方 create — sections 49 and 51, VERIFIED_SUCCESS both times — and a start never)')}`, `was sent once for a 乘方 plan, by the pause after a 乘方 create — section 49, VERIFIED_SUCCESS — and a start never)')}`),
];

// ---- the runner (tools/qc-overall-scene-mutants.mjs, tools/w0-tools-mutants.mjs)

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
    const scratch = opts.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dy-upgrade-mutants-'));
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
    // The baseline first: the test files of the chosen mutants must pass on the unchanged copy, else every "kill" below would be the baseline failing, not the mutant.
    const baseline = await runTests(slots[0], [...new Set(chosen.flatMap((m) => m.tests))], opts.timeout * 2, path.join(slots[0], 'home'));
    if (baseline.timedOut || baseline.code !== 0 || (baseline.fails ?? 0) > 0) {
        throw new Error(`the test files are not green on the unchanged copy (${baseline.timedOut ? 'timed out' : `exit ${baseline.code}, ${baseline.fails ?? '?'} failing`}${baseline.firstFailure ? `; first: ${baseline.firstFailure}` : ''}): no mutant was run`);
    }
    console.log(`baseline: the ${new Set(chosen.flatMap((m) => m.tests)).size} test files are green on the unchanged copy`);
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
