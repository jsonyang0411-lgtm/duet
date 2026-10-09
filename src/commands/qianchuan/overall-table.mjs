// Which 商品乘方 table an account works in, and so which body the plan writes (plan-switch, plan-budget, plan-roi, plan-delete) build for a 乘方 plan. Not a command: it exports no `run`.
//
// WHY THERE ARE TWO BODIES. The 商品乘方 plan list has two implementations in the page code of the 千川 plan app (bundle store qianchuan, read 2026-10-09): the Vue table (uni-pmc
// index~31 / 32 / 34, component OverallAdList) and a React page (the remote `@qianchuan-vmok/pmc-react`, qc-pmc `overall-prom/page.eec1419495.js`). The account's whitelist chooses: the Vue
// host redirects /uni-prom/overall to /overall-prom when ANY of six flags is true — pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI,
// create_ad_migrate_product, create_ad_migrate_live — or an A/B variable (qianchuan-chengfang-education-survey, version 1) says so (uni-pmc index~45.9779748b.js @21022 the test, @21493 the
// redirect); the detail page of a 乘方 plan at /uni-prom/detail is redirected to /overall-prom/detail on the same test (index~21.106ecf94.js @36650 the test, @35563 the target); the navigator
// menu (qc_vmok_module/js/770.4cd5186a.js @66424) tests three of the flags (isHitOverallProductView, isHitPreventAccountStop, pmc_overall_list_v2). The A/B variable is not in the whitelist
// and this tool cannot read it: a version 1 of it on an account whose six flags are all false would send the page to the React app and this tool would build the Vue bodies. On the account
// of 2026-10-09 pmc_overall_list_v2 was TRUE and the other five were false or absent (flags read live that day), so the table the operator uses is the React page. What each table's cells send
// differs in three of the tool's five plan writes:
//   - plan-switch / plan-delete, ONE plan: the same body in both ({ objects: [{ objectID, type: 1 }], optType }). TWO to ten plans: the Vue table's batch bar sends the 全域 table's
//     { objects: [{ type: 1, objectID }, …], optType, isBatch: true } (index~141.620e630c.js @62632); the React batch bar `iC` (overall-prom/page.eec1419495.js @103612) sends
//     { objects: [{ objectID, type: 1 }, …], optType } — objectID first, no isBatch. More than ten plans: another endpoint in both (batch_update_ad_opt_status / batch_delete_ad with
//     forceAsync), which the commands do not offer (their limit is ten).
//   - plan-roi: the Vue 乘方 cell `eF` and the 全域 cell send { value, ID, deepExternalAction, OverallROICostItems } (index~32 @36217, index~26 @52021); the React cell (qc-pmc
//     266.ba446374c3.js module 82464 `d` @194166) sends { ID, value, DeepExternalAction, OverallROICostItems } — ID first, a capital D — with the items ascending.
//   - plan-budget: the Vue cell and the 全域 cell send { UpdateBudgetInfos: [el], AdsData: [el], ForceAsync } (index~161.faf99eb4.js @26443); the React row cell (`iW` @122916 →
//     `iH` @122844 → module 97886 `u`, qc-pmc async-main.7592535af6.js @526285 / @526920) sends { UpdateBudgetInfos: [el], ForceAsync } — the same element, no AdsData.
//   - plan-rename: the same body in both tables (and neither table has the entry: the plan DETAIL's header has it), so it reads nothing here.
// The flag is read ONCE per run, and only when a plan of the run is a 乘方 plan (isOverallPlan): a run of 全域 plans, or of plans whose detail says nothing about the scene, makes no
// extra request and builds the bodies it always built (the differential test holds that byte for byte). Any of the six flags true: the React table's bodies. All six false or absent: the
// bodies the commands always sent — which are the Vue table's. (One combination is not modeled: on the Vue table, with `pmc_overall_edit_budget_upgrade` true, the page opens the React budget editor
// for a row — index~31 @74196 — whose writer is the React one; plan-budget keeps its body and says so in a note. The account of 2026-10-09 has the React table, where the combination does
// not arise.)
//
// A RUN THAT MIXES the two groups (a 乘方 plan beside a plan that is not one) under the React table cannot be one request that is the page's own for both: the two tables send different
// bodies for several plans. Rather than send a body its table does not send, the run is refused — a usage error after the reads, before anything is sent, a preview too — and the plans are
// named by group; the caller gives them in separate runs. (Where the bodies do not differ — one plan to a request — no run can mix.) Under the Vue table the bodies are one: a mixed run is
// one request as it always was. A plan whose detail says no scene, or a number other than 0 and 1, is on the 全域 side, as everywhere else in the plan commands.
//
// If the whitelist cannot be read or says something this tool does not understand (one of the six flags, or the budget editor's, that is not true or false), the table is unknown and the run
// stops before any write: it is the platform's error, a wall (76), a login (77) or SCHEMA_MISMATCH, as for any other read.
//
// WHAT HAS BEEN RUN FOR REAL on a 乘方 plan (OVERALL_RUN below says it per command; the record is docs/VALIDATION.md section 44, 2026-10-10): two 全域 · 控成本 test plans this tool had made itself (paused,
// with a future start) were upgraded with plan-upgrade-overall; on an account whose 乘方 table is the React page, plan-budget (one plan, 300 → 400, the React body: no AdsData), plan-roi (one plan, 2.5 → 2.6,
// the React shape) and plan-rename (one plan) ran on one of them while it was a 乘方 plan, and plan-delete deleted BOTH as 乘方 plans in one request (the React batch body); every one of these ended
// VERIFIED_SUCCESS. NOT run: plan-switch on a 乘方 plan (left out on purpose), a delete of one 乘方 plan, budget / delete / switch for other counts of 乘方 plans in one request, and anything on a Vue
// 乘方 table (the one account works in the React table).

import { usageError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, mismatch } from './common.mjs';
import { isOverallPlan } from './plan-state.mjs';

/** GET get-whitelist: the flag map every 千川 page loads at start-up (the same request as `qianchuan account-features`; the page sends the account alone). */
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
/** true: the 乘方 plan list and detail of this account are the React page (the first of the six flags the page's redirect tests). */
export const OVERALL_LIST_FLAG = 'pmc_overall_list_v2';
/**
 * The whitelist flags the Vue host tests before it redirects /uni-prom/overall and the detail of a 乘方 plan to the React app, in the page's order (uni-pmc index~45.9779748b.js @21022,
 * index~21.106ecf94.js @36650): any one that is true sends the page to the React app. (The same test also asks an A/B variable that the whitelist does not hold.)
 */
export const REDIRECT_FLAGS = Object.freeze([OVERALL_LIST_FLAG, 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live']);
/** The A/B variable the page's redirect also tests (version 1 redirects); it is not in the whitelist, so this tool cannot read it. */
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
    switch: 'nothing — this command was left out on purpose, because a started 乘方 plan can deliver and a start also makes the platform pause the mutually exclusive plans of the same product',
    budget: 'one plan, 300 → 400 yuan, with this body (VERIFIED_SUCCESS); two to ten 乘方 plans in one request have not been run',
    roi: 'one plan, goal 2.5 → 2.6, with this body (VERIFIED_SUCCESS; the platform took the goal as a JSON number); the batch bar\'s request is not sent by this command',
    rename: 'one plan renamed (VERIFIED_SUCCESS)',
    delete: 'two plans deleted in one request with this batch body (both VERIFIED_SUCCESS); a delete of one 乘方 plan, and of three to ten in one request, have not been run',
});
/** What the notes of the commands that were not among the runs of 2026-10-10 say (the async batch commands, the 一键起量 pair): they have not met a 乘方 plan; the 乘方 writes that ran were other commands. */
export const COMMAND_UNRUN = 'this command has not been run against a 乘方 plan (the 乘方 writes of 2026-10-10, docs/VALIDATION.md section 44, were other commands)';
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

/** One get-whitelist request, the page's own start-up form (the account alone in the query, as create-reads.mjs asks it): the flags as a Map. A GET: it reads. */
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
 * The table this account's 乘方 plans live in, from its whitelist: React when ANY of the page's six redirect flags is true (REDIRECT_FLAGS), else Vue. `flag` / `flagValue` are
 * pmc_overall_list_v2 and what the whitelist says of it (null: not there); `via` lists the redirect flags that are true, in the page's order; `redirectFlags` has all six values (null: not there).
 * @returns {{ table: 'react'|'vue', flag: string, flagValue: boolean|null, via: string[], redirectFlags: object, budgetEditorFlag: boolean|null }}
 */
export function overallTableFrom(flags) {
    const redirectFlags = Object.fromEntries(REDIRECT_FLAGS.map((name) => [name, flagValue(flags, name)]));
    const via = REDIRECT_FLAGS.filter((name) => redirectFlags[name] === true);
    return {
        table: via.length > 0 ? 'react' : 'vue', flag: OVERALL_LIST_FLAG, flagValue: redirectFlags[OVERALL_LIST_FLAG], via, redirectFlags, budgetEditorFlag: flagValue(flags, OVERALL_BUDGET_EDITOR_FLAG),
    };
}

/** The ids of the 乘方 plans among these plan states. */
export const overallIds = (states) => states.filter(isOverallPlan).map((s) => s.id);

/**
 * What a run of a plan write builds its body from: null when no plan of the run is a 乘方 plan (nothing is read; the body is what it always was). Otherwise ONE get-whitelist read
 * decides the table, and the result says it: { table, flag, flagValue, budgetEditorFlag, ids (the 乘方 plans), style }, where `style` is 'react' (build the React table's body) or 'today'
 * (the body the command always built). Under the React table a run that also names plans that are not 乘方 plans is refused (a usage error: see the header); `difference` says, in the
 * words of the command, how the React table's body differs from the 全域 table's.
 */
export async function chooseOverallBody(t, account, states, { command, difference }) {
    const ids = overallIds(states);
    if (ids.length === 0) return null;
    const table = overallTableFrom(await readWhitelist(t, account));
    const style = table.table === 'react' ? 'react' : 'today';
    const others = states.filter((s) => !isOverallPlan(s)).map((s) => s.id);
    if (style === 'react' && others.length > 0) {
        throw usageError(
            `${command}: this run names 乘方 plans (${ids.join(', ')}) and plans that are not (${others.join(', ')}); this account's 乘方 table is the React page (${table.via.join(' and ')} true) and ${difference}: `
            + 'one request cannot be the page\'s own for both. Give them in separate runs; nothing was sent',
            'Run the command once for the 乘方 plans and once for the others.',
        );
    }
    return { ...table, ids, style };
}

/** Why the table is the one it is, in a sentence with the place in the page code. */
export function whyTable(info) {
    if (info.table === 'react') {
        const places = 'uni-pmc index~45.9779748b.js @21022 / @21493, index~21.106ecf94.js @36650 / @35563';
        const redirects = 'the page redirects /uni-prom/overall and the detail of a 乘方 plan to its React app';
        let lead;
        if (info.via.length === 1 && info.via[0] === info.flag) {
            lead = `${info.flag} is true on this account: ${redirects} (${places}; the navigator menu, qc_vmok_module 770.4cd5186a.js @66424, does the same)`;
        } else {
            const listSaid = info.via.includes(info.flag) ? '' : ` (${info.flag} is ${info.flagValue === false ? 'false' : 'not in the whitelist'})`;
            lead = `${info.via.join(' and ')} ${info.via.length > 1 ? 'are' : 'is'} true on this account${listSaid}: ${redirects} when ANY of ${REDIRECT_FLAGS.join(', ')} is true `
                + `(${places}; the navigator menu, qc_vmok_module 770.4cd5186a.js @66424, tests isHitOverallProductView, isHitPreventAccountStop and ${OVERALL_LIST_FLAG})`;
        }
        return `${lead}, so the 乘方 table the operator works in is the React page qc-pmc overall-prom/page.eec1419495.js, whose requests this run builds`;
    }
    return `${info.flag} is ${info.flagValue === false ? 'false on this account' : 'not in this account\'s whitelist (read as false)'}: the 乘方 table is the Vue page (uni-pmc index~31 / 32 / 34), `
        + `whose cells and batch bar send the bodies this command always sent; none of the other flags the page's redirect tests is true either (${REDIRECT_FLAGS.slice(1).join(', ')}), `
        + `and the page tests one more thing the whitelist does not hold — the A/B variable ${REDIRECT_AB_VARIABLE} (its version 1 sends the page to the React app all the same) — which this tool cannot read`;
}

/** The `overallTable` block of a result (a preview and a run alike): which table, from which flag and why, the 乘方 plans of the run, and whether the body is the React table's or the one the command always built. */
export function overallTableBlock(info) {
    return {
        table: info.table, flag: info.flag, flagValue: info.flagValue, via: info.via, plans: info.ids, body: info.style === 'react' ? 'react' : 'unchanged', why: whyTable(info),
        ...(info.budgetEditorFlag === null ? {} : { budgetEditorFlag: info.budgetEditorFlag }),
    };
}

/**
 * The paragraph of the help of plan-switch / plan-budget / plan-roi / plan-delete about 商品乘方 plans (adlabScene 1; `qianchuan uni-campaigns --scene overall` lists them). `react` says, in the command's
 * words, what the React table's body is where it differs; `run` is the command's OVERALL_RUN entry (what has been run for real on a 乘方 plan, and what has not).
 */
export const overallHelp = (react, run) => `商品乘方 plans (adlabScene 1): such a plan is written with the body of the 乘方 table THIS account works in. A run that holds one reads the account's whitelist ONCE (GET get-whitelist: the flags the
page's own redirect to the React 乘方 pages tests — ${REDIRECT_FLAGS.join(', ')} — and the page also tests an A/B variable ${REDIRECT_AB_VARIABLE}, which the whitelist does not hold and this tool cannot read):
true on any of ${REDIRECT_FLAGS.join(', ')} is the React page — ${react} — and none of them true is the Vue table, whose request is the one described above. The result's overallTable names the table,
the flags that decided (via), the value of ${OVERALL_LIST_FLAG}, the 乘方 plans of the run and whether the body is the React table's, and says why; a note names the page-code place of this write. A run of 全域 plans,
or of plans whose detail says no scene, reads nothing extra and builds exactly what it always built. A run that names 乘方 plans AND other plans is refused under the React table (a usage error after the
reads, before anything is sent — a preview too): the two tables send different bodies for several plans, and a request that is neither's is not sent; give them in separate runs. If the whitelist cannot be read,
or one of these flags is not true or false, the table is unknown and the run stops before any write. What has been ${OVERALL_RUN_LEAD}: ${run}.
`;
