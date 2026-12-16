// `qianchuan search-boost-tasks`: 读取一条全域推广 · 推直播间计划下的「搜索抢首屏」任务列表及当日指标（调控 → 搜索抢首屏，AssistTaskScene 3）。
// 只读：1 次计划详情 GET + 1 次列配置 POST + 逐页任务列表 POST，不修改任何平台状态。
//
// 证据等级 A（2026-12-03 线上只读抓包）：
//   GET  /ad/api/creation/v1/ad/ad-detail-plus?adid=<plan>                        校验为全域推直播间计划（非乘方）
//   POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId: "7419092534330130459" }  数据集 live_roi2_grab_first_screen_list 与指标目录
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required                             AssistTaskScene: 3，ListAdsModules: [10, 31, 39, 36]

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { ID_HINT } from './plan-common.mjs';
import {
    COST_METRIC, DEFAULT_METRICS, DEFAULT_PAGE_SIZE, LIST_MODULES, MODULE_ID, PAGE_SIZES, SPENT, STATUS_FILTERS,
    metricsOption, readSearchBoostTasks,
} from './search-boost-common.mjs';

export const options = {
    id: { type: 'string' },
    date: { type: 'string' },
    status: { type: 'string' },
    spent: { type: 'string' },
    search: { type: 'string' },
    metrics: { type: 'string' },
    ...LIST_OPTIONS,
    ...ACCOUNT_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

const statusLines = Object.entries(STATUS_FILTERS).map(([k, v]) => `${k} (${v.words}, ${v.code})`).join(', ');

export const help = `dy qianchuan search-boost-tasks — the 搜索抢首屏 tasks of one 推直播间 plan with their numbers of one day (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --date <date>        the day of the numbers, YYYY-MM-DD (default: today, Beijing time). The numbers are that DAY's (00:00:00–23:59:59), not a task's lifetime
  --status <s>         the tab's 投放状态 filter: ${statusLines}
                       (default: not sent — use all-including-deleted to see every task including deleted ones)
  --spent <s>          the tab's 消耗情况 filter: yes (有消耗) | no (无消耗) — HavingFilter { IsZero, Metric: "${COST_METRIC}" } (default: not sent)
  --search <text>      optional keyword or task id filter (SearchFilter { Type: 1, Keyword })
  --metrics <m,m>      the numbers to ask for: metric names of the tab's column configuration, or all (default: ${DEFAULT_METRICS.join(', ')})
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the plan detail (全域 推直播间 only), the 搜索抢首屏 column configuration POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId: "${MODULE_ID}" }
(dataset live_roi2_grab_first_screen_list), and the task list POST /ad/api/pmc/v1/uni-promotion/ad/list-required with AssistTaskFilter { PrimaryAID, AssistTaskScene: 3 }
and ListAdsModules [${LIST_MODULES.join(', ')}], page by page (--page-size must be ${PAGE_SIZES.join(', ')}; default ${DEFAULT_PAGE_SIZE}).
Each row includes id, name, status (调控状态), adOptType (0 on / 1 off), budgetYuan (调控日预算; shared with 素材追投-控成本 daily quota), ecpRoi2Goal / roiGoalText (净成交ROI目标),
goal (169 / 576), compensate (成本保障状态), timestamps, per-day metrics (absent is unknown, never zero), operations (assistTaskInfoMap["3"].operation), editOperation and roi2GoalOperation.
Evidence: grade A for configuration and task list (observed on wire 2026-12-03). HTTP form: not sampled.
`;

function choice(opts, name, table) {
    if (opts[name] === undefined) return null;
    if (!Object.hasOwn(table, opts[name])) throw usageError(`--${name} must be one of: ${Object.keys(table).join(', ')}`);
    return opts[name];
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan whose 搜索抢首屏 tasks to list', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const today = beijingDate(0, ctx.now?.() ?? Date.now());
    const day = dateOption(opts, 'date', today);
    if (day > today) throw usageError('--date is after today (Beijing time): a day that has not begun has no numbers');
    const status = choice(opts, 'status', STATUS_FILTERS);
    const spent = choice(opts, 'spent', SPENT);
    let search = null;
    if (opts.search !== undefined) {
        if (typeof opts.search !== 'string' || opts.search.trim() === '') throw usageError('--search must be non-empty text');
        search = opts.search.trim();
    }
    const metrics = metricsOption(opts);
    const paging = listOptions(opts, { defaultPageSize: DEFAULT_PAGE_SIZE, maxPageSize: 100 });
    if (!PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')}: the sizes the tab's pager offers (no other size is sent)`);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const listing = await readSearchBoostTasks(t, account, {
            planId: id, day, status, spent, search, metrics, metricsGiven: metrics !== null,
            raw: Boolean(opts.raw), strictNumbers: true, allowOverall: true, ...paging,
        });
        for (const note of listing.notes) ctx.note?.(`note: ${note}`);
        const { config } = listing;
        return {
            result: {
                site: site.id,
                command: 'search-boost-tasks',
                planId: id,
                plan: listing.plan,
                day,
                window: { start: `${day} 00:00:00`, end: `${day} 23:59:59`, means: 'the numbers are this day\'s (Beijing), not a task\'s lifetime' },
                filters: { status: listing.request.status, spent, ...(search === null ? {} : { search }) },
                config: {
                    moduleId: config.moduleId,
                    dataSetKey: config.dataSetKey,
                    metricsListed: config.order.length,
                    selectedByUser: config.selected,
                },
                metrics: listing.metrics.map((m) => ({ name: m.name, key: m.key, label: m.label, unit: m.unit })),
                total: listing.total,
                totalReported: listing.totalReported,
                returned: listing.returned,
                complete: listing.complete,
                readToEnd: listing.readToEnd,
                pages: listing.pages,
                ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}),
                ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                tasksWithoutStats: listing.tasksWithoutStats,
                ...(listing.duplicateIds ? { duplicateIds: listing.duplicateIds } : {}),
                ...(listing.totalExceeded ? { totalExceeded: listing.totalExceeded } : {}),
                ...(listing.notes.length ? { notes: listing.notes } : {}),
                rows: listing.rows,
                evidence: listing.plan.adlabScene === 1 ? {
                    configuration: { grade: 'A', seenOnTheWire: true, basis: '2026-12-15 read-only capture on the 乘方 detail page of 调控 → 搜索抢首屏 (ModuleId 7661915318016770074)' },
                    list: { grade: 'A', seenOnTheWire: true, basis: '2026-12-15 read-only capture on the 乘方 detail page: list-required with dataset overall_live_roi2_grab_first_screen_list (AssistTaskScene 3, ListAdsModules [10, 31, 39, 36])' },
                } : {
                    configuration: { grade: 'A', seenOnTheWire: true, basis: '2026-12-03 read-only capture of 调控 → 搜索抢首屏 (ModuleId 7419092534330130459)' },
                    list: { grade: 'A', seenOnTheWire: true, basis: '2026-12-03 read-only capture of 调控 → 搜索抢首屏 list-required (AssistTaskScene 3, ListAdsModules [10, 31, 39, 36])' },
                },
            },
        };
    } finally {
        t.close();
    }
}
