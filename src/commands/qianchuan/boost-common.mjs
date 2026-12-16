// What the 千川 一键起量 commands share (boost-start, boost-stop, boost-tasks): the requests of the plan table's 调控工具 → 一键起量 (assist task, scene ROI2Raise) and the reads around
// them. Not a command: it exports no `run`.
//
// EVIDENCE GRADE B throughout: everything below is read from the plan table app's own front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, app version 1.0.1.1169, read
// 2026-09-30). No request of this file has been seen on the wire and no answer of these endpoints has been captured (no account of the operator ever had an 一键起量 task); the answers
// are what the page's code reads. Citations are `<file> @<offset>` of that store.
//
// WHICH PAGE FUNCTION. The plan table's column 调控工具 (container `InterfereTool`, index~31.06859b53.js module 838100 @48235) shows, for a 推商品 plan (marGoal 1), the assist-task cell
// `UniAssistTaskCell` (index~30.997c778d.js module 592352 @61117, component @61526) with `taskType` ROI2Raise (AssistTaskScene 1): its name is 「一键起量」 (for a 推直播间 plan the same cell is named
// 「一键调速」 and its modal has more fields: point 4 below, read in a later build). The cell lists the operations the platform allows for the plan — `assistTaskInfoMap[1].operation.{statistics,start,pause,finish,create}`
// each `{ visible, editable, reason }` — and a click on an editable one does:
//   create  → the 「创建」 modal (index~157.0b50d0af.js module 572330 @7709, field components index~27.8a6becfc.js / index~28.d4df6cf3.js) and its submit → POST create-uni-prom-assist-task;
//   finish  → the confirm dialog 「确定要结束调控吗？」 (index~28.d4df6cf3.js module 117122 @51538, texts @52072, for ROI2Raise it shows the 调控预算 and 调控时间 of the task) → batch_update_operation;
//   pause / start / delete → the same dialog with other texts and optTypes (not covered here).
// The front end's own enums: AssistTaskScene ROI2Raise 1, MaterialHeat 2, GrabFirstScreen 3, SearchAfterFeed 6 (index~144.5409ecb1.js @4829); AssistTaskShowStatus Normal 0, Can 1, CanNot 2
// (same place); the operation keys "create" "edit" "start" "finish" "statistics" "pause" "delete" (same file @4613); OperationType Enable 1, Pause 2, Delete 3, UniPromDisable 4, SystemDisable 5,
// Frozen 6, UniPromPrimaryDisable 7, Create 8 (index~101.244f3338.js @73681).
//
// 1. CREATE — POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task (index~142.36946386.js @29803-29990, wrapper `t6`, exported `eiz`; the call site index~157 @22317), the plan table's request layer (plan-common.mjs: the
//    account in the QUERY only, JSON body, the layer's qc-date / qc-key / qc-auth). The body is built by the modal's submit `eX` (index~157 @19502-22500): `{ MarGoal, PrimaryAID }` from the plan row
//    (`primaryAdInfo.marGoal`, `primaryAdInfo.adId`), then the `format` of every VISIBLE field, in the order of the form's own object (AssistTaskScene, SmartBidType, MaterialState,
//    SafMaterialState, InterfereType, ExternalAction, EcpRoi2Goal, Budget, Bid, Duration, Name, Audience):
//      Scene ← 1 (the scene field, visible always)
//      Budget ← yuan × 1e5             (field `budget`, index~27.8a6becfc.js @65300-67800, label @65914: visible always; label 「调控预算(元)」 for a 推商品 plan)
//      Duration ← hours × 3600         (field `duration`, same file @68800-70000, component @69135: visible for scene ROI2Raise on a 推商品 plan; min 0.5, max 24, step 0.5)
//      Name ← the text                 (field `name`, index~28 @49594: visible unless the plan is live and the mode is 一键控量)
//    and NOT sent for a 推商品 ROI2Raise — the submit keeps only the fields whose mounted component does not answer `visible()` with false (index~157 @19529-19700: `Object.keys(ez.value).filter(e=>{…let r=eO.value[e]?.visible?.();
//    return void 0===r||r})`; every field component is mounted, index~29.0833b515.js @19830-22300): SmartBidType (component `SmartBidType`, module 434410, index~29 @12383, `expose({visible:()=>marGoal===Live&&scene===MaterialHeat})` @14289:
//    the 追投方式 choice of a live 素材追投; the modal's own STATE value is 7 — `P` @10119: scene ROI2Raise → NO_BID — and that state is only what switches the ROI goal field off, below), MaterialState (visible for scene MaterialHeat only, index~28 @37397), SafMaterialState (SearchAfterFeed only, index~29 @10269), InterfereType (live ROI2Raise
//    only, index~28 @26701), ExternalAction (visible for a live plan only — live ROI2Raise in raise mode, or live material heat on a 控成本 task — index~28 @23131-25035), EcpRoi2Goal (visible when the modal's smartBidType STATE is CUSTOM; for ROI2Raise that state is NO_BID, index~28 @10462),
//    Bid (live material heat only, index~27 @62900), Audience (live material heat only, index~8 @7202). So the body is
//      { MarGoal: 1, PrimaryAID: "<plan id>", Scene: 1, Budget: <units>, Duration: <seconds>, Name: "<text>" }.
//    The page's validators (`Y` budget @12933, `$` duration @13266, `U` name @15281; index~157) stop the submit, and this code applies the same: budget at most two decimals (`ifP`, index~144 @24560:
//    「仅支持输入数字」、「不能以0开头」、「仅支持最多2位小数」), at least 100 yuan (the check is `budget - 100 < 0`; its text says 「预算需大于100元」), and — for a 推商品 plan — not above the plan's own daily budget
//    (`N`: 「不得超出全域投放预算，请正确填写」, `primaryAdInfo.budget`); duration 0.5 to 24 hours in steps of 0.5 (「调控时长范围0.5-24小时」、「调控时长需为0.5的整数倍」); the name trimmed and not empty
//    (「请输入任务名称」), its weighted length at most 100 (`E_3`: a Chinese character or a full-width ！，。；：（）？ counts 2; 「任务名称不超过50个字」), no emoji (「禁止输入emoji表情」), no word the platform's text check
//    flags (GET /ad/api/creation/v1/material/check-text?text=, `checkCreativeTitle` index~162 @57694; the page reads `data.dangerWords`) and not a name that exists (POST /ad/api/creation/v1/ad/isOrderNameExist
//    { name }, index~162 @70115; the page reads `data.isExisted`: 「任务名称重复，请修改」). The budget is an EXTRA, independent budget (the page: 「调控预算为额外追加的独立预算，即全域投放总预算=基础预算+调控预算」); the
//    duration hint says 「建议根据实际需求设置时长，系统将在该时段内近似匀速地消耗预算」 and 「有起量需求时，建议提前10分钟创建任务」. The page's default name is `YYYYMMDD_一键起量_HH:mm:ss` (module 264963); this tool
//    requires the name to be given. The page takes a success from status_code 0 (toast 「操作成功」) and reads NOTHING else of the answer for this scene (`data.failedReason` is for material heat).
//    Whether the create control is offered is the platform's own flag: the list row's `assistTaskAggInfo.create` = { visible, editable, reason } (captured shape; the cell builds its `create` operation
//    from the same three keys, `showStatus` CanNot → a disabled create with the platform's reason). That the cell is built from THIS field of the list row is an inference (the page's code never names
//    `assistTaskAggInfo`; it reads `assistTaskInfoMap[scene]`, and no capture shows the mapping), so a flag that reads false is a WARNING with the platform's own reason, not a block: the platform decides.
// 2. FINISH — POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID: <task id>, type: 1 }], optType: 6 } (dialog index~28 module 117122 @51538: `e={[Finish]:Frozen,[Pause]:Pause,
//    [Delete]:Delete,[Start]:Enable}`, `(0,u.x)(assistTaskInfo.id, e[optType])`, module 203714 @6040 `rcU({objects:[{objectID:e,type:1}],optType:t})`; `rcU` is the plan table's batch_update_operation
//    wrapper, module 952289). The task id is `assistTaskInfoMap[1].id` of the plan (a task is operated as an ad). Answer: plan-common.mjs parseOperationAnswer (data.results[{ flag, object: { objectId },
//    error: { errorMessage } }]), the page's own reading.
// 3. STATE — and where the page sees a task (the source of the task's id is an INFERENCE here; see WHAT IS NOT KNOWN). The page's own cell reads the task from the plan-table ROW, not from the plan
//    detail: the cell (index~30.997c778d.js @62384-63769, its twin index~35.c8ea0f5e.js @42393) takes `assistTaskInfoMap.${scene}` of the ROW (`_.value`) for its operations
//    `{statistics,start,pause,finish,create}`, its `showStatus` and — handed to the 结束调控 dialog as `assistTaskInfo` (`R`, @63769) — the task's `id`, `name`, `budget`, `startTime`, `endTime`
//    (index~157 @6000-7200: budget in 1/100000 yuan, startTime / endTime in Unix seconds — the finish dialog formats them with `dayjs.unix`); the row's `primaryAdInfo` of origin adList carries
//    `assistTaskInfoMap` (index~161.faf99eb4.js @72365), the `primaryAdInfo` of origin adDetail (same file, @72300 on) carries none. The plan DETAIL's `adDetailInfo.assistTaskInfoMap[ROI2Raise]`
//    is read by the page for TRUTHINESS only — 「本计划投放中的一键起量计划将手动关停」 (index~153.b3221610.js @28376; uni-creation index~101 @69036) — so that the detail lists the task's id, times and
//    operations the way the row does is an inference. This code reads the DETAIL (`qianchuan campaign-detail`'s request, the one per-plan read a capture shows the shape of) and takes an entry of it
//    as a TASK only when it carries an `id`; an entry without one is the tool's state. No captured detail carries the key and the captured rows (list-required, list-optional) carry
//    `assistTaskAggInfo`, not `assistTaskInfoMap` (no plan ever had a task). A second read, the page's own 起量任务 list: POST /ad/api/data/agw/uni/prom/get-ad-lab-interfere-list { AdID,
//    InterfereType: 1, OrderBy: { Field: "start_time", Type: 2 }, PageParams: { Page, PageSize }, StartTimeRange?: { StartTime, EndTime } } → data.InterfereInfos[{ StartTime, EndTime, Budget
//    (1/100000 yuan), RaiseTarget }] and data.Pagination.TotalPage (index~30 @69519 and index~31 @10520; without the range and with PageSize 1 it asks for the latest task only). The page itself
//    decides "running now" from that list with `dayjs(StartTime).isBefore(now) && now.isBefore(dayjs(EndTime))` (index~30 @69216, the panel's `el`).
//
// UNITS: budget yuan × 100000 (an exact integer: parseYuan), duration hours × 3600 (exact: halves of an hour).
// WHAT IS NOT KNOWN: every answer above (none was seen), whether the platform answers the create with the task's id, what the detail shows after a task finished (an entry that stays or one that goes),
// the format of StartTime / EndTime of the 起量任务 list (text; only the plain "YYYY-MM-DD HH:mm:ss" — with a `T` for the space or a fraction of a second — is compared, see parseListTime: any other form
// is "cannot be compared", never "not running" and never "a duration"), what the list row's `assistTaskAggInfo` means beyond its `create` flags, and WHERE THE TASK'S ID AND OPERATIONS ARE SEEN: the
// page reads them from the plan-table row (point 3), this code from the plan detail (the inference above). If the platform lists a task only on the row, the detail never shows one: `boost-stop` then
// finds no task to end and SENDS NOTHING (a task running now is caught through the 起量任务 list and BLOCKS the plan — it is never called finished; end it in the page), and `boost-start` confirms
// only by the 起量任务 list. Reading the row's own `assistTaskInfoMap` as a second source (and blocking on a disagreement of row and detail) is not done.
//
// 4. THE 推直播间 CASE — 「一键调速」 in its RAISE mode (一键起量) only. Read 2026-11-25 in uni-pmc AS SERVED 2026-11-25 (that day's bundle store; the citations of this point are `<file> @<offset>`
//    of THAT build — chunk names differ from the 2026-09-30 build cited above — and the offset is a JS string index). Evidence grade B as above: no request seen on the wire, no answer captured, no
//    account of the operator ever had a live plan with a task. In that build the 推商品 body above is built the same way (the visibility tests below hide InterfereType / ExternalAction for marGoal 1).
//    WHICH CODE. The 调控工具 container (index~31.e7b95d8e.js module 838100 @26644) shows, for a 推直播间 row (marGoal 2), the assist-task cell of scene ROI2Raise, named 「一键调速」
//    (index~30.ab181971.js @39358), UNLESS the row's `interfereToolInfo.interfereToolStatusForShow` reads Raising 3 / Slowing 9 (@27343): then an older 一键调速 panel (module 918053) is shown instead,
//    whose only actions are 查看数据 and 停止 (another request: boost-stop's header). 「创建」 opens the same assist-task modal as for 推商品 (logic hook 572330, index~160.c061ef5c.js @11865;
//    content 368145, index~28.12f9e809.js @67656, which mounts every field component for ROI2Raise — ExternalAction at the second place).
//    THE TWO FIELDS A LIVE PLAN ADDS. 调控方式 `interfereType` (module 297337, index~28 @6971): visible for marGoal 2 and scene ROI2Raise (@7988); 一键起量 Raise 1 / 一键控量 Slow 2 (@7815); default
//    Raise (index~160 `T` @13670). 起量探索目标 `externalAction` (module 554850, index~28 @3503): visible for live && ROI2Raise && Raise (`_` @4524) — and for live material heat, not used here; the
//    options 直播间购买 LiveSuccessPayAction 169 and 直播间人气 BrandLiveBoost 492 (@5623; values index~145.945322cf.js @23746, @24383); default 169 (index~160 `_` @12779, its last return @13635).
//    Every other field keeps the visibility it has for 推商品: Scene (always), Budget (always), Duration (live: scene ROI2Raise, index~27.9718cc4a.js @51507), Name (hidden only for live ROI2Raise
//    SLOW, index~28 @30989) are sent; SmartBidType (live material heat), MaterialState, SafMaterialState, EcpRoi2Goal (the modal's smartBidType STATE is NO_BID for ROI2Raise, index~160 `P`
//    @14275), Bid (live material heat CUSTOM) are not, and Audience formats to {} for ROI2Raise (index~160 @25890).
//    THE BODY. The submit `eX` (index~160 @23658) keeps the keys of the form object `eV` (@21612: AssistTaskScene, SmartBidType, MaterialState, SafMaterialState, InterfereType, ExternalAction,
//    EcpRoi2Goal, Budget, Bid, Duration, Name, Audience — in that order) whose mounted field does not answer visible() false, starts from `{ MarGoal, PrimaryAID }` (@26405) and merges each
//    format in that order; ExternalAction's format (@24766) is `{ ExternalAction, DeepExternalAction: 0 }` for live && ROI2Raise && Raise. So, through the same wrapper (index~144.002a806f.js `y`
//    @58487, POST create-uni-prom-assist-task, account in the query only):
//      { MarGoal: 2, PrimaryAID: "<plan id>", Scene: 1, InterfereType: 1, ExternalAction: 169 | 492, DeepExternalAction: 0, Budget: <units>, Duration: <seconds>, Name: "<text>" }.
//    The type of PrimaryAID is the row's id as the row holds it (the code passes it untouched; no live row was captured, the captured 推商品 rows carry it as text): sent as text, as for 推商品.
//    The SLOW mode (一键控量) is NOT built: the same submit reroutes it (@26626) to POST /ad/ecom/marketing/api/v1/uni/prom/set_roi2_budget_slow with lower-case copies of the keys
//    (`adId`, `interfereOptType` 1, `budget`, `duration`), no Name, the duration forced to 0.5 h — and its budget is a CAP on the main plan's spend, not extra money.
//    THE VALIDATORS for the live raise form (module 572330) are the 推商品 ones: budget `G` (@17089) = `V` (@16009: 「请正确填写预算」 and two decimals), `z` (@16114: 「预算需大于100元」, 100 itself
//    passes), and for a live plan that is not material heat CUSTOM `B` (@16776: 「不得超出全域投放预算」 against primaryAdInfo.budget — the same check 推商品 gets); duration `j` (@17422: 0.5-24 h in
//    steps of 0.5); name `U` (@19437) = Z (@18821: trimmed, not empty, weight ≤ 50 in the page's halves), H (emoji), $ (check-text), W (isOrderNameExist) — all the same. Where the live form DIFFERS is
//    only in words: the budget's label is 「调控总预算」 (index~27 @48085), the page's default name is `YYYYMMDD_一键起量_直播间购买_HH:mm:ss` (直播间人气 for 492; index~160 module 264963 @29150) and the
//    cell's disabled text is 「仅在投放中状态下支持开启一键调速」 (index~30 @39273). The page's budget limit is the ROW's budget (index~165.2d07fdb8.js @24252); this tool reads the plan's detail, as for
//    推商品 (the modal opened from the plan's detail page takes the detail's budget, @24844).
//    THE READ-BACK is point 3's, with the same inference about the detail; what a live task carries beyond it, compared when present: the modal's edit mode reads the task's `externalAction`
//    (index~160 @13603), and the live 一键调速 data view reads `RaiseTarget` and `ChildAdID` of the 起量任务 list (index~31 @20191; its request @19424 is the one above) and filters external_action 492
//    for RaiseTarget LiveRoomHeat 2 (index~161.6390d57d.js @24426) — so 2 ↔ 492 is code, 1 ↔ 169 the other choice (an inference). NOT KNOWN (the notes of 2026-11-25, unknown 1): after a create,
//    whether the platform fills the row's `assistTaskInfoMap["1"]` (the cell; finished by batch_update_operation) or flags the row Raising (the older panel; stopped by set-roi2-raise) — the page's
//    code supports both, no capture decides it, and this tool reads neither row field of a live plan. Not covered either: a live plan of the 乘方 scene (adlabScene 1) — the Vue 乘方 table's
//    column builder has a 调控工具 column and a live variant (index~161 module 987951 @11972, the column @13021, dropped for 全店托管 @14669; its cell was not traced to the container in this build),
//    and the React 乘方 table's create was never read: boost-start blocks such a plan.

import { usageError } from '../../errors.mjs';
import { reportedTotal } from '../../paging.mjs';
import { beijingDate, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, accountQuery, mismatch, planPage } from './common.mjs';
import { assistInfo } from './boost-plans.mjs';
import { OBJECT_TYPE_AD, OPERATION_PATH } from './plan-common.mjs';
import { parseYuan } from './plan-budget.mjs';
import { nameWeight } from './plan-rename.mjs';
import { MAR_GOAL_LIVE, MAR_GOAL_PRODUCT, PLAN_DETAIL_PATH, planStateFrom } from './plan-state.mjs';
import { BIDS, VIEWS, uniBody } from './uni-campaigns.mjs';

export const PATHS = Object.freeze({
    create: '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task',
    operation: OPERATION_PATH,
    updateBudget: '/ad/api/pmc/v1/batch_update_budget',
    updateSchedule: '/ad/api/pmc/v1/batch_update_schedule_type',
    nameExists: '/ad/api/creation/v1/ad/isOrderNameExist',
    checkText: '/ad/api/creation/v1/material/check-text',
    interfereList: '/ad/api/data/agw/uni/prom/get-ad-lab-interfere-list',
    listRequired: '/ad/api/pmc/v1/uni-promotion/ad/list-required',
});

/** The page's AssistTaskScene: the tool cards of the 调控工具 column. Only ROI2Raise (「一键起量」) is offered here. */
export const ASSIST_SCENES = Object.freeze({ ROI2Raise: 1, MaterialHeat: 2, GrabFirstScreen: 3, SearchAfterFeed: 6 });
export const SCENE_RAISE = ASSIST_SCENES.ROI2Raise;
/** The page's OperationType.Frozen: what 「结束调控」 sends as optType. */
export const OPT_FINISH = 6;
export const UNITS_PER_YUAN = 100000;
export const BUDGET_MIN_UNITS = 100 * UNITS_PER_YUAN;
/** The page's weighted name limit (`E_3(name.trim()) > 50`, i.e. a weight above 100). */
export const NAME_MAX_WEIGHT = 100;
export const DURATION_MIN_HALF_HOURS = 1;
export const DURATION_MAX_HALF_HOURS = 48;
/** The modal's 调控方式 of a 推直播间 plan (`dZ`, uni-pmc as served 2026-11-25 index~160 @30618): only Raise (一键起量) is built; Slow (一键控量) is another request (header, point 4). */
export const INTERFERE_TYPES = Object.freeze({ Raise: 1, Slow: 2 });
/**
 * The 起量探索目标 of a 推直播间 plan's 一键起量, by this tool's word for it (--target): the ExternalAction the modal sends (index~28 @5623), the RaiseTarget code the 起量任务 list shows for it
 * (2 ↔ 492 is the live data view's own filter, index~161 @24426; 1 ↔ 169 is the other choice, an inference) and the page's label. `buy` is the page's default.
 */
export const LIVE_TARGETS = Object.freeze({
    buy: Object.freeze({ externalAction: 169, raiseTarget: 1, label: '直播间购买' }),
    popularity: Object.freeze({ externalAction: 492, raiseTarget: 2, label: '直播间人气' }),
});
export const DEFAULT_LIVE_TARGET = 'buy';
/**
 * The row's `interfereToolInfo.interfereToolStatusForShow` values for which the 调控工具 container of a 推直播间 row shows the OLDER 一键调速 panel instead of the assist-task cell — and so no
 * 「创建」 (`D1` Raising 3 / Slowing 9: uni-pmc as served 2026-11-25 index~162.9832bfc9.js @55407; the container index~36.24862dc9.js @27355, its twin index~31 @27343).
 */
export const INTERFERE_SHOW = Object.freeze({ Raising: 3, Slowing: 9 });
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------------------------------------------------------------------------
// What the operator gives

/** --budget in yuan: plain digits with at most two decimals (the page's `ifP(e, 2)`), at least 100 (`O`) and at most the page's absolute maximum; exact units. */
export function parseBoostBudget(value, label = '--budget') {
    if (value === undefined || value === '') throw usageError(`${label} is required: the 调控预算 in yuan (an extra budget; at least 100)`);
    const b = parseYuan(value, { label, maxDecimals: 2 });
    if (b.units < BUDGET_MIN_UNITS) throw usageError(`${label} is below 100 yuan: the page refuses a 调控预算 under 100 ("预算需大于100元")`);
    return b;
}

/** --duration in hours: 0.5 to 24 in steps of 0.5 (the page's `$`); returns { halfHours, seconds, text } with the canonical text. */
export function parseBoostDuration(value, label = '--duration') {
    if (value === undefined || value === '') throw usageError(`${label} is required: the 调控时长 in hours (0.5 to 24, in steps of 0.5)`);
    if (typeof value !== 'string' && typeof value !== 'number') throw usageError(`${label} must be hours as a number`);
    const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : 'not a finite number') : value;
    const m = /^(0|[1-9]\d?)(?:\.(0|5))?$/.exec(raw);
    if (m === null) throw usageError(`${label} must be whole or half hours as plain digits: 0.5, 1, 1.5 … 24 (got ${JSON.stringify(raw.length > 20 ? `${raw.slice(0, 20)}…` : raw)})`,
        'The page: "调控时长范围0.5-24小时" and "调控时长需为0.5的整数倍".');
    const halfHours = Number(m[1]) * 2 + (m[2] === '5' ? 1 : 0);
    if (halfHours < DURATION_MIN_HALF_HOURS || halfHours > DURATION_MAX_HALF_HOURS) throw usageError(`${label} must be between 0.5 and 24 hours (the page: "调控时长范围0.5-24小时，请正确填写")`);
    return { halfHours, seconds: halfHours * 1800, text: halfHours % 2 === 0 ? String(halfHours / 2) : `${Math.floor(halfHours / 2)}.5` };
}

/** --name: the task's name as the page's `U` judges it, without the two server-side checks (those are reads, made later): not empty, trimmed, no control character, weight at most 100, no emoji. */
export function checkTaskName(value, label = '--name') {
    if (value === undefined) throw usageError(`${label} is required: the task's name (the page pre-fills 「<date>_一键起量_<time>」; this tool wants it given)`);
    if (typeof value !== 'string') throw usageError(`${label} must be text`);
    if (value.trim() === '') throw usageError(`${label} is empty (the page: "请输入任务名称")`);
    if (value !== value.trim()) throw usageError(`${label} has leading or trailing spaces: the page judges the trimmed name, so this tool does not send a name as typed with them`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(value)) throw usageError(`${label} holds a control character (a line break, a tab …), which a name typed in the page cannot`);
    if (nameWeight(value) > NAME_MAX_WEIGHT) throw usageError(`${label} is too long: weighted length ${nameWeight(value)} > ${NAME_MAX_WEIGHT} (a Chinese character counts 2; the page: "任务名称不超过50个字")`);
    if (EMOJI.test(value)) throw usageError(`${label} holds an emoji: the page refuses it ("禁止输入emoji表情")`);
    return value;
}

/**
 * --target: the 起量探索目标 of a 推直播间 plan's 一键起量 — `buy` (直播间购买, ExternalAction 169, the page's default) or `popularity` (直播间人气, 492). Not given: null (the caller applies the default
 * to a live plan; whether the plan is live is known only once its detail is read, so a target given for a 推商品 plan is the caller's block, not a usage error).
 */
export function parseLiveTarget(value, label = '--target') {
    if (value === undefined) return null;
    if (typeof value !== 'string' || !Object.hasOwn(LIVE_TARGETS, value)) {
        const shown = typeof value === 'string' ? JSON.stringify(value.length > 20 ? `${value.slice(0, 20)}…` : value) : typeof value;
        throw usageError(`${label} must be buy (直播间购买, the page's default) or popularity (直播间人气) (got ${shown})`, 'The 起量探索目标 of a 推直播间 plan\'s 一键起量; a 推商品 plan has no such field.');
    }
    return value;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The requests

/**
 * The body of create-uni-prom-assist-task, scene ROI2Raise: the page's keys in the page's order (see the header). A 推商品 plan (marGoal 1): { MarGoal, PrimaryAID, Scene, Budget, Duration, Name }
 * (point 1). A 推直播间 plan (marGoal 2), raise mode (point 4): { MarGoal, PrimaryAID, Scene, InterfereType: 1, ExternalAction, DeepExternalAction: 0, Budget, Duration, Name } — `externalAction` is
 * then required (169 or 492) and it is refused for any other plan. Any other marGoal is refused: the page's form for it was not read.
 */
export function createBody({ planId, marGoal, budgetUnits, durationSeconds, name, externalAction = null }) {
    if (typeof planId !== 'string' || !/^[1-9]\d{0,31}$/.test(planId)) throw new TypeError('createBody: planId must be an id as text');
    if (!Number.isSafeInteger(marGoal) || !Number.isSafeInteger(budgetUnits) || budgetUnits <= 0 || !Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) {
        throw new TypeError('createBody: marGoal, budgetUnits and durationSeconds must be whole numbers (the last two above 0)');
    }
    if (typeof name !== 'string' || name === '') throw new TypeError('createBody: name must be text');
    if (marGoal === MAR_GOAL_LIVE) {
        if (!Object.values(LIVE_TARGETS).some((t) => t.externalAction === externalAction)) throw new TypeError('createBody: a 推直播间 plan needs externalAction 169 or 492 (its 起量探索目标)');
        return {
            MarGoal: marGoal, PrimaryAID: planId, Scene: SCENE_RAISE, InterfereType: INTERFERE_TYPES.Raise, ExternalAction: externalAction, DeepExternalAction: 0,
            Budget: budgetUnits, Duration: durationSeconds, Name: name,
        };
    }
    if (externalAction !== null) throw new TypeError('createBody: externalAction is the 起量探索目标 of a 推直播间 plan; a 推商品 plan\'s form has no such field');
    if (marGoal !== MAR_GOAL_PRODUCT) throw new TypeError(`createBody: marGoal ${marGoal} is neither 推商品 (1) nor 推直播间 (2): the page's form for it was not read`);
    return { MarGoal: marGoal, PrimaryAID: planId, Scene: SCENE_RAISE, Budget: budgetUnits, Duration: durationSeconds, Name: name };
}

/** The body of 「结束调控」: the task's id as an Ad object (the page's module 203714) and the OperationType Frozen. */
export function finishBody(taskId) {
    if (typeof taskId !== 'string' || !/^[1-9]\d{0,31}$/.test(taskId)) throw new TypeError('finishBody: taskId must be an id as text');
    return { objects: [{ objectID: taskId, type: OBJECT_TYPE_AD }], optType: OPT_FINISH };
}

/**
 * The inline budget edit body of the 调控 → 一键调速 tab (POST /ad/api/pmc/v1/batch_update_budget; captured 2026-12-03, 4 runs):
 * `{ ForceAsync: false, AdsData: [{ AdId, AdBudget }] }` with AdBudget = yuan × 100000.
 */
export function editBudgetBody(taskId, budgetUnits) {
    if (typeof taskId !== 'string' || !/^[1-9]\d{0,31}$/.test(taskId)) throw new TypeError('editBudgetBody: taskId must be an id as text');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('editBudgetBody: budgetUnits must be a whole number above 0');
    return { ForceAsync: false, AdsData: [{ AdId: taskId, AdBudget: budgetUnits }] };
}

/**
 * The inline duration edit body of the 调控 → 一键调速 tab (POST /ad/api/pmc/v1/batch_update_schedule_type; captured 2026-12-03, 3 runs):
 * `{ ForceAsync: false, AdsData: [{ AdId, Schedule: { ScheduleType: 2, EndTime } }] }` with EndTime = task startTime + new duration in Unix seconds.
 */
export function editScheduleBody(taskId, endTime) {
    if (typeof taskId !== 'string' || !/^[1-9]\d{0,31}$/.test(taskId)) throw new TypeError('editScheduleBody: taskId must be an id as text');
    if (!Number.isSafeInteger(endTime) || endTime <= 0) throw new TypeError('editScheduleBody: endTime must be Unix seconds (a whole number above 0)');
    return { ForceAsync: false, AdsData: [{ AdId: taskId, Schedule: { ScheduleType: 2, EndTime: endTime } }] };
}

/** A READ of the plan table's family: POST with the account in the query only (the page's request layer), no write headers. */
export function readPost(account, path, body) {
    return buildRequest({ site: SITES.qianchuan, method: 'POST', path, query: accountQuery(account), body });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The plan's state

const idText = (v) => (typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v) ? v : Number.isSafeInteger(v) && v > 0 ? String(v) : null);
const digitsText = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

/** One operation of a task entry ({ visible, editable, reason }): each flag true / false or absent (null), the reason text or absent. */
function operationOf(op, key, what) {
    if (op === undefined || op === null) return null;
    if (!isObject(op)) throw mismatch(what, `"operation.${key}" is not an object`);
    for (const f of ['visible', 'editable']) if (op[f] !== undefined && op[f] !== null && typeof op[f] !== 'boolean') throw mismatch(what, `"operation.${key}.${f}" is not true/false`);
    if (op.reason !== undefined && op.reason !== null && typeof op.reason !== 'string') throw mismatch(what, `"operation.${key}.reason" is not text`);
    return { visible: op.visible ?? null, editable: op.editable ?? null, reason: typeof op.reason === 'string' && op.reason !== '' ? op.reason : null };
}

/**
 * One scene's entry of `assistTaskInfoMap` as the page reads it. A TASK is an entry that carries an `id`; its other fields are checked only when present (none was ever seen): `name` text,
 * `budget` digits or a whole number (1/100000 yuan), `startTime` / `endTime` digits or a whole number (Unix seconds), `showStatus` a whole number, `operation` an object of the operations,
 * `externalAction` a whole number (the 起量探索目标 of a live task, read by the modal's edit mode: uni-pmc as served 2026-11-25 index~160 @13603) — the result has the key `externalAction` only
 * when the entry carries one (a 推商品 entry is not known to).
 * @returns {{ isTask: boolean, id: string|null, name: string|null, budgetUnits: string|null, startTime: string|null, endTime: string|null, showStatus: number|null, operation: object, externalAction?: number }}
 */
export function taskOf(entry, what) {
    if (!isObject(entry)) throw mismatch(what, '"assistTaskInfoMap" holds an entry that is not an object');
    let id = null;
    if (entry.id !== undefined && entry.id !== null && entry.id !== '') {
        id = idText(entry.id);
        if (id === null) throw mismatch(what, `the task's "id" is ${typeof entry.id === 'number' ? 'a number that is not a safe whole number' : typeof entry.id === 'string' ? 'text that is not an id' : `a ${typeof entry.id}`}`);
    }
    const numeric = (field) => {
        const v = entry[field];
        if (v === undefined || v === null || v === '') return null;
        const t = digitsText(v);
        if (t === null) throw mismatch(what, `the task's "${field}" is not digits or a whole number`);
        return t;
    };
    if (entry.name !== undefined && entry.name !== null && typeof entry.name !== 'string') throw mismatch(what, 'the task\'s "name" is not text');
    if (entry.showStatus !== undefined && entry.showStatus !== null && !Number.isSafeInteger(entry.showStatus)) throw mismatch(what, 'the task\'s "showStatus" is not a whole number');
    const hasAction = entry.externalAction !== undefined && entry.externalAction !== null;
    if (hasAction && !Number.isSafeInteger(entry.externalAction)) throw mismatch(what, 'the task\'s "externalAction" is not a whole number');
    const ops = entry.operation;
    if (ops !== undefined && ops !== null && !isObject(ops)) throw mismatch(what, 'the task\'s "operation" is not an object');
    const operation = {};
    for (const key of ['create', 'edit', 'start', 'pause', 'finish', 'delete', 'statistics']) {
        if (isObject(ops) && Object.hasOwn(ops, key)) operation[key] = operationOf(ops[key], key, what);
    }
    return {
        isTask: id !== null, id, name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : null, budgetUnits: numeric('budget'),
        startTime: numeric('startTime'), endTime: numeric('endTime'), showStatus: entry.showStatus ?? null, operation, ...(hasAction ? { externalAction: entry.externalAction } : {}),
    };
}

/**
 * What boost-start reads of a 推直播间 plan's ROW (the list-optional row heat-common.mjs readHeatRow returns, the row the page's cell is drawn from) beside its assistTaskInfoMap entry: the older
 * panel's state `interfereToolInfo.interfereToolStatusForShow` (a whole number, or null when the row does not carry it — the container then shows the cell, as the page's lodash get reads
 * undefined) and the row's `budget` (1/100000 yuan as digits; the page's 「不得超出全域投放预算」 compares with `Cn3(row.budget)`, index~165.2d07fdb8.js @24252), null when it is not digits.
 */
export function liveRowFacts(row, what) {
    const info = row?.interfereToolInfo;
    let statusForShow = null;
    if (info !== undefined && info !== null) {
        if (!isObject(info)) throw mismatch(what, '"interfereToolInfo" is not an object');
        const v = info.interfereToolStatusForShow;
        if (v !== undefined && v !== null) {
            if (!Number.isSafeInteger(v)) throw mismatch(what, '"interfereToolInfo.interfereToolStatusForShow" is not a whole number');
            statusForShow = v;
        }
    }
    return { statusForShow, budgetUnits: digitsText(row?.budget) };
}

/**
 * The 一键起量 of the plan detail (`adDetailInfo.assistTaskInfoMap`): absent / null is "no map" (raise null, `mapSeen` false); a map that is not an object is SCHEMA_MISMATCH; the entry of scene 1 is
 * read by taskOf, and `raise` is it only when it is a TASK (it carries an id) — an entry without one is the tool's state (`raiseState`). `scenes` lists the scene keys the map holds.
 */
export function assistOf(info, what) {
    const map = info?.assistTaskInfoMap;
    if (map === undefined || map === null) return { mapSeen: false, raise: null, raiseState: null, scenes: [] };
    if (!isObject(map)) throw mismatch(what, '"adDetailInfo.assistTaskInfoMap" is not an object');
    const scenes = Object.keys(map).filter((k) => /^\d{1,3}$/.test(k)).sort();
    const raiseEntry = Object.hasOwn(map, String(SCENE_RAISE)) ? taskOf(map[String(SCENE_RAISE)], what) : null;
    return { mapSeen: true, raise: raiseEntry !== null && raiseEntry.isTask ? raiseEntry : null, raiseState: raiseEntry !== null && !raiseEntry.isTask ? raiseEntry : null, scenes };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// A 推直播间 plan's 一键调速 task list — the plan detail's 「调控」 tab, sub-tab 一键调速. SEEN ON THE WIRE 2026-12-02 (docs/VALIDATION.md section 85) and 2026-12-07 (capture-boost-list),
// request and answer:
//   column config (seen 2026-12-07): POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId: "7493424502594420774" } → DataSetInfo.Identifier "live_roi2_onekeyspeed", SelectInfos = the 14 metrics below.
//   task list: POST list-required { _origin_ajax_: 1, UseNewChain: true, Params: { SophonxDataSetKey: "live_roi2_onekeyspeed", AdFilter: { MarGoal: 2, DataTimeRange: { StartTime, EndTime },
//              AssistTaskFilter: { PrimaryAID, AssistTaskScene: 1 } }, OrderBy: { Type: 2, Field: "create_time" }, PageParams: { Page, PageSize }, Metrics: [..14..], ListAdsModules: [10, 31] }, aavid }
// → data.adInfos[{ id, name, budget, startTime, endTime, createTime, modifyTime, dailyDeliverySeconds, adDeliveryType, adDeliveryName, adOptType, smartBidType, marGoal, externalAction,
//   externalActionName, operation: { editOperation, budgetEditOperation, … }, assistTaskInfoMap: { "1": { operation } }, … }],
//   data.adStatsMap[<taskId>].metrics.<camelCaseMetric> = { value, controlType, valueStr }, data.pagination = { page, pageSize, totalPage, totalNum }, data.moduleErrors.
// This is where a live plan's 一键起量 tasks are listed: the plan's DETAIL carries no assistTaskInfoMap while a task runs, and the legacy get-ad-lab-interfere-list endpoint lists no tasks for it.
// DataTimeRange sets the day for the per-task metrics in adStatsMap; adInfos itself returns all tasks of the plan ordered by create_time desc (verified 2026-12-07: tasks started days earlier appear
// on page 1 alongside today's task). A task ended via 结束调控 reads adDeliveryType 51 「已终止」 and its operation block offers statistics and delete only. What a RUNNING row reads was not captured
// (every captured list held ended tasks only), so a row is called ended by its code (51 / 12 / 56, the 素材追投 tab's ended codes; 4 is deleted) and running otherwise.
// A row whose code is 41 is FAILED, not running: the 素材追投 tab's status table (heat-tasks-common.mjs STATUS_TABLE, the table the ended codes were taken from) reads 41 as 调控失败 / 审核不通过
// (docs/VALIDATION.md: 41 OfflineAudit). 119 (已暂停, 全域主计划投放后自动开启) is NOT ended — such a task starts by itself — so it stays "running" here; a real 119 row carried no finish key
// (boost-stop blocks on that). 100 (Error) has no known meaning on a task row and is left as it was.
// boost-start reads page 1 (PageSize 10, newest first: its new task is the newest). boost-stop and boost-edit read the list through readAllLiveRaiseTasks (the captured PageSize 10, page by page, a
// few pages at most) and say when it was not read to its end: "no running task" is never claimed of a list read in part. boost-tasks pages through the list itself.

export const LIVE_RAISE_MODULE_ID = '7493424502594420774';
export const LIVE_RAISE_DATASET = 'live_roi2_onekeyspeed';
export const LIVE_RAISE_PAGE_SIZE = 10;
/** The 14 default metrics of live_roi2_onekeyspeed (ModuleId 7493424502594420774 SelectInfos, captured 2026-12-07), with their adStatsMap camelCase keys, Chinese labels and units. */
export const LIVE_RAISE_METRIC_META = Object.freeze([
    Object.freeze({ name: 'show_cnt_for_roi2_assist', key: 'showCntForRoi2Assist', label: '调控展示次数', unit: 'None', unitCode: 0 }),
    Object.freeze({ name: 'click_cnt_for_roi2_assist', key: 'clickCntForRoi2Assist', label: '调控点击次数', unit: 'None', unitCode: 0 }),
    Object.freeze({ name: 'ctr_for_roi2_assist', key: 'ctrForRoi2Assist', label: '调控点击率', unit: 'Percent', unitCode: 10 }),
    Object.freeze({ name: 'convert_rate_for_roi2_assist', key: 'convertRateForRoi2Assist', label: '调控转化率', unit: 'Percent', unitCode: 10 }),
    Object.freeze({ name: 'stat_cost_for_roi2_assist', key: 'statCostForRoi2Assist', label: '调控消耗', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_pay_order_count_for_roi2_assist', key: 'totalPayOrderCountForRoi2Assist', label: '调控成交订单数', unit: 'None', unitCode: 0 }),
    Object.freeze({ name: 'total_pay_order_gmv_include_coupon_for_roi2_assist', key: 'totalPayOrderGmvIncludeCouponForRoi2Assist', label: '调控成交金额', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_prepay_and_pay_order_roi2_assist', key: 'totalPrepayAndPayOrderRoi2Assist', label: '调控支付ROI', unit: 'None', unitCode: 0 }),
    Object.freeze({ name: 'total_cost_per_pay_order_for_roi2_assist', key: 'totalCostPerPayOrderForRoi2Assist', label: '调控成交订单成本', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_pay_order_gmv_for_roi2_assist', key: 'totalPayOrderGmvForRoi2Assist', label: '调控用户实际支付金额', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_pay_order_coupon_amount_for_roi2_assist', key: 'totalPayOrderCouponAmountForRoi2Assist', label: '调控成交智能优惠券金额', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_order_settle_amount_for_roi2_1h_assist', key: 'totalOrderSettleAmountForRoi21HAssist', label: '调控净成交金额', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_prepay_and_pay_settle_roi2_1h_assist', key: 'totalPrepayAndPaySettleRoi21HAssist', label: '调控净成交ROI', unit: 'None', unitCode: 0 }),
    Object.freeze({ name: 'total_refund_order_gmv_for_roi2_1h_rate_assist', key: 'totalRefundOrderGmvForRoi21HRateAssist', label: '调控1小时内退款率', unit: 'Percent', unitCode: 10 }),
]);
export const LIVE_RAISE_METRICS = Object.freeze(LIVE_RAISE_METRIC_META.map((m) => m.name));

// 乘方推直播间计划（adlabScene 1）的一键调速：2026-12-15 在 React 乘方详情页 /overall-prom/detail（调控 → 一键调速）实抓请求与应答
// （证据 ~/.douyin-engineering/evidence-2026-12-15/tabrec-1.json）。列配置 getUserConfAndDataSet { ModuleId: "7664692111421243402", FilterParams } → 数据集 overall_live_roi2_onekeyspeed；
// 列表请求与全域逐键同构：{ UseNewChain: true, Params: { SophonxDataSetKey: "overall_live_roi2_onekeyspeed", AdFilter: { MarGoal: 2, DataTimeRange, AssistTaskFilter: { PrimaryAID, AssistTaskScene: 1 } },
// OrderBy, PageParams(10), Metrics[17], ListAdsModules: [10, 31] } }（不带 _origin_ajax_ 与 body 内 aavid）。Metrics 是页面选中的 17 列：全域 14 个 + 3 个综合营销指标，顺序照抓包。
// 应答与全域同形（pagination.totalNum / totalPage，任务行 assistTaskInfoMap["1"].operation，任务本身 adlabScene 0），同一解析器读。
export const OVERALL_LIVE_RAISE_MODULE_ID = '7664692111421243402';
/**
 * 乘方推直播间计划上的一键调速写操作（新建 / 结束 / 改预算 / 改时长）未实抓：2026-12-15 平台只在计划投放中时开放新建，且当晚没有进行中的任务。依据：乘方列表「调控工具」的新建弹窗对场景 1/2/3
 * 渲染的是全域同一个 Vue 组件 UniAssistTask（qc-pmc async-main chunk：uY → loadRemote("UniAssistTask")，inVueVmok: true），同一组件的素材追投新建（3 种组合）、追投开关 / 编辑 / 改出价、
 * 搜索抢首屏开关 / 改 ROI 在乘方计划上实抓的请求体都与全域构造逐字一致，因此按全域请求体推断。开播后用拦截抓一次核对。
 */
export const OVERALL_LIVE_INFERRED = 'INFERRED for a 乘方推直播间 plan: this 一键调速 write was not captured on a 乘方 plan (2026-12-15: the platform offers the create only while the plan delivers, and no task was running); the body is the 全域 one, inferred from the same Vue component UniAssistTask whose other writes on this plan were captured identical to the 全域 ones — capture it once before relying on it';
export const OVERALL_LIVE_RAISE_DATASET = 'overall_live_roi2_onekeyspeed';
const OVERALL_RAISE_EXTRA_META = Object.freeze([
    Object.freeze({ name: 'stat_cost_for_overall_roi2_assist', key: 'statCostForOverallRoi2Assist', label: '调控综合成本', unit: 'Yuan', unitCode: 3 }),
    Object.freeze({ name: 'total_prepay_and_pay_settle_overall_roi2_1h_assist', key: 'totalPrepayAndPaySettleOverallRoi21HAssist', label: '调控综合营销ROI', unit: 'None', unitCode: 0 }),
    Object.freeze({ name: 'total_cost_per_pay_order_settle_for_overall_roi2_1h_assist', key: 'totalCostPerPayOrderSettleForOverallRoi21HAssist', label: '调控综合订单成本', unit: 'Yuan', unitCode: 3 }),
]);
/** 乘方一键调速页面实发的 17 个 Metrics（顺序照抓包）。 */
export const OVERALL_LIVE_RAISE_METRICS = Object.freeze([
    'show_cnt_for_roi2_assist', 'click_cnt_for_roi2_assist', 'ctr_for_roi2_assist', 'convert_rate_for_roi2_assist', 'stat_cost_for_roi2_assist', 'total_pay_order_count_for_roi2_assist',
    'total_pay_order_gmv_include_coupon_for_roi2_assist', 'total_prepay_and_pay_order_roi2_assist', 'total_cost_per_pay_order_for_roi2_assist', 'total_pay_order_gmv_for_roi2_assist',
    'total_pay_order_coupon_amount_for_roi2_assist', 'stat_cost_for_overall_roi2_assist', 'total_prepay_and_pay_settle_overall_roi2_1h_assist',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h_assist', 'total_order_settle_amount_for_roi2_1h_assist', 'total_prepay_and_pay_settle_roi2_1h_assist',
    'total_refund_order_gmv_for_roi2_1h_rate_assist',
]);
const metaByName = new Map([...LIVE_RAISE_METRIC_META, ...OVERALL_RAISE_EXTRA_META].map((m) => [m.name, m]));
/** 乘方一键调速每列的元数据（按页面顺序）。 */
export const OVERALL_LIVE_RAISE_METRIC_META = Object.freeze(OVERALL_LIVE_RAISE_METRICS.map((n) => metaByName.get(n)));
export const LIVE_RAISE_ENDED = Object.freeze([51, 12, 56]);
export const LIVE_RAISE_DELETED = 4;
/** 调控失败 / 审核不通过 in the 素材追投 tab's status table (heat-tasks-common.mjs STATUS_TABLE): a task that failed is not running. */
export const LIVE_RAISE_FAILED = 41;
/** How many pages (of LIVE_RAISE_PAGE_SIZE) readAllLiveRaiseTasks reads at most. */
export const LIVE_RAISE_MAX_PAGES = 5;

/** The captured list body, keys in the captured order. Defaults to page 1, pageSize 10 (as captured on the page). */
export function liveRaiseListBody({ aavid, planId, day, page = 1, pageSize = LIVE_RAISE_PAGE_SIZE, overall = false }) {
    if (typeof planId !== 'string' || !/^[1-9]\d{0,31}$/.test(planId)) throw new TypeError('liveRaiseListBody: planId must be a plan id as text');
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new TypeError('liveRaiseListBody: day must be YYYY-MM-DD');
    if (!Number.isSafeInteger(page) || page < 1) throw new TypeError('liveRaiseListBody: page must be a whole number of 1 or more');
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new TypeError('liveRaiseListBody: pageSize must be a whole number from 1 to 100');
    const params = {
        SophonxDataSetKey: overall ? OVERALL_LIVE_RAISE_DATASET : LIVE_RAISE_DATASET,
        AdFilter: { MarGoal: MAR_GOAL_LIVE, DataTimeRange: { StartTime: `${day} 00:00:00`, EndTime: `${day} 23:59:59` }, AssistTaskFilter: { PrimaryAID: planId, AssistTaskScene: SCENE_RAISE } },
        OrderBy: { Type: 2, Field: 'create_time' }, PageParams: { Page: page, PageSize: pageSize }, Metrics: [...(overall ? OVERALL_LIVE_RAISE_METRICS : LIVE_RAISE_METRICS)], ListAdsModules: [10, 31],
    };
    // 乘方详情页（React）实抓形态：不带 _origin_ajax_ 与 body 内 aavid
    return overall ? { UseNewChain: true, Params: params } : { _origin_ajax_: 1, UseNewChain: true, Params: params, aavid };
}

/** One editable flag of a row's `operation` block (`editOperation` / `budgetEditOperation`): { editable, msg } or null when absent. */
function rowEditFlag(op, key, at, what) {
    if (!isObject(op) || !Object.hasOwn(op, key) || op[key] === undefined || op[key] === null) return null;
    const entry = op[key];
    if (!isObject(entry)) throw mismatch(what, `${at}: "operation.${key}" is not an object`);
    if (entry.editable !== undefined && entry.editable !== null && typeof entry.editable !== 'boolean') throw mismatch(what, `${at}: "operation.${key}.editable" is not true/false`);
    if (entry.msg !== undefined && entry.msg !== null && typeof entry.msg !== 'string') throw mismatch(what, `${at}: "operation.${key}.msg" is not text`);
    return { editable: entry.editable ?? null, msg: typeof entry.msg === 'string' && entry.msg !== '' ? entry.msg : null };
}

function optionalDigits(row, field, at, what) {
    const v = row[field];
    if (v === undefined || v === null || v === '') return null;
    const t = digitsText(v);
    if (t === null) throw mismatch(what, `${at}: "${field}" is not digits or a whole number`);
    return t;
}

function optionalInt(row, field, at, what) {
    const v = row[field];
    if (v === undefined || v === null) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(what, `${at}: "${field}" is not a whole number`);
    return v;
}

function liveRaiseStatsOf(stats, at, what, { strict = false, meta = LIVE_RAISE_METRIC_META } = {}) {
    const sent = stats !== undefined && stats !== null;
    if (sent && !isObject(stats)) throw mismatch(what, `${at}: its adStatsMap entry is not an object`);
    const bag = sent ? stats.metrics : undefined;
    if (bag !== undefined && bag !== null && !isObject(bag)) throw mismatch(what, `${at}: its adStatsMap entry's "metrics" is not an object`);
    const metrics = {};
    const used = new Set();
    const missing = [];
    for (const m of meta) {
        const has = bag !== undefined && bag !== null && Object.hasOwn(bag, m.key) && bag[m.key] !== undefined && bag[m.key] !== null;
        let cell = null;
        if (has) {
            cell = bag[m.key];
            if (!isObject(cell)) throw mismatch(what, `${at}: metrics.${m.key} is not a cell { value, valueStr }`);
            if (cell.valueStr !== undefined && cell.valueStr !== null && typeof cell.valueStr !== 'string') throw mismatch(what, `${at}: metrics.${m.key}.valueStr is not text`);
            if (cell.value !== undefined && cell.value !== null && typeof cell.value !== 'number' && typeof cell.value !== 'string') {
                throw mismatch(what, `${at}: metrics.${m.key}.value is not a number or text`);
            }
            if (cell.controlType !== undefined && cell.controlType !== null && !Number.isSafeInteger(cell.controlType)) {
                throw mismatch(what, `${at}: metrics.${m.key}.controlType is not a whole number`);
            }
            used.add(m.key);
        } else {
            missing.push(m.name);
        }
        metrics[m.name] = {
            valueStr: cell === null ? null : (cell.valueStr ?? null),
            value: cell === null ? null : (cell.value ?? null),
            controlType: cell === null ? null : (cell.controlType ?? null),
            label: m.label,
            unit: m.unit,
            known: has,
        };
    }
    const unmatchedKeys = bag !== undefined && bag !== null ? Object.keys(bag).filter((k) => !used.has(k)) : [];
    if (strict && sent && missing.length > 0 && unmatchedKeys.length > 0) {
        throw mismatch(what, `${at}: its metrics carry no cell under the expected key for ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}, `
            + `but cells under other keys (${unmatchedKeys.slice(0, 3).join(', ')}${unmatchedKeys.length > 3 ? ' …' : ''}): no number is read as zero`);
    }
    return { metrics, unmatchedKeys, statsSent: sent, missing };
}

/**
 * Parse one page of a live plan's 一键调速 list (`POST list-required`, dataset `live_roi2_onekeyspeed`).
 * Checks `data`, `adInfos` (must be a list), `pagination` (optional; `totalNum` / `totalPage` checked when present), `adStatsMap` (optional; checked when present), and every row.
 * A row whose id equals `planId` is SCHEMA_MISMATCH (the platform did not apply AssistTaskFilter).
 */
export function liveRaisePage(json, planId, what, { strictStats = false, overall = false } = {}) {
    if (!isObject(json?.data)) throw mismatch(what, '"data" is missing or not an object');
    const { data } = json;
    if (!Array.isArray(data.adInfos)) throw mismatch(what, '"data.adInfos" is missing or not a list');
    if (data.pagination !== undefined && data.pagination !== null && !isObject(data.pagination)) throw mismatch(what, '"data.pagination" is not an object');
    let total = null;
    let totalPage = null;
    if (isObject(data.pagination)) {
        if (data.pagination.totalNum !== undefined && data.pagination.totalNum !== null) {
            total = reportedTotal(data.pagination.totalNum);
            if (total === null) throw mismatch(what, '"data.pagination.totalNum" is not a row count');
        }
        if (data.pagination.totalPage !== undefined && data.pagination.totalPage !== null) {
            if (!Number.isSafeInteger(data.pagination.totalPage) || data.pagination.totalPage < 0) throw mismatch(what, '"data.pagination.totalPage" is not a whole number');
            totalPage = data.pagination.totalPage;
        }
    }
    if (data.adStatsMap !== undefined && data.adStatsMap !== null && !isObject(data.adStatsMap)) throw mismatch(what, '"data.adStatsMap" is not an object');
    if (data.adDimensionsMap !== undefined && data.adDimensionsMap !== null && !isObject(data.adDimensionsMap)) throw mismatch(what, '"data.adDimensionsMap" is not an object');
    const statsMap = isObject(data.adStatsMap) ? data.adStatsMap : null;
    const dimsMap = isObject(data.adDimensionsMap) ? data.adDimensionsMap : null;
    const moduleErrors = isObject(data.moduleErrors) && Object.keys(data.moduleErrors).length > 0 ? data.moduleErrors : null;
    const rawRows = [];
    const tasks = data.adInfos.map((ad, i) => {
        if (!isObject(ad)) throw mismatch(what, `row ${i} is not an object`);
        const at = `row ${i}`;
        if (ad.assistTaskInfoMap !== undefined && ad.assistTaskInfoMap !== null && !isObject(ad.assistTaskInfoMap)) throw mismatch(what, `${at}: "assistTaskInfoMap" is not an object`);
        const entry = isObject(ad.assistTaskInfoMap) && Object.hasOwn(ad.assistTaskInfoMap, String(SCENE_RAISE)) ? ad.assistTaskInfoMap[String(SCENE_RAISE)] : undefined;
        if (entry !== undefined && entry !== null && !isObject(entry)) throw mismatch(what, `${at}: "assistTaskInfoMap.1" is not an object`);
        const task = taskOf({
            ...(isObject(entry) ? entry : {}), id: ad.id, name: ad.name, budget: ad.budget, startTime: ad.startTime, endTime: ad.endTime,
            ...(ad.externalAction === undefined || ad.externalAction === null ? {} : { externalAction: ad.externalAction }),
        }, what);
        if (!task.isTask) throw mismatch(what, `${at} carries no id`);
        if (task.id === planId) throw mismatch(what, 'the answer lists the plan itself among its 一键调速 tasks: the platform did not apply AssistTaskFilter');
        const code = optionalInt(ad, 'adDeliveryType', at, what);
        const adOptType = optionalInt(ad, 'adOptType', at, what);
        const smartBidType = optionalInt(ad, 'smartBidType', at, what);
        const marGoal = optionalInt(ad, 'marGoal', at, what);
        const createTime = optionalDigits(ad, 'createTime', at, what);
        const modifyTime = optionalDigits(ad, 'modifyTime', at, what);
        const dailyDeliverySeconds = optionalDigits(ad, 'dailyDeliverySeconds', at, what);
        if (ad.externalActionName !== undefined && ad.externalActionName !== null && typeof ad.externalActionName !== 'string') throw mismatch(what, `${at}: "externalActionName" is not text`);
        if (ad.adDeliveryName !== undefined && ad.adDeliveryName !== null && typeof ad.adDeliveryName !== 'string') throw mismatch(what, `${at}: "adDeliveryName" is not text`);
        if (ad.operation !== undefined && ad.operation !== null && !isObject(ad.operation)) throw mismatch(what, `${at}: "operation" is not an object`);
        const editOperation = rowEditFlag(ad.operation, 'editOperation', at, what);
        const budgetEditOperation = rowEditFlag(ad.operation, 'budgetEditOperation', at, what);
        const ended = code !== null && LIVE_RAISE_ENDED.includes(code);
        const deleted = code === LIVE_RAISE_DELETED;
        const failed = code === LIVE_RAISE_FAILED;
        const rawStats = statsMap !== null && Object.hasOwn(statsMap, task.id) ? statsMap[task.id] : undefined;
        const stats = liveRaiseStatsOf(rawStats, `${at} (task ${task.id})`, what, { strict: strictStats, meta: overall ? OVERALL_LIVE_RAISE_METRIC_META : LIVE_RAISE_METRIC_META });
        const rawDims = dimsMap !== null && Object.hasOwn(dimsMap, task.id) ? dimsMap[task.id] : undefined;
        rawRows.push({ ad, stats: rawStats ?? null, ...(rawDims === undefined ? {} : { dimensions: rawDims }) });
        return {
            ...task, createTime, modifyTime, dailyDeliverySeconds, adOptType, smartBidType, marGoal,
            externalActionName: typeof ad.externalActionName === 'string' && ad.externalActionName !== '' ? ad.externalActionName : null,
            editOperation, budgetEditOperation, deliveryType: code, deliveryName: typeof ad.adDeliveryName === 'string' ? ad.adDeliveryName : null,
            // operationSeen: the row carried the operations of its task (assistTaskInfoMap["1"].operation) — only then does a missing `finish` key say the page offers no 结束调控
            operationSeen: isObject(entry) && isObject(entry.operation),
            ended, deleted, failed, running: code !== null && !ended && !deleted && !failed, stats,
        };
    });
    return { tasks, rawRows, total, totalPage, moduleErrors };
}

/**
 * One page of a live plan's 一键调速 list (newest first). Defaults to page 1, pageSize 10 (as captured on the page and expected by boost-start / boost-stop / boost-edit).
 */
export async function readLiveRaiseTasks(t, account, planId, day = beijingDate(0), { page = 1, pageSize = LIVE_RAISE_PAGE_SIZE, strictStats = false, overall = false } = {}) {
    const site = SITES.qianchuan;
    const what = `计划 ${planId} 的${overall ? '乘方' : ''}一键调速任务列表${page > 1 ? ` page ${page}` : ''}`;
    const body = liveRaiseListBody({ aavid: account.aavid, planId, day, page, pageSize, overall });
    const json = await readJson(t, site, readPost(account, PATHS.listRequired, body), { what });
    return { ...liveRaisePage(json, planId, what, { strictStats, overall }), day, page, pageSize };
}

/**
 * A live plan's 一键调速 list read page by page (the captured PageSize 10, newest first) to its end, or to `maxPages`. `complete` says the whole list was read: the rows read reach the platform's
 * totalNum, or (no totalNum) its totalPage was read, or (neither) a page came short or empty. A page that repeats a task already read (the platform did not page), an empty page before the
 * reported end, and a list longer than `maxPages` pages are NOT complete — a caller must not say "no such task" of a list read in part. A list of one page costs one request, as before.
 * `untilId` (a read-back looking for ONE task's row): the paging stops after the page that holds that task — the rows further down are not read, so a read-back does not walk the whole history
 * on every patient re-read. `found` says the row was read; when it was not, the read went on as without `untilId` and `complete` keeps its meaning. A caller that COUNTS rows (the running ones)
 * must not pass `untilId`.
 * @returns {Promise<{tasks: object[], day: string, total: number|null, totalPage: number|null, pages: number, complete: boolean, found?: boolean}>}
 */
export async function readAllLiveRaiseTasks(t, account, planId, { maxPages = LIVE_RAISE_MAX_PAGES, day = beijingDate(0), untilId = null, overall = false } = {}) {
    const tasks = [];
    const seen = new Set();
    let total = null;
    let totalPage = null;
    let pages = 0;
    let complete = false;
    for (let page = 1; page <= maxPages; page += 1) {
        const answer = await readLiveRaiseTasks(t, account, planId, day, { page, overall });
        pages += 1;
        if (answer.total !== null) total = answer.total;
        if (answer.totalPage !== null) totalPage = answer.totalPage;
        if (answer.tasks.some((x) => seen.has(x.id))) break;
        for (const x of answer.tasks) { seen.add(x.id); tasks.push(x); }
        if (untilId !== null && answer.tasks.some((x) => x.id === untilId)) {
            complete = (total !== null && tasks.length >= total) || (total === null && totalPage !== null && page >= totalPage)
                || (total === null && totalPage === null && answer.tasks.length < LIVE_RAISE_PAGE_SIZE);
            break;
        }
        if (answer.tasks.length === 0) {
            complete = !((total !== null && tasks.length < total) || (total === null && totalPage !== null && page < totalPage));
            break;
        }
        if (total !== null) {
            if (tasks.length >= total) { complete = true; break; }
            if (totalPage !== null && page >= totalPage) break;
        } else if (totalPage !== null) {
            if (page >= totalPage) { complete = true; break; }
        } else if (answer.tasks.length < LIVE_RAISE_PAGE_SIZE) {
            complete = true;
            break;
        }
    }
    return { tasks, day, total, totalPage, pages, complete, ...(untilId === null ? {} : { found: seen.has(untilId) }) };
}

/** How much of the list a read that is not `complete` covered, for a message: "10 of 23 read (1 page)". */
export function liveListCoverage(listing) {
    return `${listing.tasks.length}${listing.total === null ? '' : ` of ${listing.total}`} read (${listing.pages} page${listing.pages === 1 ? '' : 's'})`;
}

/** The plan's state (plan-state.mjs planStateFrom) and its 一键起量 (assistOf) from ONE read of the detail. */
export async function readBoostState(t, account, id) {
    const site = SITES.qianchuan;
    const what = `计划 ${id} 的状态`;
    const json = await readJson(t, site, accountGet(site, account, PLAN_DETAIL_PATH, { adid: id }), { what });
    const state = planStateFrom(json, id, what);
    return { state, assist: assistOf(json.data.adDetailInfo, `${what} 的一键起量`) };
}

/**
 * The plan's row in the plan table (the page's own lists: 商品自选 / 全店托管 of the plan's bid type), for the create flag the row carries: `assistTaskAggInfo.create`. The first `maxPages` pages of
 * 20 rows (the default of qianchuan uni-campaigns, the page size real runs used; the page itself asks 10) of each view are read, newest first; nothing more is asked once the row is found. `found: false` only says the row was not in the pages read.
 * These lists are the four 全域 views ONLY — a 乘方 plan (adlabScene 1) is in none of them (boost-start does not look for one: its row is in the 商品乘方 table, whose rows this tool does not read for `assistTaskAggInfo`).
 * @returns {Promise<{found: boolean, view: string|null, create: {visible: boolean|null, editable: boolean|null, reason: string|null}|null, showStatusMap: object|null, pages: number}>}
 */
export async function findBoostRow(t, account, planId, smartBidType, { maxPages = 5, pageSize = 20 } = {}) {
    const site = SITES.qianchuan;
    const bids = smartBidType === 7 ? ['nobid'] : smartBidType === 0 ? ['custom'] : ['custom', 'nobid'];
    const day = beijingDate(0);
    let pages = 0;
    for (const view of Object.keys(VIEWS)) {
        for (const bid of bids) {
            for (let page = 1; page <= maxPages; page += 1) {
                const what = `推商品 › ${VIEWS[view].label} › ${BIDS[bid].label} page ${page}`;
                const request = buildRequest({
                    site, path: PATHS.listRequired, method: 'POST', query: accountQuery(account),
                    body: uniBody({ aavid: account.aavid, view, bid, start: day, end: day, page, pageSize }),
                });
                const answer = planPage(await readJson(t, site, request, { what }), what, { totalRequired: true });
                pages += 1;
                const ad = answer.list.find((row) => String(row.id) === planId);
                if (ad !== undefined) {
                    const info = assistInfo(ad.assistTaskAggInfo, `${what} plan ${planId}`);
                    return { found: true, view, create: info === null ? null : info.canCreate, showStatusMap: info === null ? null : info.showStatusMap, pages };
                }
                if (answer.list.length < pageSize || page * pageSize >= answer.total) break;
            }
        }
    }
    return { found: false, view: null, create: null, showStatusMap: null, pages };
}

/**
 * A warning from the row's create flag (null: nothing to warn of, or the flag is not stated): it must read exactly false. Not a block — see the header: that the page's control is built from
 * this field was not seen — so the words say what the platform states and that it will probably refuse.
 */
export function createFlagWarning(create) {
    if (create === null) return null;
    if (create.editable !== false && create.visible !== false) return null;
    return `the plan table's 一键起量 create control reads ${create.visible === false ? 'hidden' : 'disabled'} for this plan (assistTaskAggInfo.create: visible ${create.visible}, editable ${create.editable}${create.reason === null ? ', no reason given' : `, the platform's reason: ${create.reason}`}); `
        + 'the platform will most likely refuse the create. This is a warning, not a block: the page\'s own use of that flag was not seen';
}

/**
 * What the notes of boost-start and boost-stop say of a 商品乘方 plan (plan-state.mjs sceneNotes): the page offers 一键起量 there, in the 商品自选 tab only. The Vue 乘方 table's column builder (uni-pmc
 * index~158.c8810c57.js module 987951 @5341, imported by index~34.8bde2756.js alone) lists the column `interfereTool` → module 190645 (index~42) → 535782 (index~46) → InterfereTool (index~31.06859b53.js module
 * 838100 @48235, the container the header above cites for the 全域 table), and skips it when the table is the 全店托管 tab: `if(t!==g.interfereTool||!b)` @7970 (`b` is isUniPromShop). The account of 2026-10-09
 * works in the React 乘方 table (overall-table.mjs), which has the column in its 商品自选 tab too (qc-pmc overall-prom/page.eec1419495.js @189495-@201164): finishing a task there is `nI(String(assistTaskInfo.id), 6)`
 * (@198218) = batch_update_operation { objects: [{ objectID: <task id>, type: 1 }], optType: 6 } with the task read from the ROW's `assistTaskInfoMap` (boost-stop sends that body with the task of the plan's
 * DETAIL: the two sources were not compared on a 乘方 plan), while creating a task for these plans is the remote Vue component `UniAssistTask` (props `isOverallMarketing`, `overallRoiCostItems`; @183064, @184325),
 * whose code is not in the saved page code: boost-start's create body is NOT shown to be the page's own for a 乘方 plan on that account. (Read in the saved page code; none of it has been run.)
 */
export const BOOST_SCENE_ENTRY = 'the page offers 一键起量 on the rows of that table too: its column builder (uni-pmc index~158.c8810c57.js @5341, used by the 乘方 table alone) puts the 调控工具 column '
    + '(InterfereTool, index~31.06859b53.js @48235) in the 商品自选 tab and drops it in the 全店托管 tab (`t!==g.interfereTool||!b` @7970), so on the Vue table the request is the page\'s own for a plan of the 商品自选 tab; '
    + 'the React 乘方 table, which the account of 2026-10-09 works in, has the column in its 商品自选 tab too (overall-prom/page.eec1419495.js @189495-@201164): finishing a task there posts { objects: [{ objectID: <task id>, type: 1 }], optType: 6 } '
    + 'with the task read from the ROW\'s assistTaskInfoMap (`nI` @198218; boost-stop sends that body with the task of the plan\'s detail, and the two sources were not compared), and creating a task for these plans is the remote Vue component '
    + '`UniAssistTask` (@183064, @184325), whose code is not in the saved page code, so the create body of boost-start is not shown to be the page\'s own on that table; '
    + 'the plan\'s detail does not say which tab a plan is in, so a plan of the 全店托管 tab is not kept out';

// ---------------------------------------------------------------------------------------------------------------------------------
// The two checks the page's name validator makes (reads)

/** POST isOrderNameExist { name } → `data.isExisted` (the page reads exactly that): true, false, or null when the answer does not carry it. */
export async function readNameExists(t, account, name) {
    const site = SITES.qianchuan;
    const what = '任务名称重复检查 isOrderNameExist';
    const json = await readJson(t, site, readPost(account, PATHS.nameExists, { name }), { what });
    if (!isObject(json.data)) throw mismatch(what, '"data" is missing or not an object');
    const v = json.data.isExisted;
    if (v !== undefined && v !== null && typeof v !== 'boolean') throw mismatch(what, '"isExisted" is not true/false');
    return { exists: v ?? null };
}

/** GET check-text?text= → `data.dangerWords` (the page reads exactly that): the list of words (maybe empty), or null when the answer does not carry it. */
export async function readDangerWords(t, account, text) {
    const site = SITES.qianchuan;
    const what = '任务名称敏感词检查 check-text';
    const json = await readJson(t, site, accountGet(site, account, PATHS.checkText, { text }), { what });
    if (!isObject(json.data)) throw mismatch(what, '"data" is missing or not an object');
    const v = json.data.dangerWords;
    if (v === undefined || v === null) return { words: null };
    if (!Array.isArray(v) || v.some((w) => typeof w !== 'string')) throw mismatch(what, '"dangerWords" is not a list of text');
    return { words: v };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The plan's 起量任务 list (get-ad-lab-interfere-list)

/**
 * One entry of InterfereInfos as the page reads it: StartTime / EndTime text, Budget digits or a number (1/100000 yuan), RaiseTarget a whole number or absent — and ChildAdID, which the live
 * 一键调速 data view reads (uni-pmc as served 2026-11-25 index~31 @20191, passed on as `String(childAdId)` when it is truthy, index~161 @30345): an id as text or a safe whole number; absent, null,
 * '' or 0 is none. The result has the key `childAdId` only when the entry carries one (no entry was ever seen; a 推商品 entry is not known to carry it), and a ChildAdID of another type — a number
 * beyond 2^53 included, whose digits cannot be trusted — is SCHEMA_MISMATCH, as an id is everywhere else in this file.
 */
export function interfereEntry(e, what) {
    if (!isObject(e)) throw mismatch(what, 'an entry of InterfereInfos is not an object');
    for (const f of ['StartTime', 'EndTime']) if (typeof e[f] !== 'string' || e[f] === '') throw mismatch(what, `an entry's "${f}" is missing or not text`);
    const budget = digitsText(e.Budget);
    if (budget === null) throw mismatch(what, 'an entry\'s "Budget" is missing or not digits / a whole number');
    if (e.RaiseTarget !== undefined && e.RaiseTarget !== null && !Number.isSafeInteger(e.RaiseTarget)) throw mismatch(what, 'an entry\'s "RaiseTarget" is not a whole number');
    const child = e.ChildAdID;
    const hasChild = child !== undefined && child !== null && child !== '' && child !== 0;
    const childAdId = hasChild ? idText(child) : null;
    if (hasChild && childAdId === null) {
        throw mismatch(what, `an entry's "ChildAdID" is ${typeof child === 'number' ? 'a number that is not a safe whole number above 0' : typeof child === 'string' ? 'text that is not an id' : `a ${typeof child}`}`);
    }
    return { startTime: e.StartTime, endTime: e.EndTime, budgetUnits: budget, raiseTarget: e.RaiseTarget ?? null, ...(hasChild ? { childAdId } : {}) };
}

/** The answer of get-ad-lab-interfere-list: the entries and the platform's page count. `InterfereInfos` may be absent only when the platform reports no page (the page treats it so). */
export function interfereAnswer(json, what) {
    if (!isObject(json.data)) throw mismatch(what, '"data" is missing or not an object');
    const { Pagination: pagination, InterfereInfos: list } = json.data;
    if (!isObject(pagination)) throw mismatch(what, '"Pagination" is missing or not an object');
    const totalPage = pagination.TotalPage === undefined || pagination.TotalPage === null ? 0 : pagination.TotalPage;
    if (!Number.isSafeInteger(totalPage) || totalPage < 0) throw mismatch(what, '"Pagination.TotalPage" is not a whole number');
    if (list === undefined || list === null) {
        if (totalPage > 0) throw mismatch(what, `"InterfereInfos" is missing although the platform reports ${totalPage} page(s)`);
        return { entries: [], totalPage };
    }
    if (!Array.isArray(list)) throw mismatch(what, '"InterfereInfos" is not a list');
    return { entries: list.map((e, i) => interfereEntry(e, `${what} entry ${i}`)), totalPage };
}

/** The body of the page's request: the plan, the raise type (InterfereType 1), the order (start time, newest first) and the paging; `day` adds the page's one-day range. */
export function interfereBody(planId, { page = 1, pageSize = 100, day = null } = {}) {
    return {
        AdID: planId, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: page, PageSize: pageSize },
        ...(day === null ? {} : { StartTimeRange: { StartTime: `${day} 00:00:00`, EndTime: `${day} 23:59:59` } }),
    };
}

/** The newest 起量任务 of a plan (the page's own first request: PageSize 1, no range): the entry or null when the platform lists none. */
export async function readLatestInterfere(t, account, planId) {
    const site = SITES.qianchuan;
    const what = `计划 ${planId} 最近一次起量任务`;
    const answer = interfereAnswer(await readJson(t, site, readPost(account, PATHS.interfereList, interfereBody(planId, { pageSize: 1 })), { what }), what);
    return { latest: answer.entries.length ? answer.entries[0] : null, totalPage: answer.totalPage };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Units and time, for comparisons and results

/** 1/100000 yuan as canonical yuan text, exact (digits in, digits out). */
export function unitsYuan(unitsText) {
    if (typeof unitsText !== 'string' || !/^\d+$/.test(unitsText)) throw new TypeError('unitsYuan takes a string of digits');
    const digits = unitsText.replace(/^0+(?=\d)/, '').padStart(6, '0');
    const whole = digits.slice(0, -5).replace(/^0+(?=\d)/, '');
    const frac = digits.slice(-5).replace(/0+$/, '');
    return frac === '' ? whole : `${whole}.${frac}`;
}

/**
 * One time of the 起量任务 list as a number you can compare, or null when it is not in a form this code reads. The ONE parser of the list's times: secondsBetween (boost-start's duration) and
 * windowContains (boost-stop's "is it running now") both go through it, so they read exactly the same forms. What is read is the plain "YYYY-MM-DD HH:mm:ss" — the form the page sends in its own
 * range and shows — also with a `T` in place of the space and with a fraction of a second (dropped): a wall-clock time of the platform's zone, Beijing (UTC+8), which is how `dayjs(StartTime)`
 * reads it in the page's own "running now" test in a browser in China. Every other form — a `Z` or an offset, a Unix number in seconds or milliseconds, slashes, a date alone, the zero time of
 * an unset field — is NOT guessed at: the format of this list was never seen, and a time read in the wrong zone or form is worse than a time not read. A date that does not exist, or a year
 * outside 2000 to 2200, is not a time. The number is the milliseconds of that wall-clock time taken as if it were UTC: only comparisons and differences between two such numbers mean anything.
 */
export function parseListTime(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?$/.exec(typeof text === 'string' ? text : '');
    if (m === null) return null;
    const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
    if (year < 2000 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
    const ms = Date.UTC(year, month - 1, day, hour, minute, second);
    return new Date(ms).getUTCDate() === day ? ms : null;
}

/** Seconds between two times of the 起量任务 list (parseListTime), or null when either is not in a form it reads or the end is before the start. */
export function secondsBetween(start, end) {
    const a = parseListTime(start);
    const b = parseListTime(end);
    if (a === null || b === null) return null;
    const diff = (b - a) / 1000;
    return Number.isSafeInteger(diff) && diff >= 0 ? diff : null;
}

/** The answer's STRUCTURE for a result (key names from a fixed list, types, list lengths — never a value). */
export const BOOST_SHAPE_KEYS = new Set([
    'status_code', 'statusCode', 'message', 'msg', 'data', 'logId', 'log_id', 'results', 'flag', 'object', 'objectId', 'objId', 'status', 'extra', 'error', 'errorMessage', 'isAsync', 'taskId',
    'failedReason', 'id', 'name', 'assistTaskId', 'AssistTaskID', 'taskID', 'adId',
]);

export function boostShape(value, depth = 0) {
    if (value === null) return 'null';
    if (Array.isArray(value)) {
        if (value.length === 0) return 'list(0)';
        if (depth >= 4) return `list(${value.length})`;
        const kinds = [...new Set(value.slice(0, 5).map((x) => JSON.stringify(boostShape(x, depth + 1))))].map((k) => JSON.parse(k));
        return { list: value.length, of: kinds.length === 1 ? kinds[0] : kinds };
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        if (depth >= 4) return `object(${entries.length} keys)`;
        const out = Object.fromEntries(entries.slice(0, 12).map(([k, v]) => [BOOST_SHAPE_KEYS.has(k) ? k : '<key>', boostShape(v, depth + 1)]));
        if (entries.length > 12) out['…'] = `${entries.length - 12} more keys`;
        return out;
    }
    if (typeof value === 'string') return `text(${value.length})`;
    if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'number';
    return typeof value;
}

/** What the 一键起量 map of a detail looks like, for a result: the scene keys, whether scene 1 holds a task, and its field names (never values). */
export function assistShape(assist) {
    return {
        mapSeen: assist.mapSeen, scenes: assist.scenes,
        raise: assist.raise === null ? null : {
            id: assist.raise.id !== null, name: assist.raise.name !== null, budget: assist.raise.budgetUnits !== null, startTime: assist.raise.startTime !== null,
            endTime: assist.raise.endTime !== null, showStatus: assist.raise.showStatus, operations: Object.keys(assist.raise.operation),
        },
        raiseState: assist.raiseState === null ? null : { showStatus: assist.raiseState.showStatus, operations: Object.keys(assist.raiseState.operation) },
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Help paragraphs

/** What every 一键起量 command's help says about evidence and availability (the four levels; see the handoff). */
export const BOOST_AVAILABILITY_HELP = `
Availability: registered and previewable; the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the plan table's front-end
code reads; NOT authorized for real execution and never run against the real platform. Evidence grade B (the plan table's own code, cited in the source): no request of this command
has been seen on the wire, no answer of its endpoints has been captured, and no account of the operator has ever had an 一键起量 task, so what the platform answers to the create, to the
finish, and what a plan's detail shows afterwards are unknown. A result that cannot be confirmed by a read-back is ACCEPTED_UNVERIFIED or INDETERMINATE, never VERIFIED_SUCCESS.
Scope: 一键起量 (assist task scene ROI2Raise) of a 全域推广 plan — a 推商品 plan (marGoal 1; page code of 2026-09-30, the same in the code served 2026-11-25) and a 推直播间 plan (marGoal 2),
where the tool is named 「一键调速」 and only its RAISE mode (一键起量, with its 起量探索目标) is covered (page code as served 2026-11-25; never run either, evidence grade B as well).
Not covered: 一键控量, the SLOW mode of a live plan's 一键调速 (another request, set_roi2_budget_slow, whose budget caps the main plan's spend for a fixed 0.5 hour instead of adding money: no option
offers it); a live row that the plan table shows in its older 一键调速 panel (interfereToolInfo Raising / Slowing: stopped by set-roi2-raise / set_roi2_budget_slow on the plan id — end it in the
page); a live plan of the 乘方 scene (adlabScene 1); the other tool cards (素材追投, 搜索抢首屏, 看后搜一键投); pausing / resuming / deleting / editing a task; and the account-level 账户起量 (its create
request is not in the front-end code store).
`;

// ---------------------------------------------------------------------------------------------------------------------------------
// Times and the finish gate

/** "YYYY-MM-DD HH:mm:ss" in Beijing time (UTC+8), the form the page shows and the 起量任务 list is read in. */
export function beijingNowText(now = Date.now()) {
    return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Whether a 起量任务 entry's window (both ends included) contains `nowText` (a time in the form beijingNowText gives): true or false — and NULL when the entry's times, or `nowText`, are not in a
 * form parseListTime reads (the platform's format was never seen). Null is "cannot be placed against the present moment", which is NOT "not running": a caller that is about to call a plan finished
 * must treat it as unconfirmed (boost-stop blocks on it).
 */
export function windowContains(entry, nowText) {
    const start = parseListTime(entry.startTime);
    const end = parseListTime(entry.endTime);
    const now = parseListTime(nowText);
    if (start === null || end === null || now === null) return null;
    return start <= now && now <= end;
}

/** A warning from the task's own `operation.finish` flags (null: nothing to warn of, or not stated): a flag that reads exactly false. Not a block: the platform decides. */
export function finishFlagWarning(task) {
    const op = Object.hasOwn(task.operation, 'finish') ? task.operation.finish : null;
    if (op === null) return null;
    if (op.visible !== false && op.editable !== false) return null;
    return `the plan table's 结束调控 control reads ${op.visible === false ? 'hidden' : 'disabled'} for this task (operation.finish: visible ${op.visible}, editable ${op.editable}${op.reason === null ? ', no reason given' : `, the platform's reason: ${op.reason}`}); `
        + 'the platform will most likely refuse the finish (or has nothing left to finish). This is a warning, not a block: the platform decides';
}
