// Which 商品乘方 table an account works in, and so which body the plan writes (plan-switch, plan-budget, plan-roi, plan-delete) build for a 乘方 plan. Not a command: it exports no `run`.
//
// WHY THERE ARE TWO BODIES. The 商品乘方 plan list has two implementations in the page code of the 千川 plan app (bundle store qianchuan, read 2026-10-09): the Vue table (uni-pmc
// index~31 / 32 / 34, component OverallAdList) and a React page (the remote `@qianchuan-vmok/pmc-react`, qc-pmc `overall-prom/page.eec1419495.js`). The account chooses: the Vue host
// redirects /uni-prom/overall to /overall-prom when ANY of SEVEN tests is true — the A/B variable qianchuan-chengfang-education-survey on version 1 and the six whitelist flags pmc_overall_list_v2,
// isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live, in this order: `$getVarSync("qianchuan-chengfang-education-survey")?.version === 1 ||
// whiteList.pmc_overall_list_v2 || …` (uni-pmc index~45.9779748b.js @21022 the test, @21493 the redirect; re-read 2026-10-10); the detail page of a 乘方 plan at /uni-prom/detail is redirected to
// /overall-prom/detail on the same seven (index~21.106ecf94.js @36650 the test, @35563 the target); the navigator menu (qc_vmok_module/js/770.4cd5186a.js @66424) tests three of the flags
// (isHitOverallProductView, isHitPreventAccountStop, pmc_overall_list_v2). The A/B variable is not in the whitelist: it is in user/info's abInfo.parameters (a JSON text of the account's variables, which the
// page parses into the table `$getVarSync` reads: uni-pmc index~162.7d74bb51.js @44449, `HYr` = JSON.parse, `$getVarSync` = lodash get of that table, index~144.5409ecb1.js @33778), and the creation of a
// 乘方 plan reads it from there (create-reads-overall.mjs overallFlagsOf). The plan writes DID NOT (until 2026-10-10 they looked at the six flags): on an account whose six flags are all false and whose
// variable is on version 1 they built the Vue table's bodies for an account whose table is the React page. They now decide by the same seven tests from the same reads — get-whitelist, once, and,
// ONLY when none of the six flags is true (the tests are an OR: a flag already decides), user/info, once (the account alone in the query: the creation app's start-up request, create-reads.mjs readUserInfo; the plan-table app sends aavid + gfversion and the platform answers both forms with the same abInfo text, captures of 2026-09-28) — and the result says which test decided.
// A THIRD PLACE tests the same seven: the React remote's own back-redirect (qc-pmc async-main.7592535af6.js @211254, an effect in module 42529: `i` = an object with `version` 1 for the variable, then
// the same six flags in another order — pmc_overall_list_v2, Hit24PurPayROI, isHitOverallProductView, isHitPreventAccountStop, create_ad_migrate_product, create_ad_migrate_live — and `location.href =
// /uni-prom/overall…` when none is true), so the set is exactly seven (an OR is order-free; `via` and `decidedBy` follow the Vue host's order above). THE VARIABLE-ONLY PATH (the six flags false, the variable on
// version 1 → the React bodies) comes from the saved page code and has never been seen on a live account: the account of 2026-10-09 / 10 has the flag AND the variable (the creation runs of 2026-10-10: table
// react, educationSurvey true), so it cannot tell them apart. `window.$getVarSync` is assigned in three places — two of uni-pmc with the guard `!window.$getVarSync&&(…)`: index~144.5409ecb1.js module 76881 `u`
// (@33777, filled from user/info: the one cited above) and index~148.361b5303.js @9545 (over a table nothing in that file fills); and the React remote WITHOUT the guard (its own table, filled from the same text:
// async-main @26987, `window.$getVarSync=o.tx`) — and which one the Vue host's redirect test reads depends on a load order the saved files do not hold; the function that makes the test awaits `q.JY.init()`
// (user/info) first, which makes the populated table the expected reader.
// On the account of 2026-10-09 pmc_overall_list_v2 was TRUE and the other five were false or absent (flags read live that day), so the table the operator uses is the React page, and no
// request is added for it. What each table's cells send differs in three of the tool's five plan writes:
//   - plan-switch / plan-delete, ONE plan: the same body in both ({ objects: [{ objectID, type: 1 }], optType }). TWO to ten plans: the Vue table's batch bar sends the 全域 table's
//     { objects: [{ type: 1, objectID }, …], optType, isBatch: true } (index~141.620e630c.js @62632); the React batch bar `iC` (overall-prom/page.eec1419495.js @103612) sends
//     { objects: [{ objectID, type: 1 }, …], optType } — objectID first, no isBatch. More than ten plans: another endpoint in both (batch_update_ad_opt_status / batch_delete_ad with
//     forceAsync), which the commands do not offer (their limit is ten).
//   - plan-roi: the Vue 乘方 cell `eF` and the 全域 cell send { value, ID, deepExternalAction, OverallROICostItems } (index~32 @36217, index~26 @52021); the React cell (qc-pmc
//     266.ba446374c3.js module 82464 `d` @194166) sends { ID, value, DeepExternalAction, OverallROICostItems } — ID first, a capital D — with the items ascending.
//   - plan-budget: the Vue cell and the 全域 cell send { UpdateBudgetInfos: [el], AdsData: [el], ForceAsync } (index~161.faf99eb4.js @26443); the React row cell (`iW` @122916 →
//     `iH` @122844 → module 97886 `u`, qc-pmc async-main.7592535af6.js @526285 / @526920) sends { UpdateBudgetInfos: [el], ForceAsync } — the same element, no AdsData.
//   - plan-rename: the same body in both tables (and neither table has the entry: the plan DETAIL's header has it), so it reads nothing here.
// The table is read ONCE per run, and only when a plan of the run is a 乘方 plan (isOverallPlan): a run of 全域 plans, or of plans whose detail says nothing about the scene, makes no
// extra request and builds the bodies it always built (the differential test holds that byte for byte). Any of the seven tests true: the React table's bodies. None true: the
// bodies the commands always sent — which are the Vue table's. (One combination is not modeled: on the Vue table, with `pmc_overall_edit_budget_upgrade` true, the page opens the React budget editor
// for a row — index~31 @74196 — whose writer is the React one; plan-budget keeps its body and says so in a note. The account of 2026-10-09 has the React table, where the combination does
// not arise.)
//
// A RUN THAT MIXES the two groups (a 乘方 plan beside a plan that is not one) under the React table cannot be one request that is the page's own for both: the two tables send different
// bodies for several plans. Rather than send a body its table does not send, the run is refused — a usage error after the reads, before anything is sent, a preview too — and the plans are
// named by group; the caller gives them in separate runs. (Where the bodies do not differ — one plan to a request — no run can mix.) Under the Vue table the bodies are one: a mixed run is
// one request as it always was. A plan whose detail says no scene, or a number other than 0 and 1, is on the 全域 side, as everywhere else in the plan commands.
//
// If the whitelist or user/info cannot be read or says something this tool does not understand (one of the six flags, or the budget editor's, that is not true or false; abInfo that is not what the page
// parses), the table is unknown and the run stops before any write: it is the platform's error, a wall (76), a login (77) or SCHEMA_MISMATCH, as for any other read.
//
// WHAT HAS BEEN RUN FOR REAL on a 乘方 plan (OVERALL_RUN below says it per command; the record is docs/VALIDATION.md section 44, 2026-10-10, and sections 49 and 51 for the later items): two 全域 · 控成本 test plans this tool had made itself (paused,
// with a future start) were upgraded with plan-upgrade-overall; on an account whose 乘方 table is the React page, plan-budget (one plan, 300 → 400, the React body: no AdsData), plan-roi (one plan, 2.5 → 2.6,
// the React shape) and plan-rename (one plan) ran on one of them while it was a 乘方 plan, and plan-delete deleted BOTH as 乘方 plans in one request (the React batch body); every one of these ended
// VERIFIED_SUCCESS. Later the same day (section 49, 07:43-07:47) the first real plan-create-overall-product made a 乘方 plan: the pause after it sent plan-switch's --to off request for that ONE plan (VERIFIED_SUCCESS, the plan
// read back off), and plan-budget, plan-roi, plan-rename and plan-delete then ran on it — the delete of ONE 乘方 plan on its own, VERIFIED_SUCCESS. The second real plan-create-overall-product (section 51, 15:38-15:42) made another
// 乘方 plan: its pause sent the same request again (VERIFIED_SUCCESS, the plan read back off) and plan-delete then deleted that ONE plan on its own again, VERIFIED_SUCCESS; no budget, ROI or name change was made on it. NOT run: the command plan-switch on a 乘方 plan (left out on purpose) and
// a start (--to on) of one, a delete of three to ten 乘方 plans in one request, budget / switch for other counts of 乘方 plans in one request, and anything on a Vue 乘方 table (the one account works in the React table).

import { usageError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, mismatch } from './common.mjs';
import { readUserInfo } from './create-reads.mjs';
import { isOverallPlan } from './plan-state.mjs';

/** GET get-whitelist: the flag map every 千川 page loads at start-up (the same request as `qianchuan account-features`). The account alone in the query is the creation app's start-up form; the plan-table app sends aavid + gfversion and gets the same answer (captures of 2026-09-28). */
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
/** true: the 乘方 plan list and detail of this account are the React page (the first of the six flags the page's redirect tests). */
export const OVERALL_LIST_FLAG = 'pmc_overall_list_v2';
/**
 * The whitelist flags the Vue host tests before it redirects /uni-prom/overall and the detail of a 乘方 plan to the React app, in the page's order (uni-pmc index~45.9779748b.js @21022,
 * index~21.106ecf94.js @36650): any one that is true sends the page to the React app. (The same test also asks an A/B variable that the whitelist does not hold: REDIRECT_AB_VARIABLE.)
 */
export const REDIRECT_FLAGS = Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live']);
/** The A/B variable the page's redirect also tests, FIRST of its seven tests (version 1 redirects); it is not in the whitelist but in user/info's abInfo.parameters (abVariableIs, readOverallTable). */
export const REDIRECT_AB_VARIABLE = 'qianchuan-chengfang-education-survey';
/** On the Vue 乘方 table, true opens the React budget editor for a row (not modeled: a note says so). */
export const OVERALL_BUDGET_EDITOR_FLAG = 'pmc_overall_edit_budget_upgrade';
/** The flags the in-place upgrade of a plan to 乘方 depends on (plan-upgrade-overall). */
export const UPGRADE_WHITELIST_FLAG = 'inOverallMarketingWhiteList';
export const COMMISSION_FREE_FLAG = 'hitCommissionFreeUpgrade';

/**
 * How the notes, the evidence and the help of the plan writes open every statement about what has been run for real on a 乘方 plan (the header says what that is; docs/VALIDATION.md section 44 is the
 * record). One account, one short run (2026-10-10, 00:56 to 01:01): the opening names it, and OVERALL_RUN says per command, after a colon, what ran and what did not.
 */
export const OVERALL_RUN_LEAD = 'run for real on a 乘方 plan (docs/VALIDATION.md section 44, 2026-10-10: test plans this tool had made, paused, with a future start, on an account whose 乘方 table is the React page)';
export const OVERALL_RUN = Object.freeze({
    switch: 'nothing in those runs — this command was left out on purpose then, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product; it ran for real on ONE 乘方 plan on 2026-10-11 (docs/VALIDATION.md section 57: a tool-made test plan whose start lay two weeks ahead and whose product no other plan held): --to on, VERIFIED_SUCCESS — the platform\'s pre-check passed, the plan read on and 不在投放时段, no other plan changed — and --to off, VERIFIED_SUCCESS; before that only its --to off request had gone out for a 乘方 plan, as the pause after a 乘方 create; a start or a pause of two to ten 乘方 plans in one request has not been run',
    budget: 'one plan, 300 → 400 yuan, with this body (VERIFIED_SUCCESS); two to ten 乘方 plans in one request have not been run',
    roi: 'one plan, goal 2.5 → 2.6, with this body (VERIFIED_SUCCESS; the platform took the goal as a JSON number); the batch bar\'s request is not sent by this command',
    rename: 'one plan renamed (VERIFIED_SUCCESS)',
    delete: 'two plans deleted in one request with this batch body (both VERIFIED_SUCCESS), and later that day one plan on its own, twice (docs/VALIDATION.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times); three to ten in one request have not been run',
});
/** What the notes of the commands that were not among the runs of 2026-10-10 say (the async batch commands, the 一键起量 pair): they have not met a 乘方 plan; the 乘方 writes that ran were other commands. */
export const COMMAND_UNRUN = 'this command has not been run against a 乘方 plan (the 乘方 writes of 2026-10-10, docs/VALIDATION.md section 44, were other commands)';
/** Why a table is the Vue one, as the notes of the four commands say it: none of the seven tests of the page's redirect is true. */
export const VUE_TABLE_WHY = `none of the seven tests of the page's redirect is true: ${REDIRECT_AB_VARIABLE} is not on version 1 and none of ${REDIRECT_FLAGS.join(', ')} is true`;
/** What the notes of the Vue-table branch say instead (the one account that was run works in the React table, so nothing is recorded on a Vue 乘方 table). */
export const VUE_UNRUN = 'no run of this command on a Vue 乘方 table is recorded: the runs of 2026-10-10 (docs/VALIDATION.md section 44) were on an account whose 乘方 table is the React page';

const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/**
 * The flags of a get-whitelist answer, as a Map name → true | false | a whole number, in the platform's key order. A Map, not an object: a name such as `__proto__` is only a name.
 * `data` must be an object with at least one flag (every captured account had hundreds; an empty map is not "no switches") and every value a boolean or a whole number, else
 * SCHEMA_MISMATCH (the contract of account-features.mjs, which reads the same answer).
 */
export function whitelistFrom(json, what) {
    const data = objectField(json, 'data', what);
    const entries = Object.entries(data);
    if (entries.length === 0) throw mismatch(what, '"data" holds no flag, but every captured account had hundreds');
    const flags = new Map();
    for (const [name, value] of entries) {
        if (typeof value !== 'boolean' && !(typeof value === 'number' && Number.isSafeInteger(value))) {
            throw mismatch(what, `the flag "${name.slice(0, 60)}" is ${kind(value)}, not a boolean or a whole number`);
        }
        flags.set(name, value);
    }
    return flags;
}

/** One get-whitelist request, the creation app's start-up form (the account alone in the query, as create-reads.mjs asks it; the plan-table app sends aavid + gfversion and gets the same answer): the flags as a Map. A GET: it reads. */
export async function readWhitelist(t, account) {
    const site = SITES.qianchuan;
    const what = '千川功能白名单 get-whitelist';
    return whitelistFrom(await readJson(t, site, accountGet(site, { aavid: account.aavid }, WHITELIST_PATH), { what }), what);
}

/** A flag of the whitelist as the page reads `window.whiteList.x` for a switch: true, false, or null when the account's map does not hold it; anything but a boolean is a changed answer. */
export function flagValue(flags, name) {
    if (!flags.has(name)) return null;
    const v = flags.get(name);
    if (typeof v !== 'boolean') throw mismatch(`千川功能白名单 ${name}`, `"${name}" is ${kind(v)}, not a boolean`);
    return v;
}

/**
 * Whether the A/B variable `name` is on version `version` in user/info's data (create-reads.mjs readUserInfo's answer; the creation's overallFlagsOf and the plan writes' readOverallTable both ask it):
 * `abInfo.parameters` is a JSON text of the account's variables, which the page parses into the table `$getVarSync` reads (PMC index~162.7d74bb51.js @44449: `getUserInfo` → `HYr(abInfo.parameters)`;
 * `$getVarSync(name)` is a lodash get of that table, index~144.5409ecb1.js @33778), and a variable is on when its entry's `version` is the number asked for (`$getVarSync(name)?.version === 1`).
 * No `abInfo`, no parameters text or no such entry is "not on"; a value of another type where the answer has a fixed shape (abInfo not an object, parameters not a text, not JSON, not an object) is a
 * changed answer, SCHEMA_MISMATCH — stricter than the page, which reads a text that does not parse as an empty table — in the words create-reads.mjs readAccountFacts (which reads the same text first) uses.
 */
export function abVariableIs(info, name, version) {
    const what = '千川账号信息 user/info';
    const ab = info.abInfo;
    if (ab === undefined || ab === null) return false;
    if (typeof ab !== 'object' || Array.isArray(ab)) throw mismatch(what, `"abInfo" is ${kind(ab)}, not an object`);
    const text = ab.parameters;
    if (text === undefined || text === null) return false;
    if (typeof text !== 'string') throw mismatch(what, `"abInfo.parameters" is ${kind(text)}, not a JSON text`);
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw mismatch(what, '"abInfo.parameters" is not valid JSON');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw mismatch(what, '"abInfo.parameters" is not a JSON object');
    const entry = Object.hasOwn(parsed, name) ? parsed[name] : undefined;
    return entry !== null && typeof entry === 'object' && !Array.isArray(entry) && entry.version === version;
}

/**
 * The page's SEVEN tests as one decision: the React 乘方 table when ANY of them is true — a whitelist flag of REDIRECT_FLAGS (`flagTrue`) or the A/B variable on version 1 (`surveyOn`) — else the Vue one.
 * The creation's overallFlagsOf and overallTableFrom both decide through it.
 * @param {boolean} flagTrue
 * @param {boolean|null} surveyOn  null: the variable was not consulted
 * @returns {'react'|'vue'}
 */
export const tableOfTests = (flagTrue, surveyOn) => (flagTrue || surveyOn === true ? 'react' : 'vue');

/**
 * The table this account's 乘方 plans live in, from the page's seven redirect tests: React when ANY of them is true, else Vue. `flags` is the whitelist (whitelistFrom's Map); `surveyOn` is whether the
 * A/B variable REDIRECT_AB_VARIABLE is on version 1 (abVariableIs on user/info), or null when it was not consulted (readOverallTable asks only when no flag is true). `flag` / `flagValue` are
 * pmc_overall_list_v2 and what the whitelist says of it (null: not there); `via` lists the tests that are true, in the page's order (the variable first, then the flags); `redirectFlags` has the six
 * values (null: not there); `abVariable` says what was read of the variable (null: not asked).
 * @returns {{ table: 'react'|'vue', flag: string, flagValue: boolean|null, via: string[], redirectFlags: object, budgetEditorFlag: boolean|null, abVariable: { name: string, version1: boolean }|null }}
 */
export function overallTableFrom(flags, surveyOn = null) {
    const redirectFlags = Object.fromEntries(REDIRECT_FLAGS.map((name) => [name, flagValue(flags, name)]));
    const flagsTrue = REDIRECT_FLAGS.filter((name) => redirectFlags[name] === true);
    return {
        table: tableOfTests(flagsTrue.length > 0, surveyOn), flag: OVERALL_LIST_FLAG, flagValue: redirectFlags[OVERALL_LIST_FLAG], via: [...(surveyOn === true ? [REDIRECT_AB_VARIABLE] : []), ...flagsTrue],
        redirectFlags, budgetEditorFlag: flagValue(flags, OVERALL_BUDGET_EDITOR_FLAG), abVariable: surveyOn === null ? null : { name: REDIRECT_AB_VARIABLE, version1: surveyOn },
    };
}

/**
 * The table of the account, read: get-whitelist once, and — only when none of the six flags is true — user/info once (create-reads.mjs readUserInfo: the account alone in the query), for the
 * A/B variable, the seventh test. The tests are an OR, so a flag that is true already decides and the run asks for nothing more (no request is added for an account like the one of 2026-10-09);
 * an account whose six flags are all false or absent costs one more read, and the variable on version 1 makes its table the React page.
 */
export async function readOverallTable(t, account) {
    const flags = await readWhitelist(t, account);
    const byFlags = overallTableFrom(flags);
    if (byFlags.via.length > 0) return byFlags;
    return overallTableFrom(flags, abVariableIs(await readUserInfo(t, account), REDIRECT_AB_VARIABLE, 1));
}

/** The ids of the 乘方 plans among these plan states. */
export const overallIds = (states) => states.filter(isOverallPlan).map((s) => s.id);

/**
 * What a run of a plan write builds its body from: null when no plan of the run is a 乘方 plan (nothing is read; the body is what it always was). Otherwise ONE read of the table
 * (readOverallTable: get-whitelist, and user/info when no flag decides) settles it, and the result says it: { table, flag, flagValue, via, abVariable, budgetEditorFlag, ids (the 乘方 plans), style },
 * where `style` is 'react' (build the React table's body) or 'today' (the body the command always built). Under the React table a run that also names plans that are not 乘方 plans is refused (a usage
 * error: see the header); `difference` says, in the words of the command, how the React table's body differs from the 全域 table's.
 */
export async function chooseOverallBody(t, account, states, { command, difference }) {
    const ids = overallIds(states);
    if (ids.length === 0) return null;
    const table = await readOverallTable(t, account);
    const style = table.table === 'react' ? 'react' : 'today';
    const others = states.filter((s) => !isOverallPlan(s)).map((s) => s.id);
    if (style === 'react' && others.length > 0) {
        throw usageError(
            `${command}: this run names 乘方 plans (${ids.join(', ')}) and plans that are not (${others.join(', ')}); this account's 乘方 table is the React page (${viaWords(table)}) and ${difference}: `
            + 'one request cannot be the page\'s own for both. Give them in separate runs; nothing was sent',
            'Run the command once for the 乘方 plans and once for the others.',
        );
    }
    return { ...table, ids, style };
}

/** The tests that were true, in words, for the notes and the refusal: the flags "… true" (as ever), the variable "… is on version 1". */
export function viaWords(info) {
    const flagNames = info.via.filter((name) => name !== REDIRECT_AB_VARIABLE);
    const parts = [];
    if (info.via.includes(REDIRECT_AB_VARIABLE)) parts.push(`${REDIRECT_AB_VARIABLE} is on version 1`);
    if (flagNames.length > 0) parts.push(`${flagNames.join(' and ')} true`);
    return parts.join(' and ');
}

/** The clause that goes with a table decided by the A/B variable ALONE (no flag true): that path rests on the saved page code, no live account has shown it (see the header). */
export const VARIABLE_ONLY_UNSEEN = '(from the saved page code; this path has not been seen on a live account)';

/** The clause for a table that the variable alone decided, with the space before it; '' for any other table (a flag decided, or the Vue table). */
export const unseenWords = (info) => (info.table === 'react' && info.via.length === 1 && info.via[0] === REDIRECT_AB_VARIABLE ? ` ${VARIABLE_ONLY_UNSEEN}` : '');

/** Why the table is the one it is, in a sentence with the place in the page code. */
export function whyTable(info) {
    const places = 'uni-pmc index~45.9779748b.js @21022 / @21493, index~21.106ecf94.js @36650 / @35563';
    const redirects = 'the page redirects /uni-prom/overall and the detail of a 乘方 plan to its React app';
    if (info.table === 'react') {
        let lead;
        if (info.via.length === 1 && info.via[0] === REDIRECT_AB_VARIABLE) {
            lead = `${REDIRECT_AB_VARIABLE} is on version 1 in this account's user/info (abInfo.parameters, the table the page's $getVarSync reads) and none of the six whitelist flags ${REDIRECT_FLAGS.join(', ')} is true: `
                + `${redirects} on that test alone (${places}; the variable is the first of the seven tests)`;
        } else if (info.via.length === 1 && info.via[0] === info.flag) {
            lead = `${info.flag} is true on this account: ${redirects} (${places}; the navigator menu, qc_vmok_module 770.4cd5186a.js @66424, does the same)`;
        } else if (info.via.includes(REDIRECT_AB_VARIABLE)) {
            // (the variable AND a flag: a run asks for the variable only when no flag is true, so only a table given a reading of both can say this)
            lead = `${viaWords(info)} on this account: ${redirects} when ANY of the seven tests is true (${places}; the variable is the first of them)`;
        } else {
            const listSaid = info.via.includes(info.flag) ? '' : ` (${info.flag} is ${info.flagValue === false ? 'false' : 'not in the whitelist'})`;
            lead = `${info.via.join(' and ')} ${info.via.length > 1 ? 'are' : 'is'} true on this account${listSaid}: ${redirects} when ANY of ${REDIRECT_FLAGS.join(', ')} is true `
                + `(${places}; the navigator menu, qc_vmok_module 770.4cd5186a.js @66424, tests isHitOverallProductView, isHitPreventAccountStop and ${OVERALL_LIST_FLAG})`;
        }
        return `${lead}, so the 乘方 table the operator works in is the React page qc-pmc overall-prom/page.eec1419495.js, whose requests this run builds${unseenWords(info)}`;
    }
    return `${info.flag} is ${info.flagValue === false ? 'false on this account' : 'not in this account\'s whitelist (read as false)'}: the 乘方 table is the Vue page (uni-pmc index~31 / 32 / 34), `
        + `whose cells and batch bar send the bodies this command always sent; none of the other flags the page's redirect tests is true either (${REDIRECT_FLAGS.slice(1).join(', ')}), `
        + (info.abVariable === null
            ? `and the A/B variable ${REDIRECT_AB_VARIABLE}, the seventh test, which user/info holds, was not asked`
            : `and the A/B variable ${REDIRECT_AB_VARIABLE}, the seventh test, which user/info holds, is not on version 1 on this account (read once for this run)`);
}

/**
 * The `overallTable` block of a result (a preview and a run alike): which table, which test decided (`decidedBy`: the first test that was true — a whitelist flag, or the A/B variable when no flag was —
 * or null when none was and the table is the Vue one), what was read of the variable (`abVariable`: null when a flag decided and user/info was not asked), why, the 乘方 plans of the run, and whether
 * the body is the React table's or the one the command always built.
 */
export function overallTableBlock(info) {
    return {
        table: info.table, flag: info.flag, flagValue: info.flagValue, via: info.via, decidedBy: info.via[0] ?? null, abVariable: info.abVariable, plans: info.ids, body: info.style === 'react' ? 'react' : 'unchanged',
        why: whyTable(info), ...(info.budgetEditorFlag === null ? {} : { budgetEditorFlag: info.budgetEditorFlag }),
    };
}

/**
 * The paragraph of the help of plan-switch / plan-budget / plan-roi / plan-delete about 商品乘方 plans (adlabScene 1; `qianchuan uni-campaigns --scene overall` lists them). `react` says, in the command's
 * words, what the React table's body is where it differs; `run` is the command's OVERALL_RUN entry (what has been run for real on a 乘方 plan, and what has not).
 */
export const overallHelp = (react, run) => `商品乘方 plans (adlabScene 1): such a plan is written with the body of the 乘方 table THIS account works in. A run that holds one reads the account's whitelist ONCE (GET get-whitelist: the flags the
page's own redirect to the React 乘方 pages tests — ${REDIRECT_FLAGS.join(', ')} — and the page also tests an A/B variable ${REDIRECT_AB_VARIABLE} (version 1), which the whitelist does not hold but user/info does (abInfo.parameters)):
true on any of ${REDIRECT_FLAGS.join(', ')} is the React page — ${react} — and when none of those six flags is true the run reads user/info once more (the account alone in the query, as the creation reads it) for the variable:
on version 1 it is the React page too, none of them true and the variable not on version 1 is the Vue table, whose request is the one described above. The result's overallTable names the table,
the tests that were true (via) and the one that decided (decidedBy), what was read of the variable (abVariable: null when a flag decided and user/info was not asked), the value of ${OVERALL_LIST_FLAG}, the 乘方 plans of the run and whether the body is the React table's, and says why; a note names the page-code place of this write. A run of 全域 plans,
or of plans whose detail says no scene, reads nothing extra and builds exactly what it always built. A run that names 乘方 plans AND other plans is refused under the React table (a usage error after the
reads, before anything is sent — a preview too): the two tables send different bodies for several plans, and a request that is neither's is not sent; give them in separate runs. An abInfo.parameters that the page would read as an empty table — an empty text,
text that is not JSON, JSON that is not an object — stops the run before any write (SCHEMA_MISMATCH), and so does a value that is not a text at all (a number, or an object, which the page would use as its table as it is): stricter than the page, on purpose, because the table is then not known. The path where only the variable decides (the six flags false, the variable on
version 1) is read from the saved page code and has never been seen on a live account (the account of 2026-10-10 has the flag and the variable both). If the whitelist or user/info cannot be read,
or one of these flags is not true or false, the table is unknown and the run stops before any write. What has been ${OVERALL_RUN_LEAD}: ${run}.
`;
