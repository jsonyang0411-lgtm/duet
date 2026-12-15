// `qianchuan heat-tasks`: the 素材追投 tasks of ONE 全域推广 · 推直播间 plan with their numbers of one day — the plan detail's 「调控」 tab, sub-tab 素材/人群追投 (AssistTaskScene 2) (QC-16).
// Read only: a GET of the plan detail and two POSTs that ask and change nothing.
//
// AVAILABILITY, in the four levels: (1) registered — a read, nothing to preview; (2) verified OFFLINE against a fake platform that answers only in the shapes the tab's code reads (and the
// configuration in the captured shape); (3)/(4) real runs: none. EVIDENCE: grade A for the column configuration (one real answer, 2026-11-25), grade B for the task list and its numbers (the
// tab's own code, uni-pmc as served 2026-11-25; never seen on the wire — the account never had a 推直播间 plan). Everything about the requests, the answer and its fields is written in
// heat-tasks-common.mjs (read its header first). In short:
//   GET  /ad/api/creation/v1/ad/ad-detail-plus?adid=<plan>               the plan: marGoal 2 (else NOT_MODELLED); its scene picks the column module (乘方: 7600300037932597298, captured 2026-12-15)
//   POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId: "7396885770868359178" }   the dataset key and the metric names (the captured form; the page also sends FilterParams)
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required { _origin_ajax_: 1, UseNewChain: true, Params: { SophonxDataSetKey, AdFilter: { MarGoal: 2, [SmartBidType], [AdStatusFilterType],
//        DataTimeRange, AssistTaskFilter: { PrimaryAID, AssistTaskScene: 2 } }, OrderBy, PageParams, Metrics, ListAdsModules: [10, 31, 9, 30, 7, 36, 44], [HavingFilter] }, aavid }   page by page
// The numbers are the DAY's (DataTimeRange, 00:00:00–23:59:59 Beijing) — not a task's lifetime and not live by the minute.

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    COST_METRIC, DEFAULT_METRICS, DEFAULT_PAGE_SIZE, HEAT_AVAILABILITY_HELP, LIST_MODULES, MODES, MODULE_ID, PAGE_SIZES, SPENT, STATUS_FILTERS, metricsOption, readHeatTasks,
} from './heat-tasks-common.mjs';
import { ID_HINT } from './plan-common.mjs';

export const options = {
    id: { type: 'string' }, date: { type: 'string' }, status: { type: 'string' }, mode: { type: 'string' }, spent: { type: 'string' }, metrics: { type: 'string' },
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const statusLines = Object.entries(STATUS_FILTERS).map(([k, v]) => `${k} (${v.words}, ${v.code})`).join(', ');

export const help = `dy qianchuan heat-tasks — the 素材追投 tasks of one 推直播间 plan with their numbers of one day (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间, or 千川乘方 · 推直播间 with --scene overall)
  --date <date>        the day of the numbers, YYYY-MM-DD (default: today, Beijing time). The numbers are that DAY's (00:00:00–23:59:59), not a task's lifetime
  --status <s>         the tab's 投放状态 filter: ${statusLines}
                       (default: not sent — whether the tab's default then lists ended tasks is not known; the live list has no 「调控结束」 option: use all-including-deleted to see every task)
  --mode <m>           the tab's 追投方式 filter: custom (控成本追投, SmartBidType 0) | nobid (放量追投, 7) (default: not sent)
  --spent <s>          the tab's 消耗情况 filter: yes (有消耗) | no (无消耗) — HavingFilter { IsZero, Metric: "${COST_METRIC}" } (default: not sent)
  --metrics <m,m>      the numbers to ask for: metric names of the tab's column configuration, or all (default: ${DEFAULT_METRICS.join(', ')}).
                       Every name is checked against the configuration read first; one it does not list is a usage error and the task list is not asked
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Three reads, as the tab makes them: the plan's detail (a 推直播间 plan, else NOT_MODELLED; its scene picks the column module: 全域 7396885770868359178, 乘方 7600300037932597298 → dataset
overall_live_combine_heat, whose list request was captured on the 乘方 detail page 2026-12-15 and is the 全域 one with that dataset and without _origin_ajax_ / aavid in the body), the column configuration
POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId: "${MODULE_ID}" } (the captured form; the page itself also sends FilterParams and the module in the query) for the dataset key
(DataSetInfo.Identifier) and the metric names, then the task list POST /ad/api/pmc/v1/uni-promotion/ad/list-required, nested (UseNewChain), with AdFilter { MarGoal: 2, [SmartBidType],
[AdStatusFilterType], DataTimeRange, AssistTaskFilter { PrimaryAID, AssistTaskScene: 2 } }, OrderBy create_time newest first, ListAdsModules [${LIST_MODULES.join(', ')}] and [HavingFilter],
page by page (--page-size must be ${PAGE_SIZES.join(', ')}: the sizes the tab's pager offers; default ${DEFAULT_PAGE_SIZE}). The tab's total row (list-summary) is not asked.
A row: id, name, status { code (adDeliveryType), group running | paused | ended | failed | deleted, name, detail } by the tab's own table — a code it does not list has name null (the page
would show 「调控中」) — mode (0 控成本追投 / 7 放量追投), goal (externalAction / deepExternalAction / deepBidType and the name the edit modal derives: 直播间成交, 支付ROI, 净成交ROI), budgetYuan
(a 控成本 task's budget is a DAILY budget: it spends every day the room is live until the task is ended), bidYuan (直播间成交 tasks), ecpRoi2Goal, startTime / endTime / createTime (Unix
seconds as sent, and Beijing text), longRunning (a 控成本 task: the tab shows 「长期投放」), materials (kind, materialId, videoId; invalid = 「调控失效」), metrics { <name>: { valueStr (the text
the platform sent, as the tab shows it: "1,200", "-" …), value (the platform's own value as sent, null when the cell has none — never parsed from the text), controlType, label, unit, known } }
read where the tab reads them (adStatsMap[<id>].metrics.<lodash camelCase of the name>). ABSENT IS UNKNOWN, NOT ZERO: a metric the platform sent no cell for has known false and null
values (metricsUnknown lists them); a task with no adStatsMap entry has statsSent false and is counted in tasksWithoutStats, with a note; a task whose numbers are answered under keys the tab
does not read (unmatchedMetricKeys) while an asked metric has no cell stops the run (SCHEMA_MISMATCH) instead of showing nulls. The operation flags the row carries, as sent: operations
(assistTaskInfoMap[2].operation: statistics, start, pause, finish, edit, create, delete — each { visible, editable, reason }) and editOperation ({ editable, msg }: gates every inline edit);
null when the row does not carry them (which module puts them on a task row was never seen).
MEMBERSHIP: the answer names no primary plan for a row (no code of the page reads such a field), so that a row is a task of --id rests on the request's AssistTaskFilter, which was never seen
on the wire. A row that IS the plan is SCHEMA_MISMATCH (the filter was not applied); a row without its own non-empty material list or with a smartBidType other than 0 / 7 is listed with
recognised false and notRecognisedBecause, named in "unrecognised" and in a note, and the listing is then not called complete (incompleteBecause says why).
total is the answer's pagination.totalNum — null when the answer carries none (then the end rests on a page with fewer rows than the page size; a note says so). A total BELOW the rows (千川
totals lag behind a write) keeps every row and marks the listing not complete (readToEnd false, totalExceeded). An empty listing means the platform answered no task for these filters on that day.
${HEAT_AVAILABILITY_HELP}HTTP form: not sampled.
`;

function choice(opts, name, table) {
    if (opts[name] === undefined) return null;
    if (!Object.hasOwn(table, opts[name])) throw usageError(`--${name} must be one of: ${Object.keys(table).join(', ')}`);
    return opts[name];
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists; the account option first.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan whose 素材追投 tasks to list', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const today = beijingDate(0);
    const day = dateOption(opts, 'date', today);
    if (day > today) throw usageError('--date is after today (Beijing time): a day that has not begun has no numbers');
    const status = choice(opts, 'status', STATUS_FILTERS);
    const mode = choice(opts, 'mode', MODES);
    const spent = choice(opts, 'spent', SPENT);
    const metrics = metricsOption(opts);
    const paging = listOptions(opts, { defaultPageSize: DEFAULT_PAGE_SIZE, maxPageSize: 100 });
    if (!PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')}: the sizes the tab's pager offers (no other size is sent)`);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const listing = await readHeatTasks(t, account, { planId: id, day, status, mode, spent, metrics, metricsGiven: metrics !== null, raw: Boolean(opts.raw), strictNumbers: true, allowOverall: true, ...paging });
        for (const note of listing.notes) ctx.note?.(`note: ${note}`);
        const { config } = listing;
        return {
            result: {
                site: site.id, command: 'heat-tasks', planId: id, plan: listing.plan, day,
                window: { start: `${day} 00:00:00`, end: `${day} 23:59:59`, means: 'the numbers are this day\'s (Beijing), not a task\'s lifetime' },
                filters: { status: listing.request.status, mode: listing.request.mode, spent },
                config: {
                    moduleId: config.moduleId, dataSetKey: config.dataSetKey, metricsListed: config.order.length, selectedByUser: config.selected,
                    sentAs: 'the captured form { ModuleId } (the page also sends FilterParams)',
                },
                metrics: listing.metrics.map((m) => ({ name: m.name, key: m.key, label: m.label, unit: m.unit })),
                total: listing.total, totalReported: listing.totalReported, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, pages: listing.pages,
                ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}), ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                tasksWithoutStats: listing.tasksWithoutStats,
                ...(listing.duplicateIds ? { duplicateIds: listing.duplicateIds } : {}), ...(listing.totalExceeded ? { totalExceeded: listing.totalExceeded } : {}),
                ...(listing.notes.length ? { notes: listing.notes } : {}),
                rows: listing.rows,
                ...(listing.returned > 0 ? { rowShape: 'unverified (never seen on the wire)' } : {}),
                evidence: listing.plan.adlabScene === 1
                    ? { configuration: { grade: 'A', seenOnTheWire: true }, list: { grade: 'A', seenOnTheWire: true, basis: 'the 乘方 detail page /overall-prom/detail (调控 → 素材/人群追投), captured 2026-12-15' } }
                    : { configuration: { grade: 'A', seenOnTheWire: true }, list: { grade: 'B', seenOnTheWire: false, basis: 'the 调控 tab\'s own code, uni-pmc as served 2026-11-25' } },
            },
        };
    } finally {
        t.close();
    }
}
