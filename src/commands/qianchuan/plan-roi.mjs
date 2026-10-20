// `qianchuan plan-roi`: change the ROI goal (综合营销ROI目标) of ONE 千川 控成本 plan — the inline ROI cell of the 全域推广 plan table (QC-08).
//
// CURRENT VERIFICATION (2026-10-10): registered; offline regression plus the authorized real runs of docs/VALIDATION.md sections 21, 33 and 44, each on test plans this tool had made itself and each read back
// (the first real test, 2026-09-30, changed one paused 控成本 推商品 plan from 2.5 to 2.6): one future-scheduled 控成本 test plan 2.5 → 2.6 (sections 21, 33) and one 乘方 test plan 2.5 → 2.6 with the React
// table's body ({ ID, value, DeepExternalAction, OverallROICostItems }; section 44). NOT run for real: lowering a goal (every real change was a raise), a plan with spend, 推直播间 plans, the batch bar's
// 修改ROI目标 request (this command does not send it), a Vue 乘方 table.
// The request-source grade below concerns the native front-end evidence; a successful tool call does not prove a current native UI call site.
// The historical implementation evidence follows (written before any real run: its "not seen" lists are as of 2026-09-29, and the paragraph above is the current state). See docs/QIANCHUAN-CRUD.md for the real execution and cleanup record.
//
// THE REQUEST, as the plan table's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-29;
// the request layer is described in plan-common.mjs — the account is in the query only, the request is signed):
//   POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi?aavid&gfversion      Content-Type: application/json
//   body  { UpdateRoi2Infos: [{ value: <the ROI goal>, ID: <plan id>, deepExternalAction: <the plan's>, OverallROICostItems: [<sorted ints>] }] }
// Citations: the inline cell's save handler `eF` (index~32.cacf31fe.js @36087, module 658838's `new-pop`, opened from the row's ROI cell module 505339 @41992 — the 商品乘方 table's cell, hosted by its
// 投放设置 cell @19078; the 全域 table's twin cell, hosted by the 投放设置 cell of index~37.c33bfa16.js @8841, saves with the same call in `oo`, index~26.0ea00338.js @51948 (the call @52027):
// `W6m({UpdateRoi2Infos:[{value:eD.value,ID:er.value.id,deepExternalAction:eG.value.deepExternalAction,OverallROICostItems:e9()}]})`, so the body is one for both tables):
// `W6m({UpdateRoi2Infos:[{value:L.value,ID:P.value.id,deepExternalAction:A.value,OverallROICostItems:eW()}]})` (@36217), with `A.value` = the plan's
// deepExternalAction (default PurePayROI when it has none), `eW()` = a sorted copy of the plan's overallRoiCostItems (`(P.value.overallRoiCostItems||[])`
// sorted ascending, @33298) and `L.value` the typed goal; the page shows success unless `results[0].flag` is false (then `results[0].error
// .errorMessage || "修改失败, 请稍后再试"`). `W6m` is `pG`-style API wrapper `P` of module 952289 (index~162 @76336: `ZP(d.updateRoiUrl,"POST",e)`, status_code 0
// returns `data`) with `updateRoiUrl: \`${r.bL}/uni-promotion/ad/update_uni_promotion_roi\`` (@69152, bL "/ad/api/pmc/v1"). Two other callers of the
// same endpoint send `value` as a number (accepting a suggested goal: index~157.0b50d0af.js @41655 `{UpdateRoi2Infos:[{value:u,ID}]}` with u from an API
// answer) and as text (the batch dialog, index~22 @48785, `value: e.editRoiGoal`, with an OptType that depends on the kind of goal: 11, 19, 25, 24, 28),
// so the endpoint takes both; this command sends a NUMBER, and ONE plan per run, as the inline cell does (the batch dialog's OptType for each kind of
// goal cannot be chosen from what was read). The cell shows the edit only where `operation.roi2GoalOperation.editable` is true and only in the
// 控成本 views (the 放量 plans have no ROI goal).
//
// THE ANSWER as the page reads it: status_code 0, data.results[{ flag, object: { objectId }, error: { errorMessage } }] (flag false is a failure with
// those words), data.isAsync / data.taskId (the batch dialog pushes a task). No answer has been captured. An answer without a results list acknowledges
// nobody: the read-back decides (an asynchronous answer may still show the old goal: read the plan again later).
//
// THE PAGE'S OWN RULES for a typed goal: at most two decimals, at least 0.01 and below 10000 (the dialogs' min .01 / max 1e4 / precision 2; the cell
// refuses >= 10000: "当前设置过高，为保障基本的跑量能力，最大不超过{roi2UpperBound}"); the upper bound the cell quotes is the platform's own suggestion
// (`roi2UpperBound`, from a suggestion request this command does not make) and the page's validators (`overallProductRoiValidator`,
// `overallLiveRoiValidator`) also compare with the suggested goal. This command enforces the FORMAT and 0.01 <= goal < 10000 (usage errors, nothing
// sent); the platform decides the rest and answers in its own words. No unit: --to 2.6 means an ROI goal of 2.6.
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-state.mjs): `ecpRoi2Goal` (a number or a plain decimal text; anything
// else is SCHEMA_MISMATCH), `smartBidType` (0 = 控成本, the only kind with an ROI goal), `deepExternalAction` (an integer), `overallRoiCostItems`
// (a list of integers: `[]` when a 推商品 plan's detail has none — every captured one carries the list; a 推直播间 plan's missing list is unknown and blocks, see LIVE), the lock `roi2GoalOperation.editable` (a lock that reads false BLOCKS the plan: the plan table's ROI cell is not
// editable for it and its batch dialog filters it out — plan-state.mjs lockReason has the citations; a lock that is not stated is unknown and does not block)
// and the fields an ROI change must not disturb (name, budget, budget mode, bid type, deepExternalAction, the switch, the cost scope). A plan that has no ROI goal (放量 or
// absent), no integer deepExternalAction, items that are not integers, a 推直播间 plan whose detail carries no list of items at all, or that reads as deleted is BLOCKED (nothing sent). A block that says the plan has no
// ROI goal to compare (deleted, not a 控成本 plan, no goal) wins over "already at the requested value": a 放量 plan that carries an ecpRoi2Goal equal to the request
// is FAILED with the reason, never NO_CHANGE_NEEDED; a block that only says a WRITE is not made now (the lock, a request that cannot be built) matters only when a
// write would be sent — a plan that already has the goal is NO_CHANGE_NEEDED. The delivery state and modifyTime are only reported. Not seen: the answer, a 控成本
// plan's detail, a locked plan's detail beyond the flag, the HTTP form. The KIND of plan: the ROI cell was read for 推商品 and 推直播间 plans (the LIVE paragraph below); for any other
// kind of plan this command does not refuse the plan and the platform decides. The batch bar's ROI edit is not offered here at all.

//
// LIVE (推直播间, marGoal 2) — checked 2026-09-30 by the qc-live package: the ROI cell (uni-pmc index~32.cacf31fe.js
// module 505339 @41992, the 乘方 table's; its 全域 twin is of the same shape) is one component for every kind of plan; it is editable when `operation.roi2GoalOperation.editable` is true, and the 全域 table's promotion-setting cell
// shows its twin only for `smartBidType === CUSTOM` (index~37.c33bfa16.js module 385357 @8841: budget cell always, ROI cell for 控成本, the 每日投放时长 cell for a 推直播间 放量 row). So a
// live 控成本 plan is edited with the request above; a live 放量 plan has no ROI goal here (this command blocks it as any 放量 plan). What differs for a live plan is a page rule: the
// goal is validated against the platform's own upper bound (`roi2UpperBound`, index~154.d0f11acd.js @65160: `defaultMaxRoi: e.roi2UpperBound || 1e4` for marGoal 推直播间) and a goal
// above it blocks starting and editing the plan (the cell's own message, "ROI上限值每周一0:00动态更新"); this command reads no bound (that read is list-optional's Roi2TcSuggestedRoi2Goal),
// so the platform decides and answers in its own words. A second, live-only save of the same endpoint exists in the plan diagnosis panel (index~157.0b50d0af.js @41661:
// `{ UpdateRoi2Infos: [{ value, ID }] }` to accept a suggested goal); this command sends the row cell's shape.
//
// THE COST SCOPE (OverallROICostItems) of a live plan: the page's cell sends the list of the object it is opened on (`eR` / `eW` read `P.value`, the component's `adInfo` prop: the list row in the table), sorted; this
// tool sends the list of the plan's DETAIL (plan-state.mjs), sorted the same way. No live plan's detail or list row was ever captured, so where a live plan carries its scope is a reading of the page's
// code: its own live edit form reads `adDetailInfo.overallRoiCostItems` (uni-pmc index~153.b3221610.js @61767, `OverallRoiCostItemsEditForOverallLive`), which is why the detail is the source used. A live
// detail without the list is UNKNOWN, not empty: the plan is BLOCKED (blockReasons) — sending [] could clear a scope this tool cannot see, and the read-back could not tell. The scope is also a watched
// field (`costItems`, costItemsText): the request carries it, so a read-back that shows another scope is CHANGED_WITH_SIDE_EFFECT (for every plan, not only a live one).
//
// A 商品乘方 PLAN (adlabScene 1; 2026-10-09, overall-table.mjs): the body above is the 全域 table's cell and the Vue 乘方 cell's. THIS account's 乘方 table is the React page (one of the page's seven redirect tests is true: a whitelist flag such as
// pmc_overall_list_v2, or the A/B variable on version 1; the page redirects the 乘方 list and detail to it), whose row ROI cell (qc-pmc 266.ba446374c3.js module 82464 `d` @194166) sends { UpdateRoi2Infos: [{ ID, value, DeepExternalAction, OverallROICostItems }] } —
// ID first, a capital D, the cost items ascending (`[...items].sort((a, b) => a - b)`), no AdlabScene. A run on a 乘方 plan reads the table once (overall-table.mjs readOverallTable: the whitelist, and user/info when no flag decides) and builds that body when it is the React page (reactRoiBody);
// the type of `value` the page's editor emits is not decided offline (the endpoint takes numbers and text; this command sends a number, and the platform accepted that on a 乘方 plan on 2026-10-10:
// docs/VALIDATION.md section 44). A run on a 全域 plan reads nothing extra and builds what it always built.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { OVERALL_RUN, OVERALL_RUN_LEAD, VUE_TABLE_WHY, VUE_UNRUN, chooseOverallBody, overallHelp, overallTableBlock, unseenWords, viaWords } from './overall-table.mjs';
import {
    ID_HINT, OUTCOMES_HELP, RESTORE_HELP, ROI_PATH, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, availability, buildPlanWrite, parseOperationAnswer, planWriteParts,
} from './plan-common.mjs';
import { MAR_GOAL_LIVE, addSceneNotes, isOverallPlan, lockReason, readPlanState } from './plan-state.mjs';

/**
 * What the note of a run says of its 商品乘方 plans (plan-state.mjs sceneNotes): the page-code place of THIS write in the table the account works in (overall-table.mjs), and what has been run for real
 * on such a plan (OVERALL_RUN). `info` is chooseOverallBody's answer for the run.
 */
export function sceneEntry(info) {
    if (info?.table === 'react') {
        return `this account's 乘方 table is the React page (${viaWords(info)})${unseenWords(info)}: its row ROI cell (qc-pmc 266.ba446374c3.js module 82464 \`d\` @194166) posts { UpdateRoi2Infos: [{ ID, value, DeepExternalAction, OverallROICostItems }] } `
            + '— ID first, a capital D, the cost items ascending: the body this command builds for a 乘方 plan on this table (the Vue cell sends value, ID, deepExternalAction); the type of `value` the page\'s editor emits is not decided offline '
            + `(this command sends a number; the endpoint has been seen to take numbers and text, and took a number on a 乘方 plan); the batch bar's 修改ROI目标 (OptType 28) is another request this command does not send; what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.roi}`;
    }
    return `this account's 乘方 table is the Vue page (${VUE_TABLE_WHY}): it has this write as a row cell: its 投放设置 cell (uni-pmc index~32.cacf31fe.js @19078) holds the inline ROI cell `
        + '(index~32 @41992, saved by `eF` @36087) that sends { UpdateRoi2Infos: [{ value, ID, deepExternalAction, OverallROICostItems }] } — the body this command sends, and the one the 全域 table\'s twin cell sends too '
        + '(index~26.0ea00338.js `oo` @51948); the row cell passes no saveApi (the batch dialog does: index~22.46419a59.js @33363), so its save is this request; its batch bar 修改ROI目标 (OptType 28) is another request '
        + `this command does not send; ${VUE_UNRUN}`;
}

/** smartBidType of a 控成本 plan (the page's `lO2.CUSTOM`, campaign-detail SMART_BID_TYPES): the only kind with an ROI goal. */
const CUSTOM = 0;
/** The page's bounds for a typed goal, in hundredths: 0.01 <= goal < 10000 (dialogs: min .01, max 1e4, precision 2; the cell refuses >= 1e4). */
export const MIN_HUNDREDTHS = 1;
export const MAX_HUNDREDTHS_EXCLUSIVE = 1000000;

// Fields an ROI change must leave alone (a change is CHANGED_WITH_SIDE_EFFECT), and fields whose change is only reported. `costItems` is the plan's 成本优化范围 as ONE plain
// value (costItemsText below): the request carries it (OverallROICostItems), so a read-back that shows another scope is a side effect, not a verified success.
export const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'deepExternalAction', 'adOptType', 'costItems'];
export const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-roi — change the ROI goal of ONE 控成本 plan (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's inline cell edits one) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to <roi>           the ROI goal the plan should end at: plain digits with at most two decimals, at least 0.01 and below 10000 (2.6, 3 or 3.25;
                       no sign, unit or exponent)
  --from <roi>         (optional) the ROI goal the plan is approved to have NOW (up to six decimals): a plan that no longer reads it is not written
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the ROI cell of a 控成本 plan row in the 全域推广 plan table (its inline editor). It changes the plan's ROI goal (ecpRoi2Goal)
and nothing else. One request per run: POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi { UpdateRoi2Infos: [{ value, ID,
deepExternalAction, OverallROICostItems }] } — value is the goal as a number, deepExternalAction and the sorted cost items are the plan's own (read
from its detail), as the cell sends them. One plan per run: the batch dialog's request needs an OptType for the kind of goal, which this command
cannot choose. A plan without an ROI goal (放量, smartBidType other than 0, or no ecpRoi2Goal), without an integer deepExternalAction, whose cost
items are not integers, or that reads as deleted is BLOCKED (FAILED, nothing sent). A blocked plan whose goal number equals the request is still blocked (FAILED), never
NO_CHANGE_NEEDED: a 放量 plan has no ROI goal to be at. The platform's own lock on the goal (operation.roi2GoalOperation.editable false, with its reason) BLOCKS the plan: the plan table's
ROI cell is not editable for it and its batch dialog filters it out, so this tool sends no request the page never builds for it (FAILED, nothing sent, the lock's words in the detail and in
"state"); a lock that is not stated (no flag) is not a lock, and a plan that already has the requested goal needs no write, so it is NO_CHANGE_NEEDED whatever its lock. What this
write must not change (name, budget, budget mode, bid type, deepExternalAction, the on/off switch, the cost scope) is compared before and after; the delivery state
and modifyTime are expected to change. The page's other rules — the upper bound the platform suggests, its validators — are not enforced here; the
platform decides and answers in its own words. If the platform says the change is processed asynchronously (isAsync), nothing is acknowledged by that
alone and the read-back may still show the old goal: read the plan again later. Seen: accepted writes read back as VERIFIED_SUCCESS (docs/VALIDATION.md sections 21, 33, 44) and a 控成本 plan's detail; not recorded: an asynchronous answer, a refusal's words. The endpoint is
the 全域推广 table's (/uni-promotion/): for a 标准推广 plan the request of its own table (another app) was not read, and the platform decides. Whether the ROI cell appears for every kind of plan
that has a goal was not checked kind by kind: this command does not refuse a 推直播间 plan; the platform decides. (For 推直播间 plans that sentence was overtaken by the check recorded in the last
paragraph below; it still holds for every other kind of plan.)
${SCOPE_HELP}${overallHelp('{ UpdateRoi2Infos: [{ ID, value, DeepExternalAction, OverallROICostItems }] } — ID first, a capital D, the cost items ascending — the row ROI cell of qc-pmc 266.ba446374c3.js, module 82464 `d` @194166', OVERALL_RUN.roi)}${availability('grade B at the level of the inline cell\'s save handler (page code; 控成本 and 乘方 tool writes accepted and read back; no native UI capture)',
    'changing the ROI goal of one future-scheduled 控成本 test plan, 2.5 → 2.6 (sections 21, 33), and of one 乘方 test plan with the React table\'s body, 2.5 → 2.6 (section 44)',
    'lowering a goal (every real change was a raise), a plan with spend, a 推直播间 plan, the batch bar\'s 修改ROI目标 request (this command does not send it), a Vue 乘方 table')}${OUTCOMES_HELP}${RESTORE_HELP}A goal that read with more than two decimals before the write has no restore entry
(this command writes two decimals, like the page's input); the result says so.
Live plans (推直播间), checked afterwards (this overtakes the sentence above about the kinds of plan, for them): the ROI cell is one component for every kind of plan, gated by the platform's roi2GoalOperation
flag, and on a live row it appears only in the 控成本 view (a live 放量 row carries the 每日投放时长 cell instead), so a live 控成本 plan is edited with the request above. For a live plan the
page also validates the goal against the platform's own upper bound (roi2UpperBound), which this command does not read: the platform decides and answers in its own words.
The request carries the plan's cost scope (OverallROICostItems); this tool reads it from the plan's detail (the page's cell reads its list row). No live plan's detail was ever captured, so a live plan
whose detail carries no overallRoiCostItems is BLOCKED (FAILED, nothing sent): a missing list is not read as an empty scope — [] could clear one this tool cannot see. The scope is compared before and
after the write like the other fields (costItems): a read-back that shows another scope is CHANGED_WITH_SIDE_EFFECT.
`;

/** A plain decimal text (no sign, exponent, spaces; no leading zero except "0") in canonical form (no trailing decimal zeros), or null. A finite number is its shortest text. */
export function canonicalDecimal(value) {
    const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : null) : typeof value === 'string' ? value : null;
    if (raw === null) return null;
    const m = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(raw);
    if (m === null) return null;
    const frac = (m[2] ?? '').replace(/0+$/, '');
    return frac === '' ? m[1] : `${m[1]}.${frac}`;
}

/**
 * An ROI goal as this command takes it: plain digits (or a finite number whose shortest text is that), at most `maxDecimals` decimals, and — for a goal to be
 * written — at least 0.01 and below 10000. Exact: hundredths are integer arithmetic on the text.
 * @returns {{text: string, hundredths: number|null, number: number}}  the canonical text, the goal in hundredths (null for a baseline with more decimals) and the JSON number that is sent
 */
export function parseRoi(value, { label, maxDecimals = 2, bounded = true } = {}) {
    if (typeof value !== 'string' && typeof value !== 'number') throw usageError(`${label} must be an ROI goal (got ${value === null ? 'null' : typeof value})`);
    const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : 'not a finite number') : value;
    const shown = JSON.stringify(raw.length > 40 ? `${raw.slice(0, 40)}…` : raw);
    const text = canonicalDecimal(raw);
    if (text === null) throw usageError(`${label} must be plain digits with at most ${maxDecimals} decimals: no sign, unit, exponent or spaces (got ${shown})`);
    const [whole, frac = ''] = text.split('.');
    if (frac.length > maxDecimals) throw usageError(`${label} has ${frac.length} decimals; at most ${maxDecimals} are accepted (got ${shown})`);
    const hundredths = frac.length <= 2 ? Number(BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'))) : null;
    if (bounded) {
        if (hundredths === null || hundredths < MIN_HUNDREDTHS) throw usageError(`${label} must be at least 0.01 (got ${shown})`);
        if (hundredths >= MAX_HUNDREDTHS_EXCLUSIVE) throw usageError(`${label} must be below 10000: the page refuses a goal of 10000 or more (got ${shown})`);
    }
    const number = Number(text);
    if (String(number) !== text) throw usageError(`${label} (${shown}) cannot be written exactly as a JSON number`);
    return { text, hundredths, number };
}

/** The plan's ROI goal as canonical text, or null when it has none; a value that is not a plain decimal is SCHEMA_MISMATCH. */
export function roiText(state, what) {
    if (state.ecpRoi2Goal === null) return null;
    const text = canonicalDecimal(state.ecpRoi2Goal);
    if (text === null) {
        throw mismatch(what, `"ecpRoi2Goal" is ${typeof state.ecpRoi2Goal === 'string' ? JSON.stringify(state.ecpRoi2Goal.slice(0, 40)) : typeof state.ecpRoi2Goal}, not a plain decimal number`);
    }
    return text;
}

/** The targets of this run: [{ id, to, from }] from the flags or the agreement; every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: 1 }).map((t) => ({
            id: t.id,
            to: parseRoi(t.to, { label: `agreement target ${t.id}: "to"` }),
            from: t.from === null ? null : parseRoi(t.from, { label: `agreement target ${t.id}: "from"`, maxDecimals: 6, bounded: false }),
        }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: the ROI goal');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const to = parseRoi(opts.to, { label: '--to' });
    const from = opts.from === undefined ? null : parseRoi(opts.from, { label: '--from', maxDecimals: 6, bounded: false });
    return [{ id, to, from }];
}

/** The cost items as the cell sends them: a copy of the plan's list, ascending; null when an item is not an integer (the request could not be built as the page builds it). */
export function sortedCostItems(state) {
    const items = state.overallRoiCostItems ?? [];
    if (!items.every((n) => Number.isSafeInteger(n))) return null;
    return [...items].sort((a, b) => a - b);
}

/**
 * The plan's cost scope as ONE plain value the write base can compare before and after a write: the items sorted ascending (as the cell sends them) and joined by commas, '' for
 * none (an absent list reads as none for a 推商品 plan, see sortedCostItems; a 推直播间 plan without the list is blocked before any write), or the list's JSON text when it holds
 * a non-integer (such a plan is blocked too).
 */
export function costItemsText(state) {
    const sorted = sortedCostItems(state);
    return sorted === null ? JSON.stringify(state.overallRoiCostItems) : sorted.join(',');
}

/** The request body for this plan: the inline cell's `eF`, one element with value, ID, deepExternalAction and the sorted cost items. */
export function roiBody({ id, value, deepExternalAction, costItems }) {
    if (typeof id !== 'string' || typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(deepExternalAction) || !Array.isArray(costItems)) {
        throw new TypeError('roiBody: a plan id, a goal, an integer deepExternalAction and a list of cost items are needed');
    }
    return { UpdateRoi2Infos: [{ value, ID: id, deepExternalAction, OverallROICostItems: costItems }] };
}

/**
 * The request body for this plan as the React 乘方 table's ROI cell builds it (qc-pmc 266.ba446374c3.js module 82464 `d` @194166, overall-table.mjs): one element with ID first, then value,
 * DeepExternalAction (a capital D) and OverallROICostItems ascending — the same four fields as roiBody, in another order and with one capital letter. `costItems` is sorted ascending here
 * as the cell does (`[...items].sort((a, b) => a - b)`), whatever order it is given in.
 */
export function reactRoiBody({ id, value, deepExternalAction, costItems }) {
    if (typeof id !== 'string' || typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(deepExternalAction) || !Array.isArray(costItems)) {
        throw new TypeError('reactRoiBody: a plan id, a goal, an integer deepExternalAction and a list of cost items are needed');
    }
    return { UpdateRoi2Infos: [{ ID: id, value, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems].sort((a, b) => a - b) }] };
}

/**
 * Why the plan has no ROI goal to COMPARE with the requested one — a deleted plan, a plan that is not a 控成本 plan (a 放量 plan has none, whatever its
 * ecpRoi2Goal carries), a 控成本 plan whose detail carries no goal. Such a block wins over "already at the requested value" (run() below).
 */
export function unsoundReasons(state, what) {
    const reasons = [];
    if (state.deleted) reasons.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan's ROI goal cannot be changed`);
    if (state.smartBidType !== CUSTOM) {
        reasons.push(`the plan is not a 控成本 plan (smartBidType ${state.smartBidType === null ? 'missing' : state.smartBidType}): the page's ROI cell edits only 控成本 plans, and a 放量 plan has no ROI goal`);
    } else if (roiText(state, what) === null) {
        reasons.push('the plan\'s detail carries no ecpRoi2Goal, so there is no ROI goal to change');
    }
    return reasons;
}

/**
 * Why a plan is blocked for a WRITE of the ROI goal, as a list (empty: not blocked): the reasons above, and what the request needs but the detail does not give
 * (an integer deepExternalAction, integer cost items). These two only matter when a request would be built. The platform's own lock on the goal is not in this list:
 * plan-state.mjs `lockReason(state, 'roi')`, which run() adds — it too only matters when a write would be sent.
 */
export function blockReasons(state, what) {
    const reasons = unsoundReasons(state, what);
    if (!Number.isSafeInteger(state.deepExternalAction)) reasons.push('the plan\'s detail carries no integer deepExternalAction, which the request needs (the page sends the plan\'s own)');
    if (sortedCostItems(state) === null) reasons.push('the plan\'s overallRoiCostItems holds a value that is not an integer, so the request cannot be built as the page builds it');
    // The request carries the plan's own cost scope. Every captured 推商品 detail carries the list (an absent one reads as none), but no 推直播间 plan's detail was ever captured: where a live
    // plan keeps its scope is a reading of the page's code, so a live detail without the list is UNKNOWN, not empty — sending [] could clear a scope this tool cannot see (and the
    // read-back would not notice: it compares what the detail carries).
    // A 商品乘方 plan: it always has a cost scope (the upgrade writes one and refuses to write none; every 乘方 detail read carried it, two items on the account's 72 plans), so a 乘方 detail with NO list
    // is an unseen read — the same rule: the missing list is unknown, not empty. A list that is stated, empty or not, is the plan's own and is sent back as the page's cell sends the row's.
    if (isOverallPlan(state) && state.overallRoiCostItems === null) {
        reasons.push('the plan is a 商品乘方 plan and its detail carries no overallRoiCostItems: a 乘方 plan always has a cost scope (every captured 乘方 detail carried it), so a missing list is not read as empty — '
            + 'OverallROICostItems: [] could clear a scope this tool cannot see (and the read-back would not notice: it compares what the detail carries); read the plan again (qianchuan campaign-detail --id <id> --raw), or change the goal in the page');
    }
    if (state.marGoal === MAR_GOAL_LIVE && state.overallRoiCostItems === null) {
        reasons.push('the plan is a 推直播间 plan and its detail carries no overallRoiCostItems: the request sends the plan\'s own cost scope, as the page\'s ROI cell does, and where a live plan carries it '
            + 'has not been seen (no live plan\'s detail was ever captured), so a missing list is not read as empty — OverallROICostItems: [] could clear a scope this tool cannot see; change the goal in the page, '
            + 'or read the plan\'s detail first (qianchuan campaign-detail --id <id> --raw) to see where it carries its cost scope');
    }
    return reasons;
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
        // A 乘方 plan is written with the body of the table the account works in (overall-table.mjs); one plan to a run, so the groups cannot mix.
        const overall = await chooseOverallBody(t, account, states, { command: 'plan-roi', difference: 'its ROI cell sends the ID first and DeepExternalAction, which the 全域 table\'s cell does not' });
        const stateOf = new Map(states.map((s) => [s.id, s]));
        const wanted = new Map(targets.map((target) => [target.id, target.to]));
        const what = (s) => `计划 ${s.id} 的ROI目标`;
        const plans = targets.map((target, i) => {
            const state = states[i];
            const current = roiText(state, what(state));
            // "Already at the requested goal" is true only where the plan has a goal to compare (not deleted, a 控成本 plan): those blocks win. What only says a write is not
            // made now (the platform's lock, a request that cannot be built) matters only when a write would be sent.
            const noChange = unsoundReasons(state, what(state)).length === 0 && current === target.to.text;
            const lock = lockReason(state, 'roi');
            const blocked = noChange ? [] : [...blockReasons(state, what(state)), ...(lock === null ? [] : [lock])];
            return {
                id: target.id, current: current ?? '(no ROI goal)', desired: target.to.text, noChange,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from === null ? undefined : target.from.text,
                conflictCheck: async () => roiText(await readPlanState(t, account, target.id), what(state)) ?? '(no ROI goal)',
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, f === 'costItems' ? costItemsText(state) : state[f]])),
            };
        });
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            const [p] = accepted;
            const state = stateOf.get(p.id);
            const parts = { id: p.id, value: wanted.get(p.id).number, deepExternalAction: state.deepExternalAction, costItems: sortedCostItems(state) };
            return planWriteParts(account, ROI_PATH, overall?.style === 'react' ? reactRoiBody(parts) : roiBody(parts));
        };
        let answered = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'update_uni_promotion_roi',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async (accepted) => {
                const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
                answered = sent.data;
                return sent;
            },
            parse: parseOperationAnswer,
            // the re-read plan with its cost scope as the one plain value the base compares (costItems, watched above)
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => {
                const row = await readPlanState(t, account, p.id);
                return [p.id, { ...row, costItems: costItemsText(row) }];
            })),
            readValue: (row) => roiText(row, what(row)),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: 1,
        });
        // A restore this command would refuse (the goal it read had more than two decimals) is not offered, and the result says so.
        const droppedRestores = [];
        for (const it of outcome.items) {
            if (it.restore && it.restore.to && /\.\d{3,}$/.test(String(it.restore.to))) { droppedRestores.push(it.targetId); it.restore = null; }
        }
        if (droppedRestores.length) {
            outcome.restore = outcome.restore.filter((r) => !droppedRestores.includes(r.targetId));
            outcome.notes = [...(outcome.notes ?? []), `no restore entry for ${droppedRestores.join(', ')}: the ROI goal it read before has more than two decimals, which this command does not write (the page's input takes two); currentValue says what it was`];
        }
        addSceneNotes(outcome, states, sceneEntry(overall));
        const answer = answered === null ? null : {
            isAsync: typeof answered.isAsync === 'boolean' ? answered.isAsync : null,
            taskId: (typeof answered.taskId === 'string' && /^\d+$/.test(answered.taskId)) || Number.isSafeInteger(answered.taskId) ? String(answered.taskId) : null,
            results: Array.isArray(answered.results) ? answered.results.length : null,
        };
        if (answer?.isAsync === true) {
            ctx.note?.('note: the platform says it processes this ROI change asynchronously (isAsync true): nothing is acknowledged by that alone, and the read-back may still show the old goal — read the plan again later.');
        }
        return finishWrite({
            site, command: 'plan-roi', execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false, dataSeen: true,
                    basis: overall?.style === 'react'
                        ? 'the React 乘方 table\'s ROI cell builds this request (qc-pmc 266.ba446374c3.js module 82464 `d` @194166, endpoint wrapper async-main.7592535af6.js @236307 `f`); '
                            + `what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.roi}; no native UI request capture of it exists (the 全域 table's cell, with the other key order, was accepted on 全域 plans from 2026-09-30 on)`
                        : 'the plan table\'s inline ROI cell builds exactly this request (uni-pmc index~32 @36087 `eF`, endpoint wrapper index~162 @76336); one 控成本 tool write was accepted and independently read back on 2026-09-30; no native UI request capture',
                } : null,
                requested: describedIds.map((id) => ({ id, roi: wanted.get(id).text, value: wanted.get(id).number })),
                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),
                ...(answer ? { answer } : {}),
                state: states.map((s) => ({
                    id: s.id, roi: roiText(s, what(s)), smartBidType: s.smartBidType, deepExternalAction: s.deepExternalAction,
                    // a live plan or a 乘方 plan whose detail has no list has an UNKNOWN scope (null), not an empty one
                    costItems: (s.marGoal === MAR_GOAL_LIVE || isOverallPlan(s)) && s.overallRoiCostItems === null ? null : sortedCostItems(s),
                    delivery: s.adDeliveryName, deleted: s.deleted, roiEditable: s.roiEditable, roiLockedBecause: s.roiLockedBecause, kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,
                })),
            },
        });
    } finally {
        t.close();
    }
}
