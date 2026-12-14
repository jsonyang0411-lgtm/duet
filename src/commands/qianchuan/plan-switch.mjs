// `qianchuan plan-switch`: start or pause 千川 plans by turning each plan's own on/off switch (adOptType 0 on, 1 off) — the switch of the
// 全域推广 plan table (QC-07). PAUSE is a pause: nothing here deletes a plan (that is `plan-delete`, another operation).
//
// CURRENT VERIFICATION (2026-10-10): registered; offline regression plus the authorized real runs of docs/VALIDATION.md sections 21, 23, 33 and 37, each on test plans this tool had made itself and each read back
// (the first real test, 2026-09-30, paused one future-scheduled 控成本 推商品 plan): a pause of one test plan (控成本 and 放量), a pause of two plans in one request, a start of one future-scheduled 控成本 test plan
// (the platform's pre-check passed and the plan read on), a pause of a 放量 test plan that had been on for three hours without spend. NOT run for real: a start or pause of a plan with spend, a start of a
// 放量 plan, 推直播间 plans, more than two plans in one request, and two or more 商品乘方 plans in one request. On ONE 商品乘方 plan it ran for real on 2026-10-11 (docs/VALIDATION.md section 57): --to on and --to off, each
// VERIFIED_SUCCESS, on a tool-made test plan whose start lay two weeks ahead (on, it read 不在投放时段; no other plan changed). Before that its --to off request had gone out for a 乘方 plan only as the pause after a 乘方 create (first in sections 49 and 51).
// The request-source grade below concerns the native front-end evidence; a successful tool call does not prove a current native UI call site.
// The historical implementation evidence follows (written before any real run: its "not seen" lists are as of 2026-09-29, and the paragraph above is the current state). See docs/QIANCHUAN-CRUD.md for the real execution and cleanup record.
//
// THE REQUEST, as the plan table's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-29;
// the request layer and the answer are described in plan-common.mjs):
//   POST /ad/api/pmc/v1/batch_update_operation?aavid&gfversion      Content-Type: application/json
//   one plan   — the row switch, `xG(adId, checked)` (index~162.7d74bb51.js @75238, exported from module 952289 and re-exported as xG$;
//                its callers: index~37.c33bfa16.js @21046 (`ep`, via module 96888's `x`: index~161.faf99eb4.js @17769 `await (0,n.xG$)(e.id,t)`),
//                index~32.cacf31fe.js @54723, index~39.697ffb4c.js @8411 …):
//                  { objects: [{ objectID: <plan id>, type: 1 }], optType: checked ? 1 (Enable) : 2 (Pause) }
//   2–10 plans — the batch bar (index~141.620e630c.js @62632 `v` and `p`): { objects: [{ type: 1, objectID }, …], optType: 1 | 2, isBatch: true }
//                (more than ten plans: the page uses the asynchronous task endpoint batch_update_ad_opt_status; not offered here).
// The page's own answer reading: `results[0].flag` / `results[0].error` for one plan (index~161 module 96888 @17769, index~160.46a67148.js @41313), the batch
// parser `p` (index~162 @73944) for several. The 计划清理 tool page reaches the same operation at another path
// (/ad/ecom/marketing/api/v1/promotion/batch_update_operation, one object per request, Pause and Delete only); the commands follow the
// plan table instead, because that is the request an operator's click in the table sends.
//
// BEFORE A START (every plan a run would start, 推商品 and 推直播间 alike): the platform's own pre-check is asked, `POST
// /ad/api/creation/v1/ad/preCheckOperation` with { adId, optType: 2 } (the pre-check's own enum: TransMode 1, Enable 2, Update 3 — not the
// operation's Enable 1; index~37.c33bfa16.js @19708, index~160 @4298 `qx`/`T_`), and `availableType` (Pass 1, Fail 2, PartialPass 3) and
// `optUnavailableReason` are read. What the PAGE asks, by surface (read 2026-09-29): the plan TABLE's row switch (index~32.cacf31fe.js @49949, the
// handler `G`) asks it for 推商品 plans (marGoal 1, `Tyy`) only, when turning on; the BATCH BAR's 开启 asks nothing and confirms nothing (index~39.697ffb4c.js
// @78435 `"start"===e?r()`); the plan DETAIL header's switch (index~37, component
// `promotion-setting-header`, handler `eu`) asks it for 推商品 plans always (@19708) and — the review's finding — for 推直播间 plans (marGoal 2,
// `$QK`) too whenever `window.whiteList.uni_live_material_unlimited` is set (@17631; the same in index~27.8a6becfc.js @48573), a whitelist flag a
// command cannot read; the answer of a live plan does not stop the page: a non-Pass answer only switches on the warning of the start dialog
// (index~37 modal-body @28189 `J` = optStatusOperation.hasUniPromInvalidMaterial || that answer) — "抖音号授权类型发生变更，开启投放将删除非抖音主页的视频和标题"
// (@28436; "…将关闭智能优选视频和自选投放视频" for a live-room cooperation account), which the operator confirms. For a 推商品 plan a reason stops the
// page (`optUnavailableReason` shown as a warning) and another non-Pass answer opens a dialog ("当前计划开启后系统将自动删除以下商品、素材"), which the
// operator confirms. This command asks the question for EVERY plan it would start — a start can delete a plan's products, materials, videos and
// titles, and only the detail header asks for a live plan — right before it sends (with --execute; a preview does not ask) and sends NOTHING for a plan that is not Pass: the operator's confirmation is the page's to take, and the platform's words are in the target's
// detail. A 推直播间 plan the platform flags with `optStatusOperation.hasUniPromInvalidMaterial` is blocked for a start without asking. Not seen: any
// answer of the pre-check (only availableType and optUnavailableReason are read, both from the page's code); above all what the platform answers for a
// 推直播间 plan of an account outside the whitelist — an answer without a valid availableType, an error or a wall stops the whole run, nothing sent
// (STATE_CONFLICT; the wall is exit 76): start such a plan in the page.
//
// WHAT THE PAGE WARNS OF (short quotes, for the result's platformEffects): the plan table's own dialog (`SwitchAdModal`, index~32 @53499, title
// "为保证投放的唯一性，温馨提示您" for a start): "乘方投放时，受到互斥影响标准投放计划将会暂停（如有）。同时小店随心推订单将被终止，终止后不可恢复。" — and, where the account's
// whitelist flags say so (`(marGoal is 推商品 || hitProductNobidAllowList) && (marGoal is 推直播间 || hitLiveNobidAllowList)`, flags this command cannot read), the
// variant "乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）。…": starting then also pauses the 放量 全域 plans. The plan DETAIL header's start dialog
// (index~37 @26700-28700) says the same under those flags in its own words: "全域投放 开启时，将先暂停 该抖音号的 直播的 / 商品的 {乘方投放、}全域投放- {the other bid mode of
// this plan: 控成本投放 for a 放量 plan, 放量投放 otherwise}，并终止小店随心推订单". platformEffects('on') and the note printed before a real start carry both; for a pause
// (title "确定关闭乘方投放吗？", @53974-54100): 推商品 "关闭后，该抖音号下同商品的其他推商品计划投放需手动恢复（包括：全域投放、标准投放），小店随心推订单终止后不可恢复",
// 推直播间 "关闭后，该抖音号下其他直播推广需手动恢复(包括:全域投放、标准投放)，小店随心推订单终止后不可恢复", 全店托管 "关闭后，全店托管将不会再自动探索投放，请谨慎操作".
// The plan detail header's dialog (index~37 @28189-31199) words these differently and shows the variants under whitelists (hitLiveNobidAllowList,
// hitProductNobidAllowList) this command cannot read; its pause texts carry the same 小店随心推 clause. The BATCH BAR's pause dialog (index~39 @78707,
// two to ten plans — the request shape a run of several plans copies) says only "暂停后将停止投放，请谨慎操作。". The way back from a pause is a START
// (the restore list says --to on): a start asks the pre-check again and has the start's effects on other plans, so it is not a clean undo.
//
// STATE and READ-BACK: the same detail request `qianchuan campaign-detail` sends (plan-state.mjs): adOptType, and the fields a switch must
// not disturb. adOptType 0 is on, 1 is off, and 4 (UniPromDisable — observed on wire 2026-12-07 with adDeliveryType 52 「系统暂停」
// on a 追投 task, where clicking 「继续调控」 sent batch_update_operation with optType 1) is shown as `(系统暂停: adOptType 4)`:
// allowed for `--to on` (optType 1, still subject to the deleted, platform lock, invalid-material and pre-check guards; restore stays
// empty for it because a plan cannot be restored back to 系统暂停) and BLOCKED for `--to off` (already paused by the system). Any other
// code — Unknown -1, Frozen 2, QuotaDisable 3, SystemDisable 5, or unknown — is BLOCKED in both directions: nothing is sent for it, and
// the other plans of the run are written as usual. So is a plan
// that reads as deleted (adDeliveryType 4), in either direction. So is a plan whose switch the platform LOCKS (`operation.optStatusOperation.editable`
// false, with its `msg`): the plan table disables the row switch for it (plan-state.mjs lockReason), so no request the page never builds is sent; a lock that
// is not stated (no flag) is unknown and does not block. A block that says the plan cannot be COMPARED (an unclassifiable switch, a deleted plan) wins over
// "already at the requested value" — a deleted plan reading off is FAILED, not NO_CHANGE_NEEDED; a block that only says a WRITE is not made now (the lock, a
// start that would remove materials) matters only when a write would be sent: a plan that already reads the requested switch is NO_CHANGE_NEEDED. Units: none
// (a switch). Not seen: the answer of this endpoint (any target count), the answer of a plan the platform does not know, a locked plan's detail beyond the
// flag, the pre-check answer, the HTTP form; for 标准推广 plans (another table) only the shared endpoint is known, not its caller.

//
// LIVE (推直播间, marGoal 2) — checked 2026-09-30 by the qc-live package against the plan-table app: a live plan is switched exactly like a 推商品 plan, and the request
// is the same. The row switch (uni-pmc index~32.cacf31fe.js module 535834 @47761, handler `G`) asks the platform's pre-check only when `marGoal === VideoPromGoods && turning
// on`; for a live row it goes straight to the switch dialog and the row request (`xG`); it is disabled when the row's `operation.optStatusOperation.editable` is false (the
// `msg` is its tooltip), and afterwards refreshes the row with the same detail request this command reads back with. The batch bar's actions for a live table are
// `["start","pause"]` (module 533937): the same request shape as for 推商品 (two to ten plans, `isBatch: true`). THE ONE DEVIATION FROM THE PAGE is deliberate and stricter: this
// command also asks the pre-check for a live plan before a start (see BEFORE A START), so a live start that the platform's pre-check refuses — or answers in a shape this tool
// cannot use — is not sent, where the page's row switch would have sent it after its dialog; what the platform answers for a live plan is not captured (evidence request in the
// qc-live handoff). A live plan's `optStatusOperation.hasUniPromInvalidMaterial` true blocks a START (the page's dialog warns that starting deletes materials). The way back from a live PAUSE is
// such a start, so it passes the same stricter pre-check (and the start's effects on other plans): the pause's restore entry is conditional for a live plan — it may not be sent, and the plan then
// stays paused until it is started in the page (tested: a live pause's restore entry as an agreement, with a Pass, a Fail, a PartialPass and a garbled pre-check answer).
//
// A 商品乘方 PLAN (adlabScene 1; 2026-10-09, overall-table.mjs): the bodies above are the 全域 table's and the Vue 乘方 table's. THIS account's 乘方 table is the React page (one of the page's seven redirect tests is true: a whitelist flag such as
// pmc_overall_list_v2, or the A/B variable on version 1; the page redirects the 乘方 list and detail to it), whose row switch (qc-pmc 601.72eee48d6d.js module 96551 `S` @126640) sends the one-plan body above and whose batch bar `iC` (overall-prom/page.eec1419495.js
// @103612) sends { objects: [{ objectID, type: 1 }, …], optType } for two to ten plans — objectID first, NO isBatch (more than ten go to the asynchronous task endpoints). A run that holds a 乘方 plan reads
// the table once (overall-table.mjs readOverallTable: the whitelist, and user/info when no flag decides) and builds that body when it is the React page (plan-common.mjs reactOperationBody); a run that also names plans that are not 乘方 plans is then refused (a usage error before any write: the two
// tables' batch bodies differ). A run of 全域 plans reads nothing extra and builds what it always built.

import { usageError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { OVERALL_RUN, OVERALL_RUN_LEAD, VUE_TABLE_WHY, chooseOverallBody, overallHelp, overallTableBlock, unseenWords, viaWords } from './overall-table.mjs';
import {
    ID_HINT, MAX_PLANS, OPERATION_PATH, OPT_TYPES, OUTCOMES_HELP, PRECHECK_PATH, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, availability, buildPlanWrite,
    operationBody, operationCaller, parseOperationAnswer, planWriteParts, reactOperationBody,
} from './plan-common.mjs';
import {
    MAR_GOAL_LIVE, OPT_TYPE_SYSTEM_PAUSED, SWITCH_VALUES, SYSTEM_PAUSED_TEXT, addSceneNotes, lockReason, readPlanState, unclassifiedReason,
} from './plan-state.mjs';

/**
 * What the note of a run says of its 商品乘方 plans (plan-state.mjs sceneNotes): the page-code place of THIS write in the table the account works in (overall-table.mjs), and what has been run for real on
 * such a plan (OVERALL_RUN: for this command, nothing). `info` is chooseOverallBody's answer for the run.
 */
export function sceneEntry(info) {
    if (info?.table === 'react') {
        return `this account's 乘方 table is the React page (${viaWords(info)})${unseenWords(info)}: its row switch (qc-pmc 601.72eee48d6d.js module 96551 \`S\` @126640) posts { objects: [{ objectID, type: 1 }], optType } — the body this command `
            + 'sends for one plan — and its batch bar (overall-prom/page.eec1419495.js `iC` @103612) posts the same list for two to ten plans WITHOUT isBatch and with objectID before type: the body this command builds for them '
            + `on this table (more than ten plans go to the asynchronous task endpoints, which this command does not offer); what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.switch}`;
    }
    return `this account's 乘方 table is the Vue page (${VUE_TABLE_WHY}): the start / pause this command sends has a page entry there: the 乘方 table\'s 计划 cell (uni-pmc index~29.0833b515.js @57053) `
        + 'hosts the same row switch cell the request is read from (index~32.cacf31fe.js @47761), and its batch bar 开启 / 暂停 (index~34.8bde2756.js @35977 `e6`, in the 全店托管 tab too) goes through the confirm dialog '
        + 'PauseAndDeleteBatchModal (index~29 @55669) to the helper the 全域 table\'s batch bar calls (index~141.620e630c.js @61722, `p` @62712) — so the one-plan form this command sends and the form for two or more are '
        + `the page's own for a 乘方 plan as for a 全域 plan; what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.switch}`;
}

/** The pre-check's own optType for "start" (its enum: TransMode 1, Enable 2, Update 3) and its availableType enum (Pass 1, Fail 2, PartialPass 3). */
export const PRECHECK_OPT_ENABLE = 2;
export const AVAILABLE_TYPES = Object.freeze({ Pass: 1, Fail: 2, PartialPass: 3 });

// Fields a switch must leave alone (a change is CHANGED_WITH_SIDE_EFFECT), and fields whose change is the expected effect.
const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'smartBidType', 'ecpRoi2Goal'];
const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-switch — start or pause plans: turn each plan's own on/off switch (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; at most ${MAX_PLANS} per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to on|off          the switch the plans should end at (on = start, optType 1; off = pause, optType 2)
  --from on|off|system-paused
                       (optional) the switch the plans are approved to be at NOW (system-paused = 系统暂停, adOptType 4): a plan that no longer reads it is not written
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the switch of a plan row in the 全域推广 plan table (one plan) or its batch bar 开启 / 暂停 (two to ten plans). This is a
start or a pause; a plan is NOT deleted (qianchuan plan-delete deletes). One request per run: POST /ad/api/pmc/v1/batch_update_operation
{ objects: [{ objectID, type: 1 }], optType } — for two or more plans the batch bar's shape { objects: [{ type: 1, objectID }, …], optType,
isBatch: true }. More than ${MAX_PLANS} plans are the page's asynchronous task and are not offered.
${SCOPE_HELP}${overallHelp('for one plan the body above (the row switch\'s), for two to ten { objects: [{ objectID, type: 1 }, …], optType } — objectID before type and NO isBatch — the batch bar `iC` of overall-prom/page.eec1419495.js @103612', OVERALL_RUN.switch)}Before a START the platform's own pre-check is asked for every plan the start would write — 推商品 and 推直播间 plans alike (a run, not a preview): a plan
that is not "Pass" is not started (STATE_CONFLICT with the platform's words), because the page asks the operator to confirm what starting it would change (it can
delete products and materials — or a live plan's videos and titles — from the plan); confirm and start it in the page. The page asks this question for 推商品
plans always; for 推直播间 plans it asks it only on the plan detail header and only where its whitelist flag is set (a flag this tool cannot read), and the plan
table's batch bar asks it for none, so what the platform answers for a 推直播间 plan outside that whitelist has not been seen: an answer this tool cannot use
stops the run with nothing sent. A 推直播间 plan the platform flags as having invalid materials (optStatusOperation.hasUniPromInvalidMaterial; the page's start
dialog warns of it for these plans) is blocked for a start the same way, without asking.
A plan's state is read with the request qianchuan campaign-detail sends: adOptType 0 = on, 1 = off, 4 = 系统暂停 (UniPromDisable in the page's AdOptType enum,
shown as "${SYSTEM_PAUSED_TEXT}" — allowed for --to on to resume with optType 1 under the same lock/deleted/pre-check guards, and blocked for --to off because
it is already paused by the system; restore does not restore back to 系统暂停 — use --to off to manually pause instead); any other code (the AdOptType enum also
has -1 Unknown, 2 Frozen, 3 QuotaDisable, 5 SystemDisable) is shown as unknown and is NOT written to: the plan is blocked
(FAILED, nothing sent), and the other plans of the run are written as usual; so is a plan that reads as deleted, in either direction (a deleted plan reading
off is FAILED with its reason, not "already at the requested value"). The platform's own lock on a plan's switch (operation.optStatusOperation.editable false, with
its reason) BLOCKS the plan: the plan table disables the switch for it, so this tool sends no request the page never builds for it (FAILED, nothing sent, the lock's
words in the detail and in "state"); a lock that is not stated (no flag) is not a lock, and a plan that already reads the requested switch needs no write, so it is
NO_CHANGE_NEEDED whatever its lock. One run writes one direction; an agreement whose targets ask for different directions is refused. What this write must not change (name, budget, budget
mode, bid type, ROI goal) is compared before and after; the delivery state is expected to change.
Other plans: this tool reads and changes only the plans you name. The page's dialogs warn that STARTING a 全域 plan makes the platform pause
conflicting standard plans of the same 抖音号 and end 小店随心推 orders ("小店随心推订单将被终止，终止后不可恢复": the page says ended orders cannot be
resumed) — and, on accounts the page whitelists (flags this tool cannot read), the whitelist variant of the page's dialogs says it also pauses the other 全域 plans of
the same 抖音号 in the other bid mode (控成本 or 放量; "乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）"). The page attaches a warning to PAUSING as well — its plan table dialog says, for a 推商品 plan,
"关闭后，该抖音号下同商品的其他推商品计划投放需手动恢复（包括：全域投放、标准投放），小店随心推订单终止后不可恢复" and, for a 推直播间 plan,
"关闭后，该抖音号下其他直播推广需手动恢复(包括:全域投放、标准投放)，小店随心推订单终止后不可恢复": pausing does not resume the plans a start paused. The result's platformEffects says the same. A real start prints its warning once on stderr right before the
request goes out (a record, not a gate: this tool asks nobody; read platformEffects in the preview before you run with --execute).
${availability('grade B (the plan table\'s own code: the row switch for one plan, the batch bar for two to ten)',
    'pausing one future-scheduled test plan (控成本 and 放量: sections 21, 23, 33), pausing two plans in one request (section 21), starting one future-scheduled 控成本 test plan (the platform\'s pre-check passed and the plan read on: section 21), pausing a 放量 test plan that had been on for three hours without spend (section 37), starting and pausing one future-scheduled 商品乘方 test plan (the pre-check passed, the plan read on and 不在投放时段, no other plan changed: section 57)',
    'a start or a pause of a plan with spend, a start of a 放量 plan, a 推直播间 plan, more than two plans in one request, the asynchronous path for more than ten plans, and two or more 商品乘方 plans in one request')}${OUTCOMES_HELP}${RESTORE_HELP}The way back from a PAUSE is a START: it is a start like
any other — the platform's pre-check is asked again (it can refuse the plan, or need the page's confirmation) and the start's effects on other plans apply — so it
is not a clean undo; the result says so in a note.
Live plans (推直播间): the row switch and the batch bar's 开启 / 暂停 are offered for them like for 推商品 plans and this command sends the same request. The page's own row
switch asks the pre-check for a 推商品 plan only; this command asks it for a live plan too (stricter than the page): a live start the pre-check refuses, or answers in a shape
this tool cannot use, is not sent — start it in the page. The way back from a live PAUSE is such a start: the restore entry of a pause (--to on) goes through that stricter pre-check, so it may
not be sent and the plan stays paused until it is started in the page — for a live plan the way back is conditional, not a plain undo.
`;

/** Value accepted by --from / agreement "from" to approve resuming a 「系统暂停」(adOptType 4) plan. */
export const SYSTEM_PAUSED_FROM = 'system-paused';

const isSwitch = (v) => typeof v === 'string' && SWITCH_VALUES.includes(v);
const isFrom = (v) => isSwitch(v) || v === SYSTEM_PAUSED_FROM;
const approvedFromValue = (from) => (from === SYSTEM_PAUSED_FROM ? SYSTEM_PAUSED_TEXT : (from ?? undefined));

/** The targets of this run: [{ id, to, from }] from the flags or the agreement; every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        const agreed = readAgreement(opts.agreement, { max: MAX_PLANS });
        for (const t of agreed) {
            if (!isSwitch(t.to)) throw usageError(`agreement target ${t.id}: "to" must be "on" or "off"`);
            if (t.from !== null && !isFrom(t.from)) throw usageError(`agreement target ${t.id}: "from" must be "on", "off" or "${SYSTEM_PAUSED_FROM}"`);
        }
        if (new Set(agreed.map((t) => t.to)).size > 1) {
            throw usageError('the agreement asks for both on and off: one run writes one direction (the request carries one optType)');
        }
        return agreed.map((t) => ({ id: t.id, to: t.to, from: t.from }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: on or off');
    if (!isSwitch(opts.to)) throw usageError(`--to must be on or off (got "${String(opts.to).slice(0, 40)}")`);
    if (opts.from !== undefined && !isFrom(opts.from)) throw usageError(`--from must be on, off or ${SYSTEM_PAUSED_FROM} (got "${String(opts.from).slice(0, 40)}")`);
    return parseIdList(opts.id, { name: 'id', max: MAX_PLANS }).map((id) => ({ id, to: opts.to, from: opts.from ?? null }));
}

/**
 * The request body for these plan ids and this direction: the row switch's for one plan, the batch bar's for more (plan-common.mjs). `style` 'react' is the React 乘方 table's body
 * (overall-table.mjs): the same list for every count, objectID before type, no isBatch.
 */
export function bodyFor(ids, to, style = 'today') {
    if (!Object.hasOwn({ on: 1, off: 1 }, to)) throw new TypeError(`plan-switch: no optType for "${String(to).slice(0, 40)}"`);
    const optType = to === 'on' ? OPT_TYPES.enable : OPT_TYPES.pause;
    return style === 'react' ? reactOperationBody(ids, optType) : operationBody(ids, optType);
}

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/**
 * What the pre-check answer says about starting one plan, from the shape the page's code reads: `data.availableType` (Pass 1, Fail 2,
 * PartialPass 3; anything else is SCHEMA_MISMATCH), `data.optUnavailableReason` (text when there is one; another type is
 * SCHEMA_MISMATCH), and — only to say more — the two `hasChanged` booleans of authTypeChange / isShopOfficialUserChange. `live` is for a 推直播间
 * plan: the verdict is read the same way, only the words of `detail` differ (the page does not stop at a live plan's reason; its start dialog warns
 * and the operator confirms).
 * @returns {{pass: boolean, availableType: number, reason: string|null, changes: string[], detail: string|null}}
 */
export function preCheckVerdict(json, what, { live = false } = {}) {
    const data = objectField(json, 'data', what);
    const type = data.availableType;
    if (!Object.values(AVAILABLE_TYPES).includes(type)) {
        throw mismatch(what, `"availableType" is ${typeof type === 'number' ? String(type) : kindOf(type)}, not 1 (Pass), 2 (Fail) or 3 (PartialPass)`);
    }
    const said = data.optUnavailableReason;
    if (said !== undefined && said !== null && typeof said !== 'string') throw mismatch(what, `"optUnavailableReason" is ${kindOf(said)}, not text`);
    const reason = typeof said === 'string' && said.trim() !== '' ? said : null;
    if (type === AVAILABLE_TYPES.Pass) return { pass: true, availableType: type, reason: null, changes: [], detail: null };
    const changes = [];
    if (data.authTypeChange?.hasChanged === true) changes.push('the Douyin account\'s authorization type changed');
    if (data.isShopOfficialUserChange?.hasChanged === true) changes.push('the Douyin account\'s mall-delivery permission changed');
    const name = type === AVAILABLE_TYPES.Fail ? 'Fail' : 'PartialPass';
    const detail = live
        ? `the platform's pre-check (availableType ${type} ${name}) says starting this 推直播间 plan first changes it${changes.length ? ` (${changes.join('; ')})` : ''}`
            + `${reason !== null ? `: ${reason}` : ''} — the page's start dialog for such a plan warns the operator that starting it deletes the videos and titles that do not come from `
            + 'the Douyin account\'s home page (or closes the smart-selected and self-selected videos, for a live-room cooperation account: "抖音号授权类型发生变更，开启投放将删除非抖音主页的视频和标题") '
            + 'and goes on only when the operator confirms; this tool cannot confirm for you: start the plan in the page'
        : reason !== null
            ? `the platform's pre-check does not let this plan start (availableType ${type} ${name}): ${reason}`
            : `the platform's pre-check (availableType ${type} ${name}) says starting this plan first changes it${changes.length ? ` (${changes.join('; ')})` : ''}, `
                + 'which the page asks the operator to confirm — this tool cannot confirm for you: start the plan in the page';
    return { pass: false, availableType: type, reason, changes, detail };
}

/** Ask the platform the page's own question before a start. One POST (a question: the page asks it before any confirmation dialog); throws a DyError for anything unusable. */
export async function preCheckStart(t, account, id, { live = false } = {}) {
    const what = `开启前预检 ${id}`;
    const request = buildPlanWrite(planWriteParts(account, PRECHECK_PATH, { adId: id, optType: PRECHECK_OPT_ENABLE }));
    const json = await readJson(t, SITES.qianchuan, request, { what });
    return preCheckVerdict(json, what, { live });
}

/** What a switch does to OTHER objects, in the page's own words (short quotes of its dialogs), for the result. */
export function platformEffects(to) {
    return to === 'on'
        ? ['Starting a 全域 plan can make the platform pause conflicting standard plans of the same 抖音号 and end 小店随心推 orders; the page\'s dialog says the ended orders cannot be resumed ("小店随心推订单将被终止，终止后不可恢复"). '
            + 'On accounts the page whitelists (window.whiteList.hitLiveNobidAllowList / hitProductNobidAllowList — flags this tool cannot read) its dialogs say more: the whitelist variant of the table\'s dialog is '
            + '"乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）", and the plan detail\'s start dialog names the other bid mode too — starting then also pauses the other 全域 plans of the same 抖音号 '
            + '(for a 推商品 plan: of the same 商品) that run in the other bid mode, 控成本 or 放量, which this tool neither reads nor reports. This tool reads and changes only the plans you name.']
        : [
            'Pausing a 全域 plan does not undo what a start did to other plans, and the page attaches the same warning to the pause: the plan table\'s dialog "确定关闭乘方投放吗？" says, for a 推商品 plan, '
            + '"关闭后，该抖音号下同商品的其他推商品计划投放需手动恢复（包括：全域投放、标准投放），小店随心推订单终止后不可恢复" and, for a 推直播间 plan, '
            + '"关闭后，该抖音号下其他直播推广需手动恢复(包括:全域投放、标准投放)，小店随心推订单终止后不可恢复" — plans a start paused need a manual resume, and ended 小店随心推 orders cannot be resumed '
            + '(the plan detail page\'s dialog words these differently and shows its variants under whitelists this tool cannot read; the batch bar\'s pause dialog, two to ten plans, says only "暂停后将停止投放，请谨慎操作。"). '
            + 'Money already billed stays deducted. This tool reads and changes only the plans you name.',
            'For a 全店托管 plan the plan table\'s dialog says instead "关闭后，全店托管将不会再自动探索投放，请谨慎操作": pausing it ends the automatic exploration of the whole shop.',
        ];
}

/** The note a run that paused something carries: the way back is a start, and a start is not a clean undo. */
export const PAUSE_RESTORE_NOTE = 'the way back from this pause is a start (--to on): a start asks the platform\'s pre-check again (it can refuse the plan, or need the page\'s confirmation) '
    + 'and has the effects on other plans that platformEffects lists for a start — it is not a clean undo';

/**
 * Why the plan's switch cannot be COMPARED with the requested one at all — a plan in a state this tool cannot classify (or 「系统暂停」 adOptType 4
 * when `to` is not `'on'`), or a deleted plan (whatever its switch reads, in either direction). Such a block wins over "already at the requested value" (run() below).
 */
export function unsoundReasons(state, to = null) {
    const reasons = [];
    const unclassified = unclassifiedReason(state.adOptType, { allowSystemPaused: to === 'on' });
    if (unclassified !== null) reasons.push(unclassified);
    if (state.deleted) reasons.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan cannot be switched`);
    return reasons;
}

/**
 * Why a plan is blocked for a WRITE in this direction, as a list (empty: not blocked): the reasons above, a start of a 推直播间 plan the platform flags with
 * invalid materials, and the platform's own lock on the switch (plan-state.mjs lockReason). The last two only matter when a write would be sent.
 */
export function blockReasons(state, to) {
    const reasons = unsoundReasons(state, to);
    if (to === 'on' && state.hasInvalidMaterial === true && state.marGoal === MAR_GOAL_LIVE) {
        reasons.push('the platform flags invalid materials on this 推直播间 plan (optStatusOperation.hasUniPromInvalidMaterial), which starting it removes; the page asks the operator to confirm that and this tool cannot: start it in the page');
    }
    const lock = lockReason(state, 'switch');
    if (lock !== null) reasons.push(lock);
    return reasons;
}

/**
 * How the request of a run is evidenced, in the ledger's grades: B for both directions and any count up to ten — the plan table's own
 * code builds each shape (one plan: the row switch; two or more: the batch bar).
 */
export function evidenceOf(to, objects, style = 'today') {
    const caller = operationCaller(objects);
    if (style === 'react') {
        return {
            grade: 'B', request: caller,
            basis: caller === 'row'
                ? `one plan: the React 乘方 table's row switch builds exactly this (qc-pmc 601.72eee48d6d.js module 96551 \`S\` @126640, optType ${to === 'on' ? 1 : 2}); what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.switch}; no native UI request capture of it exists`
                : `${objects} plans: the React 乘方 table's batch bar builds this shape — objectID before type, no isBatch (overall-prom/page.eec1419495.js \`iC\` @103612); what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.switch}; no native UI request capture of it exists`,
            seenOnTheWire: false,
        };
    }
    return {
        grade: 'B', request: caller,
        basis: caller === 'row'
            ? `one plan: the plan table's row switch xG(adId, ${to === 'on'}) builds exactly this (uni-pmc index~162 @75238)`
            : `${objects} plans: the plan table's batch bar builds exactly this shape, with isBatch (uni-pmc index~141 @62632)`,
        seenOnTheWire: false,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first: the
    // whole qianchuan family is tested to refuse a malformed --aavid before anything else (test/qianchuan-aavid-order.test.mjs).
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    const to = targets[0].to;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const states = await mapLimit(targets, (target) => readPlanState(t, account, target.id));
        // A 乘方 plan is written with the body of the table the account works in (overall-table.mjs); a run that mixes 乘方 plans and others is refused under the React table.
        const overall = await chooseOverallBody(t, account, states, { command: 'plan-switch', difference: 'its batch bar lists objectID before type and sends no isBatch, which the 全域 table\'s batch bar does not' });
        const stateOf = new Map(states.map((s) => [s.id, s]));
        const preChecks = new Map(); // plan id -> what the platform's pre-check said (a run that started plans)
        const systemPausedActiveIds = [];
        const plans = targets.map((target, i) => {
            const state = states[i];
            // "Already at the requested value" is true only where the switch can be compared at all (not an unclassifiable state, not a deleted plan): those blocks win.
            // A block that only says a write is not made now (the platform's lock, a start that removes materials) matters only when a write would be sent.
            const noChange = unsoundReasons(state, to).length === 0 && state.switch === to;
            const blocked = noChange ? [] : blockReasons(state, to);
            const askedFirst = to === 'on' && blocked.length === 0 && !noChange;
            const fromSystemPaused = state.adOptType === OPT_TYPE_SYSTEM_PAUSED;
            if (fromSystemPaused && askedFirst) systemPausedActiveIds.push(state.id);
            const previewDetail = askedFirst
                ? `${fromSystemPaused ? '原状态为「系统暂停」(adOptType 4)，开启将恢复投放（optType 1）；' : ''}a run asks the platform's pre-check before it starts this plan and sends nothing for it unless the answer is Pass (a preview does not ask)`
                : undefined;
            return {
                id: target.id, current: state.switch, desired: to, noChange,
                ...(blocked.length ? { blocked } : {}),
                ...(previewDetail !== undefined ? { previewDetail } : {}),
                approvedCurrent: approvedFromValue(target.from),
                conflictCheck: async () => (await readPlanState(t, account, target.id)).switch,
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        let sentIds = null; // the plans the write request of this run carried (set in send(): after the pre-check and the re-read took theirs out)
        let described = 0; // how many objects the request this run described (and, with --execute, sent) carries
        const request = (accepted) => {
            described = accepted.length;
            return planWriteParts(account, OPERATION_PATH, bodyFor(accepted.map((p) => p.id), to, overall?.style));
        };
        // A START is asked of the platform first, plan by plan, whatever the plan's kind (推商品 as the page does; 推直播间 too, see the header); only a
        // run asks. The plans it refuses are not sent, the others are.
        const preSendCheck = to !== 'on' ? null : async (accepted) => {
            const refusals = new Map();
            await mapLimit(accepted, async (p) => {
                const verdict = await preCheckStart(t, account, p.id, { live: stateOf.get(p.id).marGoal === MAR_GOAL_LIVE });
                preChecks.set(p.id, { availableType: verdict.availableType, pass: verdict.pass });
                if (!verdict.pass) refusals.set(p.id, verdict.detail);
            });
            return refusals.size ? { perTarget: refusals } : null;
        };
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch_update_operation',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            preSendCheck,
            send: (accepted) => {
                sentIds = new Set(accepted.map((p) => p.id));
                const built = buildPlanWrite(request(accepted));
                // What the page warns a start does to other plans, said once, right before the request goes out — a record for whoever
                // watches the terminal, not a gate (this tool asks nobody; the preview's platformEffects is the place to read it first).
                if (to === 'on') ctx.note?.(`note: ${platformEffects(to)[0]}`);
                return sendWrite(t, site, built);
            },
            parse: parseOperationAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: (row) => row.switch,
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: MAX_PLANS,
        });
        const evidence = described > 0 ? evidenceOf(to, described, overall?.style) : null;
        // Something was paused: the way back is a start, which is not a clean undo (its own pre-check, its effects on other plans).
        if (to === 'off' && outcome.restore.length > 0) outcome.notes = [...(outcome.notes ?? []), PAUSE_RESTORE_NOTE];
        // Said of the plans this run really sent the start for: one the pre-check refused, the re-read found changed or the transport never took has its reason in its own detail,
        // and was not "处理" by this run. A preview names the plans a run would start (it asks no pre-check).
        const notSent = new Set(outcome.items.filter((it) => it.notSent === true).map((it) => it.targetId));
        const systemPausedNoted = opts.execute ? systemPausedActiveIds.filter((id) => sentIds !== null && sentIds.has(id) && !notSent.has(id)) : systemPausedActiveIds;
        if (to === 'on' && systemPausedNoted.length > 0) {
            outcome.notes = [
                ...(outcome.notes ?? []),
                `计划 ${systemPausedNoted.join(', ')} 原状态为「系统暂停」(adOptType ${OPT_TYPE_SYSTEM_PAUSED})，${opts.execute ? '本次' : '预览'}按开启投放（optType 1）处理；系统暂停状态由平台触发，无法恢复回「系统暂停」（restore 不含该计划，如需再次停投请手动暂停 --to off）`,
            ];
        }
        addSceneNotes(outcome, states, sceneEntry(overall));
        return finishWrite({
            site, command: 'plan-switch', execute: opts.execute, run: outcome, ctx,
            extra: {
                to, optType: to === 'on' ? OPT_TYPES.enable : OPT_TYPES.pause, evidence, platformEffects: platformEffects(to),
                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),
                ...(preChecks.size ? { preChecks: [...preChecks].map(([id, c]) => ({ id, ...c })) } : {}),
                state: states.map((s) => ({
                    id: s.id, switch: s.switch, adOptType: s.adOptType, marGoal: s.marGoal, name: s.name, delivery: s.adDeliveryName, deleted: s.deleted,
                    switchEditable: s.editable, switchLockedBecause: s.lockedBecause, kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,
                })),
            },
        });
    } finally {
        t.close();
    }
}
