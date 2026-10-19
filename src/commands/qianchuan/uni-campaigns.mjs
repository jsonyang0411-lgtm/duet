// `qianchuan uni-campaigns`: 全域推广 · 推商品 plans of one advertiser account, one page view at a time.
//
// The 全域推广 page lists 推商品 plans in four views (2026-09-28: each view's own request captured while switching
// tabs, and the plan ids on screen matched the ids it answered):
//
//   商品自选 (uniPromShopView 1) | 全店托管 (uniPromShopView 2)  ×  控成本投放 (smartBidType 0) | 放量投放 (smartBidType 7)
//
// Each view is one flat POST /ad/api/pmc/v1/uni-promotion/ad/list-required body, copied from the page (dataSetKey
// and metrics are the page's column set for that view). The page follows each answer with list-optional, keyed by
// the answer's sessionId (needRequestOptional: true), for more columns; this command does the same and merges the
// two by plan id. Plan status: see planStatus in common.mjs.
//
// Two plan tables, two scenes (`--scene`). The four views above are the 全域推广 table: its request hard-codes `adlabScene: 0`. An account also holds 商品乘方 plans (adlabScene 1) in ANOTHER table
// (page /uni-prom/overall; on the live account of 2026-10-09 it held more plans than the four views listed), which none of those views shows. `--scene overall` reads that table with its own requests
// (overall-campaigns.mjs: the nested list-required body and list-summary for the total), `--scene all` both one after the other; the default, `--scene uni`, is what this command always read.
// `complete` is per listing — one view of ONE scene — and says nothing about the account (completeMeans of the result says so).
//
// Not offered: 推直播间. On the captured account the page sends no table request there, because
// get-uni-prom-has-pc-delivery answers hasPcDelivery false for mar_goal 2 and the page then shows an empty table,
// so the live table body has not been seen. The nested Params body this command used before is the 推直播间
// 「播前」widget's request (UniLiveBeforeLiveTab: MarGoal 2, 控成本, frozen / system-disabled / deleted / ended
// plans left out, last 7 days), not a plan table.
//
// What each plan spent and returned (`stats` of every row). The same list-required answer carries them: the request's `metrics`
// (the page's column set of the view, below) are answered per plan in `data.adStatsMap`, which planPage (common.mjs, where the
// answer's shape and the page's code are written down) reads when it is asked to. So the figures need no list-optional: --no-optional
// changes none of them. The request that carries them needs no page signature (it is the one sent over --transport http), but that
// its HTTP answer carries the map has not been seen live. The window of the figures is the request's start_time / end_time, i.e.
// --start / --end; every listing says it again as `statsWindow`, next to the rows.

import { DyError, usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, objectField, LIST_HELP, LIST_OPTIONS, listOptions, beijingDate, dateOption } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, accountQuery, planPage, planRow, qianchuanContext } from './common.mjs';
import { OVERALL_COLUMNS, OVERALL_DEFAULT_PAGE_SIZE, OVERALL_MAX_PAGE_SIZE, OVERALL_PAGE_VIEWS, readOverallListing } from './overall-campaigns.mjs';

const PRODUCT_METRICS = [
    'stat_cost_for_roi2', 'stat_cost_for_roi2_primary', 'total_pay_order_count_for_roi2', 'total_pay_order_count_for_roi2_primary',
    'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2_primary',
    'total_prepay_and_pay_order_roi2', 'total_prepay_and_pay_order_roi2_primary', 'total_cost_per_pay_order_for_roi2',
    'total_cost_per_pay_order_for_roi2_primary', 'total_ecom_platform_subsidy_amount_for_roi2',
    'total_ecom_platform_subsidy_amount_for_roi2_primary', 'stat_cost_for_overall_roi2', 'stat_cost_for_overall_roi2_primary',
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h_primary',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h_primary',
    'shop_estimated_comission_cost', 'shop_estimated_comission_cost_primary', 'total_prepay_and_pay_settle_roi2_1h',
    'total_prepay_and_pay_settle_roi2_1h_primary', 'total_order_settle_amount_for_roi2_1h',
    'total_order_settle_amount_for_roi2_1h_primary', 'total_order_settle_amount_rate_for_roi2_1h',
    'total_order_settle_amount_rate_for_roi2_1h_primary', 'total_refund_order_gmv_for_roi2_1h_rate',
    'total_refund_order_gmv_for_roi2_1h_rate_primary',
];
const SHOP_METRICS = [
    'total_pay_order_count_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_for_roi2',
    'total_pay_order_coupon_amount_for_roi2', 'total_ecom_platform_subsidy_amount_for_roi2',
    'total_unfinished_estimate_order_gmv_for_roi2', 'stat_cost_for_roi2', 'total_prepay_and_pay_order_roi2',
    'total_cost_per_pay_order_for_roi2', 'total_prepay_and_pay_settle_roi2_1h', 'total_order_settle_amount_for_roi2_1h',
    'total_order_settle_amount_rate_for_roi2_1h', 'total_refund_order_gmv_for_roi2_1h_rate', 'stat_cost_for_overall_roi2',
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h',
];

export const VIEWS = Object.freeze({
    product: { label: '商品自选', uniPromShopView: 1, dataSetKey: 'product_roi2_promotion', metrics: PRODUCT_METRICS, extra: { ad_cost_status: -1 } },
    shop: { label: '全店托管', uniPromShopView: 2, dataSetKey: 'site_promotion_allshop_list', metrics: SHOP_METRICS, extra: {} },
});
export const BIDS = Object.freeze({
    // list-optional modules as the page asks for them after each bid type's list.
    custom: { label: '控成本投放', smartBidType: 0, optionalModules: [22, 29, 34, 50, 9, 7, 8, 16, 14, 17, 25, 26, 38, 40, 42, 43, 37, 41, 55, 52, 30, 21, 36] },
    nobid: { label: '放量投放', smartBidType: 7, optionalModules: [22, 50, 9, 7, 8, 16, 14, 17, 25, 26, 38, 40, 42, 43, 37, 41, 55, 52, 33] },
});

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS,
    goal: { type: 'string' }, scene: { type: 'string' }, 'overall-columns': { type: 'string' }, view: { type: 'string' }, bid: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, 'no-optional': { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** Read by the CLI (list-output.mjs listOutputOf): the lines of --format ndjson carry `listing`, so --fields cannot ask for a field of that name. */
export const namesListings = true;

export const help = `dy qianchuan uni-campaigns — 全域推广 · 推商品 plans of an advertiser account, per page view (read only)

  --scene <s>          uni (the 全域推广 table, adlabScene 0 — the default and what this command always read) | overall (the 商品乘方 table, adlabScene 1) | all (both, one after the other)
  --view <v>           product (商品自选) | shop (全店托管) | all (default: both)
  --bid <b>            custom (控成本投放) | nobid (放量投放) | all (default: both); the 商品乘方 table has custom only (nobid with --scene overall or all is a usage error)
  --overall-columns <c>  page (default) | cost — the columns of the 商品乘方 table's rows (--scene overall or all): page = the 乘方 page's own dataset and columns for the view (商品自选 30, 全店托管 14:
                       综合营销ROI, 综合成本, 净成交金额, 成交笔数, …), cost = the one-metric request of earlier versions (stat_cost_for_roi2 only)
  --start <date>       data window start, YYYY-MM-DD (default: the --end date — today, Beijing time, as the page, when neither is given); the window of every stats figure
  --end <date>         data window end (default: today)
  --no-optional        skip list-optional (then the diagnosis column is unknown; over --transport http it is always skipped,
                       because list-optional answers an empty 200 without the page signature); the stats do not depend on it
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

--page-size: at most 100 (default 20; 100 with --scene overall). The 全域 table's list-required answered page_size 50 and 100 when they were tried live (2026-10-09, VALIDATION section 36); the 商品乘方 table's answered 100 (one page held all of its rows, same section). Each view is read one page after another.

One listing per view, each read with the request the page sends for that view, with the page's status filter
"all" (ad_status_filter_type 0; the front end has a separate "all including deleted"). status.switch is the plan's own on/off switch (adOptType), status.delivery
the platform's delivery state (计划状态), status.diagnosis the list-optional delivery tag; unknown stays unknown.
推直播间 is not offered: its table request has not been seen (the captured account has no live plans).

Scenes (--scene). An account's plans live in TWO plan tables. uni, the default, is the 全域推广 table's four views (adlabScene 0), read exactly as before. overall is the 商品乘方 table (adlabScene 1;
route title 综合营销, page /uni-prom/overall): none of its plans is in the four views (on the live account of 2026-10-09 it held more plans than the four views listed). It is read with its own two
requests, taken from the page code and answered by the platform on 2026-10-09: POST list-summary for the table's total (a string of digits), then POST list-required with the page's NESTED body
(SophonxDataSetKey overall_roi_promotion_list_for_product, SmartBidType 0, the window --start..--end, newest first), page after page until the total is reached; the list answer carries no total of its
own. The page size defaults to 100 here (20 for uni; at most 100 for both). Only 控成本 plans exist in that table, so --bid nobid with --scene overall or all is a usage error; the views are the same two,
商品自选 and 全店托管. Every row of an overall listing must read adlabScene 1: a row of another scene means the platform ignored the scene, and the command fails (SCHEMA_MISMATCH) instead of mixing two tables.
list-optional is not asked for the 商品乘方 table (its request was never captured), so status.diagnosis is null there (the result's optional says so). A 乘方 row's stats hold the columns of
--overall-columns: page (the default) is the request the 乘方 page itself sends on an account whose 乘方 table is that React page (/overall-prom; captured 2026-10-12): SophonxDataSetKey
overall_roi_promotion_list_for_product_v2 with 30 metrics for 商品自选 (15 columns, each beside its _primary) and overall_roi_unishop_promotion_list_for_product_v2 with 14 for 全店托管, AdFilter.IsOverallRoi 1,
NeedRequestOptional true, Dimensions ["dynamic_external_action"]; the figures are cells { value, valueStr, controlType } as in the 全域 table. 综合营销ROI is total_prepay_and_pay_settle_overall_roi2_1h and equals
净成交金额 (total_order_settle_amount_for_roi2_1h) ÷ 综合成本 (stat_cost_for_overall_roi2): a 乘方 plan's goal (roi2Goal) is compared with THAT figure. On the account it was tried on IsOverallRoi 1 hid no plan (every row of the
list-summary total came back; the summary is asked without it — a table it did cut would read as an incomplete listing); on an account whose 乘方 table is not that page the platform may refuse the v2 datasets: then
--overall-columns cost asks for stat_cost_for_roi2 alone, as earlier versions did. What the text below says of the 全域 request's 28 / 16 metrics does not apply to the 乘方 rows. Whether the
platform answers the two requests over --transport http has not been tried. Every row says its scene: adlabScene (the platform's number, read by the page's own kind test) and scene
(uni | overall; null when the platform gave none).
complete is PER LISTING — one view of ONE scene read to its end — and the result's complete means "every listing was". It is not a statement about the account: the plans of the scene you did not ask
for (a 商品乘方 plan is in none of the default views) and all 推直播间 plans are in no listing; completeMeans in the result says so for the run. A 乘方 listing is complete when the rows read equal the total
of list-summary (the number the page itself pages by): the list answer carries none, and a table that holds more rows than list-summary says is noticed only when a page comes back past that total — not
when the total is an exact multiple of the page size.

stats (every row): what each plan spent and returned — the plan table's own figures, PER PLAN, for the window --start..--end (also printed as
statsWindow in every listing). Account-level figures (the account's totals, by day / hour / goal) are \`dy qianchuan report\`, not this. One entry for each
metric the request asks the platform for (${PRODUCT_METRICS.length} for 商品自选, ${SHOP_METRICS.length} for 全店托管: the page's column set of the view; a …_primary metric is the 基础 line under a cell,
the figure without 一键起量 / 素材追投 / 搜索抢首屏), keyed by the REQUEST's metric name in the request's order, each { value, valueStr, controlType } exactly as the
platform sent it (nothing converted; the answer names the metrics in camelCase, stat_cost_for_roi2 -> statCostForRoi2). stats is null when the answer has no entry
for the plan; a metric is null when the entry has no cell for it, a field when the cell lacks it. Never a zero: what the answer lacks is null, and a cell the platform does
send is passed on as sent, a value 0 included — read the three fields together (a cell the page would show as a dash may carry a value 0, as the cells of \`dy qianchuan report\`
do for their "-" text; what the platform sends for a plan without a figure has not been read). --raw: stats is the platform's whole adStatsMap entry
of the plan (null when it has none). An entry or a cell of another type is SCHEMA_MISMATCH (naming the plan and the field), raw or not.
  valueStr     the platform's text of the cell, what the plan table shows (qc/uni-pmc index~31.06859b53.js @57710: metrics.<name>.valueStr, else metrics.<name>.value)
  controlType  the front end's ControlType (index~143.0fc3f3f0.js @54563): 0 Empty, 1 Enable, 2 Deny. What the page does with it depends on the formatter: the plan table's own cell
               (index~31 @57710, above) does not look at it; index~144.5409ecb1.js @5625 shows a dash for anything that is not Enable; index~162.7d74bb51.js @41085 shows a dash
               for Empty and nothing for Deny, but only for the older metric types (with metricDataType v1.5 or v2 it returns valueStr, else value, whatever controlType says).
               Read that way it tells whether there is a figure, NOT the unit.
  unit         comes with the metric's kind, not with controlType: the front end's value types PRICE 0 (money, 元) / RATE 1 (percent) / INTEGER 2 (count) / NORMAL 3
               (a plain number such as an ROI), index~143 @59731. The page's dictionary names the kind of total_pay_order_count_for_roi2 (count),
               total_prepay_and_pay_order_roi2 (ROI) and total_cost_per_pay_order_for_roi2, total_pay_order_gmv_for_roi2, total_pay_order_gmv_include_coupon_for_roi2,
               total_pay_order_coupon_amount_for_roi2, total_unfinished_estimate_order_gmv_for_roi2 (money); for the other metrics the kind is in the platform's dataset
               configuration, not in the code read. The cost cell (stat_cost_for_roi2) is in 元: read live on 2026-10-09 (docs/VALIDATION.md section 37), on plans that had spent, its \`value\` and the number in its
               \`valueStr\` had a ratio of 1.000 — as the page's own banner check on this dataset (product_roi2_promotion) reads it, Number(statCostForRoi2.value) > 500 (index~160.46a67148.js @19809). That is all that
               was compared: the other money metrics, the rates and the counts were not, and the page's code points both ways for a PRICE value (its older cell formatter divides it by 1e5 to get 元,
               index~162 @41811, and the one at index~144 @5625 likewise; budgets are in that unit, 1/100000 yuan; and it writes a RATE value with "%" and no factor). For any metric but the cost cell use
               valueStr, or compare it with value first.
The figures are in the list-required answer itself: --no-optional does not change them. --transport http sends that same request (the same body), but that its
answer carries adStatsMap has not been seen live; when the answer has none, every stats is null and the listing's notes say so (an adStatsMap that is merely empty gives
the same null stats without a note: compare with the page's answer before concluding anything).

With --format ndjson every line carries \`listing\` — the name of the listing its row belongs to (e.g. 推商品 › 商品自选 › 控成本投放) — and the summary's \`listings[i]\` carries the same name. So a field called \`listing\` cannot be asked for with --fields in that format (it is refused before any request).
`;

export function uniBody({ aavid, view, bid, start, end, page, pageSize }) {
    const v = VIEWS[view];
    return {
        _origin_ajax_: 1, mar_goal: 1, dataSetKey: v.dataSetKey, page, page_size: pageSize,
        order_by_type: 2, order_by_field: 'create_time',
        start_time: `${start} 00:00:00`, end_time: `${end} 23:59:59`,
        smartBidType: BIDS[bid].smartBidType, adlabScene: 0, ...v.extra, ad_status_filter_type: 0,
        uniPromShopView: v.uniPromShopView, metrics: v.metrics, listModules: [10, 4, 20, 25, 254, 25],
        needRequestOptional: true, DiscardTotalNum: true, aavid,
    };
}

function choices(opts, name, table) {
    const v = opts[name] ?? 'all';
    if (v === 'all') return Object.keys(table);
    if (!Object.hasOwn(table, v)) throw usageError(`--${name} must be ${Object.keys(table).join(', ')} or all`);
    return [v];
}

/** `--scene`: which plan tables a run reads, in the order it reads them. uni (the 全域推广 table, adlabScene 0) is the default and is what this command always read. */
const SCENE_CHOICES = Object.freeze({ uni: ['uni'], overall: ['overall'], all: ['uni', 'overall'] });
function sceneChoices(opts) {
    const v = opts.scene ?? 'uni';
    if (!Object.hasOwn(SCENE_CHOICES, v)) throw usageError(`--scene must be uni, overall or all (got ${JSON.stringify(String(v).slice(0, 40))})`);
    return SCENE_CHOICES[v];
}

/** What the result says about list-optional for the 商品乘方 table, whose request was never captured. */
const OPTIONAL_OVERALL = 'not asked for the 商品乘方 scene: its list-optional request was never captured, so status.diagnosis is null (unknown) for those plans';

/** What the result says about the total of a 乘方 listing (a sentence of completeMeans): list-summary's, with what that does not see (overall-campaigns.mjs, the header's THE TOTAL AND THE ROWS). */
const OVERALL_TOTAL_MEANS = 'A 商品乘方 listing\'s total is list-summary\'s (the number the page itself pages by; its list answer carries none) and its read stops where the rows read reach it: a table '
    + 'that holds more rows than list-summary says is noticed only when a page comes back past that total, not when the total is an exact multiple of the page size.';

/**
 * What `complete` means in a result, said in the result itself (`completeMeans`): it is per listing — one view of ONE scene — and the result's is "every listing was"; it is never
 * a statement about the account, whose plans of a scene that was not asked for, and all 推直播间 plans, are in no listing.
 */
const COMPLETE_MEANS = Object.freeze({
    uni: 'complete says every listing (one view and bid type of the 全域 scene, adlabScene 0) was read to its end. It is not a count of the account\'s plans: its 商品乘方 plans (adlabScene 1, another plan '
        + 'table) are in none of these listings — read them with --scene overall, or both scenes with --scene all — and 推直播间 plans are in no listing of this command.',
    overall: 'complete says every listing (one view and bid type of the 商品乘方 scene, adlabScene 1) was read to its end. It is not a count of the account\'s plans: its 全域 plans (adlabScene 0, the '
        + 'other plan table) are in none of these listings — read them with --scene uni (the default), or both scenes with --scene all — and 推直播间 plans are in no listing of this command. '
        + OVERALL_TOTAL_MEANS,
    'uni+overall': 'complete says every listing (one view and bid type of ONE scene each: the 全域 scene, adlabScene 0, and the 商品乘方 scene, adlabScene 1) was read to its end. It is still not a '
        + 'count of the account\'s plans: 推直播间 plans are in no listing of this command. ' + OVERALL_TOTAL_MEANS,
});
const completeMeans = (scenes) => COMPLETE_MEANS[scenes.join('+')];

/**
 * list-optional for one list-required answer, as a Map plan id → optional plan. A platform refusal or an answer
 * of another shape is kept as `error` (the diagnosis then stays unknown); losing the page or the login is thrown.
 */
async function readOptional(t, site, account, sessionId, modules, what) {
    if (!sessionId) return { byId: null, error: `${what}: list-required answered no sessionId` };
    const request = buildRequest({
        site, path: '/ad/api/pmc/v1/uni-promotion/ad/list-optional', method: 'POST', query: accountQuery(account),
        body: { _origin_ajax_: 1, SessionID: sessionId, ListAdsModules: modules, aavid: account.aavid },
    });
    try {
        const json = await readJson(t, site, request, { what });
        const ads = rowsField(objectField(json, 'data', what), 'adInfos', what, { id: 'id' });
        return { byId: new Map(ads.map((ad) => [String(ad.id), ad])), error: null };
    } catch (err) {
        if (err instanceof DyError && (err.code === 'PLATFORM_ERROR' || err.code === 'SCHEMA_MISMATCH')) {
            return { byId: null, error: err.message };
        }
        throw err;
    }
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    if (opts.goal !== undefined && opts.goal !== 'product') {
        throw usageError(`--goal ${opts.goal} is not offered: only 推商品 (product) views have been captured`,
            '推直播间: the page sends no table request on an account without live plans, so its request is unknown.');
    }
    const scenes = sceneChoices(opts);
    const views = choices(opts, 'view', VIEWS);
    const bids = choices(opts, 'bid', BIDS);
    if (scenes.includes('overall') && opts.bid === 'nobid') {
        throw usageError(`--bid nobid cannot be read with --scene ${opts.scene}: the 商品乘方 table has 控成本 (custom) plans only (its request hard-codes SmartBidType 0; a 放量 plan cannot be upgraded to one)`,
            'Use --bid custom or --bid all, or --scene uni for the 放量 views of the 全域 table.');
    }
    const end = dateOption(opts, 'end', beijingDate(0));
    const start = dateOption(opts, 'start', end);
    if (start > end) throw usageError('--start is after --end');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    // the 商品乘方 table is read a page of up to 100 rows at a time (100 is what answered); every option error is raised here, before any transport exists
    const overallColumns = opts['overall-columns'] ?? 'page';
    if (!OVERALL_COLUMNS.includes(overallColumns)) throw usageError(`--overall-columns must be page or cost (got ${JSON.stringify(String(overallColumns).slice(0, 40))})`);
    const overallPaging = scenes.includes('overall')
        ? listOptions(opts, { defaultPageSize: OVERALL_DEFAULT_PAGE_SIZE, maxPageSize: OVERALL_MAX_PAGE_SIZE }) : null;
    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    // list-optional answers an empty 200 to a request without the page signature (2026-09-29: from Node over HTTP,
    // and from inside the page with an unsigned XHR), so over HTTP it is not asked; the diagnosis stays unknown.
    const skipOptional = Boolean(opts['no-optional']) || t.kind === 'http';
    const optionalMode = opts['no-optional'] ? 'skipped (--no-optional)'
        : t.kind === 'http' ? 'not asked over HTTP: list-optional needs the page signature' : 'merged';
    try {
        const account = await qianchuanContext(t, opts);
        const listings = [];
        // the 全域 table's four views (nothing at all with --scene overall)
        for (const view of scenes.includes('uni') ? views : []) {
            for (const bid of bids) {
                const label = `推商品 › ${VIEWS[view].label} › ${BIDS[bid].label}`;
                const notes = [];
                const list = await readList({
                    // (a plan table's total lags behind its rows after a recent create: a full page that brings the rows to it is not the end — paging.mjs rule 5)
                    name: label, listing: label, ...paging, firstPage: 1, confirmEnd: true,
                    readPage: async (page, pageSize) => {
                        const what = `${label} page ${page}`;
                        const body = uniBody({ aavid: account.aavid, view, bid, start, end, page, pageSize });
                        const request = buildRequest({
                            site, path: '/ad/api/pmc/v1/uni-promotion/ad/list-required', method: 'POST',
                            query: accountQuery(account),
                            body,
                        });
                        // the figures are those of the metrics THIS request asks for: the answer's adStatsMap holds a cell for each
                        const answer = planPage(await readJson(t, site, request, { what }), what, {
                            totalRequired: true, stats: { metrics: body.metrics, raw: Boolean(opts.raw) },
                        });
                        if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });
                        if (answer.statsMapMissing) notes.push({ page, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' });
                        let optional = null;
                        if (!skipOptional && answer.list.length) {
                            optional = await readOptional(t, site, account, answer.sessionId, BIDS[bid].optionalModules, `${what} list-optional`);
                            if (optional.error) notes.push({ page, optionalError: optional.error });
                        }
                        // undefined: list-optional not asked; null: asked, no entry for this plan.
                        const rows = answer.list.map((ad) => ({
                            ...ad,
                            optional: skipOptional ? undefined : (optional?.byId?.get(String(ad.id)) ?? null),
                        }));
                        return { list: rows, total: answer.total };
                    },
                    rowKey: (ad) => ad.id,
                    // the plan's columns as before, then its figures (planRow is shared with other commands and stays as it is)
                    project: opts.raw ? null : (ad) => ({ ...planRow(ad, ad.optional), stats: ad.stats }),
                });
                listings.push({
                    scene: 'uni', view: VIEWS[view].label, bid: BIDS[bid].label,
                    request: { mar_goal: 1, uniPromShopView: VIEWS[view].uniPromShopView, smartBidType: BIDS[bid].smartBidType },
                    statsWindow: { start, end },
                    ...list, ...(notes.length ? { notes } : {}),
                });
            }
        }
        if (scenes.includes('overall')) {
            // The 商品乘方 table (overall-campaigns.mjs): 控成本 only, the total from list-summary, list-optional never asked.
            for (const view of views) {
                const { list, notes, metrics } = await readOverallListing({
                    t, site, account, label: `乘方 推商品 › ${VIEWS[view].label} › ${BIDS.custom.label}`, uniPromShopView: VIEWS[view].uniPromShopView,
                    start, end, paging: overallPaging, raw: Boolean(opts.raw), columns: overallColumns,
                });
                listings.push({
                    scene: 'overall', view: VIEWS[view].label, bid: BIDS.custom.label,
                    request: { mar_goal: 1, adlabScene: 1, uniPromShopView: VIEWS[view].uniPromShopView, smartBidType: BIDS.custom.smartBidType },
                    statsWindow: { start, end }, statsMetrics: metrics,
                    ...(overallColumns === 'page' ? { statsDataset: OVERALL_PAGE_VIEWS[VIEWS[view].uniPromShopView].dataset } : {}),
                    ...list, ...(notes.length ? { notes } : {}),
                });
            }
        }
        const optional = scenes.length === 2 ? `uni: ${optionalMode}; overall: ${OPTIONAL_OVERALL}` : scenes[0] === 'uni' ? optionalMode : OPTIONAL_OVERALL;
        return {
            result: {
                site: site.id, command: 'uni-campaigns', goal: 'product', scenes, window: { start, end },
                complete: listings.every((l) => l.complete), completeMeans: completeMeans(scenes), optional, listings,
            },
        };
    } finally {
        t.close();
    }
}
