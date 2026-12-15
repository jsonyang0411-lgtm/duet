// What the 千川 素材追投 commands share (heat-tasks, heat-stop, heat-bid; QC-16): the reads of the plan detail's 「调控」 tab, sub-tab 素材/人群追投 (AssistTaskScene MaterialHeat 2) of ONE
// 全域推广 · 推直播间 plan — the column configuration and the task list with its per-task numbers — and the reader the write commands (and the create's read-back) call. Not a command: it
// exports no `run`.
//
// THE READER'S CONTRACT (for heat-tasks, heat-stop, heat-bid and the create command's read-back):
//   readHeatTasks(t, account, { planId, day, status, mode, spent, metrics, metricsGiven, pageSize, limit, maxPages, raw, config, plan, [LIST_OUTPUT] })
//     t, account     a transport (page or http) and qianchuanContext's account
//     planId         the plan's id as digits text (REQUIRED)
//     day            'YYYY-MM-DD' (Beijing) — the DataTimeRange of the numbers, the whole day 00:00:00–23:59:59 (REQUIRED). The numbers are that DAY's, never a task's lifetime.
//     status         a key of STATUS_FILTERS or null (no AdStatusFilterType sent — whether the tab's default then lists ended tasks is NOT KNOWN; 'all-including-deleted' lists everything)
//     mode           'custom' (控成本追投, SmartBidType 0) | 'nobid' (放量追投, 7) | null (not sent)
//     spent          'yes' (HavingFilter IsZero false) | 'no' (IsZero true) | null (not sent)
//     metrics        metric names to ask for (null: DEFAULT_METRICS); each must be listed by the configuration just read — an unknown DEFAULT one is SCHEMA_MISMATCH, an unknown one the
//                    operator gave (metricsGiven true) a usage error; 'all' as the only name asks for every metric the configuration lists
//     pageSize       one of PAGE_SIZES (default 100); limit / maxPages as readList takes them (default no limit, 10 pages); the --format ndjson stream rides along under LIST_OUTPUT
//     raw            rows as sent ({ ad, materialList, stats, suggestedRoi2Goal }) instead of the projection
//     config, plan   a config (readHeatConfig) and a plan state (plan-state.mjs readPlanState) to reuse — a read-back passes the ones read before the write; null: read them
//     strictNumbers  true (qianchuan heat-tasks): a task whose stats entry lacks a cell for an asked metric while carrying keys no asked metric maps to is SCHEMA_MISMATCH; false (default,
//                    the writes and the create's read-back, which use no number): such a metric reads unknown (known false)
//   → { plan, config, metrics: [{ name, key, label, unit, unitCode }], request: { … the filters as sent }, total, totalReported, returned, pages, duplicateIds?, totalExceeded?,
//       readToEnd (the pages were read to the end and the rows agree with the total), complete (readToEnd AND every row is recognised), incompleteBecause?, unrecognised?: [ids],
//       tasksWithoutStats, rows: [projected rows (taskRow) or raw rows], byId: Map(task id → { row: <projected>, raw: { ad, materialList, stats, suggestedRoi2Goal } }), notes: [text] }
//   A projected row carries `recognised` (and `notRecognisedBecause` when false): a write may act only on a recognised row (unrecognisedBecause).
//   READS ONLY. Throws DyError NOT_MODELLED for a plan that is not a 全域 推直播间 plan (marGoal 2; a 乘方 live plan's tab uses another column module that was never captured), USAGE for an
//   unknown --metrics name, SCHEMA_MISMATCH for an answer of another shape, and every read error readJson throws (a wall 76, a lost login 77 stop the caller).
//   findHeatTask(listing, taskId) → the entry of `byId` or null.
//
// EVIDENCE — uni-pmc as served 2026-11-25 (bundle store evidence-2026-11-25, `qc/uni-pmc/static/js/`, chunks `async/AdDetailTabs~N.<hash>.js` written `~N`; offsets are JS character offsets).
// GRADE B for the task list and everything in it: the tab's own code; no request of it has been seen on the wire and no answer captured (the account never had a 推直播间 plan). GRADE A for
// the column configuration: ONE real answer was captured on 2026-11-25 (notes E: POST getUserConfAndDataSet { ModuleId: "7396885770868359178" } through the page transport, answered with
// the dataset key and 34 metrics).
//
// 1. THE PLAN. The tab takes the plan's marGoal and scene from the plan detail (`ep.value`, the drawer's adDetailInfo); the 素材/人群追投 sub-tab of a LIVE plan (marGoal 2) is the one built
//    here, and its column module is uniPromLiveMaterialHeat 7396885770868359178 — for a 乘方 plan (adlabScene 1) it is overallPromLiveMaterialHeatList 7600300037932597298 instead (~15 @26482
//    `eS`: `em.value ? {…[MaterialHeat]: overallPromLiveMaterialHeatList} : {…uniPromLiveMaterialHeat}`), whose answer was never captured: such a plan is NOT_MODELLED, and so is a plan
//    whose marGoal is not 2 (a 推商品 plan's 素材追投 tab has other columns). One GET of the plan detail (plan-state.mjs readPlanState, the request qianchuan campaign-detail sends) decides it.
// 2. THE COLUMN CONFIGURATION — POST /ad/api/data/v1/common/getUserConfAndDataSet?aavid&gfversion { ModuleId: "7396885770868359178" }: the CAPTURED form (notes E). The page itself posts
//    `?ModuleId=<id>&reqFrom=` with { ModuleId, FilterParams } (index~144 @31004 `v`; MetricsBtnNext index~8 @66416 `k`: FilterParams for a live scene-2 tab hold qcpx, heatSupportBid,
//    pure_roi_sub … ~15 @27434) and, the URL being on the request layer's origin list (index~165 @72626), with `_origin_ajax_` and the account in the body (index~101 @52608); that form was
//    not sent and is not sent here — the captured one was answered. Read as the page reads it: the dataset key is `data.ModuleInfo.DataSetInfo.Identifier` (index~168 @10577
//    `dataSetKey: o.ModuleInfo.DataSetInfo?.Identifier`); the metrics are the entries of `DataSetGroupInfos[].MetricOrDimension[]`, nested `Groups` included (index~144 @31127: the page
//    flattens them into AllMetricOrDimension), keyed by `Name`, labelled `NameZh`; the unit is `MetricItemInfo.Unit` — the page's Unit enum None 0, Billing 1, Fen 2, Yuan 3, Percent 10
//    (index~167 module 544143 @77203; its column formatter `C` @27198 shows Billing / Fen / Yuan as a price, Percent as a rate). The user's selected columns are `SelectInfos[]
//    .SelectMetricsOrDimension` (index~168 @10577); this tool does not send them (it sends DEFAULT_METRICS or --metrics), it only reports them.
// 3. THE LIST — POST /ad/api/pmc/v1/uni-promotion/ad/list-required?aavid&gfversion (index~144 @58885 `O`, barrel `PSv`; loader `o` ~26 @36511), body built by the builder `eZ` (~15
//    @31799, class index~165 module 596151) and sent as `toParamsNext()` = { UseNewChain: true, Params: toParams() } (index~165 @10869) through the request layer's origin path, which
//    writes `{ _origin_ajax_: 1, …body, aavid }` (index~101 @52608, the URL is on the origin list index~165 @72626) — the same envelope overall-campaigns.mjs sends for the 乘方 table:
//      { _origin_ajax_: 1, UseNewChain: true,
//        Params: { SophonxDataSetKey: <Identifier>,
//                  AdFilter: { MarGoal: 2, [SmartBidType], [AdStatusFilterType], DataTimeRange: { StartTime: "<day> 00:00:00", EndTime: "<day> 23:59:59" },
//                              AssistTaskFilter: { PrimaryAID: "<plan id>", AssistTaskScene: 2 } },
//                  OrderBy: { Type: 2, Field: "create_time" }, PageParams: { Page, PageSize }, Metrics: [<names>], ListAdsModules: [10, 31, 9, 30, 7, 36, 44], [HavingFilter: { IsZero, Metric }] },
//        aavid }
//    Key order: the builder's store order then the keys `toParams` assigns (index~165 @7420 / @10297), and its serialiser drops undefined values, empty lists and empty objects (`clean`
//    @4934): AdlabMode 1 is set and left out of the list body (`AdFilter.toParams(["AdlabMode"])`), CreateTimeRange / ExternalActionConfig / SearchFilter / Dimensions are not sent (no such
//    filter is offered here). OrderBy Type 2 is SortOrder Desc (index~145 @20433), the tab's default sort create_time desc (~15 @25457). ListAdsModules: AdStats 10, PrimaryAdInfo 31, then
//    for scene 2 AdHintType 9, AssistTaskMaterialHeat 30, UserInfo 7, and for a live plan Roi2TcSuggestedRoi2Goal 36, LiveMaterialHeatTcCompensate 44 (index~145 @21731, @22451).
//    Filters (~26 module 159498 @32533, the live options): 投放状态 → AdStatusFilterType (STATUS_FILTERS; the enum index~145 @16626; the live list offers NO 「调控结束」 option); 追投方式 →
//    SmartBidType 7 / 0; 消耗情况 有消耗 / 无消耗 → HavingFilter { IsZero: "2"===status, Metric: "stat_cost_for_roi2_assist" } (~26 @34378, ~15 @31799). Page sizes: the pager is the oc-table's
//    default [10, 20, 50, 100] (index~93 @70690; the tab passes no pageSizeOptions, ~15 @37911); the tab's own default is 10.
//    The list-summary request the tab sends beside it (the total row) is NOT sent: per-task numbers are what an operator needs.
// 4. THE ANSWER, as the loader reads it (~26 @36431 / @36511): `status_code` 0 (readJson); `data.pagination.totalNum` → 「共N条任务」 (~26 @37203; whether this answer carries it is NOT KNOWN —
//    no TotalNum module is asked, and the nested list answer of the 乘方 table had none: total null then, and the read ends on a short page); `data.adInfos[]` the task rows; for each row
//    `metric = data.adStatsMap[<id>].metrics`, `materialList = data.assistTaskMaterialInfoMap[<id>]`, `suggestedRoi2Goal = data.suggestedRoi2GoalMap[<id>]`.
//    The numbers: a metric column's cell is `get(row, "metric.<lodash camelCase of the name>.valueStr")` (~26 @28481; camelCase is lodash's, index~85 module 680730 @9940 over `words`
//    module 109027 @27987 — ported below and pinned on all 34 captured names; the page's own literal `metrics.totalPrepayAndPaySettleRoi21H`, index~11 @76109, shows a digit run splits:
//    "roi2_1h" → "Roi21H").
// 5. A ROW (the fields the tab reads; ~15 / ~14 / ~26): `id` (the task; an ad id), `name`, `adDeliveryType` (调控状态, mapped below), `smartBidType` (0 控成本追投 / 7 放量追投, ~26 @26665),
//    `budget` and `bid` (1/100000 yuan; the bid cell shows "-" for an empty bid, ~14 @63513), `ecpRoi2Goal`, `externalAction` / `deepExternalAction` / `deepBidType` (the goal: the edit
//    modal's `w`, index~160 @12602 — 169 + deep 326 + deepBidType 1 is 支付ROI 10326, 169 + deep 576 净成交ROI, 169 otherwise 直播间成交), `startTime` / `endTime` / `createTime` (Unix
//    seconds; a 控成本 task shows 「长期投放」 for its duration, ~14 @68259), `operation.editOperation` { editable, msg } (gates every inline edit, ~14 @63011), `assistTaskInfoMap[2].operation`
//    { statistics, start, pause, finish, edit, create, delete } each { visible, editable, reason } (the row's op icons, ~15 @12684; a click on one that is not editable does nothing, ~15 @13430).
//    Which list module puts the two operation blocks on a TASK row was not seen (notes B, NOT KNOWN 3): absent, they read null — unknown.
// 5a. MEMBERSHIP. The request asks ListAdsModules 31 (PrimaryAdInfo, index~145 @21731) but NO code of the store reads what it adds to the answer: the loader maps only modules 30 and 36 (~26
//    @36431), and no answer key or row field naming a task's primary plan occurs anywhere in the store (no `primaryAdInfoMap`, `primaryAdId`, … — `primaryAdInfo` is the modal's context of
//    the drawer's plan). So the answer cannot prove that a row is a task of plan --id: that rests on the AssistTaskFilter, never seen on the wire. What can be checked IS checked: the plan's
//    own id among the rows is SCHEMA_MISMATCH (the filter was not applied), and a row without its own non-empty materialList or with a smartBidType other than 0 / 7 is not a task the tab's
//    cells could show (unrecognisedBecause): listed with a note, the listing not called complete, and never written.
// 6. STATUS (~26 module 954025 @29943, mapper `u` @30235): the page's own table, below; a code it does not list the PAGE shows as 「调控中」 — this tool says name null instead, never a guess.
//
// HTTP: not sampled (a read may be asked over --transport http; nothing of this was ever sent that way).

import { DyError, usageError } from '../../errors.mjs';
import { LIST_OUTPUT } from '../../list-output.mjs';
import { beijingTime, objectField, readJson, readList, rowsField } from '../../read.mjs';
import { reportedTotal } from '../../paging.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountQuery, mismatch } from './common.mjs';
import { unitsToYuan } from './plan-budget.mjs';
import { MAR_GOAL_LIVE, readPlanState } from './plan-state.mjs';

export const CONFIG_PATH = '/ad/api/data/v1/common/getUserConfAndDataSet';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const OPERATION_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const BID_PATH = '/ad/api/promotion/v1/batch_update_bid';
/** The column module of the live 素材追投 tab (uniPromLiveMaterialHeat, index~165 @20390), as the captured answer names it: a string. */
export const MODULE_ID = '7396885770868359178';
/**
 * 乘方推直播间计划（adlabScene 1）的「素材/人群追投」列配置模块 overallPromLiveMaterialHeatList。2026-12-15 在 React 乘方详情页 /overall-prom/detail（adDetailTab=uni_task_center）
 * 页面加载时实抓（证据 ~/.douyin-engineering/evidence-2026-12-15/cap-detail-taskcenter.json）：配置应答的数据集 overall_live_combine_heat（34 个指标，DEFAULT_METRICS 全在其中）；
 * 随后的任务列表请求与全域逐键同构（AdFilter 同样不带 AdlabScene，ListAdsModules 同为 [10, 31, 9, 30, 7, 36, 44]），只有数据集不同，且 React 页的请求体不带 `_origin_ajax_` 与 body 内 aavid；
 * 应答同形（pagination.totalNum 有值，任务行本身是 adlabScene 0 的追投行）。只放开读（heat-tasks）；heat-* 写命令在乘方上的请求未抓，仍为 NOT_MODELLED。
 */
export const OVERALL_MODULE_ID = '7600300037932597298';
/** 计划用哪个列配置模块：乘方推直播间用 OVERALL_MODULE_ID，其余 MODULE_ID。 */
export const heatModuleOf = (state) => (state?.adlabScene === 1 ? OVERALL_MODULE_ID : MODULE_ID);
/** AssistTaskScene.MaterialHeat (index~146 @13826). */
export const SCENE_MATERIAL_HEAT = 2;
/** The list modules of a live scene-2 list, in the builder's order (see the header, point 3). */
export const LIST_MODULES = Object.freeze([10, 31, 9, 30, 7, 36, 44]);
/** The sizes the tab's pager offers (index~93 @70690); the command's default is the largest of them. */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);
export const DEFAULT_PAGE_SIZE = 100;
/** The 消耗 metric the 有消耗 / 无消耗 filter names (~15 @31799). */
export const COST_METRIC = 'stat_cost_for_roi2_assist';
/** What an operator needs per task: 消耗, 成交订单数, 成交金额, 支付ROI, 净成交ROI, 成交订单成本, 展示, 点击 — names of the captured configuration (notes E). */
export const DEFAULT_METRICS = Object.freeze([
    COST_METRIC, 'total_pay_order_count_for_roi2_assist', 'total_pay_order_gmv_include_coupon_for_roi2_assist', 'total_prepay_and_pay_order_roi2_assist',
    'total_prepay_and_pay_settle_roi2_1h_assist', 'total_cost_per_pay_order_for_roi2_assist', 'show_cnt_for_roi2_assist', 'click_cnt_for_roi2_assist',
]);
/**
 * The metrics a WRITE command's reads ask for (heat-stop, heat-switch, heat-bid, heat-start's read-back): the 消耗 metric alone. A write judges a task by its row (status, flags, amounts) and
 * uses no number, so its reads do not depend on the rest of DEFAULT_METRICS being listed by the configuration (a metric group an account is not shown, such as 净成交, would otherwise stop a
 * write's read with SCHEMA_MISMATCH). The list body needs at least one metric; this one is the one the tab's own 消耗 filter names. Missing from the configuration it is still SCHEMA_MISMATCH.
 */
export const WRITE_READ_METRICS = Object.freeze([COST_METRIC]);
/** The most metric names one request asks for (the configuration lists 34). */
export const MAX_METRICS = 60;

/** The 投放状态 filter of the live list (~26 @32533): the option, its words in the tab and the AdStatusFilterType it sends (index~145 @16626). 「已暂停」 is a group of its sub-options. */
export const STATUS_FILTERS = Object.freeze({
    'all-including-deleted': Object.freeze({ code: 30, words: '全部（包括已删除）' }),
    running: Object.freeze({ code: 28, words: '调控中' }),
    'paused-manual': Object.freeze({ code: 4, words: '已暂停 · 手动暂停' }),
    'paused-uni-prom': Object.freeze({ code: 26, words: '已暂停 · 全域投放已暂停' }),
    'paused-task-budget': Object.freeze({ code: 11, words: '已暂停 · 任务预算不足' }),
    'paused-balance': Object.freeze({ code: 10, words: '已暂停 · 账户余额不足' }),
    'paused-account-budget': Object.freeze({ code: 22, words: '已暂停 · 账户预算不足' }),
    'paused-room-off': Object.freeze({ code: 20, words: '已暂停 · 关联直播间未开播' }),
    'paused-system': Object.freeze({ code: 23, words: '已暂停 · 系统暂停' }),
    failed: Object.freeze({ code: 16, words: '调控失败' }),
    deleted: Object.freeze({ code: 1, words: '已删除' }),
});
/** 追投方式 (~26 @26665): the option, the SmartBidType and the tab's words. */
export const MODES = Object.freeze({
    custom: Object.freeze({ code: 0, words: '控成本追投' }),
    nobid: Object.freeze({ code: 7, words: '放量追投' }),
});
/** 消耗情况 → HavingFilter.IsZero (~26 @34378: 有消耗 1 → false, 无消耗 2 → true). */
export const SPENT = Object.freeze({ yes: false, no: true });
/** The page's Unit enum of a metric (index~167 module 544143 @77203). */
export const UNIT_NAMES = Object.freeze({ 0: 'None', 1: 'Billing', 2: 'Fen', 3: 'Yuan', 10: 'Percent' });

const IN_DELIVERY = 'running';
const PAUSED = 'paused';
const FINISHED = 'ended';
const FAILED = 'failed';
const GONE = 'deleted';
/**
 * The tab's status table (~26 module 954025 @29943) for a LIVE plan (marGoal 2) that is not a 乘方 plan: adDeliveryType (the ad status enum, index~145 @17575) → group (the page's
 * feDeliveryStatus: 0 调控中, 1 已暂停, 2 调控结束, 3 调控失败, 4 已删除), the main word and the sub word. Frozen 51 depends on the task's mode; OfflineBudget 42 is 已暂停 for a live plan.
 */
const STATUS_TABLE = Object.freeze({
    0: [IN_DELIVERY, '调控中', null], 2: [IN_DELIVERY, '调控中', null], 3: [IN_DELIVERY, '调控中', null], 45: [IN_DELIVERY, '调控中', null], 111: [IN_DELIVERY, '调控中', null],
    44: [IN_DELIVERY, '调控中', '计划预算不足'], 8: [IN_DELIVERY, '调控中', '计划组接近预算'], 21: [IN_DELIVERY, '调控中', null],
    7: [PAUSED, '已暂停', '任务预算不足'], 110: [PAUSED, '已暂停', '账户预算不足'], 118: [PAUSED, '已暂停', '关联抖音号不可投'], 5: [PAUSED, '已暂停', '手动暂停'],
    43: [PAUSED, '已暂停', '账户余额不足'], 55: [PAUSED, '已暂停', '全域投放已暂停'], 52: [PAUSED, '已暂停', '系统暂停'], 113: [PAUSED, '已暂停', '商品审核拒绝'],
    42: [PAUSED, '已暂停', '任务预算不足'], 12: [FINISHED, '调控结束', '到达投放时间'], 56: [FINISHED, '调控结束', '素材删除'], 41: [FAILED, '调控失败', '审核不通过'],
    4: [GONE, '已删除', null], 114: [PAUSED, '已暂停', '关联直播间未开播'], 57: [PAUSED, '已暂停', '共享钱包预算不足'], 119: [PAUSED, '已暂停', '全域主计划投放后自动开启'],
});
/** adDeliveryType Frozen (51): the tab's 「调控结束」 — 「已终止」 for a live 控成本 task, 「手动关停」 otherwise. */
export const FROZEN = 51;
/** The codes the tab shows as 调控结束 for a live plan: Frozen 51, TimeDone 12, NoMaterials 56. */
export const ENDED_CODES = Object.freeze([FROZEN, 12, 56]);
/** adDeliveryType Delete (4): 已删除. */
export const DELETED_CODE = 4;

/**
 * A task's 调控状态 as the tab shows it: { code, group, name, detail } — group 'running' | 'paused' | 'ended' | 'failed' | 'deleted'. A code the table does not list (or none) is
 * { code, group: null, name: null, detail: null }: unknown stays unknown (the page would show 「调控中」).
 */
export function heatStatus(code, smartBidType) {
    if (!Number.isSafeInteger(code)) return { code: code ?? null, group: null, name: null, detail: null };
    if (code === FROZEN) return { code, group: FINISHED, name: '调控结束', detail: smartBidType === MODES.custom.code ? '已终止' : '手动关停' };
    if (!Object.hasOwn(STATUS_TABLE, code)) return { code, group: null, name: null, detail: null };
    const [group, name, detail] = STATUS_TABLE[code];
    return { code, group, name, detail };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// lodash camelCase (index~85 module 680730 @9940: createCompounder over words — module 109027 @27987, hasUnicodeWord 164621 and asciiWords 720454 of index~83), ported for ASCII names

const rsAstralRange = '\\ud800-\\udfff';
const rsComboRange = '\\u0300-\\u036f\\ufe20-\\ufe2f\\u20d0-\\u20ff';
const rsDingbatRange = '\\u2700-\\u27bf';
const rsLowerRange = 'a-z\\xdf-\\xf6\\xf8-\\xff';
const rsUpperRange = 'A-Z\\xc0-\\xd6\\xd8-\\xde';
const rsBreakRange = '\\xac\\xb1\\xd7\\xf7\\x00-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\xbf\\u2000-\\u206f \\t\\x0b\\f\\xa0\\ufeff\\n\\r\\u2028\\u2029\\u1680\\u180e\\u2000\\u2001\\u2002\\u2003\\u2004\\u2005\\u2006\\u2007\\u2008\\u2009\\u200a\\u202f\\u205f\\u3000';
const rsApos = "['’]";
const rsBreak = `[${rsBreakRange}]`;
const rsLower = `[${rsLowerRange}]`;
const rsMisc = `[^${rsAstralRange}${rsBreakRange}\\d+${rsDingbatRange}${rsLowerRange}${rsUpperRange}]`;
const rsRegional = '(?:\\ud83c[\\udde6-\\uddff]){2}';
const rsSurrPair = '[\\ud800-\\udbff][\\udc00-\\udfff]';
const rsUpper = `[${rsUpperRange}]`;
const rsMiscLower = `(?:${rsLower}|${rsMisc})`;
const rsMiscUpper = `(?:${rsUpper}|${rsMisc})`;
const rsOptContrLower = `(?:${rsApos}(?:d|ll|m|re|s|t|ve))?`;
const rsOptContrUpper = `(?:${rsApos}(?:D|LL|M|RE|S|T|VE))?`;
const reOptMod = `(?:[${rsComboRange}]|\\ud83c[\\udffb-\\udfff])?`;
const rsOptVar = '[\\ufe0e\\ufe0f]?';
const rsOptJoin = `(?:\\u200d(?:${[`[^${rsAstralRange}]`, rsRegional, rsSurrPair].join('|')})${rsOptVar}${reOptMod})*`;
const rsEmoji = `(?:${[`[${rsDingbatRange}]`, rsRegional, rsSurrPair].join('|')})${rsOptVar}${reOptMod}${rsOptJoin}`;
const RE_UNICODE_WORD = new RegExp([
    `${rsUpper}?${rsLower}+${rsOptContrLower}(?=${[rsBreak, rsUpper, '$'].join('|')})`,
    `${rsMiscUpper}+${rsOptContrUpper}(?=${[rsBreak, rsUpper + rsMiscLower, '$'].join('|')})`,
    `${rsUpper}?${rsMiscLower}+${rsOptContrLower}`,
    `${rsUpper}+${rsOptContrUpper}`,
    '\\d*(?:1ST|2ND|3RD|(?![123])\\dTH)(?=\\b|[a-z_])',
    '\\d*(?:1st|2nd|3rd|(?![123])\\dth)(?=\\b|[A-Z_])',
    '\\d+',
    rsEmoji,
].join('|'), 'g');
const RE_HAS_UNICODE_WORD = /[a-z][A-Z]|[A-Z]{2}[a-z]|[0-9][a-zA-Z]|[a-zA-Z][0-9]|[^a-zA-Z0-9 ]/;
// eslint-disable-next-line no-control-regex
const RE_ASCII_WORD = /[^\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+/g;

/**
 * lodash's camelCase for a printable-ASCII name (lodash would first deburr Latin-1 letters and drop combining marks: not ported, so any other character is a TypeError). The words of a
 * name with an underscore, a digit next to a letter or a case change come from lodash's unicode word pattern — a digit run is a word of its own ("roi2_1h" → roi, 2, 1, h) — the others from
 * its ASCII one; each word is lower-cased and every word after the first gets its first letter upper-cased.
 */
export function camelCase(name) {
    if (typeof name !== 'string' || !/^[\x20-\x7e]*$/.test(name)) throw new TypeError('camelCase: a printable ASCII name only (lodash deburrs other letters first: not ported)');
    const text = name.replace(/['’]/g, '');
    const words = (RE_HAS_UNICODE_WORD.test(text) ? text.match(RE_UNICODE_WORD) : text.match(RE_ASCII_WORD)) ?? [];
    return words.reduce((out, word, i) => {
        const lower = word.toLowerCase();
        return out + (i === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1));
    }, '');
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Small readers

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : `a ${typeof v}`);
const present = (v) => v !== undefined && v !== null;
const ID = /^[1-9]\d{0,31}$/;
/** A metric name the configuration may list and a request may carry: lower-case letters, digits and underscores. */
export const METRIC_NAME = /^[a-z][a-z0-9_]{0,99}$/;

/** A whole number the platform may send as digits or as a JSON number (amounts, times): the digits as text, null when absent or ""; anything else SCHEMA_MISMATCH. */
function digitsOf(row, field, at, what) {
    const v = row[field];
    if (!present(v) || v === '') return null;
    if (typeof v === 'string' && /^\d{1,32}$/.test(v)) return v.replace(/^0+(?=\d)/, '');
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
    throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not digits or a whole number`);
}

/** An enum code: a safe whole number, null when absent; anything else SCHEMA_MISMATCH. */
function codeOf(row, field, at, what) {
    const v = row[field];
    if (!present(v)) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not a whole number`);
    return v;
}

function textOf(row, field, at, what) {
    const v = row[field];
    if (!present(v)) return null;
    if (typeof v !== 'string') throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not text`);
    return v;
}

/** One operation block { visible, editable, reason } as sent; absent → null. */
function opOf(op, at, what) {
    if (!present(op)) return null;
    if (!isObject(op)) throw mismatch(what, `${at} is ${kindOf(op)}, not an object`);
    for (const f of ['visible', 'editable']) if (present(op[f]) && typeof op[f] !== 'boolean') throw mismatch(what, `${at}.${f} is ${kindOf(op[f])}, not true/false`);
    if (present(op.reason) && typeof op.reason !== 'string') throw mismatch(what, `${at}.reason is ${kindOf(op.reason)}, not text`);
    return { visible: op.visible ?? null, editable: op.editable ?? null, reason: typeof op.reason === 'string' && op.reason !== '' ? op.reason : null };
}

/** The operation keys of a task row's `assistTaskInfoMap[2].operation`, in the order of the row's icons (~15 @12684). */
export const TASK_OPERATIONS = Object.freeze(['statistics', 'start', 'pause', 'finish', 'edit', 'create', 'delete']);

/**
 * The row's two operation blocks: `operations` (assistTaskInfoMap[2].operation, each key as opOf reads it) and `editOperation` (operation.editOperation: { editable, msg }). A block that is
 * absent reads null (NOT KNOWN which module puts it on a task row). Anything present of another shape is SCHEMA_MISMATCH.
 */
function operationsOf(ad, at, what) {
    let operations = null;
    const map = ad.assistTaskInfoMap;
    if (present(map)) {
        if (!isObject(map)) throw mismatch(what, `${at}: "assistTaskInfoMap" is ${kindOf(map)}, not an object`);
        const entry = Object.hasOwn(map, String(SCENE_MATERIAL_HEAT)) ? map[String(SCENE_MATERIAL_HEAT)] : undefined;
        if (present(entry)) {
            if (!isObject(entry)) throw mismatch(what, `${at}: "assistTaskInfoMap.2" is ${kindOf(entry)}, not an object`);
            const ops = entry.operation;
            if (present(ops)) {
                if (!isObject(ops)) throw mismatch(what, `${at}: "assistTaskInfoMap.2.operation" is ${kindOf(ops)}, not an object`);
                operations = {};
                for (const key of TASK_OPERATIONS) if (Object.hasOwn(ops, key)) operations[key] = opOf(ops[key], `${at}: assistTaskInfoMap.2.operation.${key}`, what);
            }
        }
    }
    let editOperation = null;
    const op = ad.operation;
    if (present(op)) {
        if (!isObject(op)) throw mismatch(what, `${at}: "operation" is ${kindOf(op)}, not an object`);
        const e = op.editOperation;
        if (present(e)) {
            if (!isObject(e)) throw mismatch(what, `${at}: "operation.editOperation" is ${kindOf(e)}, not an object`);
            if (present(e.editable) && typeof e.editable !== 'boolean') throw mismatch(what, `${at}: "operation.editOperation.editable" is ${kindOf(e.editable)}, not true/false`);
            if (present(e.msg) && typeof e.msg !== 'string') throw mismatch(what, `${at}: "operation.editOperation.msg" is ${kindOf(e.msg)}, not text`);
            editOperation = { editable: e.editable ?? null, msg: typeof e.msg === 'string' && e.msg !== '' ? e.msg : null };
        }
    }
    return { operations, editOperation };
}

/** The goal of a 控成本 task as the edit modal reads it back (index~160 @12602 `w`): 支付ROI, 净成交ROI or 直播间成交 — or null (another goal, none, or a 放量 task, which has none). */
export const GOALS = Object.freeze({ 169: '直播间成交', 10326: '支付ROI', 576: '净成交ROI' });
export function goalCode({ smartBidType, externalAction, deepExternalAction, deepBidType }) {
    if (smartBidType !== MODES.custom.code || externalAction === null) return null;
    if (externalAction !== 169) return externalAction;
    if (deepExternalAction === 326 && deepBidType === 1) return 10326;
    if (deepExternalAction === 576) return 576;
    return 169;
}

/** The materials of a task (assistTaskMaterialInfoMap[id], read as the tab's MaterialInfo cell reads it, ~15 @5716): kind and ids only; `invalid` is the 「调控失效」 mark (`hint` present). */
function materialsOf(list, at, what) {
    if (!present(list)) return null;
    if (!Array.isArray(list)) throw mismatch(what, `${at}: its assistTaskMaterialInfoMap entry is ${kindOf(list)}, not a list`);
    return list.map((m, i) => {
        const here = `${at}: material ${i}`;
        if (!isObject(m)) throw mismatch(what, `${here} is ${kindOf(m)}, not an object`);
        for (const k of ['videoMaterial', 'roomMaterial', 'hint']) if (present(m[k]) && !isObject(m[k])) throw mismatch(what, `${here}: "${k}" is ${kindOf(m[k])}, not an object`);
        const id = (v, f) => {
            if (!present(v) || v === '') return null;
            if (typeof v === 'string' && /^\d{1,32}$/.test(v)) return v;
            if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
            if (typeof v === 'string') return v; // a video id may be text (vid): kept as sent
            throw mismatch(what, `${here}: "${f}" is ${kindOf(v)}, not an id`);
        };
        const kind = isObject(m.videoMaterial) ? 'video' : isObject(m.roomMaterial) ? 'room' : null;
        return {
            kind, materialId: id(m.materialId, 'materialId'),
            ...(kind === 'video' ? { videoId: id(m.videoMaterial.videoId, 'videoMaterial.videoId') } : {}),
            invalid: isObject(m.hint),
        };
    });
}

/**
 * One metric cell of `adStatsMap[id].metrics`, as the platform sent it: the tab shows `valueStr` (~26 @28481); the plan table's own formatter of a cell reads `controlType` and the numeric
 * `value` (index~165 module 'o': `t.controlType !== Enable → "-"`, else `t.value` formatted); the captured 乘方 rows carry { value, valueStr, controlType } (overall-campaigns.mjs). Another shape
 * is SCHEMA_MISMATCH. Nothing is parsed out of the text.
 */
function cellOf(cell, at, what) {
    if (!isObject(cell)) throw mismatch(what, `${at} is ${kindOf(cell)}, not a cell { value, valueStr }`);
    if (present(cell.valueStr) && typeof cell.valueStr !== 'string') throw mismatch(what, `${at}.valueStr is ${kindOf(cell.valueStr)}, not text`);
    if (present(cell.value) && typeof cell.value !== 'number' && typeof cell.value !== 'string') throw mismatch(what, `${at}.value is ${kindOf(cell.value)}, not a number or text`);
    if (present(cell.controlType) && !Number.isSafeInteger(cell.controlType)) throw mismatch(what, `${at}.controlType is ${kindOf(cell.controlType)}, not a whole number`);
    return cell;
}

/**
 * The numbers of one task: for each asked metric { valueStr, value, controlType, label, unit, known } read where the tab reads them (`metric.<camelCase>.valueStr`): `valueStr` the text
 * the platform sent (the tab shows it: it may be "1,200" or "-"), `value` the platform's own value as sent (a number, or text; null when the cell carries none), `controlType` as sent,
 * and `known` false when the platform sent no cell for it, or a cell that carries neither a valueStr nor a value (an empty object) — ABSENT IS UNKNOWN, NOT ZERO (valueStr and value null
 * then). Also the keys of the task's metrics that no asked metric maps to
 * (`unmatchedKeys`) and the asked metrics without a cell (`missing`). With `strict`, a task that HAS a stats entry, lacks a cell for an asked metric and carries keys no asked metric maps to is
 * SCHEMA_MISMATCH: the platform spells the keys otherwise, and every number of the listing would read as unknown.
 */
function metricsOf(stats, metrics, at, what, { strict = false } = {}) {
    if (present(stats) && !isObject(stats)) throw mismatch(what, `${at}: its adStatsMap entry is ${kindOf(stats)}, not an object`);
    const bag = present(stats) ? stats.metrics : undefined;
    if (present(bag) && !isObject(bag)) throw mismatch(what, `${at}: its adStatsMap entry's "metrics" is ${kindOf(bag)}, not an object`);
    const out = {};
    const used = new Set();
    const missing = [];
    // the asked metrics the answer carries no key for at all: what the strict check below is about (a cell that is there but empty is unknown, not a key spelled otherwise)
    const absent = [];
    for (const m of metrics) {
        const sent = present(bag) && Object.hasOwn(bag, m.key) && present(bag[m.key]);
        const cell = sent ? cellOf(bag[m.key], `${at}: metrics.${m.key}`, what) : null;
        // a cell with neither a text nor a value says nothing: unknown, like no cell
        const has = cell !== null && (present(cell.valueStr) || present(cell.value));
        if (sent) used.add(m.key);
        else absent.push(m.name);
        if (!has) missing.push(m.name);
        out[m.name] = {
            valueStr: cell === null ? null : (cell.valueStr ?? null), value: cell === null ? null : (cell.value ?? null), controlType: cell === null ? null : (cell.controlType ?? null),
            label: m.label, unit: m.unit, known: has,
        };
    }
    const unmatchedKeys = present(bag) ? Object.keys(bag).filter((k) => !used.has(k)) : [];
    if (strict && present(stats) && absent.length > 0 && unmatchedKeys.length > 0) {
        throw mismatch(what, `${at}: its numbers carry no cell under the key the tab reads for ${absent.slice(0, 3).join(', ')}${absent.length > 3 ? ` and ${absent.length - 3} more` : ''} `
            + `(lodash camelCase of the name), but cells under other keys (${unmatchedKeys.slice(0, 3).join(', ')}${unmatchedKeys.length > 3 ? ' …' : ''}): the platform spells the keys otherwise; no number is read as zero`);
    }
    return { metrics: out, unmatchedKeys, statsSent: present(stats), missing };
}

/** smartBidType of a 素材追投 task the tab knows: 控成本追投 0 or 放量追投 7 (~26 @26665: no other mode has words). */
const TASK_MODES = Object.freeze([MODES.custom.code, MODES.nobid.code]);

/**
 * Whether a row is a 素材追投 task as the tab's own cells need one: its own assistTaskMaterialInfoMap entry and a smartBidType of 0 or 7.
 * Normally `materialList` is non-empty, EXCEPT the platform's Module 30 (AssistTaskMaterialHeat) intermittently returns an empty array `[]` for genuine assist tasks (captured on
 * 2026-12-02 and 2026-12-03 across 62/62 and 99/99 rows). Those genuine rows still carry their task-level `assistTaskInfoMap["2"].operation` block (such as `statistics`, `finish`,
 * `pause`, `start`, `edit`, `delete` — never the primary plan's `create`). A row with `materials === null` (no map entry at all), or with `materials: []` and no task-level operation
 * block, stays unrecognised and is never written.
 */
export function unrecognisedBecause(row) {
    const reasons = [];
    const hasTaskOps = row.operations !== null && Object.keys(row.operations).length > 0 && !Object.hasOwn(row.operations, 'create');
    if (row.materials === null) reasons.push('the answer carries no assistTaskMaterialInfoMap entry for it');
    else if (row.materials.length === 0 && !hasTaskOps) reasons.push('its material list is empty');
    if (!TASK_MODES.includes(row.mode.code)) reasons.push(`its smartBidType is ${row.mode.code ?? 'absent'}, neither 0 (控成本追投) nor 7 (放量追投)`);
    return reasons.length ? reasons.join('; ') : null;
}

/** Unix seconds (digits) as Beijing text, or null. */
const timeText = (digits) => (digits === null ? null : beijingTime(digits));

/**
 * The projection of one task row (`entry` as heatPage builds it): see the header, point 5. `metrics` are the asked metrics ({ name, key, label, unit }).
 */
export function taskRow(entry, metrics, what = '素材追投任务', { strictNumbers = false } = {}) {
    const { ad } = entry;
    const at = `task ${ad.id}`;
    const smartBidType = codeOf(ad, 'smartBidType', at, what);
    const externalAction = codeOf(ad, 'externalAction', at, what);
    const deepExternalAction = codeOf(ad, 'deepExternalAction', at, what);
    const deepBidType = codeOf(ad, 'deepBidType', at, what);
    const budget = digitsOf(ad, 'budget', at, what);
    const bid = digitsOf(ad, 'bid', at, what);
    const goal = ad.ecpRoi2Goal;
    if (present(goal) && typeof goal !== 'number' && !(typeof goal === 'string' && /^\d+(\.\d+)?$/.test(goal))) throw mismatch(what, `${at}: "ecpRoi2Goal" is ${kindOf(goal)}, not a number`);
    const startTime = digitsOf(ad, 'startTime', at, what);
    const endTime = digitsOf(ad, 'endTime', at, what);
    const createTime = digitsOf(ad, 'createTime', at, what);
    const code = goalCode({ smartBidType, externalAction, deepExternalAction, deepBidType });
    const { metrics: numbers, unmatchedKeys, statsSent, missing } = metricsOf(entry.stats, metrics, at, what, { strict: strictNumbers });
    const { operations, editOperation } = operationsOf(ad, at, what);
    const row = {
        id: ad.id, name: textOf(ad, 'name', at, what),
        status: heatStatus(codeOf(ad, 'adDeliveryType', at, what), smartBidType),
        mode: { code: smartBidType, name: smartBidType === MODES.custom.code ? MODES.custom.words : smartBidType === MODES.nobid.code ? MODES.nobid.words : null },
        goal: { externalAction, deepExternalAction, deepBidType, code, name: code !== null && Object.hasOwn(GOALS, code) ? GOALS[code] : null },
        budgetYuan: budget === null ? null : unitsToYuan(budget),
        bidYuan: bid === null || bid === '0' ? null : unitsToYuan(bid),
        ecpRoi2Goal: present(goal) ? goal : null,
        startTime: startTime ?? null, startTimeText: timeText(startTime),
        endTime: endTime ?? null, endTimeText: timeText(endTime),
        createTime: createTime ?? null, createTimeText: timeText(createTime),
        longRunning: smartBidType === MODES.custom.code ? true : smartBidType === MODES.nobid.code ? false : null,
        materials: materialsOf(entry.materialList, at, what),
        metrics: numbers,
        ...(unmatchedKeys.length ? { unmatchedMetricKeys: unmatchedKeys } : {}),
        ...(statsSent ? (missing.length ? { metricsUnknown: missing } : {}) : { statsSent: false, metricsUnknown: missing }),
        operations, editOperation,
    };
    const why = unrecognisedBecause(row);
    row.recognised = why === null;
    if (why !== null) row.notRecognisedBecause = why;
    return row;
}

/** The row of --raw: the task as sent and its entry of each map, untouched. */
export const rawTaskRow = (entry) => ({ ad: entry.ad, materialList: entry.materialList ?? null, stats: entry.stats ?? null, suggestedRoi2Goal: entry.suggestedRoi2Goal ?? null });

// ---------------------------------------------------------------------------------------------------------------------------------------
// The configuration

/** The request of the column configuration, in the captured form (notes E): the module id alone in the body, the account in the query. */
export function configRequest(account, moduleId = MODULE_ID) {
    if (moduleId !== MODULE_ID && moduleId !== OVERALL_MODULE_ID) throw new TypeError('configRequest: moduleId is MODULE_ID or OVERALL_MODULE_ID');
    return buildRequest({ site: SITES.qianchuan, method: 'POST', path: CONFIG_PATH, query: accountQuery(account), body: { ModuleId: moduleId } });
}

/**
 * The configuration answer as the page reads it (see the header, point 2): { moduleId, dataSetKey, metrics: Map(name → { name, key, label, unit, unitCode, group }), order: [names],
 * selected: [names], skipped }. `data.ModuleInfo.ModuleId` must be the module asked for, `DataSetInfo.Identifier` non-empty text, `DataSetGroupInfos` a list; an entry is a metric when it
 * carries a MetricItemInfo object, and its `Name` must then be a metric name (METRIC_NAME) — other entries (a dimension, a name of another form) are counted in `skipped` and cannot be asked for.
 */
export function heatConfigFrom(json, what = '素材追投列配置 getUserConfAndDataSet', moduleId = MODULE_ID) {
    const data = objectField(json, 'data', what);
    const info = objectField(data, 'ModuleInfo', what);
    if (String(info.ModuleId ?? '') !== moduleId) throw mismatch(what, `"ModuleInfo.ModuleId" is ${typeof info.ModuleId === 'string' ? 'another module' : kindOf(info.ModuleId)}, not the module asked for (${moduleId})`);
    const ds = objectField(info, 'DataSetInfo', what);
    if (typeof ds.Identifier !== 'string' || ds.Identifier.trim() === '') throw mismatch(what, `"DataSetInfo.Identifier" is ${kindOf(ds.Identifier)}, not the dataset key`);
    const groups = ds.DataSetGroupInfos;
    if (!Array.isArray(groups)) throw mismatch(what, `"DataSetInfo.DataSetGroupInfos" is ${kindOf(groups)}, not a list`);
    const metrics = new Map();
    let skipped = 0;
    const queue = [...groups];
    while (queue.length) {
        const g = queue.shift();
        if (!isObject(g)) throw mismatch(what, `a group of DataSetGroupInfos is ${kindOf(g)}, not an object`);
        const list = g.MetricOrDimension;
        if (present(list) && !Array.isArray(list)) throw mismatch(what, `"MetricOrDimension" of group ${typeof g.GroupKey === 'string' ? g.GroupKey : '?'} is ${kindOf(list)}, not a list`);
        for (const m of list ?? []) {
            if (!isObject(m)) throw mismatch(what, `an entry of MetricOrDimension is ${kindOf(m)}, not an object`);
            if (typeof m.Name !== 'string' || m.Name === '') throw mismatch(what, `an entry of MetricOrDimension has "Name" ${kindOf(m.Name)}, not text`);
            const item = m.MetricItemInfo;
            if (!isObject(item) || !METRIC_NAME.test(m.Name)) { skipped += 1; continue; }
            if (present(m.NameZh) && typeof m.NameZh !== 'string') throw mismatch(what, `metric ${m.Name}: "NameZh" is ${kindOf(m.NameZh)}, not text`);
            if (present(item.Unit) && !Number.isSafeInteger(item.Unit)) throw mismatch(what, `metric ${m.Name}: "MetricItemInfo.Unit" is ${kindOf(item.Unit)}, not a whole number`);
            const unitCode = item.Unit ?? null;
            // the page keys the map by Name, the last entry winning (index~168 @10577 `u.reduce((e,t)=>({...e,[t.Name]:t}))`)
            metrics.delete(m.Name);
            metrics.set(m.Name, {
                name: m.Name, key: camelCase(m.Name), label: m.NameZh ?? null, unitCode,
                unit: unitCode !== null && Object.hasOwn(UNIT_NAMES, unitCode) ? UNIT_NAMES[unitCode] : null, group: typeof g.GroupKey === 'string' ? g.GroupKey : null,
            });
        }
        if (present(g.Groups)) {
            if (!Array.isArray(g.Groups)) throw mismatch(what, `"Groups" of a group is ${kindOf(g.Groups)}, not a list`);
            queue.unshift(...g.Groups);
        }
    }
    if (metrics.size === 0) throw mismatch(what, 'the configuration lists no metric (the captured one lists 34)');
    const selects = info.SelectInfos;
    if (present(selects) && !Array.isArray(selects)) throw mismatch(what, `"ModuleInfo.SelectInfos" is ${kindOf(selects)}, not a list`);
    const selected = (selects ?? []).map((s) => (isObject(s) && typeof s.SelectMetricsOrDimension === 'string' ? s.SelectMetricsOrDimension : null)).filter((s) => s !== null);
    return { moduleId, dataSetKey: ds.Identifier, metrics, order: [...metrics.keys()], selected, skipped };
}

/** One read of the configuration (see configRequest / heatConfigFrom). */
export async function readHeatConfig(t, account, moduleId = MODULE_ID) {
    const what = '素材追投列配置 getUserConfAndDataSet';
    return heatConfigFrom(await readJson(t, SITES.qianchuan, configRequest(account, moduleId), { what }), what, moduleId);
}

/**
 * The metrics a request asks for, checked against the configuration: `requested` null → DEFAULT_METRICS (one the configuration does not list is SCHEMA_MISMATCH: the configuration changed);
 * ['all'] → every metric it lists, in its order; otherwise the names given (one it does not list is a usage error when `given`, SCHEMA_MISMATCH when not). Returns [{ name, key, label, unit, unitCode }].
 */
export function resolveMetrics(config, requested, { given = false } = {}) {
    const names = requested === null || requested === undefined ? [...DEFAULT_METRICS] : requested.length === 1 && requested[0] === 'all' ? [...config.order] : [...requested];
    const unknown = names.filter((n) => !config.metrics.has(n));
    if (unknown.length) {
        const words = `${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}`;
        if (given) throw usageError(`--metrics: the tab's column configuration does not list ${words} (nothing was asked for the task list)`, `The metrics it lists: ${config.order.join(', ')}.`);
        throw mismatch('素材追投列配置 getUserConfAndDataSet', `the configuration no longer lists the default metric${unknown.length > 1 ? 's' : ''} ${words}`);
    }
    if (names.length > MAX_METRICS) throw usageError(`--metrics: at most ${MAX_METRICS} metrics`);
    return names.map((n) => { const m = config.metrics.get(n); return { name: m.name, key: m.key, label: m.label, unit: m.unit, unitCode: m.unitCode }; });
}

/** --metrics as given: 'all', or a comma list of metric names (METRIC_NAME), no duplicates — checked before anything is opened; null when not given. */
export function metricsOption(opts) {
    if (opts.metrics === undefined) return null;
    if (typeof opts.metrics !== 'string' || opts.metrics.trim() === '') throw usageError('--metrics needs "all" or a comma list of metric names');
    const names = opts.metrics.split(',').map((s) => s.trim());
    if (names.includes('all')) {
        if (names.length > 1) throw usageError('--metrics all stands alone');
        return ['all'];
    }
    const bad = names.filter((n) => !METRIC_NAME.test(n));
    if (bad.length) throw usageError(`--metrics: ${JSON.stringify(bad[0].slice(0, 40))} is not a metric name (lower-case letters, digits and underscores, as the configuration spells them)`);
    const dup = names.filter((n, i) => names.indexOf(n) !== i);
    if (dup.length) throw usageError(`--metrics names ${dup[0]} twice`);
    if (names.length > MAX_METRICS) throw usageError(`--metrics: at most ${MAX_METRICS} metrics`);
    return names;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// The list

/** The list body of one page (see the header, point 3): the builder's keys in the builder's order, nothing the serialiser would drop. Optional `taskIds` (AssistTaskFilter.AssistTaskIDs) and `search` (Params.SearchFilter { Type: 1, Keyword }) were verified read-only against the real platform on 2026-12-03. */
export function heatListBody({ aavid, dataSetKey, planId, day, smartBidType = null, statusFilter = null, spent = null, taskIds = null, search = null, metrics, page, pageSize, form = 'vue' }) {
    if (form !== 'vue' && form !== 'react') throw new TypeError('heatListBody: form is vue (全域 detail) or react (乘方 detail)');
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('heatListBody: planId must be a plan id as text');
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new TypeError('heatListBody: day must be YYYY-MM-DD');
    if (typeof dataSetKey !== 'string' || dataSetKey === '') throw new TypeError('heatListBody: dataSetKey must be text');
    if (smartBidType !== null && !Object.values(MODES).some((m) => m.code === smartBidType)) throw new TypeError('heatListBody: smartBidType is 0, 7 or null');
    if (statusFilter !== null && !Object.values(STATUS_FILTERS).some((s) => s.code === statusFilter)) throw new TypeError('heatListBody: statusFilter is not a value the tab sends');
    if (spent !== null && !Object.hasOwn(SPENT, spent)) throw new TypeError('heatListBody: spent is yes, no or null');
    if (taskIds !== null && (!Array.isArray(taskIds) || taskIds.length === 0 || taskIds.some((id) => typeof id !== 'string' || !ID.test(id)))) {
        throw new TypeError('heatListBody: taskIds must be a non-empty list of task ids as text, or null');
    }
    if (search !== null && (typeof search !== 'string' || search === '')) throw new TypeError('heatListBody: search must be non-empty text, or null');
    if (!Array.isArray(metrics) || metrics.length === 0 || metrics.some((m) => typeof m !== 'string' || !METRIC_NAME.test(m)) || new Set(metrics).size !== metrics.length) {
        throw new TypeError('heatListBody: metrics must be distinct metric names, at least one');
    }
    if (!Number.isSafeInteger(page) || page < 1 || !PAGE_SIZES.includes(pageSize)) throw new TypeError(`heatListBody: page is a whole number of 1 or more, pageSize one of ${PAGE_SIZES.join(', ')}`);
    const adFilter = { MarGoal: MAR_GOAL_LIVE };
    if (smartBidType !== null) adFilter.SmartBidType = smartBidType;
    if (statusFilter !== null) adFilter.AdStatusFilterType = statusFilter;
    adFilter.DataTimeRange = { StartTime: `${day} 00:00:00`, EndTime: `${day} 23:59:59` };
    adFilter.AssistTaskFilter = { PrimaryAID: planId, AssistTaskScene: SCENE_MATERIAL_HEAT, ...(taskIds === null ? {} : { AssistTaskIDs: [...taskIds] }) };
    const params = {
        SophonxDataSetKey: dataSetKey, AdFilter: adFilter, OrderBy: { Type: 2, Field: 'create_time' }, PageParams: { Page: page, PageSize: pageSize },
        Metrics: [...metrics], ListAdsModules: [...LIST_MODULES],
    };
    if (spent !== null) params.HavingFilter = { IsZero: SPENT[spent], Metric: COST_METRIC };
    if (search !== null) params.SearchFilter = { Type: 1, Keyword: search };
    // 乘方详情页（React）实抓：{ UseNewChain, Params }，不带 _origin_ajax_ 与 body 内 aavid
    return form === 'react' ? { UseNewChain: true, Params: params } : { _origin_ajax_: 1, UseNewChain: true, Params: params, aavid };
}

/**
 * One list answer (see the header, point 4): { rows: [{ ad, materialList, stats, suggestedRoi2Goal }], total (null when the answer carries none), moduleErrors }. `data` an object, `adInfos`
 * a list of rows each with a string-of-digits `id`; `pagination` absent or an object whose `totalNum`, when present, is a count; the three maps absent / null or objects. More rows than the
 * answer's own total is kept (the total may lag a write; readList says the listing is not complete). Nothing else of a row is read here (taskRow reads it).
 */
export function heatPage(json, what) {
    const data = objectField(json, 'data', what);
    const ads = rowsField(data, 'adInfos', what, { id: 'id' });
    const pagination = data.pagination;
    if (present(pagination) && !isObject(pagination)) throw mismatch(what, `"pagination" is ${kindOf(pagination)}, not an object`);
    let total = null;
    if (isObject(pagination) && present(pagination.totalNum)) {
        total = reportedTotal(pagination.totalNum);
        if (total === null) throw mismatch(what, `"pagination.totalNum" is ${kindOf(pagination.totalNum)}, not a row count`);
    }
    const maps = {};
    for (const key of ['adStatsMap', 'assistTaskMaterialInfoMap', 'suggestedRoi2GoalMap']) {
        const v = data[key];
        if (present(v) && !isObject(v)) throw mismatch(what, `"${key}" is ${kindOf(v)}, not an object`);
        maps[key] = isObject(v) ? v : null;
    }
    // More rows than the answer's own total is NOT refused here: the totals of 千川 lag behind a write (paging.mjs rule 5: 73 rows against a total of 72), and in a live session every new
    // task would make the listing fail while a task spends. readList marks such a listing not complete (totalExceeded) and keeps the rows.
    const rows = ads.map((ad, i) => {
        if (!isObject(ad)) throw mismatch(what, `row ${i} is ${kindOf(ad)}, not an object`);
        if (typeof ad.id !== 'string' || !ID.test(ad.id)) throw mismatch(what, `row ${i}: "id" is ${kindOf(ad.id)}, not a string of digits`);
        const entryOf = (map) => (map !== null && Object.hasOwn(map, ad.id) ? map[ad.id] : undefined);
        return { ad, index: i, materialList: entryOf(maps.assistTaskMaterialInfoMap), stats: entryOf(maps.adStatsMap), suggestedRoi2Goal: entryOf(maps.suggestedRoi2GoalMap) };
    });
    const moduleErrors = isObject(data.moduleErrors) && Object.keys(data.moduleErrors).length ? data.moduleErrors : null;
    return { rows, total, moduleErrors };
}

/** Why a plan's 素材追投 tab is not the one this tool reads (NOT_MODELLED), or null. `state` is plan-state.mjs planStateFrom's. */
export function heatPlanProblem(state, { allowOverall = false } = {}) {
    if (state.marGoal !== MAR_GOAL_LIVE) return `plan ${state.id} is not a 推直播间 plan (marGoal ${state.marGoal}): its 素材追投 tab has other columns and requests, which were not read`;
    if (state.adlabScene === 1 && allowOverall) return null;
    if (state.adlabScene === 1) return `plan ${state.id} is a 乘方推直播间 plan (adlabScene 1): its 素材追投 task list is read (qianchuan heat-tasks), but this write's request on the 乘方 detail page was never captured`;
    return null;
}

/** The plan this tab belongs to: one GET of its detail, refused (NOT_MODELLED) when it is not a 全域 推直播间 plan. */
export async function readHeatPlan(t, account, planId, { allowOverall = false } = {}) {
    const state = await readPlanState(t, account, planId);
    const problem = heatPlanProblem(state, { allowOverall });
    if (problem !== null) throw new DyError('NOT_MODELLED', `${problem}; nothing was asked for its task list`, { hint: 'Writes on 素材追投 tasks cover 全域推广 · 推直播间 plans only; a 乘方推直播间 plan\'s tasks can be read with qianchuan heat-tasks (do the write in the page).' });
    return state;
}

/** The plan's facts a result shows. */
export const planFacts = (state) => ({ id: state.id, name: state.name, marGoal: state.marGoal, adlabScene: state.adlabScene, scene: state.scene, deleted: state.deleted, smartBidType: state.smartBidType });

/** See THE READER'S CONTRACT in the header. */
export async function readHeatTasks(t, account, {
    planId, day, status = null, mode = null, spent = null, taskIds = null, search = null, metrics = null, metricsGiven = false, pageSize = DEFAULT_PAGE_SIZE, limit = null, maxPages = 10, raw = false,
    config = null, plan = null, strictNumbers = false, allowOverall = false, [LIST_OUTPUT]: output = null,
} = {}) {
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('readHeatTasks: planId must be a plan id as text');
    if (status !== null && !Object.hasOwn(STATUS_FILTERS, status)) throw new TypeError('readHeatTasks: status is a key of STATUS_FILTERS or null');
    if (mode !== null && !Object.hasOwn(MODES, mode)) throw new TypeError('readHeatTasks: mode is custom, nobid or null');
    const site = SITES.qianchuan;
    const state = plan ?? await readHeatPlan(t, account, planId, { allowOverall });
    if (plan !== null && heatPlanProblem(plan, { allowOverall }) !== null) throw new TypeError('readHeatTasks: the plan given is not a 推直播间 plan this reader takes');
    const moduleId = heatModuleOf(state);
    const conf = config ?? await readHeatConfig(t, account, moduleId);
    if (conf.moduleId !== moduleId) throw new TypeError('readHeatTasks: the config given is not the one of this plan\'s scene');
    const form = moduleId === OVERALL_MODULE_ID ? 'react' : 'vue';
    const asked = resolveMetrics(conf, metrics, { given: metricsGiven });
    const names = asked.map((m) => m.name);
    const notes = [];
    let reported = false;
    const name = `计划 ${planId} 的素材追投任务 ${day}`;
    const byId = new Map();
    // the ids in the order the pages gave them (the pages are read one after another): with a `limit`, what is counted and said below is about the rows RETURNED, not the whole page read
    const order = [];
    const list = await readList({
        name, pageSize, limit, maxPages, firstPage: 1, confirmEnd: true,
        ...(output ? { [LIST_OUTPUT]: output } : {}),
        readPage: async (page, size) => {
            const what = `${name} page ${page}`;
            const request = buildRequest({
                site, method: 'POST', path: LIST_PATH, query: accountQuery(account),
                body: heatListBody({
                    aavid: account.aavid, dataSetKey: conf.dataSetKey, planId, day, smartBidType: mode === null ? null : MODES[mode].code,
                    statusFilter: status === null ? null : STATUS_FILTERS[status].code, spent, taskIds, search, metrics: names, page, pageSize: size, form,
                }),
            });
            const answer = heatPage(await readJson(t, site, request, { what }), what);
            // The one contradiction of membership the answer can show: the plan itself among its own tasks — AssistTaskFilter was not honoured, and nothing may be judged on this listing.
            if (answer.rows.some((entry) => entry.ad.id === planId)) {
                throw mismatch(what, `the answer lists the plan ${planId} itself among its 素材追投 tasks: the platform did not apply AssistTaskFilter { PrimaryAID, AssistTaskScene: 2 } (this listing could hold any ad of the account)`);
            }
            if (answer.total !== null) reported = true;
            if (answer.moduleErrors) notes.push(`page ${page}: the answer's moduleErrors names ${Object.keys(answer.moduleErrors).slice(0, 10).join(', ')}`);
            for (const entry of answer.rows) {
                const row = taskRow(entry, asked, what, { strictNumbers });
                byId.set(entry.ad.id, { row, raw: rawTaskRow(entry) });
                order.push(entry.ad.id);
            }
            return { list: answer.rows, total: answer.total };
        },
        rowKey: (entry) => entry.ad.id,
        project: (entry) => (raw ? byId.get(entry.ad.id).raw : byId.get(entry.ad.id).row),
    });
    if (!reported && list.returned > 0) notes.push('the answer carried no pagination.totalNum: the listing ends on a page with fewer rows than the page size, and "complete" rests on that alone');
    if (list.totalExceeded) notes.push(`the answer's own total (${list.totalExceeded.reported}) is below the rows it gave (${list.totalExceeded.returned}): 千川 totals lag behind a write, so the listing is kept and called not complete`);
    // `byId` keeps every row read (a write finds its target there; the writes give no limit); the counts and the notes are of the returned rows.
    const entries = limit ? [...new Set(order.slice(0, limit))].map((id) => byId.get(id)) : [...byId.values()];
    const emptyMaterialRecognised = entries.filter((e) => e.row.recognised && Array.isArray(e.row.materials) && e.row.materials.length === 0).length;
    if (emptyMaterialRecognised) {
        notes.push(`${emptyMaterialRecognised} recognised task${emptyMaterialRecognised > 1 ? 's carried' : ' carried'} an empty material list (assistTaskMaterialInfoMap[id] = [], transient Module 30 behaviour) and ${emptyMaterialRecognised > 1 ? 'were' : 'was'} confirmed by assistTaskInfoMap["2"].operation`);
    }
    const unrecognised = entries.filter((e) => !e.row.recognised).map((e) => e.row.id);
    if (unrecognised.length) {
        notes.push(`NOT A 素材追投 TASK AS THE TAB KNOWS ONE: ${unrecognised.length} row${unrecognised.length > 1 ? 's' : ''} of the answer (${unrecognised.slice(0, 5).join(', ')}${unrecognised.length > 5 ? ' …' : ''}) `
            + 'lack their own material list entry (or task operation flags) or a smartBidType of 0 / 7 — the answer names no primary plan for a row, so they may be ads the AssistTaskFilter did not keep out; '
            + 'they are listed (recognised false, notRecognisedBecause) and the listing is not called complete; no write touches them');
    }
    const withoutStats = entries.filter((e) => e.row.statsSent === false).length;
    if (withoutStats) notes.push(`${withoutStats} task${withoutStats > 1 ? 's have' : ' has'} no entry in adStatsMap: ${withoutStats > 1 ? 'their' : 'its'} numbers are UNKNOWN (known false), not zero`);
    const cellsMissing = entries.filter((e) => e.row.statsSent !== false && Array.isArray(e.row.metricsUnknown)).length;
    if (cellsMissing) notes.push(`${cellsMissing} task${cellsMissing > 1 ? 's lack' : ' lacks'} a cell for some asked metric (metricsUnknown): absent is unknown, not zero`);
    const incompleteBecause = [
        ...(list.complete ? [] : ['the listing was not read to its end, or its rows and its total disagree']),
        ...(unrecognised.length ? [`${unrecognised.length} row(s) are not 素材追投 tasks as the tab knows them`] : []),
    ];
    return {
        plan: planFacts(state), config: conf, metrics: asked,
        request: {
            status: status === null ? null : { name: status, code: STATUS_FILTERS[status].code },
            mode: mode === null ? null : { name: mode, code: MODES[mode].code },
            spent, day,
            ...(taskIds === null ? {} : { taskIds: [...taskIds] }),
            ...(search === null ? {} : { search }),
        },
        total: list.total, totalReported: reported, returned: list.returned, complete: list.complete && unrecognised.length === 0, readToEnd: list.complete, pages: list.pages,
        ...(incompleteBecause.length ? { incompleteBecause } : {}),
        ...(unrecognised.length ? { unrecognised } : {}), tasksWithoutStats: withoutStats,
        ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}), ...(list.totalExceeded ? { totalExceeded: list.totalExceeded } : {}),
        rows: list.rows, byId, notes,
    };
}

/**
 * Whether an answer refuses every task of the write by name: data.results holds, for each of `ids`, an entry with flag false naming it, and no entry with flag true. Such a write applied
 * nothing (the page's own reading: index~144 @8725), so the read-back of a write is not waited for. Anything else — no results, an entry without an id, a flag true — is not that.
 */
export function refusedByFlags(data, ids) {
    const rows = Array.isArray(data?.results) ? data.results : null;
    if (rows === null || rows.length === 0) return false;
    if (rows.some((r) => r === null || typeof r !== 'object' || r.flag !== false)) return false;
    const named = new Set(rows.map((r) => String(r.object?.objectId ?? '')));
    return ids.every((id) => named.has(id));
}

/**
 * The tasks of the write an answer refuses BY NAME: the ids of `ids` that an entry of data.results names with flag false (and none names with flag true). A write of several tasks the platform
 * answers per task applied nothing to these, so the read-back does not wait for them (the others are still waited for). Never a judgement: the base judges the answer (parseOperationAnswer).
 */
export function refusedIdsByFlags(data, ids) {
    const rows = Array.isArray(data?.results) ? data.results.filter((r) => r !== null && typeof r === 'object') : [];
    const named = (flag) => new Set(rows.filter((r) => r.flag === flag).map((r) => String(r.object?.objectId ?? '')));
    const no = named(false);
    const yes = named(true);
    return new Set(ids.filter((id) => no.has(id) && !yes.has(id)));
}

/**
 * Why a write target is not in the listing, in what is known: never "not this plan's task" — a task created seconds ago may not be listed yet, and the day window may leave one out. On a listing
 * that was not read to its end (readToEnd false) it says the listing is incomplete.
 */
export function notListedReason(taskId, planId, listing) {
    const again = 'read qianchuan heat-tasks --id <the plan> --status all-including-deleted again shortly';
    if (listing.readToEnd) {
        return `task ${taskId} is not in plan ${planId}'s 素材追投 task list as read now (every status, the deleted ones included): another plan's task, or not listed yet; nothing was sent — ${again}`;
    }
    return `task ${taskId} is not in the rows read of plan ${planId}'s 素材追投 task list, and the listing is incomplete (${listing.returned} rows; `
        + `${(listing.incompleteBecause ?? ['not read to its end']).join('; ')}): nothing was sent — ${again}`;
}

/** Why a write does not touch a listed row that is not a 素材追投 task as the tab knows one (see unrecognisedBecause), or null. */
export function unrecognisedReason(taskId, row) {
    if (row.recognised) return null;
    return `the row of ${taskId} is not a 素材追投 task as the tab knows one (${row.notRecognisedBecause}); the answer names no primary plan for a row, so this tool does not write it: nothing was sent`;
}

/** The entry of a listing for one task id, or null. */
export const findHeatTask = (listing, taskId) => listing.byId.get(taskId) ?? null;

// ---------------------------------------------------------------------------------------------------------------------------------------
// What the three commands say

/** The availability paragraph of the three commands (the four levels; see docs/MODULE-MAP.md section 12). */
export const HEAT_AVAILABILITY_HELP = `
Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the
调控 tab's front-end code reads; (3) real execution authorized: NO; (4) really run and read back: NO. Evidence grade B for the task list, its numbers and every write (uni-pmc as served
2026-11-25: the 调控 tab's own code, cited in the source; no request of it was seen on the wire and no answer captured — the account never had a 推直播间 plan); grade A for the column
configuration only (one real answer captured 2026-11-25: the dataset key and the metric names). A result that a read-back cannot confirm is ACCEPTED_UNVERIFIED or INDETERMINATE, never
VERIFIED_SUCCESS.
`;
