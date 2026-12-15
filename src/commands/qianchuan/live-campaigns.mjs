// `qianchuan uni-live-campaigns`: 全域推广 · 推直播间 plans of one advertiser account, one bid-mode view at a time (QC-03: the live plan list).
//
// The plan TABLE's live view sends the same list endpoint as the 推商品 views with mar_goal 2; its row is one plan per 抖音号. The request, its parameters, their
// sources in the page's code, the answer contract and everything that no capture shows are written in live-common.mjs (read its header first). In short:
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required  { mar_goal: 2, dataSetKey: "site_promotion_list", smartBidType 0 | 7, adlabScene 0, [search], [status], listModules … }
// one listing per bid view (控成本投放 smartBidType 0, 放量投放 smartBidType 7), numbered pages (page / page_size), `pagination.totalNum` as the total.
//
// AVAILABILITY (the four levels): (1) registered-ready and previewable — a read: no preview is needed; (2) offline-verified against a fake platform that answers only in the
// shape the page's code and the captured product rows show — yes; (3)/(4) real execution: the coordinator has not run it yet — "no". Request grade B (page code + the captured
// dataset configuration), NOT A: no live list request or answer has been captured. The answer's live-only parts (`adRoomInfoMap`, the live row's fields) are read from the
// page's code; a row of another shape is SCHEMA_MISMATCH, never an empty list. (The 播前 widget's nested live request, captured twice on the account, answered with no rows
// and the same keys as a product answer: the endpoint, the dataset key and mar_goal 2 are seen on the wire; the table's own request, its filters and any live row are not.)
//
// It also reads the two has-delivery answers the table reads before listing (GET get-uni-prom-has-pc-delivery, the second with AdlabScene=1) and prints them as `availability`.
// The table does not send the list when they say "no delivery"; this command always does (whether the flag counts only plans that are delivering now is not known) and shows the
// flags beside the result. `--no-availability` skips those two GETs. They are information, not a gate: what the platform says against them — a business refusal, an answer of another
// shape, an HTTP error status such as a 5xx — is kept as `availability.error` and the listing goes on; losing the connection (no answer), a wall (76) or a lost login (77) stops the run. The overall (乘方 / adlabScene 1) live table is a different table with other module ids: it is NOT listed here;
// `availability.overallScene.liveDelivery` says whether the platform reports live delivery there.
//
// Not offered: list-optional (diagnosis tags, suggested ROI bounds: no answer of it is captured for a live plan), the overall scene; default output includes core overall/basic statistics from adStatsMap (--raw keeps the untouched adStats entry).

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch, planStatsCells, qianchuanContext } from './common.mjs';
import { BID_VIEWS, LIST_PATH, SEARCH_TYPES, STATUS_FILTERS, liveBody, livePage, liveRow, rawLiveRow, readAvailability } from './live-common.mjs';
import { OVERALL_LIVE_DATASET, OVERALL_MARKETING_METRICS, readOverallLiveListing } from './live-overall-common.mjs';

/**
 * The page sizes the plan table's pager offers (qc/uni-pmc: `pageSizeOptions` [10, 20, 50, 100] of the pager component). The platform answered status_code 3001 "pageSize is invalid" to 5
 * (a real read, 2026-09-30); no other size has been tried, so only the sizes the page itself sends are sent.
 */
export const LIVE_PAGE_SIZES = Object.freeze([10, 20, 50, 100]);

/**
 * 推直播间计划默认输出的核心统计指标映射（来自 `adStatsMap[id].metrics`，均为 LIVE_METRICS 已请求字段）：
 * 整体（overall，含追投）与基础（basic，计划自己，`*Primary` 字段）两种口径分开输出。
 */
export const LIVE_CORE_STATS_METRICS = Object.freeze({
    overall: Object.freeze({
        costYuan: 'stat_cost_for_roi2',
        payOrderCount: 'total_pay_order_count_for_roi2',
        payOrderGmvYuan: 'total_pay_order_gmv_include_coupon_for_roi2',
        payRoi: 'total_prepay_and_pay_order_roi2',
        netRoi: 'total_prepay_and_pay_settle_roi2_1h',
    }),
    basic: Object.freeze({
        costYuan: 'stat_cost_for_roi2_primary',
        payOrderCount: 'total_pay_order_count_for_roi2_primary',
        payOrderGmvYuan: 'total_pay_order_gmv_include_coupon_for_roi2_primary',
        payRoi: 'total_prepay_and_pay_order_roi2_primary',
        netRoi: 'total_prepay_and_pay_settle_roi2_1h_primary',
    }),
});

const CORE_STAT_METRIC_NAMES = Object.freeze([
    ...Object.values(LIVE_CORE_STATS_METRICS.overall),
    ...Object.values(LIVE_CORE_STATS_METRICS.basic),
]);
const NUMERIC_TEXT = /^-?\d+(?:\.\d+)?$/;

/** 将单个指标格转成数值或 null："-" 或缺值返回 null（绝不误报 0），真实零值（如 value: 0, valueStr: "0.00"）保留 0。 */
function coreStatValue(cell, metricName, what, planId) {
    if (cell === null || cell.valueStr === '-') return null;
    const v = cell.value;
    if (v === null) return null;
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) throw mismatch(what, `plan ${planId}: ${metricName}.value is not a finite number`);
        return v;
    }
    const trimmed = v.trim();
    if (trimmed === '' || trimmed === '-') return null;
    if (!NUMERIC_TEXT.test(trimmed)) throw mismatch(what, `plan ${planId}: ${metricName}.value is non-numeric text`);
    return Number(trimmed);
}

const OVERALL_MARKETING_METRIC_NAMES = Object.freeze([
    ...Object.values(OVERALL_MARKETING_METRICS.overall),
    ...Object.values(OVERALL_MARKETING_METRICS.basic),
]);

/**
 * 乘方推直播间计划另有的「综合营销」口径（live-overall-common.mjs OVERALL_MARKETING_METRICS）：综合营销ROI（计划 ROI 目标对照的数）、综合成本、净成交金额，整体与基础各一份。
 * 计划在 adStatsMap 中无条目时返回 null。
 */
export function overallMarketingStatsOf(entry, what = '乘方推直播间计划', planId = '?') {
    if (entry === undefined || entry === null) return null;
    const cells = planStatsCells(entry, OVERALL_MARKETING_METRIC_NAMES, what, planId);
    const projectCaliber = (mapping) => Object.fromEntries(
        Object.entries(mapping).map(([field, metricName]) => [field, coreStatValue(cells[metricName], metricName, what, planId)]),
    );
    return { overall: projectCaliber(OVERALL_MARKETING_METRICS.overall), basic: projectCaliber(OVERALL_MARKETING_METRICS.basic) };
}

/**
 * 从 `adStatsMap[id]` 投影单条直播计划的核心统计（整体 + 基础两种口径）。
 * 计划在 `adStatsMap` 中无条目时返回 null（绝不编造全 0）；条目或单元格结构异常时抛 SCHEMA_MISMATCH（不泄露原始数值）。
 */
export function liveStatsOf(entry, what = '推直播间计划', planId = '?') {
    if (entry === undefined || entry === null) return null;
    const cells = planStatsCells(entry, CORE_STAT_METRIC_NAMES, what, planId);
    const projectCaliber = (mapping) => Object.fromEntries(
        Object.entries(mapping).map(([field, metricName]) => [field, coreStatValue(cells[metricName], metricName, what, planId)]),
    );
    return {
        overall: projectCaliber(LIVE_CORE_STATS_METRICS.overall),
        basic: projectCaliber(LIVE_CORE_STATS_METRICS.basic),
    };
}

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS,
    scene: { type: 'string' }, bid: { type: 'string' }, status: { type: 'string' }, search: { type: 'string' }, 'search-type': { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, 'no-availability': { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** Read by the CLI (list-output.mjs listOutputOf): the lines of --format ndjson carry `listing`, so --fields cannot ask for a field of that name. */
export const namesListings = true;

export const help = `dy qianchuan uni-live-campaigns — 推直播间 plans of an advertiser account (全域推广 and/or 千川乘方), per bid view (read only)

  --scene <s>          uni (全域推广 · 推直播间, adlabScene 0 — the default and what this command always read) | overall (千川乘方 · 推直播间, adlabScene 1) | all (both)
  --bid <b>            custom (控成本投放) | nobid (放量投放) | all (default: both); the 乘方 table is read in its 控成本 view only (see below)
  --status <s>         the table's status filter: ${Object.keys(STATUS_FILTERS).join(' | ')} (default: all — the filter is not sent)
  --search <text>      the table's search box: a plan id (--search-type ad, default: the page's own single-plan lookup sends an id here; whether a plan name matches too is not
                       verified) or a 抖音号 name / id (--search-type aweme)
  --search-type <k>    ad | aweme (with --search)
  --start <date>       data window start, YYYY-MM-DD (default: today, Beijing time, as the page)
  --end <date>         data window end (default: today)
  --no-availability    skip the two has-delivery reads the table makes before it lists (see below)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One listing per bid view, each read with the request the plan table sends for its live view (POST /ad/api/pmc/v1/uni-promotion/ad/list-required with mar_goal 2 and
dataSetKey "site_promotion_list"; the request is printed in each listing). A row is one plan and its 抖音号: status.switch is the plan's own on/off switch (adOptType),
status.delivery the platform's delivery state (计划状态), budgetYuan the daily budget (the platform's number is 1/100000 yuan), roi2Goal the ROI goal (控成本 only),
aweme / room the 抖音号 and the live room (from the answer's adRoomInfoMap; an id sent as empty text — a 抖音号 with no unique id, a room not open yet — reads as null), dailyDeliverySeconds / dailyDeliveryHours the 每日投放时长 (放量 plans; seconds is the
platform's number), livePlan the 直播规划 flags, operations what the platform says may be done to the plan (each flag with its reason where it is false) — the table
takes the availability of its switch, budget, ROI and daily-delivery-time cells from these — and stats the plan's core statistics for the --start..--end window (from adStatsMap; null when the plan has no entry). unknown stays unknown: a code with no name in the front end has name null.
stats splits two calibers — overall (整体，含追投) and basic (基础，计划自己，*Primary 字段) — each with 5 core fields:
  costYuan        消耗（元）: statCostForRoi2 / statCostForRoi2Primary
  payOrderCount   成交单数: totalPayOrderCountForRoi2 / totalPayOrderCountForRoi2Primary
  payOrderGmvYuan 成交GMV（含券，元）: totalPayOrderGmvIncludeCouponForRoi2 / totalPayOrderGmvIncludeCouponForRoi2Primary
  payRoi          支付ROI: totalPrepayAndPayOrderRoi2 / totalPrepayAndPayOrderRoi2Primary
  netRoi          净成交ROI（1h）: totalPrepayAndPaySettleRoi21H / totalPrepayAndPaySettleRoi21HPrimary
Values come directly from adStats.metrics (yuan / count / ROI, 1:1 with valueStr, no 1/100000 factor unlike budget); absent cells or valueStr "-" read as null (never 0), while genuine zeros ("0" / "0.00") stay 0. --raw keeps the untouched { ad, adRoomInfo, adStats } row as sent.
availability is what the table reads before it lists: defaultScene.custom / nobid (get-uni-prom-has-pc-delivery, marGoal 2 × smartBidType 0 / 7) and
overallScene.liveDelivery (the same read with AdlabScene=1: live delivery in the 乘方 / overall scene, which this command does not list). The table sends no list request when
those say "no delivery"; this command always asks, because what the flag counts is not known. The availability is information, not a gate: a refusal, an answer of another shape or an HTTP error
status on those two reads is kept as availability.error and the listing goes on; losing the connection, a wall (exit 76) or a lost login (exit 77) stops the run. An empty listing means the platform answered an empty list for that view,
not that the account has no live plan anywhere: the overall scene and plans this filter leaves out are not in it.
Availability of this command: registered; verified OFFLINE against a fake platform that answers only in shapes the page's code and the captured product rows show. NOT verified
against the platform: no live list request or answer has been captured (request grade B: the page's code); the live row's fields, adRoomInfoMap and the search / status
filters are read from that code. HTTP form: not sampled. Sorting: newest first (create_time). list-optional is not asked.
The end of a listing is confirmed: a FULL page that brings the rows to the platform's total is not taken as the end (the plan table's total lags after a write), so one more page is asked
and counts against --max-pages. A total that is a whole number of pages read to exactly --max-pages (e.g. 20 plans, --page-size 10, --max-pages 2) is therefore complete: false —
the confirming page was not asked; give one more page to --max-pages.
--page-size must be ${LIVE_PAGE_SIZES.join(', ')} (default 20): the sizes the page's pager offers; the platform answered status_code 3001 "pageSize is invalid" to 5 (a real read, 2026-09-30), so another size is not sent.
Scene overall (千川乘方 · 推直播间, adlabScene 1; EVIDENCE GRADE A: the 乘方 page's own requests captured 2026-12-15): list-summary for the total, then the nested
list-required with SophonxDataSetKey "${OVERALL_LIVE_DATASET}" (live-overall-common.mjs). Rows have the same projection as the 全域 rows, and every row must read adlabScene 1
(else SCHEMA_MISMATCH). stats.overall / stats.basic carry the same five fields; a 乘方 row adds stats.overallMarketing { overall, basic } × { roi 综合营销ROI (what roi2Goal is
compared with), costYuan 综合成本, settleAmountYuan 净成交金额 }. Only the 控成本 view was captured: --bid nobid with --scene overall is a usage error, --bid all reads its 控成本
view only. --status and --search are not offered with --scene overall / all (that table's filters were not captured).
With --format ndjson every line carries \`listing\` — the name of the listing its row belongs to (e.g. 推直播间 › 控成本投放) — and the summary's \`listings[i]\` carries the same name. So a field called \`listing\` cannot be asked for with --fields in that format (it is refused before any request).
`;

/** The bid views asked for, in the table's order; anything but custom, nobid or all is a usage error. */
function bidsOf(opts) {
    const v = opts.bid ?? 'all';
    if (v === 'all') return Object.keys(BID_VIEWS);
    if (!Object.hasOwn(BID_VIEWS, v)) throw usageError(`--bid must be ${Object.keys(BID_VIEWS).join(', ')} or all`);
    return [v];
}

function statusOf(opts) {
    if (opts.status === undefined) return { name: 'all', code: 0 };
    if (!Object.hasOwn(STATUS_FILTERS, opts.status)) throw usageError(`--status must be one of: ${Object.keys(STATUS_FILTERS).join(', ')}`);
    return { name: opts.status, code: STATUS_FILTERS[opts.status] };
}

/** The search box as the table sends it: text and its kind; a kind without text, or text that is empty / only spaces, is a usage error (an empty box sends nothing). */
function searchOf(opts) {
    if (opts['search-type'] !== undefined && opts.search === undefined) throw usageError('--search-type needs --search');
    if (opts.search === undefined) return { text: undefined, type: SEARCH_TYPES.ad, kind: null };
    if (typeof opts.search !== 'string' || opts.search.trim() === '') throw usageError('--search needs text (an empty search box sends nothing)');
    if (opts.search !== opts.search.trim()) throw usageError('--search has leading or trailing spaces: give the text as it should be searched');
    if (opts.search.length > 100) throw usageError('--search is at most 100 characters');
    const kind = opts['search-type'] ?? 'ad';
    if (!Object.hasOwn(SEARCH_TYPES, kind)) throw usageError(`--search-type must be ${Object.keys(SEARCH_TYPES).join(' or ')}`);
    return { text: opts.search, type: SEARCH_TYPES[kind], kind };
}

/** `--scene`: which live tables a run reads, in order. uni (the 全域 table, adlabScene 0) is the default. */
const SCENE_CHOICES = Object.freeze({ uni: ['uni'], overall: ['overall'], all: ['uni', 'overall'] });
const SCENE_TEXT = Object.freeze({ uni: 'default (adlabScene 0)', overall: 'overall (adlabScene 1)', 'uni+overall': 'default (adlabScene 0) + overall (adlabScene 1)' });

function scenesOf(opts) {
    const v = opts.scene ?? 'uni';
    if (!Object.hasOwn(SCENE_CHOICES, v)) throw usageError(`--scene must be uni, overall or all (got ${JSON.stringify(String(v).slice(0, 40))})`);
    const scenes = SCENE_CHOICES[v];
    if (scenes.includes('overall')) {
        if (opts.bid === 'nobid') throw usageError(`--bid nobid cannot be read with --scene ${v}: only the 控成本 view of the 乘方推直播间 table was captured`, 'Use --bid custom or --bid all, or --scene uni for the 全域 放量 view.');
        if (opts.status !== undefined || opts.search !== undefined) throw usageError(`--status / --search are not offered with --scene ${v}: the 乘方推直播间 table's filters were not captured`);
    }
    return scenes;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const scenes = scenesOf(opts);
    const bids = bidsOf(opts);
    const status = statusOf(opts);
    const search = searchOf(opts);
    const end = dateOption(opts, 'end', beijingDate(0));
    const start = dateOption(opts, 'start', end);
    if (start > end) throw usageError('--start is after --end');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    if (!LIVE_PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be one of ${LIVE_PAGE_SIZES.join(', ')}: the sizes the page's pager offers (the platform answered "pageSize is invalid" to 5; no other size has been tried)`);
    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const availability = opts['no-availability'] ? null : await readAvailability(t, account);
        const listings = [];
        for (const bid of scenes.includes('uni') ? bids : []) {
            const view = BID_VIEWS[bid];
            const label = `推直播间 › ${view.label}`;
            const notes = [];
            const list = await readList({
                name: label, listing: label, ...paging, firstPage: 1,
                // the plan tables of 千川 are read this way (paging.mjs rule 5: their total lags after a write), as uni-campaigns / overall-campaigns do
                confirmEnd: true,
                readPage: async (page, pageSize) => {
                    const what = `${label} page ${page}`;
                    const request = buildRequest({
                        site, path: LIST_PATH, method: 'POST', query: accountQuery(account),
                        body: liveBody({ aavid: account.aavid, smartBidType: view.smartBidType, start, end, page, pageSize, search: search.text, searchType: search.type, statusFilter: status.code }),
                    });
                    const json = await readJson(t, site, request, { what });
                    const answer = livePage(json, what, { smartBidType: view.smartBidType, totalMayLag: true });
                    if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });
                    if (!opts.raw && (json.data.adStatsMap === undefined || json.data.adStatsMap === null) && answer.rows.length > 0) {
                        notes.push({ page, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' });
                    }
                    return { list: answer.rows, total: answer.total };
                },
                rowKey: (row) => row.ad.id,
                project: opts.raw ? rawLiveRow : (row) => {
                    const rowWhat = `${label} 计划 ${row.ad.id}`;
                    return { ...liveRow(row, rowWhat), stats: liveStatsOf(row.stats, rowWhat, row.ad.id) };
                },
            });
            listings.push({
                scene: 'uni', view: view.label, bid,
                request: {
                    mar_goal: 2, smartBidType: view.smartBidType, adlabScene: 0, dataSetKey: 'site_promotion_list',
                    ...(search.text !== undefined ? { search_type: search.type } : {}), ...(status.code !== 0 ? { ad_status_filter_type: status.code } : {}),
                },
                ...list, ...(notes.length ? { notes } : {}),
            });
        }
        if (scenes.includes('overall')) {
            const label = '乘方推直播间 › 控成本投放';
            const { list, notes } = await readOverallLiveListing({
                t, site, account, label, start, end, paging, raw: Boolean(opts.raw),
                project: opts.raw ? rawLiveRow : (row) => {
                    const rowWhat = `${label} 计划 ${row.ad.id}`;
                    return {
                        ...liveRow(row, rowWhat),
                        stats: row.stats === null ? null : { ...liveStatsOf(row.stats, rowWhat, row.ad.id), overallMarketing: overallMarketingStatsOf(row.stats, rowWhat, row.ad.id) },
                    };
                },
            });
            if (bids.includes('nobid')) notes.push({ nobid: 'the 乘方推直播间 放量 view was not read: its requests were never captured' });
            listings.push({
                scene: 'overall', view: BID_VIEWS.custom.label, bid: 'custom',
                request: { MarGoal: 2, SmartBidType: 0, AdlabScene: 1, SophonxDataSetKey: OVERALL_LIVE_DATASET },
                ...list, ...(notes.length ? { notes } : {}),
            });
        }
        return {
            result: {
                site: site.id, command: 'uni-live-campaigns', goal: 'live', scene: SCENE_TEXT[scenes.join('+')], scenes, window: { start, end },
                filters: { status: status.name, search: search.text === undefined ? null : { kind: search.kind } },
                availability, complete: listings.every((l) => l.complete), listings,
            },
        };
    } finally {
        t.close();
    }
}

