// The 商品乘方 plan table (AdlabScene 1), as `qianchuan uni-campaigns --scene overall` reads it: its two requests, built apart from the 全域 table's, and the reader of its pages.
//
// WHY A SECOND TABLE. One advertiser account holds plans of two scenes that live in two different plan tables (read-only investigation of the page code and two live reads,
// 2026-10-09, docs/VALIDATION.md section 36; the account held more plans in this table than in the four 全域 views `uni-campaigns` reads by default, and none in both):
//   - the 全域推广 table (AdlabScene Default 0) — its list request hard-codes `adlabScene: 0` (uni-pmc index~39.697ffb4c.js, request builder @72739, `adlabScene:0` @73267), which is what
//     uni-campaigns.mjs `uniBody` copies;
//   - the 商品乘方 table (AdlabScene OverallMarketing 1; route title 综合营销, header 千川乘方, page /uni-prom/overall, which on the live account redirected to /overall-prom): the component
//     OverallAdList (uni-pmc index~34.8bde2756.js, module 66486), whose own default page size is 10. A 乘方 product plan is a 控成本 plan: the table hard-codes SmartBidType CUSTOM (0), and a 放量
//     plan cannot be upgraded to one (index~39 @70571). Its views are the same two as the 全域 table's: 商品自选 (UniPromShopView 1) and 全店托管 (2).
//
// THE TWO REQUESTS, as the page's own code builds them for scene 1 (uni-pmc index~158.c8810c57.js, request builder @72919, loader module 533658) — and as they ANSWERED, from the project's
// own transport, on 2026-10-09 (a read-only probe; the bodies below are the ones that were sent):
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-summary?aavid&gfversion      the table's TOTAL
//     { DiscardTotalNum: true, AdFilter: { MarGoal: 1, AdlabMode: 1, AdlabScene: 1, SmartBidType: 0, UniPromShopFilter: { UniPromShopView: 1|2 }, StartTime, EndTime }, Metrics: [], aavid }
//     -> { status_code: 0, data: { totalNum: "<n>" (a STRING), totalMetrics } }       (the view that held no plan answered "0")
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required?aavid&gfversion     the rows — a NESTED body (the 全域 table's is flat)
//     { _origin_ajax_: 1, UseNewChain: true, Params: { DiscardTotalNum: true, NeedRequestOptional: false, SophonxDataSetKey: "overall_roi_promotion_list_for_product",
//         AdFilter: { MarGoal: 1, AdlabScene: 1, SmartBidType: 0, DataTimeRange: { StartTime, EndTime }, UniPromShopFilter: { UniPromShopView: 1|2 } },
//         OrderBy: { Field: "create_time", Type: 2 }, PageParams: { Page, PageSize }, Metrics: ["stat_cost_for_roi2"], ListAdsModules: [10, 4, 20] }, aavid }
//     -> { status_code: 0, data: { adInfos[n], adStatsMap{n}, adGoodsMap{n}, adRoomInfoMap, ownerCopyMaterialMap, ownerCopyMaterialMidMap, adDimensionsMap, moduleErrors, sessionId,
//          pagination: { page, pageSize } } }
//   Every row read adlabScene 1; page size 100 answered (the other sizes were not tried here); the plan ids the product picker names as held by a 乘方 plan (existingPlans.overall) were all among the
//   rows. THE ANSWER HAS NO TOTAL (pagination holds only page and pageSize): the total is list-summary's `totalNum`, which is why the summary is asked first.
//   StartTime / EndTime are "<day> 00:00:00" / "<day> 23:59:59": the command's --start / --end, as for the 全域 table.
// NOT SENT, because not known: list-optional for scene 1 (the page asks the table's list with NeedRequestOptional true and its own module ids) — so a 乘方 row has no `status.diagnosis`; the table's
// own metric set (it comes from getUserConfAndDataSet, never captured; the code names stat_cost_for_roi2, total_prepay_and_pay_order_roi2, total_prepay_and_pay_settle_roi2_1h and
// total_prepay_and_pay_settle_overall_roi2_1h for this dataset); AdStatusFilterType and HavingFilter (the page sends them only when the operator filters); and IsOverallRoi, the page's data-scope
// select, whose default would HIDE plans. Nothing in these two requests was ever sent over --transport http: whether the unsigned form is answered has not been tried.
//
// THE PAGE'S OWN COLUMNS (captured 2026-10-12, read-only, from the React 乘方 page /overall-prom on the live account whose 乘方 table is that page — capture --with-values, writes blocked; it was
// also read on the second Mac the same day, 3-day and 30-day windows, every plan of the table both times, the same cells as the 全域 table's): the page does not ask for the dataset above. Its list-required is
//   Params: { DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [10, 4, 20], OrderBy: { Field: "create_time", Type: 2 }, PageParams: { Page, PageSize },
//             AdFilter: { AdlabScene: 1, MarGoal: 1, SmartBidType: 0, DataTimeRange, IsOverallRoi: 1, UniPromShopFilter: { UniPromShopView: 1|2 } },
//             SophonxDataSetKey: "overall_roi_promotion_list_for_product_v2" (商品自选, 30 Metrics: 15 columns, each beside its `_primary`)
//                                 | "overall_roi_unishop_promotion_list_for_product_v2" (全店托管, 14 Metrics, no `_primary`), Dimensions: ["dynamic_external_action"], Metrics: [...] }
// (UseNewChain true at the top; the account is in the query). The columns are the platform's: getUserConfAndDataSet names total_prepay_and_pay_settle_overall_roi2_1h 「综合营销ROI」,
// stat_cost_for_overall_roi2 「综合成本」 and total_order_settle_amount_for_roi2_1h 「净成交金额」 — and 综合营销ROI = 净成交金额 ÷ 综合成本 (checked on three plans with sales): a 乘方 plan's goal
// (cost items [3, 4], deepExternalAction 576) is compared with THAT figure, not with a 全域 plan's ROI column. `columns: 'page'` of overallBody asks for exactly this (the key order of the
// page); the default, `columns: 'cost'`, is the one-metric request above, which everything else that reads the table (the create's read-back) keeps. IsOverallRoi 1 is the page's data-scope select: its
// default had been suspected of HIDING plans, and on this account it hid none (all the rows of the summary's total came back); the summary below is asked WITHOUT it, so a table it did cut would read as an incomplete
// listing (rows fewer than the total), never as a complete one.
//
// WHAT A ROW HAS. The row is the 全域 row's (planRow of common.mjs: the platform's own plan columns, status, budget, times, products — a plan's goods come from adGoodsMap exactly as for a 全域 row)
// and, because the request asks for ONE metric, `stats` holds ONE figure: { stat_cost_for_roi2: { value, valueStr, controlType } } — the plan's cost figure of the window, the first column of the 全域
// 商品自选 set too — read by the same cells as the 全域 rows (planPage → planStatsCells of common.mjs): null for a plan the answer's adStatsMap does not mention, null for a metric it has no cell
// for, a cell passed on as the platform sent it. No ROI, order or GMV column is asked for. The shape of the entries of the 乘方 adStatsMap was NOT looked at in the live read (counts only): an entry
// of another shape is SCHEMA_MISMATCH naming the plan and the field, exactly as for a 全域 row. `roi2Goal` is planRow's `ecpRoi2Goal`: where a 乘方 row keeps its 综合营销 ROI goal was not checked.
//
// EVERY ROW MUST BE A 乘方 ROW. A request that asks for scene 1 and is answered with a plan of another scene means the platform did not apply the filter: the listing would be a mix of two tables
// under a name that promises one. Every returned row is read by the page's own kind test (common.mjs sceneOf) and must say adlabScene 1; any other row — 0, another number, none at all — is
// SCHEMA_MISMATCH, nothing is returned.
//
// THE TOTAL AND THE ROWS. The listing's `total` is the summary's. The read goes on page by page until the total is reached or a page comes back empty (readNumberedPages); a listing whose rows
// are fewer or more than the total is not complete (readList), and a list that ran out before the total says so in the listing's notes (summaryDisagrees). WHAT THAT CAN NOT SEE: the summary is the
// only total there is (the number the page itself pages by), so a read that reaches it ends there — a table that holds MORE rows than list-summary says is noticed only when a page comes back past
// that total (totalExceeded), and not at all when the total is an exact multiple of the page size and the next page was never asked for. Asking for that page would cost a request whose answer for
// this table is unknown (a platform may refuse or clamp a page past the end — then a read that now succeeds would fail), so it is not asked; the result says it (completeMeans, the help).
// An EMPTY page may leave out the keys beside adInfos (adGoodsMap, pagination — the answer for a view that holds no plan was not seen for this table): they read as empty there, and nowhere else;
// adInfos itself may be missing or null only when the rows read before the page already reach the summary's total (`exhausted`: a view whose summary says 0, page 1) — with plans still expected
// it is a changed answer, SCHEMA_MISMATCH as for a 全域 page.

import { objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { ADLAB_SCENE_OVERALL, accountQuery, mismatch, planPage, planRow, sceneOf } from './common.mjs';

export const OVERALL_LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const OVERALL_SUMMARY_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';
/** The page's dataset of the 乘方 product table (SophonxDataSetKey). */
export const OVERALL_DATASET = 'overall_roi_promotion_list_for_product';
/** The metrics the default request (`columns: 'cost'`) asks for — ONE, the plan's cost figure: every row's `stats` has this key and no other. */
export const OVERALL_METRICS = Object.freeze(['stat_cost_for_roi2']);
/**
 * The page's own request per view (`columns: 'page'`; see the header): the dataset and the Metrics the 乘方 page sends — 商品自选 (view 1) 30 metrics, 15 columns each beside its `_primary`; 全店托管
 * (view 2) the same 14 columns without it. Captured 2026-10-12.
 */
const PAGE_BASE = [
    'total_prepay_and_pay_settle_overall_roi2_1h', 'stat_cost_for_overall_roi2', 'total_order_settle_amount_for_roi2_1h', 'total_order_settle_count_for_roi2_1h',
    'total_order_real_settle_amount_for_roi2_1h', 'total_refund_order_gmv_for_roi2_1h_rate', 'total_order_settle_amount_rate_for_roi2_1h', 'total_pay_order_count_for_roi2',
    'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_for_roi2', 'total_order_settle_amount_for_roi2_7d', 'stat_cost_for_roi2',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'shop_estimated_comission_cost', 'total_cost_per_pay_order_for_roi2',
];
// (view 1 lists the 14 shared columns each with its _primary beside it; `shop_estimated_comission_cost` is a 商品自选 column only, placed where the page puts it)
const PAGE_UNISHOP = PAGE_BASE.filter((m) => m !== 'shop_estimated_comission_cost');
export const OVERALL_PAGE_VIEWS = Object.freeze({
    1: Object.freeze({ dataset: 'overall_roi_promotion_list_for_product_v2', metrics: Object.freeze(PAGE_BASE.flatMap((m) => [m, `${m}_primary`])) }),
    2: Object.freeze({ dataset: 'overall_roi_unishop_promotion_list_for_product_v2', metrics: Object.freeze([...PAGE_UNISHOP]) }),
});
/** The columns a request asks for: 'cost' (one metric; the default) or 'page' (the 乘方 page's own set for the view). */
export const OVERALL_COLUMNS = Object.freeze(['cost', 'page']);
/** The metrics of a request: what its `stats` will hold. */
export const overallMetricsOf = ({ uniPromShopView, columns = 'cost' }) => (columns === 'page' ? [...OVERALL_PAGE_VIEWS[uniPromShopView].metrics] : [...OVERALL_METRICS]);
/** The list modules the request asks for (the 全域 table's has more; these are what the 乘方 request carries). */
export const OVERALL_MODULES = Object.freeze([10, 4, 20]);
/** The most rows a page may carry (100 answered on 2026-10-09; the command's --page-size is capped here) and the default page size of the 乘方 listing. */
export const OVERALL_MAX_PAGE_SIZE = 100;
export const OVERALL_DEFAULT_PAGE_SIZE = 100;
/** SmartBidType of every 乘方 product plan (CUSTOM, 控成本): the one bid type this table has. */
export const OVERALL_BID = 0;

/** The list-required body of the 乘方 table for one page of one view: the page's nested form (see the header), nothing but what the page sends. */
export function overallBody({ aavid, uniPromShopView, start, end, page, pageSize, columns = 'cost' }) {
    if (columns === 'page') {
        const view = OVERALL_PAGE_VIEWS[uniPromShopView];
        if (!view) throw new Error(`overallBody: no page columns for the view ${uniPromShopView}`);
        return {
            _origin_ajax_: 1, UseNewChain: true,
            Params: {
                DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [...OVERALL_MODULES], OrderBy: { Field: 'create_time', Type: 2 }, PageParams: { Page: page, PageSize: pageSize },
                AdFilter: {
                    AdlabScene: ADLAB_SCENE_OVERALL, MarGoal: 1, SmartBidType: OVERALL_BID, DataTimeRange: { StartTime: `${start} 00:00:00`, EndTime: `${end} 23:59:59` },
                    IsOverallRoi: 1, UniPromShopFilter: { UniPromShopView: uniPromShopView },
                },
                Metrics: [...view.metrics], SophonxDataSetKey: view.dataset, Dimensions: ['dynamic_external_action'],
            },
            aavid,
        };
    }
    return {
        _origin_ajax_: 1, UseNewChain: true,
        Params: {
            DiscardTotalNum: true, NeedRequestOptional: false, SophonxDataSetKey: OVERALL_DATASET,
            AdFilter: {
                MarGoal: 1, AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,
                DataTimeRange: { StartTime: `${start} 00:00:00`, EndTime: `${end} 23:59:59` },
                UniPromShopFilter: { UniPromShopView: uniPromShopView },
            },
            OrderBy: { Field: 'create_time', Type: 2 }, PageParams: { Page: page, PageSize: pageSize },
            Metrics: [...OVERALL_METRICS], ListAdsModules: [...OVERALL_MODULES],
        },
        aavid,
    };
}

/** The list-summary body of the 乘方 table for one view: the table's total (see the header). */
export function overallSummaryBody({ aavid, uniPromShopView, start, end }) {
    return {
        DiscardTotalNum: true,
        AdFilter: {
            MarGoal: 1, AdlabMode: 1, AdlabScene: ADLAB_SCENE_OVERALL, SmartBidType: OVERALL_BID,
            UniPromShopFilter: { UniPromShopView: uniPromShopView },
            StartTime: `${start} 00:00:00`, EndTime: `${end} 23:59:59`,
        },
        Metrics: [], aavid,
    };
}

/** The table's total for one view, from list-summary: `data.totalNum`, a string of digits (a number is read too); anything else is SCHEMA_MISMATCH. */
async function readSummaryTotal(t, site, account, { label, uniPromShopView, start, end }) {
    const what = `${label} list-summary`;
    const request = buildRequest({
        site, path: OVERALL_SUMMARY_PATH, method: 'POST', query: accountQuery(account),
        body: overallSummaryBody({ aavid: account.aavid, uniPromShopView, start, end }),
    });
    const json = await readJson(t, site, request, { what });
    return totalField(objectField(json, 'data', what), 'totalNum', what);
}

/**
 * One list-required answer of the 乘方 table, checked and read like a 全域 page (planPage: rows, goods, the figures of OVERALL_METRICS), with the differences the header names:
 * an empty page may leave out adGoodsMap and pagination, adInfos itself may be missing or null on a page that is expected to be empty (`exhausted`: the rows read before it already reach the
 * summary's total — a view whose summary says 0, page 1), and every row must read adlabScene 1.
 */
export function overallPage(json, what, { raw = false, exhausted = false, metrics = OVERALL_METRICS } = {}) {
    const data = objectField(json, 'data', what);
    // (only a MISSING or null adInfos on a page that is expected to be empty reads as []: a text, an object or a number is a stranger, and so is a missing list while plans are still expected)
    const leftOut = exhausted && (data.adInfos === undefined || data.adInfos === null);
    const rows = leftOut ? [] : rowsField(data, 'adInfos', what, { id: 'id' });
    // (an answer with no rows has nothing to attach goods or figures to: its other maps may be left out; a non-empty page keeps every check of planPage)
    const shaped = rows.length === 0
        ? { ...json, data: { ...data, adInfos: rows, adGoodsMap: data.adGoodsMap ?? {}, pagination: data.pagination ?? {} } } : json;
    const answer = planPage(shaped, what, { totalRequired: false, stats: { metrics, raw } });
    for (const ad of answer.list) {
        const { adlabScene } = sceneOf(ad, { what });
        if (adlabScene !== ADLAB_SCENE_OVERALL) {
            throw mismatch(what, `plan ${String(ad.id)} reads adlabScene ${adlabScene === null ? '(none)' : adlabScene}, not ${ADLAB_SCENE_OVERALL}: the request asked for the 商品乘方 table (AdFilter.AdlabScene ${ADLAB_SCENE_OVERALL}) `
                + 'and the platform answered a plan of another scene, so it did not apply the scene filter and nothing in this listing can be trusted');
        }
    }
    return answer;
}

/**
 * One listing of the 乘方 table: one view (always 控成本), the total from list-summary, the rows page by page.
 * @param {object} p
 * @param {object} p.t  the transport; p.site, p.account  as for every 千川 read
 * @param {string} p.label  the listing's name (errors and the page reader)
 * @param {number} p.uniPromShopView  1 (商品自选) or 2 (全店托管)
 * @param {string} p.start  p.end  the data window, YYYY-MM-DD
 * @param {{pageSize: number, limit: number|null, maxPages: number}} p.paging  listOptions of the command
 * @param {boolean} [p.raw]  the platform's rows (and whole adStatsMap entries) instead of the projected columns
 * @param {'cost'|'page'} [p.columns]  'cost' (default): the one-metric request; 'page': the 乘方 page's own dataset and columns for the view (see the header)
 * @returns {Promise<{list: object, notes: object[], metrics: string[]}>}  readList's result, the per-page notes (moduleErrors, statsMissing, summaryDisagrees) and the metrics the request asked for
 */
export async function readOverallListing({ t, site, account, label, uniPromShopView, start, end, paging, raw = false, columns = 'cost' }) {
    const notes = [];
    const metrics = overallMetricsOf({ uniPromShopView, columns });
    // The total first: ONE request per listing, before any page (the list answer carries none). It is read here and not lazily in the page reader so that a pager which has several pages in flight
    // would still ask for it once; `rowsSoFar` below is only for the note and, like the reader, takes the pages one after the other (the paging of readList does).
    const summaryTotal = await readSummaryTotal(t, site, account, { label, uniPromShopView, start, end });
    let rowsSoFar = 0;
    // (`listing` names the listing for the line-by-line output of the list commands, --format ndjson (src/list-output.mjs); test/list-output-contract.test.mjs looks for this very spelling,
    // `readList({ name: label, listing: label, ...paging`, in this file too: a 乘方 listing without a name would fail at the second listing of a run, [NDJSON_LISTINGS])
    const list = await readList({
        name: label, listing: label, ...paging, firstPage: 1,
        // (the summary's total lags behind the rows after a recent create: a full page that brings the rows to it is not the end — the colleague's finding of 2026-10-16, paging.mjs rule 5)
        confirmEnd: true,
        readPage: async (page, pageSize) => {
            const what = `${label} page ${page}`;
            const request = buildRequest({
                site, path: OVERALL_LIST_PATH, method: 'POST', query: accountQuery(account),
                body: overallBody({ aavid: account.aavid, uniPromShopView, start, end, page, pageSize, columns }),
            });
            const answer = overallPage(await readJson(t, site, request, { what }), what, { raw, exhausted: rowsSoFar >= summaryTotal, metrics });
            if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });
            if (answer.statsMapMissing) notes.push({ page, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' });
            if (answer.list.length === 0 && rowsSoFar < summaryTotal) {
                notes.push({ page, summaryDisagrees: `list-summary says ${summaryTotal} plans but the list ran out after ${rowsSoFar}` });
            }
            rowsSoFar += answer.list.length;
            return { list: answer.list, total: summaryTotal };
        },
        rowKey: (ad) => ad.id,
        // the same columns as a 全域 row (planRow), then its figures; there is no list-optional entry for a 乘方 plan
        project: raw ? null : (ad) => ({ ...planRow(ad, undefined), stats: ad.stats }),
    });
    return { list, notes, metrics };
}
