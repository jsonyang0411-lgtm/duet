// `qianchuan plan-budget`: change the DAILY budget (每日预算) of 千川 plans — the inline budget editor of the 全域推广 plan table (QC-08).
//
// CURRENT VERIFICATION (2026-10-10): registered; offline regression plus the authorized real runs of docs/VALIDATION.md sections 21, 33, 38 and 44, each on test plans this tool had made itself and each read back
// (the first real test, 2026-09-30, raised one paused 控成本 推商品 plan from 300 to 400 yuan; a 1-yuan change was refused): one future-scheduled test plan 300 → 400 (控成本 and 放量), two plans in one request → 500,
// one 乘方 test plan 300 → 400 with the React table's body (no AdsData; section 44), and once the same request without the page's signature or the CSRF token, sent by tools/http-write-probe.mjs (section 38; `dy`
// writes stay page-only). NOT run for real: lowering a budget (every real change was a raise), a plan with spend, 推直播间 plans, more than two plans in one request, two to ten 乘方 plans in one request, the
// asynchronous path for more than ten plans, a Vue 乘方 table.
// The request-source grade below concerns the native front-end evidence; a successful tool call does not prove a current native UI call site.
// The historical implementation evidence follows (written before any real run: its "not seen" lists are as of 2026-09-29, and the paragraph above is the current state). See docs/QIANCHUAN-CRUD.md for the real execution and cleanup record.
//
// THE REQUEST, as the plan table's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-29;
// the request layer is described in plan-common.mjs — the account is in the query only):
//   POST /ad/api/data/v1/creation/batch_update_budget?aavid&gfversion      Content-Type: application/json
//   body  { UpdateBudgetInfos: [el, …], AdsData: [el, …], ForceAsync: <count > 10> }   — the SAME element list twice, as the page sends it
//   el    { ID: <plan id>, AdId: <plan id>, Value: <n>, AdBudget: <n>, DeliveryExtra: null }
// Citations: the row editor `UniBudgetEditPanel` (index~36.c1718432.js @60615, save handler `T`) calls `VV([{ adInfo, suggestedBudgetData,
// newBudget }])` (index~161.faf99eb4.js module 692226 @21785): `p` builds the element `{ ID: adInfo.id, AdId: adInfo.id, Value: Math.floor(_vF(r)),
// AdBudget: Math.floor(_vF(r)), DeliveryExtra: c }` (c is null unless a 放量 plan's typed value equals one of the platform's suggested
// budgets, when it carries the estimate's ROI fields — this command always sends null, as the page does for a typed value), `h` sends
// `pGF({ UpdateBudgetInfos: t, AdsData: t, ForceAsync: e.length > 10 })` — `pG` = `ee` of module 952289 (index~162 @81631)
// `ZP(d.updateBatchBudget, "POST", e)` with `updateBatchBudget: "/ad/api/data/v1/creation/batch_update_budget"` (@71010). The batch dialog
// (index~22.46419a59.js @18326) calls the same `VV`. `_vF` (index~144 @6413) is `currency(e, { precision: 5 }).multiply(1e5).value`: yuan
// × 100000 as an exact integer, which is why the budget of a plan is "1/100000 yuan" everywhere in this tool. The account: query only.
// More than ten plans: the page sets ForceAsync and gets a task; a run here takes at most ten.
//
// THE ANSWER as the page reads it (`h`): data.results[{ flag, object: { objectId }, error: { errorMessage } }] (flag false is a failure
// with those words), data.isAsync (true: the change is processed as a task, the page shows no success toast), data.taskId ("0": none).
// No answer has been captured. An answer that says isAsync true acknowledges nobody by itself: the read-back decides, and may still show the
// old value (ACCEPTED_UNVERIFIED) — read the plan again later.
//
// THE PAGE'S OWN RULES for a typed budget (`PB`, module 692226): at most two decimals (the regex /^-?([0-9])+(.[0-9]{1,2})?$/), greater
// than 0, at most 999999999.99 (`WpK`), at least 30 yuan for a 放量 plan (smartBidType 7, NO_BID) and 300 yuan for any other, and a change of
// at least 10 yuan (放量) / 100 yuan (other); a 放量 plan's maximum is the platform's own estimate (not read here). This command enforces the
// FORMAT and the absolute maximum (usage errors, nothing sent) and shows the other rules as `pageRules` per plan — advice, not a gate: the
// platform decides and answers in its own words. The value has no unit suffix: --to 120.5 means 120.5 yuan; the platform stores
// 12050000. A JSON number in an agreement is read as its shortest decimal text (so 0.1 + 0.2 style floats are refused as text with too many decimals).
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-state.mjs): `budget` (a string of digits, 1/100000 yuan,
// REQUIRED), `budgetMode` (0 = PERDAY; the page's BudgetMode is -1 INFINITE, 0 PERDAY, 1 TOTAL; a plan whose mode is not 0, or whose
// budgetModeView is not 0 — 1001 is DeliveryPackage7Day — is BLOCKED: this command writes the daily budget and changes no mode, and what the
// request would mean for another mode has not been seen), the lock `operation.budgetEditOperation.editable` (a lock that reads false BLOCKS the plan: the
// plan table's budget cell does not open for it and its batch dialog filters it out — plan-state.mjs lockReason has the citations; a lock that is not stated is
// unknown and does not block), and the fields a budget change must not disturb (name, budget mode, bid type, ROI goal, the switch). A plan that reads as deleted
// is blocked. A block that says the plan's budget is NOT a daily budget (a mode or a 7-day view that is not the daily one, a deleted plan) wins over "already at
// the requested value": a TOTAL-budget plan whose budget number equals the request has not got that DAILY budget, so it is FAILED with the reason, never
// NO_CHANGE_NEEDED; the lock only says a WRITE is not made now, so it matters only when a write would be sent (a locked plan that already has the budget is
// NO_CHANGE_NEEDED). A plan that is BLOCKED (either way) is not read for its budget: an
// unlimited plan may carry no budget at all, and that is a block, not a SCHEMA_MISMATCH that would stop the other plans of the run; only a plan that would
// be written must carry a budget in the shape seen (a string of digits), else SCHEMA_MISMATCH. The delivery state (adDeliveryType /
// adDeliveryName) and modifyTime are expected to move (a raised budget can bring a plan back from 预算耗尽) and are only reported.
// Not seen: the answer of this endpoint, an asynchronous one, a locked plan, a plan whose budget is not a whole number of cents, the HTTP form.
// Only the 全域推广 plan table's own call of this endpoint was read: the plan detail has no field that tells a 全域 plan from a 标准推广 one, so the command does
// not tell them apart (the 标准推广 table's own request was not read); the platform decides. The KIND of plan: the row editor and this endpoint are generic
// (`adInfo.marGoal` only goes to the page's event log); the plan table's editor was read for 推商品 and 推直播间 plans (the LIVE paragraph below — the batch bar offers no budget change for
// 推直播间 plans: its actions are start and pause only, index~161 module 533937); for any other kind of plan this command does not refuse the plan and the platform decides.

//
// LIVE (推直播间, marGoal 2) — checked 2026-09-30 by the qc-live package: the row's budget cell is ONE component
// for every kind of plan — `UniBudgetCell` (uni-pmc index~31.06859b53.js module 374377 @73124: the label "每日预算", `budget / 1e5` yuan, editing disabled with `msg` when
// `operation.budgetEditOperation.editable` is not true, no marGoal test) — and its save is the same `VV` (module 692226 @21786), whose element is the same `{ ID, AdId, Value:
// floor(yuan × 1e5), AdBudget, DeliveryExtra }`. So a live plan is written with the request above and in the same units. What differs for a live plan is only advice: the page's
// validator `PB` warns (does not refuse) when a 推直播间 控成本 budget is below the platform's suggested budget ("预算低不利于获取流量，请勿小预算多次上调…"), and reads the suggested
// budget with the live plan's `dailyDeliverySeconds` (module 692226 `m`); this command reads no suggestion. The batch bar of the live table offers no budget change (start / pause).
// A 放量 live plan's largest budget is the platform's own estimate (also not read).
//
// TWO CELLS, ONE REQUEST. The budget cell exists twice, as `UniBudgetCell`: the 全域 table's (index~36.c1718432.js module 72736 @64071, whose edit panel `UniBudgetEditPanel` @60615 is the one cited above) and the
// 商品乘方 table's (index~31.06859b53.js module 374377 @73124, hosted by that table's 投放设置 cell, index~32.cacf31fe.js @19078; its edit panel, module 645548 @69940, calls the same `VV` @71533). Neither
// tests the plan's marGoal. THE WHITELIST VARIANT OF THE EDITOR belongs to the 乘方 cell ONLY: it swaps its inline editor for a React component, `OverallEditBudget`, when the page's whitelist has
// `pmc_overall_edit_budget_upgrade` (module 374377: the component is loaded from the separate package `@qianchuan-vmok/pmc-react/components` @74031, the flag is read @74280, `showEditIcon: !x`
// @76125, the component sits in the `icon` slot when the flag is set @76534); the 全域 cell has no such swap. (When this was first read, that component's save request and rules were NOT in the code store and
// the request above was only the inline editor's — the non-whitelist path of both cells; the component's writer was found afterwards, 2026-10-09: the next paragraph.) The tool's budget writes on 全域 plans
// (paused test plans, 控成本 and 放量: docs/VALIDATION.md sections 21, 33) showed that the platform accepts the request above; the React editor's request (next paragraph) was accepted too, on a 乘方 plan, on 2026-10-10 (section 44).
//
// A 商品乘方 PLAN (adlabScene 1; 2026-10-09, overall-table.mjs): the body above is the 全域 table's writer and the Vue 乘方 cell's. THIS account's 乘方 table is the React page (one of the page's seven redirect tests is true: a whitelist flag such as
// pmc_overall_list_v2, or the A/B variable on version 1; the page redirects the 乘方 list and detail to it), whose row budget cell (overall-prom/page.eec1419495.js `iW` @122916 → `iH` @122844 → module 97886 `u` of the React remote, async-main.7592535af6.js @526285) sends
// { UpdateBudgetInfos: [el, …], ForceAsync } — the same element, NO AdsData (the module 97886 that the earlier reading of the page code could not find in the store is defined there). A run that holds a 乘方 plan
// reads the table once (overall-table.mjs readOverallTable: the whitelist, and user/info when no flag decides) and builds that body when it is the React page (reactBudgetBody); a run that also names plans that are not 乘方 plans is then refused (a usage error before any write: the 全域 plans'
// body has the AdsData key). On the Vue table with pmc_overall_edit_budget_upgrade true the page opens the React editor for a row: not modeled (the body stays the one above; a note says so). A run of
// 全域 plans reads nothing extra and builds what it always built.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, BUDGET_MODES, checkAccountOption, enumName, mismatch, qianchuanContext } from './common.mjs';
import { OVERALL_RUN, OVERALL_RUN_LEAD, VUE_TABLE_WHY, VUE_UNRUN, chooseOverallBody, overallHelp, overallTableBlock, unseenWords, viaWords } from './overall-table.mjs';
import {
    BUDGET_PATH, ID_HINT, MAX_PLANS, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, availability, buildPlanWrite, parseOperationAnswer, planWriteParts,
} from './plan-common.mjs';
import { addSceneNotes, lockReason, readPlanState } from './plan-state.mjs';

/**
 * What the note of a run says of its 商品乘方 plans (plan-state.mjs sceneNotes): the page-code place of THIS write in the table the account works in (overall-table.mjs), and what has been run for real
 * on such a plan (OVERALL_RUN). `info` is chooseOverallBody's answer for the run.
 */
export function sceneEntry(info) {
    if (info?.table === 'react') {
        return `this account's 乘方 table is the React page (${viaWords(info)})${unseenWords(info)}: its row budget cell (overall-prom/page.eec1419495.js \`iW\` @122916 → \`iH\` @122844 → module 97886 \`u\` of the React remote, `
            + 'async-main.7592535af6.js @526285) posts { UpdateBudgetInfos: [{ ID, AdId, Value, AdBudget, DeliveryExtra }], ForceAsync } and NO AdsData: the body this command builds for a 乘方 plan on this table '
            + '(Value is yuan × 100000; the page\'s minimum is 300 yuan and its smallest change 100, shown as pageRules); the batch bar\'s 预算 action (`eU` @275990 of the same page → the dialog module 5471, '
            + '27.e82f7d4770.js @122777, whose submit is the builder `by` of module 97886) posts the list of its rows the same way, so a run of two to ten 乘方 plans is that action\'s request; '
            + `what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.budget}`;
    }
    return `this account's 乘方 table is the Vue page (${VUE_TABLE_WHY}): it has this write as a row cell: its 投放设置 cell (uni-pmc index~32.cacf31fe.js @19078) holds UniBudgetCell `
        + '(index~31.06859b53.js @73124), whose edit panel (index~31 @69940) calls VV (index~161.faf99eb4.js @21786), the function the 全域 table\'s panel calls too — so the request of this command is the page\'s own '
        + `for a 乘方 plan there (with pmc_overall_edit_budget_upgrade the row opens the React editor instead: its writer is the React one); ${VUE_UNRUN}`;
}

/** The note of a run on the Vue table whose account also has pmc_overall_edit_budget_upgrade: the one combination of the two bodies this command does not model (overall-table.mjs). */
export const EDITOR_FLAG_NOTE = 'pmc_overall_edit_budget_upgrade is true on this account: on the Vue 乘方 table the page opens the React budget editor for a row, which posts no AdsData; this command still sends the body '
    + 'it always sent (with AdsData) there — which body the page sends for that combination (the Vue table with the React editor) is not modeled, and it is not the combination of the account the React table was read on';

/** The page's absolute maximum for a typed budget, in yuan (`WpK` = 999999999.99, uni-pmc index~142 module 510301) and in units of 1/100000 yuan. */
export const MAX_UNITS = 99999999999000;
const UNITS_PER_YUAN = 100000;
/** smartBidType of a 放量 plan (the page's `lO2.NO_BID`, campaign-detail SMART_BID_TYPES). */
const NO_BID = 7;
/** The page's BudgetModeView entries for the codes this command names in a block reason (uni-pmc index~143 @56785). */
const MODE_VIEW_NAMES = Object.freeze({ '-1': 'INFINITE', 0: 'PERDAY', 1: 'TOTAL', 1001: 'DeliveryPackage7Day' });

// Fields a budget change must leave alone (a change is CHANGED_WITH_SIDE_EFFECT), and fields whose change is an expected effect.
const WATCH_FIELDS = ['name', 'budgetMode', 'budgetModeView', 'smartBidType', 'ecpRoi2Goal', 'adOptType'];
const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-budget — change the daily budget (每日预算) of plans (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; at most ${MAX_PLANS} per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to <yuan>          the daily budget in yuan the plans should end at (every listed plan gets this value; use --agreement for one value
                       per plan): plain digits with at most two decimals, greater than 0, at most 999999999.99 (120 or 120.5, no unit, no sign)
  --from <yuan>        (optional) the daily budget the plans are approved to be at NOW (up to five decimals): a plan that no longer reads it
                       is not written
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the inline 每日预算 editor of a plan row in the 全域推广 plan table (and its batch dialog). It changes the daily budget of the
plan and nothing else. One request per run: POST /ad/api/data/v1/creation/batch_update_budget { UpdateBudgetInfos: [el], AdsData: [el],
ForceAsync: false } with el = { ID, AdId, Value, AdBudget, DeliveryExtra: null } — Value and AdBudget are the budget in 1/100000 yuan (yuan × 100000,
an exact integer), the page's own conversion. More than ${MAX_PLANS} plans are the page's asynchronous task and are not offered.
${SCOPE_HELP}${overallHelp('{ UpdateBudgetInfos: [el, …], ForceAsync } with the same elements and NO AdsData — the row budget cell of overall-prom/page.eec1419495.js, module 97886 `u` of the React remote @526285, and the batch bar\'s 预算 action for two to ten plans (`eU` @275990 → the dialog module 5471 of 27.e82f7d4770.js, which submits through the same builder)', OVERALL_RUN.budget)}A plan's state is read with the request qianchuan campaign-detail sends. A plan whose budgetMode is not 0 (daily; -1 unlimited, 1 total) or
whose budgetModeView is not 0 (1001 is a 7-day package) is BLOCKED (FAILED, nothing sent): this command sets the daily budget and never a mode;
so is a plan that reads as deleted. A plan that is blocked is not read for its budget (an unlimited plan may carry none), so it never stops the other plans of the run;
a plan that would be written must carry its budget as a string of digits, else the run stops with SCHEMA_MISMATCH and nothing is sent. A blocked plan whose budget number equals the request
is still blocked (FAILED), never NO_CHANGE_NEEDED: a TOTAL budget of 50 is not a daily budget of 50. The platform's own lock on the budget (operation.budgetEditOperation.editable false, with its
reason) BLOCKS the plan: the plan table disables the budget cell for it and its batch dialog filters it out, so this tool sends no request the page never builds for it (FAILED, nothing sent, the
lock's words in the detail and in "state"); a lock that is not stated (no flag) is not a lock, and a plan that already has the requested budget needs no write, so it is NO_CHANGE_NEEDED whatever its
lock. What this write must not change (name, budget mode, bid type, ROI goal, the on/off switch) is compared
before and after; the delivery state and modifyTime are expected to change. The result's "requestedValues" lists, per plan, the yuan and the
1/100000-yuan integer that is sent.
The page's own rules for a typed budget are shown as "pageRules" per plan and are advice, not a gate: at least 30 yuan for a 放量 plan (smartBidType
7) and 300 yuan for any other, and a change of at least 10 yuan (放量) / 100 yuan (other); a 放量 plan's maximum is the platform's own estimate
(not read here). The platform decides and answers in its own words. Whether the plan table offers this editor for every kind of plan was not checked kind by kind: the batch bar offers no budget change for
推直播间 plans (its actions are start and pause only), and this command does not refuse a 推直播间 plan; the platform decides. (For 推直播间 plans that sentence was overtaken by the check recorded in the
last paragraph below; it still holds for every other kind of plan.) If the platform says the change is processed asynchronously (isAsync), nothing
is acknowledged by that alone and the read-back may still show the old budget: read the plan again later.
${availability('grade B (the plan table\'s own code)',
    'raising the daily budget of one future-scheduled test plan, 300 → 400 yuan (控成本: sections 21, 33; 放量: section 33), of two plans in one request, → 500 (section 21), and of one 乘方 test plan with the React table\'s body, 300 → 400 (section 44); a 1-yuan change was refused (2026-09-30); the same request without the page\'s signature or the CSRF token once, sent by tools/http-write-probe.mjs, not by a `dy` write (section 38)',
    'lowering a budget (every real change was a raise), a plan with spend, a 推直播间 plan, more than two plans in one request, two to ten 乘方 plans in one request, the asynchronous path for more than ten plans, a Vue 乘方 table')}${OUTCOMES_HELP}${RESTORE_HELP}A budget that read with more than two decimals before the write has no restore entry
(this command writes two decimals, like the page's input); the result says so.
Live plans (推直播间), checked afterwards (this overtakes the sentence above about the kinds of plan, for them): the row's budget cell is the same component for every kind of plan, gated by the platform's
budgetEditOperation flag, and its save is the same call, so this command sends the row's request for a live plan, in the same units; only the batch bar of the live table has no budget
change. The page adds a warning (not a refusal) for a 控成本 live plan whose budget is below the platform's suggested budget; this command reads no suggestion.
On an account whose page whitelist has pmc_overall_edit_budget_upgrade the 乘方 table's budget cell opens another editor instead (the React component \`OverallEditBudget\` of the separate package \`@qianchuan-vmok/pmc-react\`);
its save request was found afterwards (module 97886 of the React remote: { UpdateBudgetInfos, ForceAsync }, no AdsData) and a run on a 乘方 plan builds it when the account's 乘方 table is the React page (see the 商品乘方 paragraph
above; the platform accepted it on a 乘方 plan on 2026-10-10, docs/VALIDATION.md section 44); the 全域 table's cell has no such swap and keeps the inline editor and the request above (budget writes on 全域 plans, sections 21, 33, show the platform accepts that request).
`;

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v);

/**
 * An amount in yuan as this command takes it: a string of plain digits (no sign, no exponent, no spaces, no leading zeros), or a finite
 * number whose shortest decimal text is such a string. Exact: the units are integer arithmetic on the text, never a float product.
 * @returns {{units: number, unitsText: string, text: string}}  units of 1/100000 yuan (a safe integer), that integer as text, and the canonical yuan text
 */
export function parseYuan(value, { label, maxDecimals = 2, allowZero = false } = {}) {
    if (!Number.isInteger(maxDecimals) || maxDecimals < 0 || maxDecimals > 5) throw new RangeError('parseYuan: a budget has at most five decimals (units of 1/100000 yuan)');
    if (typeof value !== 'string' && typeof value !== 'number') throw usageError(`${label} must be an amount in yuan (got ${kindOf(value)})`);
    const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : 'not a finite number') : value;
    const shown = JSON.stringify(raw.length > 40 ? `${raw.slice(0, 40)}…` : raw);
    const m = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(raw);
    if (m === null) throw usageError(`${label} must be plain digits in yuan with at most ${maxDecimals} decimals: no sign, unit, exponent or spaces (got ${shown})`);
    const decimals = m[2] ?? '';
    if (decimals.length > maxDecimals) throw usageError(`${label} has ${decimals.length} decimals; at most ${maxDecimals} are accepted (got ${shown})`);
    const units = BigInt(m[1]) * BigInt(UNITS_PER_YUAN) + BigInt(decimals.padEnd(5, '0'));
    if (!allowZero && units === 0n) throw usageError(`${label} must be greater than 0 (got ${shown})`);
    if (units > BigInt(MAX_UNITS)) throw usageError(`${label} is above the page's maximum of 999999999.99 yuan (got ${shown})`);
    return { units: Number(units), unitsText: units.toString(), text: unitsToYuan(units.toString()) };
}

/** A budget in units of 1/100000 yuan (a string of digits) as canonical yuan text: no leading zeros, no trailing decimal zeros. Exact. */
export function unitsToYuan(unitsText) {
    if (typeof unitsText !== 'string' || !/^\d+$/.test(unitsText)) throw new TypeError('unitsToYuan takes a string of digits');
    const digits = unitsText.replace(/^0+(?=\d)/, '').padStart(6, '0');
    const whole = digits.slice(0, -5).replace(/^0+(?=\d)/, '');
    const frac = digits.slice(-5).replace(/0+$/, '');
    return frac === '' ? whole : `${whole}.${frac}`;
}

/** The plan's budget as digits of 1/100000 yuan, exactly the type the detail carries (a string of digits); anything else is SCHEMA_MISMATCH. */
export function budgetUnits(state, what) {
    if (typeof state.budget !== 'string' || !/^\d+$/.test(state.budget)) {
        throw mismatch(what, `"budget" is ${state.budget === null ? 'missing or null' : typeof state.budget === 'string' ? JSON.stringify(state.budget.slice(0, 40)) : typeof state.budget}, not a string of digits`);
    }
    return BigInt(state.budget).toString();
}

/** The targets of this run: [{ id, to: parsed yuan, from: parsed yuan | null }] from the flags or the agreement; every problem is a usage error. */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: MAX_PLANS }).map((t) => ({
            id: t.id,
            to: parseYuan(t.to, { label: `agreement target ${t.id}: "to"` }),
            from: t.from === null ? null : parseYuan(t.from, { label: `agreement target ${t.id}: "from"`, maxDecimals: 5, allowZero: true }),
        }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: the daily budget in yuan');
    const to = parseYuan(opts.to, { label: '--to' });
    const from = opts.from === undefined ? null : parseYuan(opts.from, { label: '--from', maxDecimals: 5, allowZero: true });
    return parseIdList(opts.id, { name: 'id', max: MAX_PLANS }).map((id) => ({ id, to, from }));
}

/** The elements of the budget request, one per plan: the page's `{ ID, AdId, Value, AdBudget, DeliveryExtra }` (both tables' writers build this element). */
function budgetElements(entries, name) {
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_PLANS) throw new RangeError(`${name} takes 1 to ${MAX_PLANS} plans`);
    return entries.map(({ id, units }) => {
        if (typeof id !== 'string' || !Number.isSafeInteger(units) || units <= 0 || units > MAX_UNITS) throw new TypeError(`${name}: an entry needs a plan id and a budget in units`);
        return { ID: id, AdId: id, Value: units, AdBudget: units, DeliveryExtra: null };
    });
}

/** The request body for these budgets: the page's `h` — the same element list as UpdateBudgetInfos and AdsData, ForceAsync from the count. */
export function budgetBody(entries) {
    const list = budgetElements(entries, 'budgetBody');
    return { UpdateBudgetInfos: list, AdsData: list, ForceAsync: entries.length > 10 };
}

/**
 * The request body as the React 乘方 table's row budget cell builds it (module 97886 `u` of the React remote, qc-pmc async-main.7592535af6.js @526285 / @526920, overall-table.mjs): the same
 * elements as UpdateBudgetInfos and ForceAsync from the count — and no AdsData.
 */
export function reactBudgetBody(entries) {
    return { UpdateBudgetInfos: budgetElements(entries, 'reactBudgetBody'), ForceAsync: entries.length > 10 };
}

/** Why a plan is blocked for a daily-budget change, as a list (empty: not blocked). */
export function blockReasons(state) {
    const reasons = [];
    if (state.deleted) reasons.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan's budget cannot be changed`);
    if (state.budgetMode === null) {
        reasons.push('the plan\'s detail carries no budgetMode, so this tool cannot tell whether its budget is a daily budget');
    } else if (state.budgetMode !== 0) {
        const name = enumName(BUDGET_MODES, state.budgetMode);
        reasons.push(`the plan's budget mode is ${name ?? 'unknown'} (budgetMode ${state.budgetMode}), not a daily budget (PERDAY 0); this command sets the daily budget and changes no mode`);
    }
    if (state.budgetModeView !== null && state.budgetModeView !== 0) {
        const name = Object.hasOwn(MODE_VIEW_NAMES, state.budgetModeView) ? MODE_VIEW_NAMES[state.budgetModeView] : null;
        reasons.push(`the plan's budget view is ${name ?? 'unknown'} (budgetModeView ${state.budgetModeView}), not a daily budget (PERDAY 0); this command sets the daily budget and changes no mode`);
    }
    return reasons;
}

/**
 * The page's own rules for a typed budget that this command does not enforce (module 692226 `PB`): the smallest budget and the smallest
 * change, by plan kind. Advice for the preview and the result: { minYuan, minChangeYuan, belowMinimum, changeBelowMinimum }.
 */
export function pageRules(smartBidType, currentUnitsText, toUnits) {
    const noBid = smartBidType === NO_BID;
    const minYuan = noBid ? 30 : 300;
    const minChangeYuan = noBid ? 10 : 100;
    const change = BigInt(currentUnitsText) > BigInt(toUnits) ? BigInt(currentUnitsText) - BigInt(toUnits) : BigInt(toUnits) - BigInt(currentUnitsText);
    return {
        kind: noBid ? '放量 (smartBidType 7)' : 'other than 放量', minYuan, minChangeYuan,
        belowMinimum: BigInt(toUnits) < BigInt(minYuan) * BigInt(UNITS_PER_YUAN),
        changeBelowMinimum: change < BigInt(minChangeYuan) * BigInt(UNITS_PER_YUAN),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first (the whole
    // qianchuan family is tested to refuse a malformed --aavid before anything else).
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const states = await mapLimit(targets, (target) => readPlanState(t, account, target.id));
        // A 乘方 plan is written with the body of the table the account works in (overall-table.mjs); a run that mixes 乘方 plans and others is refused under the React table.
        const overall = await chooseOverallBody(t, account, states, { command: 'plan-budget', difference: 'its row budget editor sends no AdsData, which the 全域 table\'s does' });
        const wanted = new Map(targets.map((target) => [target.id, target.to]));
        const read = (state) => budgetUnits(state, `计划 ${state.id} 的日预算`);
        // A blocked plan is never written, so its budget is not needed: shown when the detail carries a string of digits, null (and "(no budget)") when it does not.
        // A plan that would be written must carry one (budgetUnits: SCHEMA_MISMATCH otherwise).
        // Two kinds of block. What says the budget is NOT a daily budget (`unsoundOf`: a mode or a view that is not the daily one, a deleted plan) wins over "already at the requested
        // value" — the number of a TOTAL budget is not a daily budget. The platform's lock (`lockOf`) says only that a write is not made now: it matters only when one would be sent.
        const unsoundOf = new Map(states.map((state) => [state.id, blockReasons(state)]));
        const lockOf = new Map(states.map((state) => [state.id, lockReason(state, 'budget')]));
        const stopped = (state) => unsoundOf.get(state.id).length > 0 || lockOf.get(state.id) !== null; // a plan that will not be written
        const unitsOf = (state) => (!stopped(state) ? read(state)
            : (typeof state.budget === 'string' && /^\d+$/.test(state.budget) ? BigInt(state.budget).toString() : null));
        const plans = targets.map((target, i) => {
            const state = states[i];
            const units = unitsOf(state);
            const current = units === null ? '(no budget)' : unitsToYuan(units);
            const noChange = unsoundOf.get(state.id).length === 0 && current === target.to.text;
            const lock = lockOf.get(state.id);
            const blocked = noChange ? [] : [...unsoundOf.get(state.id), ...(lock === null ? [] : [lock])];
            return {
                id: target.id, current, desired: target.to.text, noChange,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from === null ? undefined : target.from.text,
                conflictCheck: async () => unitsToYuan(read(await readPlanState(t, account, target.id))),
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            const entries = accepted.map((p) => ({ id: p.id, units: wanted.get(p.id).units }));
            return planWriteParts(account, BUDGET_PATH, overall?.style === 'react' ? reactBudgetBody(entries) : budgetBody(entries));
        };
        let answered = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch_update_budget',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async (accepted) => {
                const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
                answered = sent.data;
                return sent;
            },
            parse: parseOperationAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: (row) => unitsToYuan(read(row)),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: MAX_PLANS,
        });
        // A restore this command would refuse (the budget it read had more than two decimals) is not offered, and the result says so.
        const droppedRestores = [];
        for (const it of outcome.items) {
            if (it.restore && it.restore.to && /\.\d{3,}$/.test(String(it.restore.to))) { droppedRestores.push(it.targetId); it.restore = null; }
        }
        if (droppedRestores.length) {
            outcome.restore = outcome.restore.filter((r) => !droppedRestores.includes(r.targetId));
            outcome.notes = [...(outcome.notes ?? []), `no restore entry for ${droppedRestores.join(', ')}: the budget it read before has more than two decimals, which this command does not write (the page's input takes two); currentValue says what it was`];
        }
        addSceneNotes(outcome, states, sceneEntry(overall));
        if (overall?.table === 'vue' && overall.budgetEditorFlag === true) outcome.notes = [...(outcome.notes ?? []), EDITOR_FLAG_NOTE];
        const answer = answered === null ? null : {
            isAsync: typeof answered.isAsync === 'boolean' ? answered.isAsync : null,
            taskId: (typeof answered.taskId === 'string' && /^\d+$/.test(answered.taskId)) || Number.isSafeInteger(answered.taskId) ? String(answered.taskId) : null,
            results: Array.isArray(answered.results) ? answered.results.length : null,
        };
        if (answer?.isAsync === true) {
            ctx.note?.('note: the platform says it processes this budget change asynchronously (isAsync true): nothing is acknowledged by that alone, and the read-back may still show the old budget — read the plan again later.');
        }
        return finishWrite({
            site, command: 'plan-budget', execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false,
                    basis: overall?.style === 'react'
                        ? 'the React 乘方 table\'s row budget cell builds this request (overall-prom/page.eec1419495.js `iW` @122916 → `iH` @122844 → module 97886 `u`, async-main.7592535af6.js @526285; endpoint wrapper @234123); for two to ten plans the batch bar\'s 预算 action builds the list through the same builder (`eU` @275990 → the dialog module 5471 of 27.e82f7d4770.js @122777); '
                            + `what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.budget}; no native UI request capture of it exists (the 全域 table's editor, with AdsData in the body, was accepted on 全域 plans from 2026-09-30 on)`
                        : overall !== null
                            ? 'the Vue 乘方 table\'s row budget cell builds this request (uni-pmc index~31 @73124 UniBudgetCell → module 692226 `VV` @21785 → `pG` @81631, the 全域 table\'s writer); '
                                + `${VUE_UNRUN}; no native UI request capture of it exists; with pmc_overall_edit_budget_upgrade the page opens the React editor for a row instead, which posts no AdsData (not modeled: a note says so)`
                            : 'the plan table\'s inline budget editor builds exactly this request (uni-pmc index~36 @60615 → module 692226 `VV` @21785 → `pG` @81631); the 全域 table\'s cell has no whitelist variant of the editor — on an account whose page '
                                + 'whitelist has pmc_overall_edit_budget_upgrade the 乘方 table\'s cell opens the React component OverallEditBudget instead, whose save request was found in the saved page code (module 97886 of the React remote; this command '
                                + 'builds it for a 乘方 plan on the React table, and the platform accepted it on 2026-10-10: docs/VALIDATION.md section 44); budget writes with this request were accepted on 全域 plans from 2026-09-30 on (sections 21, 33, 38)',
                } : null,
                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),
                requestedValues: describedIds.map((id) => ({ id, yuan: wanted.get(id).text, value: wanted.get(id).units })),
                ...(answer ? { answer } : {}),
                state: states.map((s, i) => {
                    const units = unitsOf(s);
                    return {
                        id: s.id, name: s.name, budgetYuan: units === null ? null : unitsToYuan(units), budgetMode: s.budgetMode, budgetModeView: s.budgetModeView,
                        delivery: s.adDeliveryName, smartBidType: s.smartBidType, deleted: s.deleted,
                        budgetEditable: s.budgetEditable, budgetLockedBecause: s.budgetLockedBecause, kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,
                        pageRules: units === null ? null : pageRules(s.smartBidType, units, targets[i].to.units),
                    };
                }),
            },
        });
    } finally {
        t.close();
    }
}
