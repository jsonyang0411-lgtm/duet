// `qianchuan report`: the numbers the 千川 数据 pages and 全域推广 overviews show (QC-15), one named view per request the
// pages send.
//
// Both endpoints answer the same "stats" shape and take the same kind of body — a data set key, dimensions, metrics, a
// filter tree, a time window and an optional comparison window (captured 2026-09-28; the request builder's own code was
// read in the captured bundle: StartTime / EndTime as "YYYY-MM-DD HH:mm:ss", ComparisonParams { RatioStartTime,
// RatioEndTime }, Filters { ConditionRelationshipType 1 AND / 2 OR, Conditions [{ Field, Operator, Values }] } with
// Operator 7 = IN, OrderBy [{ Type 1 asc / 2 desc, Field }], PageParams { Offset, Limit }):
//   POST /ad/api/data/v1/common/statQuery   (?reqFrom=<page tag>&aavid&gfversion)   75 requests, 10 pages
//   POST /ad/api/data/v1/overview/data      (?aavid&gfversion)                         2 requests, the 数据概览 page
// Thirty-three distinct (DataSetKey, Dimensions, Metrics) sets were seen; the 13 views below are the ones that are reports
// (or rankings) of the account's own numbers. The rest are widgets that only feed a page's own controls, or need a
// choice this tool cannot make for the caller — see the handoff for the full catalogue. The builder also has an
// IsDownload flag that creates an export task: it is never sent and there is no option for it.
//
// What a view copies: method, path, query keys, body keys, metrics, dimensions, filters, ordering and paging of the page's
// request (ids replaced by the account's aavid). What it does not send: the page's `refer` field (a log string of the form
// "ecp,<frame id>,<module id>[,<data set key>]" built from ids of the page's own module configuration — not derivable
// from the account); --refer passes one through verbatim. Whether the platform needs it is unverified. The window is the
// page's default (today, or the last 7 days including today; EndTime "now" or the end of the day as that view sends it),
// or --start / --end; the comparison window is what the request builder computes for the same length: the period just
// before, same time of day (seen: today vs yesterday, 7 days vs the 7 before).
//
// Answer contract (seen 2026-09-28): { data: { StatsData: { Rows: [{ Dimensions: { <dim>: { Value: "<str>", ValueStr } },
// Metrics: { <metric>: { Value: <number>, ValueStr, Comparison?: { Value, ValueStr, Ratio, RatioStr } } }, Fields: {} }],
// Totals: { <metric>: <cell> }, TotalCount: "<n>" } (+ BaseResp { StatusCode, StatusMessage } on overview/data) },
// status_code, message }. Every requested dimension and metric was present in every row and in Totals; when a comparison
// was asked every cell carried Comparison, and when not none did. TotalCount was never below the number of rows (equal on
// every unpaged answer, above it on the paged product list).
// Empty answers — the platform COUNTING zero rows: StatsData { Totals, TotalCount: "0" } without Rows (seen 5 times: the
// `daily` view and two other data sets on this endpoint); `Rows: []` with TotalCount "0" (never seen) says the same. Result:
// no rows, total 0, complete true. The platform NOT counting: StatsData {} (no keys) — seen only for six OTHER data sets on
// this endpoint (goods, live, room, material), never for these 13 views. It is accepted as a result with no rows, but with
// total null and complete false: this tool never says a set is complete when the platform did not say how many rows it has.
// SCHEMA_MISMATCH: a Rows that is missing or empty although TotalCount reaches past the page's offset, more rows than
// TotalCount, a Rows that is not a list, a row without its dimensions or metrics, a cell that is not a number with its
// text, or a malformed TotalCount.
//
// Cells: value is the platform's number in the unit of its own text (`text` = ValueStr, the page's rendering): for every
// metric that had a non-zero pair in the capture, Value equalled the number in ValueStr exactly (money with two decimals,
// counts with none, ctr as a percentage with "%" in the text), so no 1/100000 factor applies here — unlike plan budgets. The
// unit label (元, %) is the page's column header, which was not captured: the unit itself is unverified for the metrics
// that only ever answered zero. The text "-" is the platform's "no value" marker and always came with Value 0 (on ratios
// and on cost cells alike): it is reported as value null, never as 0; a real zero comes as "0", "0.00" or "0.00%".
// comparison.ratio is a fraction (RatioStr is Ratio × 100 with "%"). RatioStr is "-" only when there is nothing to divide —
// the current and the comparison values both zero or "-" — and ratio is then null. When the comparison value is zero (or
// "-") and the current one is not, the platform sends Ratio 1 with RatioStr "100%" (all 9 such cells of the 645 captured
// comparison cells): its own convention, not measured growth — read ratio 1 together with comparison.value 0 / null.
//
// Evidence per view: `rows seen` = the capture holds a non-empty answer for that request; `empty answer only` = the captured
// account answered no rows (the daily table with its page filters), so the row projection of that view rests on the
// other views' rows, which share the answer shape. Dimension values of entity views (product, aweme account) are ids as
// strings; nothing above 2^53 travels as a JSON number in any of these answers.

import { DyError, usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import {
    LIST_OPTIONS, beijingDate, dateOption, listOptions, objectField, readJson, readList, rowsField, totalField,
} from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';

const STAT = '/ad/api/data/v1/common/statQuery';
const OVERVIEW = '/ad/api/data/v1/overview/data';
// Operator 7 is IN in the request builder's enum (1 EQ … 7 IN … 12 IS_NULL); every filter of the views below is an IN.
const cond = (Field, ...Values) => ({ Field, Operator: 7, Values });

const OVERALL_PRODUCT_METRICS = ['stat_cost_for_roi2', 'total_pay_order_count_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2',
    'total_prepay_and_pay_order_roi2', 'total_cost_per_pay_order_for_roi2', 'total_ecom_platform_subsidy_amount_for_roi2',
    'stat_cost_for_overall_roi2', 'total_prepay_and_pay_settle_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h',
    'shop_estimated_comission_cost'];
const UNI_LIVE_METRICS = ['stat_cost', 'total_prepay_and_pay_order_roi2', 'total_pay_order_gmv_include_coupon_for_roi2',
    'total_pay_order_count_for_roi2', 'total_cost_per_pay_order_for_roi2', 'total_prepay_and_pay_settle_roi2_1h',
    'total_order_settle_amount_for_roi2_1h', 'total_order_settle_count_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h',
    'total_refund_order_gmv_for_roi2_1h_rate'];
const DAILY_METRICS = ['stat_cost', 'show_cnt', 'ctr', 'click_cnt', 'cpm_platform', 'all_order_pay_count_7days', 'all_order_pay_gmv_7days',
    'pay_order_count', 'pay_order_amount', 'prepay_and_pay_order_roi', 'dy_share', 'dy_comment', 'dy_like', 'total_play',
    'qianchuan_first_order_cnt'];
const UNI_FILTER_PARAMS = { promotion_overview: ['1'] };
// The page tags its two hourly series uniDataOverview_trend_today (today, up to now) and uniDataOverview_trend_yestoday
// (the day before, from 00:00:00 to the same time of day — captured: the same request with its window one day earlier). The
// two views always send the _today tag: a window that is neither of the page's two has no page request to copy, and a whole
// past day (ending 23:59:59) is not the page's yesterday request either, so the _yestoday tag is not derived from --end.
const HOURLY_TAG_NOTE = 'the query tag is always the page\'s today one (uniDataOverview_trend_today). The page\'s yesterday series has '
    + 'the tag ..._trend_yestoday and a window one day earlier that ends at the same time of day; this view does not copy it: '
    + 'any other --start / --end (a whole past day ends 23:59:59) is a request the page never sends, and whether the platform '
    + 'reads the tag beyond logging is not verified.';
const uniFilters = (goal) => (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('marketing_goal', goal),
    cond('ecp_app_id', '1'), cond('campaign_type', '1'), cond('adlab_mode', '1')];

/**
 * The views. Fields: label; page (the capture the request came from); path; reqFrom (the query tag the page sends);
 * dataSetKey / dimensions / metrics / filters(aavid) / orderBy / paged (Offset+Limit paging, the page's own Limit) /
 * extraBody as the page sends them (limitFirst: the page writes PageParams as { Limit, Offset }); window 'today' | 'week'
 * (the page's default span) and end 'now' | 'eod' (the page's EndTime style); compare (the page sends a comparison window);
 * bodyAavid (the page repeats aavid in the body);
 * keyDim (a dimension that identifies a row, for duplicate detection); evidence 'rows' | 'empty'; note (a caveat about what
 * the view is, printed in the help and carried by every result of the view).
 */
export const VIEWS = Object.freeze({
    'overview-hourly': {
        label: '数据概览 · 今日分时（对昨日）', page: 'data-overview', path: OVERVIEW, dataSetKey: 'data_overview',
        dimensions: ['stat_time_hour'],
        metrics: ['stat_cost', 'show_cnt', 'ctr', 'pay_order_count', 'pay_order_amount', 'prepay_and_pay_order_roi'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('ecp_app_id', '1', '2')],
        window: 'today', end: 'now', compare: true, bodyAavid: true, keyDim: 'stat_time_hour', evidence: 'rows',
    },
    'overview-goal': {
        label: '数据概览 · 今日消耗按营销目标', page: 'data-overview', path: OVERVIEW, dataSetKey: 'data_overview',
        dimensions: ['marketing_goal'], metrics: ['stat_cost'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('marketing_goal', '1', '2')],
        window: 'today', end: 'now', compare: false, bodyAavid: true, keyDim: 'marketing_goal', evidence: 'rows',
    },
    'overview-cost': {
        label: '数据概览 · 近 7 天消耗（对前 7 天）', page: 'data-overview', path: STAT, dataSetKey: 'data_overview_cost',
        dimensions: [], metrics: ['stat_cost', 'stat_cost_for_roi2', 'stat_qcpx_cost'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('ecp_app_id', '1', '2')],
        window: 'week', end: 'now', compare: true, bodyAavid: true, keyDim: null, evidence: 'rows',
        note: 'the 数据概览 page sends this data set TWICE with the same window and metrics but different filters; this view copies the '
            + 'one filtered by advertiser_id and ecp_app_id only. The other also filters by pricing_category, adlab_mode and '
            + 'qcpx_category and answered different stat_cost and stat_cost_for_roi2 totals (stat_qcpx_cost agreed). Which of the two '
            + 'is the page\'s headline figure is not verified, and overview-hourly filters by pricing_category, which this view does '
            + 'not, so the two views are not on the same filter basis.',
    },
    'overview-industry': {
        label: '数据概览 · 行业均值（今日对昨日）', page: 'data-overview', path: STAT, reqFrom: 'cm_overview', dataSetKey: 'overview_industry_avg',
        dimensions: undefined,
        metrics: ['stat_cost_industry_avg_fork', 'ctr_industry_avg_fork', 'pay_order_count_industry_avg_fork',
            'pay_order_amount_industry_avg_fork', 'prepay_and_pay_order_roi_industry_avg_fork'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('ecp_app_id', '1', '2')],
        window: 'today', end: 'now', compare: true, bodyAavid: true, keyDim: null, evidence: 'rows',
    },
    'daily-trend': {
        label: '数据报表 · 分日趋势（近 7 天对前 7 天）', page: 'data-report', path: STAT, reqFrom: 'cm_overview_compare',
        dataSetKey: 'common_promotion_all_feed', dimensions: ['stat_time_day'], metrics: DAILY_METRICS,
        filters: (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('marketing_goal', '1', '2'),
            cond('fill_stat_time', 'on'), cond('ignore_zero_dimension', 'on'), cond('ad_status', '30')],
        window: 'week', end: 'now', compare: true, bodyAavid: true, keyDim: 'stat_time_day', evidence: 'rows',
    },
    daily: {
        label: '数据报表 · 分日明细表（按消耗降序，分页）', page: 'data-report', path: STAT, reqFrom: 'cm_table',
        dataSetKey: 'common_promotion_all_feed', dimensions: ['stat_time_day'],
        metrics: [...DAILY_METRICS, 'qianchuan_first_order_direct_pay_order_roi', 'qianchuan_first_order_roi30',
            'qianchuan_author_first_order_cnt', 'qianchuan_author_first_order_direct_pay_order_roi',
            'qianchuan_brand_first_order_cnt', 'qianchuan_brand_first_order_direct_pay_order_roi'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('marketing_goal', '1', '2'),
            cond('ignore_all_metric_are_zero', 'on'), cond('ignore_zero_dimension', 'on'), cond('ad_status', '30')],
        orderBy: [{ Type: 2, Field: 'stat_cost' }], paged: true, limitFirst: true,
        window: 'week', end: 'eod', compare: false, bodyAavid: true, keyDim: 'stat_time_day', evidence: 'empty',
    },
    'uni-product-goal': {
        label: '全域推广 · 推商品概览（今日对昨日）', page: 'uni-prom-click', path: STAT, reqFrom: 'uniDataOverview',
        dataSetKey: 'product_roi2_promotion', dimensions: ['marketing_goal'], metrics: OVERALL_PRODUCT_METRICS,
        filters: uniFilters('1'), extraBody: { FilterParams: UNI_FILTER_PARAMS },
        window: 'today', end: 'now', compare: true, bodyAavid: false, keyDim: 'marketing_goal', evidence: 'rows',
    },
    'uni-product-hourly': {
        label: '全域推广 · 推商品分时（今日）', page: 'uni-prom-click', path: STAT, reqFrom: 'uniDataOverview_trend_today',
        dataSetKey: 'product_roi2_promotion', dimensions: ['stat_time_hour'], metrics: OVERALL_PRODUCT_METRICS,
        filters: uniFilters('1'), orderBy: [{ Type: 1, Field: 'stat_time_hour' }], extraBody: { FilterParams: UNI_FILTER_PARAMS },
        window: 'today', end: 'now', compare: false, bodyAavid: false, keyDim: 'stat_time_hour', evidence: 'rows',
        note: HOURLY_TAG_NOTE,
    },
    'uni-live-goal': {
        label: '全域推广 · 推直播间概览（今日对昨日）', page: 'uni-prom-click', path: STAT, reqFrom: 'uniDataOverview',
        dataSetKey: 'site_promotion_post_overview', dimensions: ['marketing_goal'], metrics: UNI_LIVE_METRICS,
        filters: uniFilters('2'), extraBody: { FilterParams: UNI_FILTER_PARAMS },
        window: 'today', end: 'now', compare: true, bodyAavid: false, keyDim: 'marketing_goal', evidence: 'rows',
    },
    'uni-live-hourly': {
        label: '全域推广 · 推直播间分时（今日）', page: 'uni-prom-click', path: STAT, reqFrom: 'uniDataOverview_trend_today',
        dataSetKey: 'site_promotion_post_overview', dimensions: ['stat_time_hour'], metrics: UNI_LIVE_METRICS,
        filters: uniFilters('2'), orderBy: [{ Type: 1, Field: 'stat_time_hour' }], extraBody: { FilterParams: UNI_FILTER_PARAMS },
        window: 'today', end: 'now', compare: false, bodyAavid: false, keyDim: 'stat_time_hour', evidence: 'rows',
        note: HOURLY_TAG_NOTE,
    },
    products: {
        label: '商品消耗排行（近 7 天，全域口径，分页）', page: 'data-report', path: STAT, reqFrom: 'productlist',
        dataSetKey: 'overall_data_product_list',
        dimensions: ['qianchuan_product_id', 'qianchuan_product_name', 'qianchuan_product_info'], metrics: ['stat_cost_for_overall_roi2'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('adlab_mode_fork', '1'), cond('marketing_goal', '1'), cond('adlab_scene_fork', '1')],
        orderBy: [{ Type: 2, Field: 'stat_cost_for_overall_roi2' }], paged: true,
        window: 'week', end: 'now', compare: false, bodyAavid: true, keyDim: 'qianchuan_product_id', evidence: 'rows',
    },
    awemes: {
        label: '抖音号消耗排行（近 7 天，分页）', page: 'data-report', path: STAT, reqFrom: 'awemelist_1', dataSetKey: 'overall_data_aweme_list',
        dimensions: ['anchor_show_id', 'anchor_name', 'anchor_icon', 'anchor_auth_type'], metrics: ['stat_cost_for_roi2'],
        // The page's search box sends anchor_name IN [""] when it is empty; copied as it is.
        filters: (aavid) => [cond('advertiser_id', aavid), cond('anchor_name', ''), cond('adlab_mode_fork', '1'),
            cond('marketing_goal', '1'), cond('adlab_scene_fork', '1')],
        orderBy: [{ Type: 2, Field: 'stat_cost_for_roi2' }], paged: true,
        window: 'week', end: 'now', compare: false, bodyAavid: true, keyDim: 'anchor_show_id', evidence: 'rows',
    },
    'standard-hourly': {
        label: '标准推广 · 推直播今日分时（对昨日）', page: 'promo-standard', path: STAT, reqFrom: 'commonGetDataOverview',
        dataSetKey: 'cm_prom_room_feed', dimensions: ['stat_time_hour', 'advertiser_id'],
        metrics: ['stat_cost', 'show_cnt', 'ctr', 'click_cnt', 'cpm_platform', 'all_order_prepay_and_pay_roi_7days',
            'all_order_pay_count_7days', 'all_order_pay_gmv_7days', 'pay_order_count', 'pay_order_amount', 'prepay_and_pay_order_roi'],
        filters: (aavid) => [cond('advertiser_id', aavid), cond('pricing_category', '2'), cond('ecp_app_id', '1'),
            cond('combined_campaign_type', '1'), cond('scene', '3', '4', '5', '6', '1', '2', '0'), cond('marketing_goal', '2')],
        orderBy: [{ Field: 'stat_time_hour', Type: 1 }],
        window: 'today', end: 'now', compare: true, bodyAavid: true, keyDim: 'stat_time_hour', evidence: 'rows',
    },
});

const EVIDENCE = { rows: 'rows seen 2026-09-28', empty: 'empty answer only (2026-09-28)' };
const PAGED_OPTIONS = ['page-size', 'limit', 'max-pages'];

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, view: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, refer: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const viewLines = Object.entries(VIEWS).map(([name, v]) => `    ${name.padEnd(19)}${v.label}  [${v.paged ? 'paged, ' : ''}${v.compare ? 'with comparison, ' : ''}${EVIDENCE[v.evidence]}${v.note ? ', see the note below' : ''}]`).join('\n');
const noteLines = Object.entries(VIEWS).filter(([, v]) => v.note).map(([name, v]) => `  ${name}: ${v.note}`).join('\n');

export const help = `dy qianchuan report — the numbers of the 千川 数据 pages and 全域推广 overviews, one named view per page request (read only)

  --view <v>           required; one of:
${viewLines}
  --start <date>       window start, YYYY-MM-DD (default: the page's — today, or 6 days before --end)
  --end <date>         window end (default: today, Beijing time; not after today). Ending today the request ends "now" or at
                       23:59:59 as that view's page does; any other day ends at 23:59:59. A view with a comparison also sends
                       the period of the same length just before, same time of day, as the page does.
  --refer <s>          the page's own "refer" log string (ecp,<frame id>,<module id>[,<data set key>]), passed through verbatim;
                       not sent by default (its ids belong to the page's module configuration; whether the platform needs it
                       is unverified)
${ACCOUNT_HELP}  --page-size <n>      rows per request, paged views only (default 10, as the pages send; at most 50 here — sizes above
                       what the pages send, 10 or 20, have not been tried)
  --limit <n>          stop after this many rows (paged views)
  --max-pages <n>      stop after this many requests (paged views; default 10)
  --raw                keep the platform's rows and Totals row as sent instead of the projection
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Every row carries its dimensions (value + the page's text) and metrics; a metric cell is { value, text, comparison? }: value is the
platform's number in the unit of its own text (no 1/100000 factor here, unlike plan budgets; the unit label 元 / % is the page's
column header and was not captured), null where the platform's text is "-" (no value — never 0), and a real zero stays 0.
comparison.ratio is a fraction: null where the platform says "-" (nothing to divide: both values zero or no value); where the
comparison value is 0 (or "-") and the current one is not, the platform itself sends 1 ("100%") — its convention, not growth.
totals is the platform's Totals row. total is the platform's TotalCount and complete is true only when the platform reported it
and every one of those rows is here. An answer that counts zero rows (TotalCount "0") is a result with no rows, total 0,
complete true. StatsData {} (no keys — seen for other data sets on this endpoint, never for these views) counts nothing: it is a
result with no rows, total null and complete false, not a verified "no data". A TotalCount that contradicts the rows (none on
the page although it says more, or fewer than the rows sent) is SCHEMA_MISMATCH. Views marked "empty answer only" have never
been seen with rows. The page's IsDownload (export task) is never sent.

Notes on single views:
${noteLines}
`;

/** Add days to a YYYY-MM-DD date. */
function shiftDate(date, days) {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
}

/**
 * The window of one request: start "<start> 00:00:00", end "<end> <now>" (only for an end that is today and a view
 * whose page sends "now") or "<end> 23:59:59", and — for a view with a comparison — the same-length period just before,
 * ending at the same time of day (the request builder's setComparisonDateRange, read in the captured bundle).
 */
export function resolveWindow(view, opts, nowMs) {
    const today = beijingDate(0, nowMs);
    const end = dateOption(opts, 'end', today);
    if (end > today) throw usageError(`--end ${end} is after today (${today}, Beijing time)`);
    const start = dateOption(opts, 'start', shiftDate(end, view.window === 'week' ? -6 : 0));
    if (start > end) throw usageError(`--start ${start} is after --end ${end}`);
    const clock = end === today && view.end === 'now' ? new Date(nowMs + 8 * 3600e3).toISOString().slice(11, 19) : '23:59:59';
    const window = { start: `${start} 00:00:00`, end: `${end} ${clock}`, compareStart: null, compareEnd: null };
    if (view.compare) {
        const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400e3) + 1;
        window.compareStart = `${shiftDate(start, -days)} 00:00:00`;
        window.compareEnd = `${shiftDate(end, -days)} ${clock}`;
    }
    return window;
}

/** The request body of one view over one window (and one page, for a paged view). */
export function statBody(view, { aavid, window, page = 1, pageSize = 10, refer = null }) {
    const body = { DataSetKey: view.dataSetKey, Metrics: [...view.metrics] };
    if (view.dimensions !== undefined) body.Dimensions = [...view.dimensions];
    body.StartTime = window.start;
    body.EndTime = window.end;
    if (view.compare) body.ComparisonParams = { RatioStartTime: window.compareStart, RatioEndTime: window.compareEnd };
    body.Filters = { ConditionRelationshipType: 1, Conditions: view.filters(aavid) };
    if (view.orderBy) body.OrderBy = view.orderBy.map((o) => ({ ...o }));
    if (view.paged) {
        // The page writes { Limit, Offset } on the daily table and { Offset, Limit } on the pickers; same object, same order here.
        const offset = (page - 1) * pageSize;
        body.PageParams = view.limitFirst ? { Limit: pageSize, Offset: offset } : { Offset: offset, Limit: pageSize };
    }
    if (view.extraBody) Object.assign(body, JSON.parse(JSON.stringify(view.extraBody)));
    if (refer) body.refer = refer;
    if (view.bodyAavid) body.aavid = aavid;
    return body;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** One metric cell as { value, text, comparison? }; "-" is the platform's "no value" and becomes value null. */
export function metricCell(cell, name, what, { compare }) {
    if (!isObject(cell)) throw mismatch(what, `metric "${name}" is not a value cell`);
    if (typeof cell.Value !== 'number' || !Number.isFinite(cell.Value)) throw mismatch(what, `metric "${name}".Value is not a number`);
    if (typeof cell.ValueStr !== 'string') throw mismatch(what, `metric "${name}".ValueStr is not a string`);
    const out = { value: cell.ValueStr === '-' ? null : cell.Value, text: cell.ValueStr };
    if (cell.Comparison !== undefined || compare) {
        const c = cell.Comparison;
        if (!isObject(c)) throw mismatch(what, `metric "${name}" has no Comparison although a comparison window was asked`);
        if (typeof c.Value !== 'number' || !Number.isFinite(c.Value) || typeof c.ValueStr !== 'string'
            || typeof c.Ratio !== 'number' || !Number.isFinite(c.Ratio) || typeof c.RatioStr !== 'string') {
            throw mismatch(what, `metric "${name}".Comparison is not { Value, ValueStr, Ratio, RatioStr }`);
        }
        out.comparison = {
            value: c.ValueStr === '-' ? null : c.Value, text: c.ValueStr,
            ratio: c.RatioStr === '-' ? null : c.Ratio, ratioText: c.RatioStr,
        };
    }
    return out;
}

function dimensionCell(cell, name, what) {
    if (!isObject(cell) || typeof cell.Value !== 'string' || typeof cell.ValueStr !== 'string') {
        throw mismatch(what, `dimension "${name}" is not { Value, ValueStr } of strings`);
    }
    return { value: cell.Value, text: cell.ValueStr };
}

function cellsOf(obj, wanted, what, label, project) {
    if (!isObject(obj)) throw mismatch(what, `${label} is not an object`);
    for (const name of wanted) if (!(name in obj)) throw mismatch(what, `${label} has no "${name}", which the request asked for`);
    return Object.fromEntries(Object.entries(obj).map(([k, cell]) => [k, project(cell, k)]));
}

/** One answer row as { dimensions, metrics }, checked against the contract above. */
export function projectRow(row, view, what) {
    if (!isObject(row)) throw mismatch(what, 'a row is not an object');
    return {
        dimensions: cellsOf(row.Dimensions, view.dimensions ?? [], what, 'row.Dimensions', (c, k) => dimensionCell(c, k, what)),
        metrics: cellsOf(row.Metrics, view.metrics, what, 'row.Metrics', (c, k) => metricCell(c, k, what, view)),
    };
}

/**
 * One stats answer, checked: { rows (the platform's own row objects), total (its TotalCount, null when it sent none),
 * totals (the projected Totals row, null when it sent none), totalsRaw (the platform's Totals object as sent) }.
 * `offset` is the row the page starts at (0 for an unpaged view): a page with no row on it is only consistent with a
 * TotalCount that stops at or before that offset, and a page never has more rows than TotalCount.
 * Empty forms: see the header.
 */
export function statsPage(json, view, what, { offset = 0 } = {}) {
    const data = objectField(json, 'data', what);
    if (data.BaseResp !== undefined) {
        const b = data.BaseResp;
        if (!isObject(b) || typeof b.StatusCode !== 'number') throw mismatch(what, '"BaseResp" is not { StatusCode, StatusMessage }');
        if (b.StatusCode !== 0) {
            throw new DyError('PLATFORM_ERROR', `${what}: BaseResp.StatusCode ${b.StatusCode}${b.StatusMessage ? ` — ${b.StatusMessage}` : ''}`, { platformCode: b.StatusCode });
        }
    }
    const sd = objectField(data, 'StatsData', what);
    const total = totalField(sd, 'TotalCount', what, { required: false });
    const rows = sd.Rows === undefined ? [] : rowsField(sd, 'Rows', what);
    // The platform's own count against the page it sent. Missing or empty Rows with a TotalCount that reaches past this
    // page's first row, or more rows than TotalCount, contradict themselves: refused, not read as an empty page (empty: true
    // beside a positive total) or as a complete one (total 0 beside ten rows).
    if (rows.length === 0 && total !== null && total > offset) {
        throw mismatch(what, `"Rows" is ${sd.Rows === undefined ? 'missing' : 'an empty list'} although TotalCount is ${total}${offset ? ` (this page starts at row ${offset})` : ''}`);
    }
    if (total !== null && rows.length > total) throw mismatch(what, `the page has ${rows.length} rows but TotalCount is ${total}`);
    let totals = null;
    if (sd.Totals !== undefined) totals = cellsOf(sd.Totals, view.metrics, what, 'Totals', (c, k) => metricCell(c, k, what, view));
    else if (rows.length > 0) throw mismatch(what, '"Totals" is missing');
    if (rows.length > 0 && total === null) throw mismatch(what, '"TotalCount" is missing');
    rows.forEach((row, i) => projectRow(row, view, `${what} row ${i}`));
    return { rows, total, totals, totalsRaw: sd.Totals ?? null };
}

function validateOptions(opts) {
    checkAccountOption(opts);
    if (opts.view === undefined || opts.view === '') {
        throw usageError('--view is required', `Views: ${Object.keys(VIEWS).join(', ')}.`);
    }
    if (!Object.hasOwn(VIEWS, opts.view)) throw usageError(`unknown --view "${opts.view}"`, `Views: ${Object.keys(VIEWS).join(', ')}.`);
    const view = VIEWS[opts.view];
    if (opts.refer !== undefined && !/^[\x21-\x7e]{1,200}$/.test(opts.refer)) {
        throw usageError('--refer must be a string of printable characters without spaces (at most 200), as the page builds it');
    }
    if (!view.paged) {
        const given = PAGED_OPTIONS.filter((o) => opts[o] !== undefined);
        if (given.length) throw usageError(`--${given[0]} applies to the paged views only (${Object.keys(VIEWS).filter((n) => VIEWS[n].paged).join(', ')}); "${opts.view}" is one request`);
    }
    return view;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const view = validateOptions(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const window = resolveWindow(view, opts, nowMs);
    // Ten pages of ten by default: a report is a look, not an export.
    const paging = view.paged ? listOptions({ ...opts, 'max-pages': opts['max-pages'] ?? '10' }, { defaultPageSize: 10, maxPageSize: 50 }) : null;
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const send = async (page, pageSize) => {
            const what = `${view.label} page ${page}`;
            const request = buildRequest({
                site, path: view.path, method: 'POST',
                query: { ...(view.reqFrom ? { reqFrom: view.reqFrom } : {}), ...accountQuery(account) },
                body: statBody(view, { aavid: account.aavid, window, page, pageSize, refer: opts.refer ?? null }),
            });
            return statsPage(await readJson(t, site, request, { what }), view, what, { offset: view.paged ? (page - 1) * pageSize : 0 });
        };
        const project = opts.raw ? null : (row) => projectRow(row, view, view.label);
        const rowKey = view.keyDim ? (row) => row.Dimensions[view.keyDim].Value : null;
        let first = null; // the first answer's Totals row (the platform's own, and its projection)
        let list;
        if (view.paged) {
            list = await readList({
                name: view.label, ...paging, firstPage: 1,
                readPage: async (page, pageSize) => {
                    const answer = await send(page, pageSize);
                    first ??= answer;
                    return { list: answer.rows, total: answer.total };
                },
                rowKey, project,
            });
        } else {
            const answer = await send(1);
            first = answer;
            list = {
                total: answer.total, returned: answer.rows.length, pages: 1,
                complete: answer.total === answer.rows.length, // false too when the platform sent no TotalCount (null is no number)
                rows: project ? answer.rows.map(project) : answer.rows,
            };
        }
        return {
            result: {
                site: site.id, command: 'report', view: opts.view, label: view.label, endpoint: `POST ${view.path}`,
                dataSetKey: view.dataSetKey, dimensions: view.dimensions ?? [], metrics: view.metrics,
                window, evidence: EVIDENCE[view.evidence], note: view.note ?? null, ...list,
                // complete only when the platform said how many rows it has (TotalCount) and every one of them is here: an
                // answer that counts nothing (StatsData {}) is a result with no rows, not a set known to be complete
                complete: list.complete && list.total !== null,
                empty: list.returned === 0,
                totals: first === null ? null : (opts.raw ? first.totalsRaw : first.totals),
            },
        };
    } finally {
        t.close();
    }
}
