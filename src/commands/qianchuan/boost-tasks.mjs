// `qianchuan boost-tasks`: the 一键起量 tasks of ONE 全域推广 plan — read only.
//
// First reads the plan's detail (GET /ad/api/creation/v1/ad/ad-detail-plus?adid=<id>) to tell a 推直播间 plan (marGoal 2) apart from a 推商品 plan (marGoal 1):
//
// 1. 推直播间 PLAN (全域, marGoal 2, adlabScene !== 1) — EVIDENCE GRADE A (captured 2026-12-02 and 2026-12-07):
//    Live plans' 一键起量 tasks do NOT appear in the legacy get-ad-lab-interfere-list endpoint (which returns empty for them) and do NOT appear in ad-detail-plus's assistTaskInfoMap.
//    The page's 「调控 → 一键调速」 tab reads them via:
//      POST /ad/api/pmc/v1/uni-promotion/ad/list-required?aavid&gfversion
//      { _origin_ajax_: 1, UseNewChain: true,
//        Params: { SophonxDataSetKey: "live_roi2_onekeyspeed",
//                  AdFilter: { MarGoal: 2, DataTimeRange: { StartTime: "<day> 00:00:00", EndTime: "<day> 23:59:59" },
//                              AssistTaskFilter: { PrimaryAID: "<plan id>", AssistTaskScene: 1 } },
//                  OrderBy: { Type: 2, Field: "create_time" }, PageParams: { Page, PageSize: 10 },
//                  Metrics: [..14 default metrics of ModuleId 7493424502594420774..], ListAdsModules: [10, 31] },
//        aavid }
//    DataTimeRange selects the day of the per-task metrics in data.adStatsMap (default today, Beijing time); data.adInfos itself lists all 一键起量 tasks of the plan ordered by create_time desc
//    (verified 2026-12-07: tasks from earlier days appear alongside today's task). Paged by Page 1..totalPage (PageSize 10, the page's own captured size) up to --max-pages.
//    Each row carries id, name, status (adDeliveryType / adDeliveryName / running / ended / deleted / failed; ended codes 51/12/56, deleted 4, failed 41 调控失败; note: no running row has been captured yet, so running is
//    inferred from non-ended non-deleted non-failed codes), adOptType, smartBidType, budgetUnits (1/100000 yuan) & budgetYuan, durationSeconds / durationHours (computed from endTime - startTime, because inline
//    duration edits update endTime while dailyDeliverySeconds stays at the initial value), startTime / endTime / createTime / modifyTime (Unix seconds + Beijing text), externalAction /
//    externalActionName / target (buy 169 | popularity 492), per-day metrics (absent is unknown, never zero), operations (assistTaskInfoMap["1"].operation), editOperation and budgetEditOperation.
//    A 乘方 live plan (adlabScene 1) reads the 乘方 detail page's list (dataset overall_live_roi2_onekeyspeed, captured 2026-12-15: same body, 17 metrics, no _origin_ajax_ / aavid in the body).
//    一键控量 (slow) tasks are not in this list.
//
// 2. 推商品 PLAN (marGoal 1, or other non-live plan) — EVIDENCE GRADE B:
//    Read from the plan table app's front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-09-30); NO REQUEST HAS BEEN CAPTURED and no non-empty answer has been seen:
//      POST /ad/api/data/agw/uni/prom/get-ad-lab-interfere-list?aavid&gfversion
//      { AdID: "<plan id>", InterfereType: 1, OrderBy: { Field: "start_time", Type: 2 }, PageParams: { Page, PageSize }, StartTimeRange?: { StartTime: "<day> 00:00:00", EndTime: "<day> 23:59:59" } }
//    Without --date: asks for the newest task alone (PageSize 1, no range), then lists its start day in full (PageSize 100, page after page until Pagination.TotalPage).
//    The HTTP form has not been sampled (note: ad-detail-plus previously answered an empty 200 without the page signature for campaign-detail).

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { beijingDate, beijingTime, dateOption, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    LIVE_RAISE_DATASET, LIVE_RAISE_METRIC_META, LIVE_RAISE_PAGE_SIZE, OVERALL_LIVE_RAISE_DATASET, OVERALL_LIVE_RAISE_METRIC_META, LIVE_TARGETS, PATHS, interfereAnswer, interfereBody, readLatestInterfere, readLiveRaiseTasks, readPost, unitsYuan,
} from './boost-common.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch } from './common.mjs';
import { ID_HINT } from './plan-common.mjs';
import { MAR_GOAL_LIVE, isOverallPlan, readPlanState } from './plan-state.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';

/** The front end's RaiseTarget enum for get-ad-lab-interfere-list (uni-pmc index~158.c8810c57.js @24200, module 656068 `tD`). */
export const RAISE_TARGETS = Object.freeze({ 0: 'UnKnow', 1: 'LiveRoomBuy', 2: 'LiveRoomHeat' });
/** The page's own words for the RaiseTarget codes both of its maps agree on (1 购买 / 2 人气 in the data view, 直播间购买 / 直播间人气 in the older stop dialog). */
export const RAISE_TARGET_LABELS = Object.freeze({ 1: '购买 (直播间购买)', 2: '人气 (直播间人气)' });

const PRODUCT_PAGE_SIZE = 100;
const LIVE_TARGET_BY_ACTION = new Map(
    Object.entries(LIVE_TARGETS).map(([name, info]) => [info.externalAction, Object.freeze({ name, label: info.label })]),
);

export const options = {
    id: { type: 'string' }, date: { type: 'string' }, 'max-pages': { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan boost-tasks — the 起量任务 of one 全域推广 plan: start, end, extra budget (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-campaigns (推商品) or qianchuan uni-live-campaigns (推直播间)
  --date <date>        YYYY-MM-DD: for a 推直播间 plan, the day of per-task metrics (DataTimeRange; default today Beijing time — the list itself returns all 一键起量 tasks of the plan, newest first);
                       for a 推商品 plan, the day to list (default: the day of the plan's newest task, as the page's data panel does)
  --max-pages <n>      pages to read (default 3; ${LIVE_RAISE_PAGE_SIZE} entries/page for a 推直播间 plan, ${PRODUCT_PAGE_SIZE} entries/page for a 推商品 plan)
  --raw                the entries as the platform sent them (no projection)
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

First reads the plan's detail (GET /ad/api/creation/v1/ad/ad-detail-plus?adid=<id>) to determine whether the plan is a 推直播间 or 推商品 plan.

1. 推直播间 plan (marGoal 2; 全域, and 乘方 adlabScene 1 via dataset overall_live_roi2_onekeyspeed captured 2026-12-15) — EVIDENCE GRADE A (captured 2026-12-02 / 2026-12-07 / 2026-12-15):
   Reads the plan detail's 「调控 → 一键调速」 list: POST ${PATHS.listRequired} (UseNewChain: true, SophonxDataSetKey: "${LIVE_RAISE_DATASET}", AssistTaskScene: 1, ListAdsModules: [10, 31], PageSize: ${LIVE_RAISE_PAGE_SIZE},
   newest first). Each row: id, name, status { code, name, running, ended, deleted, failed } (ended codes 51 / 12 / 56, deleted 4, failed 41; no running row was captured yet, so running is inferred from other codes),
   adOptType, smartBidType, budgetUnits (1/100000 yuan, digits) and budgetYuan, durationSeconds and durationHours (endTime - startTime), startTime / endTime / createTime / modifyTime (Unix seconds and
   Beijing text), externalAction / externalActionName / target (buy 169 | popularity 492), per-day metrics for --date (absent is unknown, never zero), operations (assistTaskInfoMap["1"].operation),
   editOperation and budgetEditOperation. A 一键控量 task of a live plan is not in this list.

2. 推商品 plan (marGoal 1) — EVIDENCE GRADE B (read from front-end code; no request of this path has been captured and no non-empty answer seen):
   Reads the plan table's data panel: POST ${PATHS.interfereList} { AdID, InterfereType: 1, OrderBy, PageParams, StartTimeRange }. Without --date the newest task is asked for first (PageSize 1) and
   its start day is listed in full, page after page until the platform's own page count. Each entry: startTime and endTime (text, as the platform sent them), budgetUnits (1/100000 yuan, digits)
   and budgetYuan, raiseTarget (the platform's code) and its front-end name, and childAdId when the platform sends a ChildAdID (with raiseTargetLabels for 1 购买 (直播间购买), 2 人气 (直播间人气)).
   An empty result means "the platform lists no 起量任务 for this plan (on that day)".

An answer of another shape is SCHEMA_MISMATCH, never "no tasks". The HTTP form has not been sampled (note: ad-detail-plus previously answered an empty 200 without the page signature for campaign-detail).
`;

/** One entry of get-ad-lab-interfere-list as this command shows it (推商品 path). */
export function projectEntry(entry) {
    return {
        startTime: entry.startTime, endTime: entry.endTime, budgetUnits: entry.budgetUnits, budgetYuan: unitsYuan(entry.budgetUnits),
        raiseTarget: entry.raiseTarget, raiseTargetName: entry.raiseTarget !== null && Object.hasOwn(RAISE_TARGETS, entry.raiseTarget) ? RAISE_TARGETS[entry.raiseTarget] : null,
        ...(entry.childAdId === undefined ? {} : { childAdId: entry.childAdId }),
    };
}

/** The page's words for the RaiseTarget codes the projected rows carry, for a result (null when no row carries 1 or 2). */
export function raiseTargetLabels(rows) {
    const codes = [...new Set(rows.map((r) => r.raiseTarget).filter((c) => c === 1 || c === 2))].sort();
    return codes.length === 0 ? null : Object.fromEntries(codes.map((c) => [c, RAISE_TARGET_LABELS[c]]));
}

function formatHours(seconds) {
    if (seconds === null) return null;
    if (seconds % 3600 === 0) return String(seconds / 3600);
    return (seconds / 3600).toFixed(4).replace(/\.?0+$/, '');
}

function safeBeijingTime(seconds) {
    if (seconds === null || seconds === undefined) return null;
    const n = Number(seconds);
    if (!Number.isSafeInteger(n) || n <= 0 || n > 8.6e12) return null;
    return beijingTime(n);
}

/** One entry of a live plan's 一键调速 list (live_roi2_onekeyspeed) as this command shows it. */
export function projectLiveRaiseTask(task) {
    let durationSeconds = null;
    if (task.startTime !== null && task.endTime !== null) {
        const span = Number(BigInt(task.endTime) - BigInt(task.startTime));
        if (Number.isSafeInteger(span) && span >= 0) durationSeconds = span;
    }
    const externalAction = task.externalAction ?? null;
    const target = externalAction !== null && LIVE_TARGET_BY_ACTION.has(externalAction) ? LIVE_TARGET_BY_ACTION.get(externalAction) : null;
    const stats = task.stats ?? null;
    const ops = task.operation && Object.keys(task.operation).length > 0 ? task.operation : null;
    return {
        id: task.id,
        name: task.name,
        status: {
            code: task.deliveryType,
            name: task.deliveryName,
            running: task.running,
            ended: task.ended,
            deleted: task.deleted,
            failed: task.failed ?? false,
        },
        adOptType: task.adOptType ?? null,
        smartBidType: task.smartBidType ?? null,
        budgetUnits: task.budgetUnits,
        budgetYuan: task.budgetUnits === null ? null : unitsYuan(task.budgetUnits),
        durationSeconds,
        durationHours: formatHours(durationSeconds),
        startTime: task.startTime,
        startTimeText: safeBeijingTime(task.startTime),
        endTime: task.endTime,
        endTimeText: safeBeijingTime(task.endTime),
        createTime: task.createTime ?? null,
        createTimeText: safeBeijingTime(task.createTime),
        modifyTime: task.modifyTime ?? null,
        modifyTimeText: safeBeijingTime(task.modifyTime),
        externalAction,
        externalActionName: task.externalActionName ?? null,
        target,
        ...(stats === null ? {} : {
            metrics: stats.metrics,
            ...(stats.unmatchedKeys.length ? { unmatchedMetricKeys: stats.unmatchedKeys } : {}),
            ...(stats.statsSent ? (stats.missing.length ? { metricsUnknown: stats.missing } : {}) : { statsSent: false, metricsUnknown: stats.missing }),
        }),
        operations: ops,
        editOperation: task.editOperation ?? null,
        budgetEditOperation: task.budgetEditOperation ?? null,
    };
}

async function runLiveBoostTasks({ t, site, account, id, plan, planSummary, date, maxPages, raw, now, ctx }) {
    // 乘方推直播间计划：乘方详情页的一键调速列表（数据集 overall_live_roi2_onekeyspeed，2026-12-15 实抓），同一解析器
    const overall = isOverallPlan(plan);
    const day = date ?? beijingDate(0, now);
    const rows = [];
    const rawRows = [];
    const seenIds = new Set();
    const duplicateIds = [];
    const moduleErrors = [];
    let pages = 0;
    let total = null;
    let totalPage = null;
    let totalExceeded = null;
    let tasksWithoutStats = 0;
    let readToEnd = false;

    for (let page = 1; page <= maxPages; page += 1) {
        const answer = await readLiveRaiseTasks(t, account, id, day, { page, pageSize: LIVE_RAISE_PAGE_SIZE, strictStats: true, overall });
        pages += 1;
        if (answer.total !== null) total = answer.total;
        if (answer.totalPage !== null) totalPage = answer.totalPage;
        if (answer.moduleErrors !== null) moduleErrors.push({ page, moduleErrors: answer.moduleErrors });
        answer.tasks.forEach((task, i) => {
            if (seenIds.has(task.id)) duplicateIds.push(task.id);
            else seenIds.add(task.id);
            if (!task.stats.statsSent) tasksWithoutStats += 1;
            rows.push(projectLiveRaiseTask(task));
            if (raw) rawRows.push(answer.rawRows[i]);
        });
        if (answer.tasks.length === 0) {
            if ((totalPage !== null && page < totalPage) || (total !== null && rows.length < total)) {
                throw mismatch(`计划 ${id} 的一键调速任务列表 page ${page}`, `the platform reports ${totalPage !== null ? `${totalPage} pages` : `${total} tasks`} but page ${page} has no entries`);
            }
            readToEnd = true;
            break;
        }
        if (total !== null && rows.length > total) {
            totalExceeded = { reported: total, returned: rows.length };
        }
        if (totalPage !== null) {
            if (page >= totalPage) {
                readToEnd = total === null || rows.length >= total;
                break;
            }
        } else if (total !== null) {
            if (rows.length >= total) {
                readToEnd = true;
                break;
            }
        } else if (answer.tasks.length < LIVE_RAISE_PAGE_SIZE) {
            readToEnd = true;
            break;
        }
    }

    const notes = [];
    if (total === null) notes.push('the answer carried no pagination.totalNum, so the end of the listing rested on pagination.totalPage or a short page');
    if (totalExceeded !== null) notes.push(`the platform reported totalNum ${totalExceeded.reported} but returned ${totalExceeded.returned} rows`);
    if (total !== null && rows.length < total && totalPage !== null && pages >= totalPage) {
        notes.push(`the platform reported totalNum ${total} across ${totalPage} page(s) but returned only ${rows.length} rows`);
    }
    if (tasksWithoutStats > 0) notes.push(`adStatsMap carried no entry for ${tasksWithoutStats} of ${rows.length} task(s): their metrics read known false (never zero)`);
    if (moduleErrors.length > 0) notes.push(`the platform reported moduleErrors on ${moduleErrors.length} page(s)`);
    for (const note of notes) ctx.note?.(`note: ${note}`);

    const complete = readToEnd && duplicateIds.length === 0 && totalExceeded === null && (total === null || rows.length === total);
    return {
        result: {
            site: site.id,
            command: 'boost-tasks',
            planId: id,
            plan: planSummary,
            source: 'live-raise-list',
            day,
            window: { start: `${day} 00:00:00`, end: `${day} 23:59:59`, means: 'the metrics are this day\'s (Beijing); the task list returns all 一键起量 tasks of the plan, newest first' },
            dataSetKey: overall ? OVERALL_LIVE_RAISE_DATASET : LIVE_RAISE_DATASET,
            metrics: (overall ? OVERALL_LIVE_RAISE_METRIC_META : LIVE_RAISE_METRIC_META).map((m) => ({ name: m.name, key: m.key, label: m.label, unit: m.unit })),
            total,
            totalPages: totalPage,
            returned: rows.length,
            complete,
            pages,
            tasksWithoutStats,
            ...(duplicateIds.length ? { duplicateIds } : {}),
            ...(totalExceeded !== null ? { totalExceeded } : {}),
            ...(moduleErrors.length ? { moduleErrors } : {}),
            ...(notes.length ? { notes } : {}),
            ...(rows.length === 0 ? { note: 'the platform lists no 一键起量 tasks for this live plan in its 一键调速 list' } : {}),
            rows: raw ? rawRows : rows,
            evidence: {
                grade: 'A',
                seenOnTheWire: true,
                basis: overall
                    ? `乘方详情页 调控 → 一键调速 POST ${PATHS.listRequired} (SophonxDataSetKey ${OVERALL_LIVE_RAISE_DATASET}, AssistTaskScene 1, ListAdsModules [10, 31]; captured 2026-12-15)`
                    : `调控 → 一键调速 POST ${PATHS.listRequired} (SophonxDataSetKey ${LIVE_RAISE_DATASET}, AssistTaskScene 1, ListAdsModules [10, 31]; captured 2026-12-02 and 2026-12-07)`,
            },
        },
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan whose 起量任务 to list', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const now = ctx?.now?.() ?? Date.now();
    const date = dateOption(opts, 'date', null);
    if (date !== null && date > beijingDate(1, now)) throw usageError('--date is after tomorrow (Beijing time); a boost cannot have run that day');
    const maxPages = positiveInt(opts, 'max-pages', 3);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const plan = await readPlanState(t, account, id);
        const planSummary = { id: plan.id, marGoal: plan.marGoal, kind: plan.kind, adlabScene: plan.adlabScene, scene: plan.scene };
        if (plan.marGoal === MAR_GOAL_LIVE) {
            return await runLiveBoostTasks({ t, site, account, id, plan, planSummary, date, maxPages, raw: Boolean(opts.raw), now, ctx });
        }
        let day = date;
        let newest = null;
        if (day === null) {
            const first = await readLatestInterfere(t, account, id);
            if (first.latest === null) {
                return {
                    result: {
                        site: site.id, command: 'boost-tasks', planId: id, plan: planSummary, source: 'interfere-list',
                        day: null, newest: null, total: null, returned: 0, complete: true, pages: 0, rows: [],
                        note: 'the platform lists no 起量任务 for this plan',
                    },
                };
            }
            newest = projectEntry(first.latest);
            const m = /^(\d{4}-\d{2}-\d{2})/.exec(first.latest.startTime);
            if (m === null) throw mismatch(`计划 ${id} 最近一次起量任务`, `the newest entry's StartTime is not text that begins with a date (${JSON.stringify(first.latest.startTime.slice(0, 30))}); its day cannot be listed`);
            day = m[1];
        }
        const rows = [];
        const rawRows = [];
        const seen = new Set();
        let repeated = 0;
        let pages = 0;
        let totalPage = 0;
        let complete = false;
        for (let page = 1; page <= maxPages; page += 1) {
            const what = `计划 ${id} 的起量任务 ${day} page ${page}`;
            const json = await readJson(t, site, readPost(account, PATHS.interfereList, interfereBody(id, { page, pageSize: PRODUCT_PAGE_SIZE, day })), { what });
            const answer = interfereAnswer(json, what);
            pages += 1;
            totalPage = answer.totalPage;
            answer.entries.forEach((entry, i) => {
                const key = `${entry.startTime}|${entry.endTime}|${entry.budgetUnits}`;
                if (seen.has(key)) repeated += 1;
                else seen.add(key);
                rows.push(projectEntry(entry));
                if (opts.raw) rawRows.push(json.data.InterfereInfos[i]);
            });
            if (answer.entries.length === 0 && totalPage > page) throw mismatch(what, `the platform reports ${totalPage} pages but page ${page} has no entries`);
            if (page >= totalPage) { complete = repeated === 0; break; }
        }
        const labels = raiseTargetLabels(newest === null ? rows : [newest, ...rows]);
        return {
            result: {
                site: site.id, command: 'boost-tasks', planId: id, plan: planSummary, source: 'interfere-list', day, ...(newest === null ? {} : { newest }),
                total: null, totalPages: totalPage, returned: rows.length, complete, pages, ...(repeated > 0 ? { repeatedRows: repeated } : {}),
                rows: opts.raw ? rawRows : rows,
                ...(rows.length > 0 ? { rowShape: 'unverified' } : {}),
                ...(labels === null ? {} : { raiseTargetLabels: labels }),
            },
        };
    } finally {
        t.close();
    }
}
