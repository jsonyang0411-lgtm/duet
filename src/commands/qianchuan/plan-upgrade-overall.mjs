// `qianchuan plan-upgrade-overall`: upgrade ONE 全域 · 控成本 plan to a 商品乘方 plan, IN PLACE (QC-08) — the page's 升级乘方 dialog. The plan keeps its id, name, budget, switch and schedule; the platform sets its scene
// (AdlabScene 1), its goal type (DeepExternalAction 576) and its cost scope (OverallROICostItems). The way back is `plan-downgrade-uni`.
//
// AVAILABILITY (2026-10-10; the four levels, kept apart): (1) registered and previewable — yes; (2) execution path verified OFFLINE against a fake platform that answers only in the shapes the page's code reads and the
// live reads of 2026-10-09 showed; (3) real execution authorized — yes, per run: the written agreement of 2026-10-10 (two 全域 · 控成本 test plans this tool made itself, paused, with a future start; the allowed
// changes, the read-back and the way back written down first) covers that run only, and a new real run needs a new one; (4) really executed — YES, three times, all VERIFIED_SUCCESS (docs/VALIDATION.md section 44,
// 2026-10-10, on an account whose 乘方 table is the React page): a first plan with its own goal, a second plan with --roi 2.5, and the first plan again after plan-downgrade-uni had switched it back; a PREVIEW on an
// existing 全域 · 控成本 plan also passed every gate of the page on real data. Seen: the platform's answer to the first upgrade was synchronous (isAsync false, taskId "0", one result row); it did NOT start either
// paused plan (both read off throughout); after the upgrade the plan was listed in the 乘方 table and no longer in the four 全域 views, after the switch back the other way round; a plan that had been switched back could
// be upgraded again; the platform's upgrade info gave the cost items [3, 4] and the read-back showed them, the goal as sent, and name, budget, bid type and schedule unchanged. The request itself is still grade B: the
// page's code builds it and there is no native-UI capture of it (seenOnTheWire stays false, which means exactly that, not that the tool never sent it). NOT seen: the effects on OTHER objects (the page says the platform
// pauses the mutually exclusive 全域 / 标准 plans of the same product and ends 小店随心推 orders; the two test products had neither, and this tool cannot read the orders), the upgrade of a plan that is ON, of a 放量,
// 全店托管 or 推直播间 plan, and anything beyond one account and one to three runs per action.
//
// WHY IT EXISTS. The operator's account holds 全域 plans (adlabScene 0) and 商品乘方 plans (adlabScene 1); the tool created and adjusted the first kind and only listed the second. The page has an in-place upgrade of
// a 控成本 plan ("升级乘方") and a reverse ("切换为全域投放"). With them the tool can do what the operator does with their plans, and own a tool-made 乘方 test plan on which every 乘方 write can be accepted live.
//
// THE REQUEST (page code, bundle store qianchuan, read 2026-10-09 — plan-convert-common.mjs has the full account): the single-plan dialog (PMC index~25.4f1d3a60.js module 936712 "new-index", the OK handler
// `eI` @77916 → `ek` @76281) posts ONE request,
//   POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi?aavid&gfversion
//   { UpdateRoi2Infos: [{ ID: "<planId>", value: <goal>, AdlabScene: 1, DeepExternalAction: 576, OverallROICostItems: [<items>] }] }
// `value` is the plan's own goal (`adDetailInfo.ecpRoi2Goal`: with the flag hitCommissionFreeUpgrade the dialog keeps it, @81700; without it the dialog prefills the platform's suggested goal, which this
// tool does not read — `--roi` names the goal then), `OverallROICostItems` the list of the dialog's own read, GET get_overall_marketing_upgrade_ad (never the detail's list: a 全域 plan's is empty). The dialog
// stops with 系统异常，请刷新重试 and sends nothing when that read has no items; success is `results[0].flag === true`.
//
// WHAT THE DIALOG DOES THAT THIS COMMAND DOES NOT. After a good answer, for a plan that is not on (`adOptType !== Enable`) it sends a SEPARATE start (`xG$(id, true)` = batch_update_operation, optType 1; its errors
// are swallowed, @79272), then navigates to the plan's edit form. This command sends no start: a paused plan stays paused, the read-back checks the switch, and a plan that reads ON afterwards although it was
// OFF is CHANGED_WITH_SIDE_EFFECT with a note that names the command to pause it — it does not send a second write on its own (decision below). The dialog also asks a second confirm first (the platform pauses
// mutually exclusive 全域 / 标准 plans of the same product "if any" and ends 小店随心推 orders irreversibly: @79878); running this command with --execute is that confirmation, and the preview says it in
// substance. A 放量 plan is upgraded by the page by CREATING a new 乘方 plan (`eb` @76756, create_overall_order_for_nobid) — a creation, not built here.
//
// THE PAGE'S PRECONDITIONS, mirrored as blocks with reasons (AdDetailTabs~5.20b825ea.js `em` @14114, `ef` @14524; the row-menu twin: PMC index~36 @38612; the dialog: index~25): the account's whitelist has
// inOverallMarketingWhiteList (one read of get-whitelist per run); the plan is a 控成本 推商品 plan of the 全域 table (autoManageCmd.adlabScene defined and not 1; smartBidType 0; marGoal 1 — the live flow and the
// 全店托管 flow were not read: a detail that names a shop, `uniPromShopId`, is a 全店托管 plan by the dialog's own test `et`, index~25 @71912, and so is one the upgrade info calls isUniPromShop); no 乘方 twin
// (`roi2BrotherAdInfo.adlabScene === 1`); `operation.editOperation.editable` and no AnchorForbid limit; `operation.roi2GoalOperation.editable` — both read as the page reads them, `!get(…editable)`: a
// flag the detail does not STATE disables the button as a false one does, so it blocks; a goal that is not empty or 0 (the button is disabled while it is, 请填写ROI目标 @80767); and the platform's own upgrade
// info has an entry for the plan with non-empty items, every one of them in the page's enumeration of cost items (1 to 4; an EMPTY map is the answer a 乘方 plan gets). A plan that is a 乘方 plan already is
// NO_CHANGE_NEEDED; a deleted plan is FAILED.
//
// THE VERDICT is the answer AND the read-back, never the answer alone: VERIFIED_SUCCESS needs results[0].flag true AND a patient read-back (read-back.mjs: the detail may lag; READS ONLY, the write is never
// repeated) that shows adlabScene 1, non-empty overallRoiCostItems, the goal as sent, a plan that does not read as deleted, and name / budget / budget mode / bid type / switch / schedule UNCHANGED (the
// deepExternalAction, the delivery state and modifyTime are expected to move). An answer without a results list, with another number of rows, or about another plan is an anomaly: at best OBSERVED_DESIRED_STATE.
//
// DECISION: NO `--pause-if-started`. An option in the style of --pause-after-create would send a SECOND write when the plan reads ON after the upgrade. It is not built: (1) the page needs a separate explicit
// start request, and on 2026-10-10 the platform did not start either of the two paused plans it upgraded (docs/VALIDATION.md section 44), so the surprise is not expected (a plan that is ON was not tried); (2) the read-back detects it (CHANGED_WITH_SIDE_EFFECT, exit 1, a note with the exact pause command), and
// the operator or the acceptance runner decides; (3) a pause of a 乘方 plan carries its own platform effects ("需手动恢复" for the plans a start paused: plan-switch.mjs), which is a business decision, not the
// tool's; (4) one write per run is the base's discipline, and a second one would be a write made by a rule nobody approved.
//
// Seen on 2026-10-10 (docs/VALIDATION.md section 44): the answer of this write (see AVAILABILITY), the plan's move from the four 全域 views into the 乘方 table, and that the platform accepts the request although it was
// not made from the dialog (this tool sent it). Not seen: what the platform does to mutually exclusive plans and to 小店随心推 orders; the upgrade of a plan that is ON; the type of `value` the dialog's editor emits
// when the operator edits the goal (this command sends a number, and the platform took it); the HTTP form (a write has none).

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { COMMISSION_FREE_FLAG, OVERALL_LIST_FLAG, UPGRADE_WHITELIST_FLAG, flagValue, readWhitelist } from './overall-table.mjs';
import { ID_HINT, OUTCOMES_HELP, ROI_PATH, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import {
    COST_ITEMS, UPGRADE_INFO_PATH, editLockReasons, parseConvertAnswer, readConvertState, readUpgradeInfo, sceneText, unstatedLockReason, upgradeBody,
} from './plan-convert-common.mjs';
import { canonicalDecimal, parseRoi, roiText } from './plan-roi.mjs';
import { MAR_GOAL_PRODUCT, isOverallPlan, unplacedReason } from './plan-state.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** smartBidType of a 控成本 plan (the page's `lO2.CUSTOM`): the only kind the dialog upgrades in place. */
const CUSTOM = 0;

// What an upgrade must leave alone (a change is CHANGED_WITH_SIDE_EFFECT) and what it is expected to move. The goal and the cost scope are what the request sets (alsoRequested below).
const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];
const EXPECT_FIELDS = ['deepExternalAction', 'adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, roi: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/**
 * The availability paragraph of this command's help (plan-edit-common.mjs editAvailability says "never executed", which stopped being true on 2026-10-10): the four levels kept apart, what the one real run
 * covered and what it did not (docs/VALIDATION.md section 44; see AVAILABILITY in the header).
 */
const UPGRADE_AVAILABILITY = `Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code shows and the live reads of 2026-10-09 showed.
Really executed on 2026-10-10 (docs/VALIDATION.md section 44; an authorized run on two 全域 · 控成本 test plans this tool had made itself, paused, with a future start, on an account whose 乘方 table is the React page):
the upgrade ended VERIFIED_SUCCESS three times — a first plan with its own goal, a second plan with --roi 2.5, and the first plan again after plan-downgrade-uni had switched it back — each read back as the verdict
requires (adlabScene 1, non-empty cost items, the goal as sent, name, budget, bid type, schedule and the on/off switch unchanged); a preview on an existing 全域 · 控成本 plan passed every gate of the page on real data.
Seen: the answer to the first upgrade was synchronous (isAsync false, taskId "0", one result row); the platform did not start either paused plan; the upgraded plan was listed in the 乘方 table and no longer in the four
全域 views (after the switch back, the other way round); the platform's upgrade info gave the cost items [3, 4].
Not run for real or not seen: the effects on other plans (the mutually exclusive 全域 / 标准 plans the page says are paused) and on 小店随心推 orders (the two test products had none, and this tool cannot read the
orders); an upgrade of a plan that is ON; of a 放量, 全店托管 or 推直播间 plan; more than one account. That approval covered that run only: a new real run needs a new written agreement.
Request-source evidence: the request is grade B (the page's 升级乘方 dialog builds exactly this request, uni-pmc index~25.4f1d3a60.js \`ek\` @76281; there is no native-UI request capture of it); seenOnTheWire refers to a
native-UI request capture, not to this command's real execution.
`;

export const help = `dy qianchuan plan-upgrade-overall — upgrade ONE 全域 · 控成本 plan to a 商品乘方 plan, in place (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's dialog upgrades one) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --roi <n>            (optional) the 综合营销ROI goal the plan should have after the upgrade: plain digits with at most two decimals, at least 0.01 and below 10000 (2.6, 3 or 3.25).
                       Default: the plan's own goal, as the page keeps it on an account with hitCommissionFreeUpgrade
  --from uni           (optional) the scene the plan is approved to be in NOW: a plan that no longer reads it is not written
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": "overall", "from": "uni", "note": "…" } ] } — one target, "to" must be "overall", "from" (optional)
                       must be "uni"; use it instead of --id/--from (--roi still applies)
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 升级乘方 — the plan DETAIL's header button and the plan table's row menu entry, which open the page's upgrade dialog. The plan keeps its id; the platform sets its scene (adlabScene 1),
its goal type and its cost scope. Reads, in this order (GETs): the plan (the request qianchuan campaign-detail sends), the account's whitelist (get-whitelist: inOverallMarketingWhiteList, and for
the result hitCommissionFreeUpgrade and pmc_overall_list_v2), and — only for a plan that nothing else blocks — the dialog's own read GET /ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad?MarGoal=1&AdID=<id>.
One request per run: POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi { UpdateRoi2Infos: [{ ID, value, AdlabScene: 1, DeepExternalAction: 576, OverallROICostItems }] } — ID is the plan's id as text,
value the goal as a number, OverallROICostItems is the list of GET /ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad for the plan — never the detail's, never a default (an EMPTY map, as a 乘方 plan's read
answers, or an entry without items is the platform saying the plan cannot be upgraded: BLOCKED, the platform's answer in the reason). The preview shows the exact body, the items and where they came from.
This command does NOT start a plan: the page's dialog sends a separate start after a good answer when the plan is not on; this command sends none, so a paused plan stays paused (on 2026-10-10 the platform did not
start either of the two paused plans it upgraded: docs/VALIDATION.md section 44) and the read-back checks it. A plan that reads ON after the write although it was OFF is CHANGED_WITH_SIDE_EFFECT (exit 1) and a note names the command that pauses it; this command sends no second write on its own.
Blocked (FAILED, nothing sent; the platform's words are masked like the rest): the account's whitelist lacks inOverallMarketingWhiteList (the page shows no entry); a deleted plan; a plan that is not a
控成本 推商品 plan (marGoal 1: the live flow was not read; smartBidType other than 0 — a 放量 plan is upgraded by the page by CREATING a new plan, which this command does not do); a plan whose detail
names a shop (uniPromShopId: a 全店托管 plan by the dialog's own test, whose flows were not read); a plan whose detail places it nowhere (no adlabScene, or a number other than 0 and 1, or one that is not a
whole number); a plan that already has a 乘方 twin (roi2BrotherAdInfo.adlabScene 1); the platform's own locks (operation.editOperation.editable false or not stated (the page greys the button unless it reads
true), an AnchorForbid limit, operation.roi2GoalOperation.editable false or not stated); a goal that is missing or 0 when --roi names none; an upgrade-info answer that has no entry for the plan, no items,
items that are not all in the page's enumeration of cost items (1 to 4), or says the plan is a 全店托管 plan, a multi-抖音号 shop plan, a 放量 plan or a 推直播间 plan. A plan that is a 乘方 plan already is
NO_CHANGE_NEEDED (--roi is then not compared: a note says use qianchuan plan-roi). A whitelist or upgrade-info answer that is an error, a wall (76) or of another shape stops the run before any write; so does a
whitelist flag this command speaks of (inOverallMarketingWhiteList, hitCommissionFreeUpgrade, pmc_overall_list_v2, hitLiveNobidAllowList) that is neither true nor false — all of them are read before the request.
Verdict: VERIFIED_SUCCESS needs the answer's results[0].flag === true AND a read-back that shows adlabScene 1, non-empty overallRoiCostItems, the goal as sent, a plan that does not read as deleted, and name, budget,
budget mode, bid type, the on/off switch and the schedule UNCHANGED (listed in the detail of the outcome); the goal type, the delivery state and modifyTime are expected to move. The detail may lag behind the write: a
read-back that still shows the plan as it was is read again after 2.5 s, 4 s and 6 s (reads only; the write is never repeated; a write the platform refused with an error status is not waited for; an answer that names
the plan with flag false is read back with the same patience). An answer without a results list, with other than one row, or naming another plan is an anomaly: at best OBSERVED_DESIRED_STATE, never VERIFIED_SUCCESS.
The write is sent once and never retried. The preview and the run are separate runs: the goal (without --roi) and the cost items are read again when the run is made — give --roi to pin the goal; the body that left is
printed in the run's own result.
What the platform does around it (the page's own warning, in substance): "为保证投放的唯一性，温馨提示您" — upgrading makes the platform pause the mutually exclusive 全域 / 标准 plans of the same product (if
any) and END 小店随心推 orders, which cannot be resumed; this tool reads and changes only the plan you name, cannot read which plans were paused or which orders were ended (no PC page lists them), and the way
back does not undo them. The result's platformEffects says it; running with --execute is the confirmation the page asks of the operator.
Way back: qianchuan plan-downgrade-uni --id <id> --roi <净成交 ROI goal> --from overall (the page makes the operator type a goal again; it deletes 千川星选素材, keeps the 调控任务 and leaves the switch as it
is). The result has no restore list (restorable: false); wayBack names the command.
${SCOPE_HELP}${UPGRADE_AVAILABILITY}${OUTCOMES_HELP}`;

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v);

/** The targets of this run: [{ id, from, roi }] from the flags or the agreement (ONE plan); every problem is a usage error (nothing is made yet). `roi` is parseRoi's answer or null. */
export function targetsOf(opts) {
    const roi = opts.roi === undefined ? null : parseRoi(opts.roi, { label: '--roi' });
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        return readAgreement(opts.agreement, { max: 1 }).map((t) => {
            if (t.to !== 'overall') throw usageError(`agreement target ${t.id}: "to" must be "overall" (this command upgrades a plan to 商品乘方; the way back is qianchuan plan-downgrade-uni)`);
            if (t.from !== null && t.from !== 'uni') throw usageError(`agreement target ${t.id}: "from" must be "uni" (the scene the plan is approved to be in now; got ${kindOf(t.from)})`);
            return { id: t.id, from: t.from, roi };
        });
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.from !== undefined && opts.from !== 'uni') throw usageError(`--from must be uni: the scene the plan is approved to be in now (got ${JSON.stringify(String(opts.from).slice(0, 40))})`);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return [{ id, from: opts.from ?? null, roi }];
}

/** The goal the request carries: --roi, or the plan's own (a plain decimal that is not 0 and can be written exactly as a JSON number). `problem` says why there is none. */
export function goalOf(state, roi) {
    if (roi !== null) return { text: roi.text, number: roi.number, from: '--roi', problem: null };
    const own = 'the plan\'s own goal';
    const text = roiText(state, `计划 ${state.id} 的ROI目标`);
    if (text === null) return { text: null, number: null, from: own, problem: 'the plan\'s detail carries no ecpRoi2Goal and no --roi names one: the page\'s button is disabled while the goal is empty (请填写ROI目标, uni-pmc index~25 `e_` @80767)' };
    if (text === '0') return { text: text, number: 0, from: own, problem: 'the plan has an ROI goal of 0 and no --roi names another: the page\'s button is disabled while the goal is empty or 0 (请填写ROI目标, uni-pmc index~25 `e_` @80767)' };
    const number = Number(text);
    if (String(number) !== text) return { text, number: null, from: own, problem: `the plan's ROI goal (${text}) cannot be written exactly as a JSON number; name the goal with --roi` };
    return { text, number, from: own, problem: null };
}

/**
 * Why the plan cannot be upgraded, from what is known before the platform's upgrade info is asked (empty: nothing in the way yet), in the order the page checks them. The page-code places are
 * AdDetailTabs~5.20b825ea.js (the detail header: `em` @14114 shows the button, `ef` @14524 greys it) and uni-pmc index~25.4f1d3a60.js (the dialog).
 * @param {object} state readConvertState's
 * @param {Map} flags the account's whitelist
 * @param {{problem: string|null}} goal goalOf's
 */
export function upgradeBlockReasons(state, flags, goal) {
    const reasons = [];
    const entry = flagValue(flags, UPGRADE_WHITELIST_FLAG);
    if (entry !== true) {
        reasons.push(`the account's whitelist lacks ${UPGRADE_WHITELIST_FLAG} (get-whitelist says ${entry === false ? 'false' : 'nothing'}): the page shows no 升级乘方 entry and no upgrade dialog without it `
            + '(uni-pmc index~36.c1718432.js @43311, AdDetailTabs~5.20b825ea.js `em` @14114), so this tool sends no request the page never builds for the account');
    }
    if (state.deleted) reasons.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan cannot be upgraded`);
    if (state.marGoal !== MAR_GOAL_PRODUCT) {
        reasons.push(`the plan is ${state.marGoal === 2 ? 'a 推直播间 plan' : 'a plan of another kind'} (marGoal ${state.marGoal}): the upgrade dialog was read for 推商品 plans (MarGoal ${MAR_GOAL_PRODUCT}) only — the live flow `
            + 'and its confirm texts were not, so this tool sends nothing for it');
    }
    if (typeof state.sceneProblem === 'string') {
        reasons.push(`the plan's scene cannot be read (${state.sceneProblem}): this tool cannot tell whether it is a 乘方 plan already, so it sends nothing for it`);
    }
    const unplaced = unplacedReason(state);
    if (unplaced !== null) {
        reasons.push(`the plan cannot be placed in the 全域 table (${unplaced}): the page shows the 升级乘方 button only for a plan whose detail carries autoManageCmd.adlabScene (AdDetailTabs~5 \`em\` @14114), `
            + 'so this tool cannot tell that the page offers the upgrade for this plan and sends nothing for it');
    }
    if (state.shopPlan) {
        reasons.push('the plan\'s detail carries a uniPromShopId: a 全店托管 plan by the page\'s own test (uni-pmc index~144.5409ecb1.js `M` @15586; the dialog\'s `et`, index~25.4f1d3a60.js @71912): the dialog has shop variants '
            + 'of its flow (`ei` OverallShopCreateTransferEdit) that were not read, so this tool sends nothing for it, whatever the platform\'s upgrade info says');
    }
    if (state.smartBidType !== CUSTOM) {
        reasons.push(`the plan is not a 控成本 plan (smartBidType ${state.smartBidType === null ? 'missing' : state.smartBidType}): the page upgrades a 放量 plan by CREATING a new 乘方 plan (create_overall_order_for_nobid), `
            + 'which this command does not do (uni-pmc index~25 `eb` @76756; with a 控成本 twin the page sends the operator to the twin first, `CS`; the batch bar has no 放量 entry)');
    }
    if (state.brother !== null && state.brother.adlabScene === 1) {
        reasons.push('the plan already has a 乘方 twin (roi2BrotherAdInfo.adlabScene 1: the page shows 该计划已升级为乘方) and greys the 升级乘方 button for it (AdDetailTabs~5.20b825ea.js `ef` @14524)');
    }
    reasons.push(...editLockReasons(state, '升级乘方', 'AdDetailTabs~5.20b825ea.js `ef` @14524'));
    if (state.roiEditable === false) {
        reasons.push(`the platform locks the ROI goal edit of this plan (operation.roi2GoalOperation.editable false${state.roiLockedBecause ? `: ${state.roiLockedBecause}` : ', no reason given'}): the page greys the 升级乘方 button for such a plan `
            + '(AdDetailTabs~5.20b825ea.js `ef` @14524), so this tool sends no request the page never builds');
    } else if (state.roiEditable !== true) {
        reasons.push(unstatedLockReason('operation.roi2GoalOperation.editable', state.roiLockedBecause, '升级乘方', 'greys', 'AdDetailTabs~5.20b825ea.js `el` @12500, `ef` @14524'));
    }
    if (goal.problem !== null) reasons.push(goal.problem);
    return reasons;
}

/** Why the platform's own upgrade info says the plan cannot be upgraded (empty: it has an entry with items and nothing contradicts the plan). */
export function infoBlockReasons(info) {
    const reasons = [];
    if (!info.found) {
        reasons.push(info.mapEntries === 0
            ? 'the platform\'s get_overall_marketing_upgrade_ad answered an EMPTY map for this plan (the same answer a 乘方 plan gets): nothing to upgrade, and nothing is sent (the dialog finds no items and stops with 系统异常，请刷新重试, uni-pmc index~25 `eI` @77916)'
            : `the platform's get_overall_marketing_upgrade_ad answered ${info.mapEntries} ${info.mapEntries === 1 ? 'entry' : 'entries'}, none of them this plan's: nothing to upgrade, and nothing is sent`);
        return reasons;
    }
    if (info.items === null || info.items.length === 0) {
        reasons.push('the platform\'s entry for this plan carries no overallRoiCostItems: the dialog stops there (系统异常，请刷新重试) and sends nothing (uni-pmc index~25 `eI` @77916); this tool takes the items from that entry only, never from the detail, never a default');
    }
    if (info.items !== null && info.items.some((n) => !Object.hasOwn(COST_ITEMS, n))) {
        reasons.push(`the platform's items (${info.items.join(',')}) are not all in the page's enumeration of cost items (${Object.entries(COST_ITEMS).map(([n, name]) => `${n} ${name}`).join(', ')}; uni-pmc index~142 @48386): `
            + 'this tool sends nothing it cannot name — the items go into the plan\'s cost scope as the platform gave them, and the dialog\'s own labels know only these');
    }
    if (info.isUniPromShop === true) {
        reasons.push('the platform\'s upgrade info says the plan is a 全店托管 plan (isUniPromShop true): the upgrade of a shop plan is another flow of the page, which was not read, so this tool sends nothing for it');
    }
    if (info.isUniPromShopMultiAweme === true) {
        reasons.push('the platform\'s upgrade info says isUniPromShopMultiAweme true: the 全店托管 multi-抖音号 upgrade is another request (ShopAdUpgradeMultiAweme), which this tool does not send');
    }
    if (info.smartBidType !== null && info.smartBidType !== CUSTOM) {
        reasons.push(`the platform's upgrade info says smartBidType ${info.smartBidType} (not 控成本) for this plan, whatever its detail reads: the page upgrades such a plan by creating a new one, which this command does not do`);
    }
    if (info.marGoal !== null && info.marGoal !== MAR_GOAL_PRODUCT) {
        reasons.push(`the platform's upgrade info says marGoal ${info.marGoal} (not 推商品) for this plan: this tool sends the upgrade for 推商品 plans only`);
    }
    return reasons;
}

/** What the page warns an upgrade does to OTHER objects (its second confirm, uni-pmc index~25 @79878), in substance, and what this tool cannot read. */
export function platformEffects(state, flags) {
    const live = flagValue(flags, 'hitLiveNobidAllowList') === true;
    const confirm = (state.marGoal === MAR_GOAL_PRODUCT || flagValue(flags, 'hitProductNobidAllowList') === true) && (state.marGoal === 2 || live)
        ? '乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）。同时小店随心推订单将被终止，终止后不可恢复。'
        : '乘方投放时，受到互斥影响标准投放计划将会暂停（如有）。同时小店随心推订单将被终止，终止后不可恢复。';
    return [
        `The page asks a second confirm before it writes ("为保证投放的唯一性，温馨提示您"): ${confirm} In substance: upgrading makes the platform pause the mutually exclusive plans of the same product `
            + `(${confirm.includes('放量投放-全域投放') ? '放量 全域 plans and 标准 plans' : '标准 plans'}, if any) and END 小店随心推 orders, which cannot be resumed. Running this command with --execute is that confirmation.`,
        'This tool reads and changes only the plan you name: it cannot read which plans the platform pauses nor the 小店随心推 orders it ends (no PC page lists them), and the way back (plan-downgrade-uni) does not undo them; '
            + 'pausing the 乘方 plan later does not bring them back either ("需手动恢复", the page\'s pause dialog).',
        'The page says the plan\'s history and model accumulation migrate with it (历史数据与模型积累完整同步迁移, uni-pmc index~24 @24482); the plan is then listed by qianchuan uni-campaigns --scene overall and no longer by the four 全域 views (observed on 2026-10-10, docs/VALIDATION.md section 44: it appeared in the 乘方 table and was gone from the 全域 views; the switch back put it back).',
    ];
}

/** The note a run that sends the request carries: this command starts nothing. */
export const NOT_STARTED_NOTE = 'this command only upgrades: it does NOT start a plan. The page\'s 升级乘方 dialog sends a separate start (batch_update_operation, optType 1) after a good answer when the plan is not on '
    + '(uni-pmc index~25 @79272); this tool sends none, so a paused plan stays paused (the read-back checks the switch). Start it with qianchuan plan-switch --to on when you want it on — a start asks the platform\'s '
    + 'pre-check and has its own effects on other plans';

/**
 * The goal a plan reads now, for a NOTE only (a plan that needs no write is not judged by the shape of its goal): the plain decimal text, or null when the detail carries none or something that is not
 * a plain decimal (roiText would stop the run with SCHEMA_MISMATCH; here that is nobody's business).
 */
function readableGoalText(state) {
    try {
        return roiText(state, `计划 ${state.id} 的ROI目标`);
    } catch (err) {
        if (err?.code === 'SCHEMA_MISMATCH') return null;
        throw err;
    }
}

const sameItems = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort((x, y) => x - y).every((n, i) => n === [...b].sort((x, y) => x - y)[i]);

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first.
    checkAccountOption(opts);
    const [target] = targetsOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const state = await readConvertState(t, account, target.id);
        const flags = await readWhitelist(t, account);
        // Every whitelist flag that the result, the confirm texts and the notes of this run speak of is read HERE, before any further request and long before the write: flagValue throws SCHEMA_MISMATCH for
        // a flag that is neither true nor false, and a changed answer must stop the run now — never after the request has left, when the verdict (the read-back) would be lost to it.
        const accountFlags = {
            [UPGRADE_WHITELIST_FLAG]: flagValue(flags, UPGRADE_WHITELIST_FLAG), [COMMISSION_FREE_FLAG]: flagValue(flags, COMMISSION_FREE_FLAG), [OVERALL_LIST_FLAG]: flagValue(flags, OVERALL_LIST_FLAG),
        };
        const effects = platformEffects(state, flags);
        // "Already a 乘方 plan" is the requested state, unless the plan is deleted (a deleted plan is FAILED whatever it reads).
        const noChange = isOverallPlan(state) && !state.deleted;
        // (the goal of a plan that needs no write is not looked at: its shape is nobody's business then)
        const goal = noChange ? { text: null, number: null, from: null, problem: null } : goalOf(state, target.roi);
        const early = noChange ? [] : upgradeBlockReasons(state, flags, goal);
        // The dialog's own read is made only for a plan nothing else blocks (it would not be asked by the page for any other).
        let info = null;
        let upgradeInfo = { asked: false, why: noChange ? 'the plan is a 乘方 plan already' : 'the plan is blocked before this read' };
        if (!noChange && early.length === 0) {
            info = await readUpgradeInfo(t, account, state.id, state.marGoal);
            upgradeInfo = {
                asked: true, request: `GET ${UPGRADE_INFO_PATH}?MarGoal=${state.marGoal}&AdID=${state.id}`, found: info.found, mapEntries: info.mapEntries, items: info.items, marGoal: info.marGoal,
                smartBidType: info.smartBidType, isUniPromShop: info.isUniPromShop, isUniPromShopMultiAweme: info.isUniPromShopMultiAweme,
            };
        }
        const blocked = noChange ? [] : [...early, ...(info === null ? [] : infoBlockReasons(info))];
        const actionable = !noChange && blocked.length === 0;
        const items = actionable ? info.items : null;
        const goalOfRow = (row) => canonicalDecimal(row.ecpRoi2Goal);
        const plan = {
            id: state.id, current: sceneText(state), desired: 'overall', noChange,
            ...(blocked.length ? { blocked } : {}),
            ...(actionable ? {
                previewDetail: `a run sends ONE update_uni_promotion_roi request that upgrades this plan in place (AdlabScene 1, goal ${goal.text}, cost items ${items.join(',')} from the platform's get_overall_marketing_upgrade_ad); it does not start the plan`,
                alsoRequested: [
                    { field: 'ecpRoi2Goal', desired: goal.text, matches: (row) => goalOfRow(row) === goal.text, observed: (row) => goalOfRow(row) },
                    // the delivery state may move (an expected field), but a converted plan that reads as DELETED is not what an upgrade means: not VERIFIED
                    { field: 'adDeliveryType', desired: 'a plan that is not deleted', matches: (row) => row.deleted !== true, observed: (row) => (row.deleted ? `deleted (${row.adDeliveryType})` : 'not deleted') },
                    {
                        field: 'overallRoiCostItems', desired: `at least one item (${items.join(',')})`,
                        matches: (row) => Array.isArray(row.overallRoiCostItems) && row.overallRoiCostItems.length > 0,
                        observed: (row) => (Array.isArray(row.overallRoiCostItems) && row.overallRoiCostItems.length > 0 ? row.overallRoiCostItems.join(',') : 'none'),
                    },
                ],
            } : {}),
            approvedCurrent: target.from === null ? undefined : target.from,
            conflictCheck: async () => sceneText(await readConvertState(t, account, target.id)),
            watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
        };
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            return planWriteParts(account, ROI_PATH, upgradeBody({ id: accepted[0].id, value: goal.number, items }));
        };
        let answered = null;
        const { flag: refusal, send } = watchRefusal(async (accepted) => {
            const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
            answered = sent.data;
            return sent;
        });
        let lastRow = null;
        let readBackReads = 0;
        const readBackOnce = async (asked) => new Map(await Promise.all(asked.map(async (p) => {
            lastRow = await readConvertState(t, account, p.id);
            return [p.id, lastRow];
        })));
        // Still the scene from before the write (and not the requested one): the detail may lag, so it is read again after a wait. READS ONLY.
        const stillBefore = (p, observed) => observed !== undefined && sceneText(observed) === p.current && sceneText(observed) !== p.desired;
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'adId', endpointName: 'update_uni_promotion_roi',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseConvertAnswer,
            verify: patientVerify(readBackOnce, stillBefore, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { readBackReads = n; } }),
            readValue: (row) => sceneText(row),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: false, maxTargets: 1,
        });
        const extraNotes = [];
        if (describedIds.length) {
            extraNotes.push(NOT_STARTED_NOTE);
            if (accountFlags[COMMISSION_FREE_FLAG] !== true && goal.from !== '--roi') {
                extraNotes.push(`${COMMISSION_FREE_FLAG} is not true on this account: the page would prefill the platform's suggested 综合营销ROI goal; this command keeps the plan's own goal unless --roi is given`);
            }
        }
        const ownGoal = noChange && target.roi !== null ? readableGoalText(state) : null;
        if (ownGoal !== null && target.roi !== null && ownGoal !== target.roi.text) {
            extraNotes.push(`plan ${state.id} is a 乘方 plan already and reads the ROI goal ${ownGoal}, not the ${target.roi.text} asked with --roi: this command changes the scene only — use qianchuan plan-roi to change the goal`);
        }
        if (lastRow !== null && state.switch === 'off' && lastRow.switch === 'on') {
            const said = `plan ${state.id} reads ON after the upgrade although it was OFF: this command sends no start, so the platform did it; pause it at once: qianchuan plan-switch --id ${state.id} --to off --from on (this command sends no second write on its own)`;
            extraNotes.push(said);
        }
        if (extraNotes.length) outcome.notes = [...(outcome.notes ?? []), ...extraNotes];
        const answer = answered === null ? null : {
            isAsync: typeof answered.isAsync === 'boolean' ? answered.isAsync : null,
            taskId: (typeof answered.taskId === 'string' && /^\d+$/.test(answered.taskId)) || Number.isSafeInteger(answered.taskId) ? String(answered.taskId) : null,
            results: Array.isArray(answered.results) ? answered.results.length : null,
        };
        return finishWrite({
            site, command: 'plan-upgrade-overall', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: 'overall',
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the 升级乘方 dialog (uni-pmc index~25.4f1d3a60.js `ek` @76281, endpoint wrapper index~162 @76340) builds exactly this request for a 控成本 plan, and takes the items from its own read (get_overall_marketing_upgrade_ad, '
                        + 'index~162 @77240); there is no native UI request capture of it (grade B: the page code is the provenance of the body), and the platform accepted and applied it on 2026-10-10 — three runs on tool-made 全域 · 控成本 test plans, '
                        + 'each VERIFIED_SUCCESS (docs/VALIDATION.md section 44): the answer was not asynchronous (taskId "0", one result), the platform did not start the plan, and the plan moved from the four 全域 views into the 乘方 table; '
                        + 'not seen: the effects on other plans and on 小店随心推 orders, an upgrade of a plan that is ON, of a 放量, 全店托管 or 推直播间 plan',
                } : null,
                requested: describedIds.map((id) => ({
                    id, scene: 'overall', adlabScene: 1, roi: goal.text, value: goal.number, goalFrom: goal.from, deepExternalAction: 576, overallRoiCostItems: items,
                })),
                upgradeInfo,
                account: accountFlags,
                platformEffects: effects,
                startsPausedPlan: false,
                wayBack: `qianchuan plan-downgrade-uni --id ${state.id} --roi <净成交ROI目标> --from overall — the page makes the operator type a goal again; it deletes 千川星选素材, keeps the 调控任务 and leaves the switch as it is`,
                ...(answer ? { answer } : {}),
                ...(lastRow === null ? {} : {
                    readBack: {
                        ...(readBackReads > 1 ? { reads: readBackReads } : {}),
                        scene: lastRow.scene, adlabScene: lastRow.adlabScene, roi: goalOfRow(lastRow), overallRoiCostItems: lastRow.overallRoiCostItems,
                        itemsAsSent: items === null ? null : sameItems(lastRow.overallRoiCostItems, items), switchBefore: state.switch, switchAfter: lastRow.switch,
                    },
                }),
                state: [{
                    id: state.id, scene: state.scene, adlabScene: state.adlabScene, switch: state.switch, delivery: state.adDeliveryName, smartBidType: state.smartBidType, marGoal: state.marGoal, kind: state.kind,
                    deleted: state.deleted, roi: goalOfRow(state), costItems: state.overallRoiCostItems, editable: state.flags.edit.allowed, roiEditable: state.roiEditable,
                }],
            },
        });
    } finally {
        t.close();
    }
}
