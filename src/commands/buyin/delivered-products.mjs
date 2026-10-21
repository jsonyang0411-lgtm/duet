// `buyin delivered-products`: the shop's 已推广商品 — products delivered into 精选联盟 promotion, with status, commission
// setting and the seven-day result (function BY-05).
//
// Same request the 推广管理 page (/dashboard/promote-manage) sends (captured 2026-09-28): GET
// /pc/api/promotion/getDeliveredProductList, pages counted from 1. The page sent it in four forms, each offered here as a
// view with exactly the query it was captured with (page, pageSize and, for `all`, product_info aside):
//   all          the main table: status=0 and the page's ten filters at 0 (apply_filter, buy_filter, flow_filter,
//                strategy_kol_filter, strategy_cos_filter, promotion_kol_filter, product_tag_filter, re_open_filter,
//                traction_benefit_filter, rights_status_filter), product_info='' and page_size next to pageSize;
//   qianchuan-benefit  status=2 with qianchuan_benefit_filter=true  (a widget of the same page);
//   ad-cost      status=2 with ad_cost_filter=1                    (sent by the 百应 home page);
//   price-level  status=0 with price_level_filter=1, 50 rows       (a widget of the same page).
// Other filter values (the page's dropdowns have more) and other status values were not captured, so they are not offered.
// The page SDK adds a_bogus / verifyFp / fp; 百应 enforces the page signature on most endpoints. Whether this one accepts an
// unsigned request over HTTP has not been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Answer contract (seen 2026-09-28, non-empty on all four forms): { st, code, msg, data: [row…], total: <int>, current: <page>,
// page_size, extra: { log_id, now } }; every row carries promotion_id and product_id (19-digit strings, so no precision
// is lost), title, cover, first_cate_v2 { id, name }, price, origin_price, is_haitao, status, open_status, cos_ratio,
// cos_ratio_low / cos_ratio_up / cos_ratio_sug, return_ratio, seven_day_gmv / seven_day_order_num / seven_day_kol_num,
// cos_info, strategy_info, all_cos_ratio_data, over_limit, is_channel_main_product and more (apply_sample_conf, …; only in
// --raw). Some keys are absent on some rows (strategy_id, is_next_day_close, is_one_day_close, low_cos_limit_info,
// promotion_tag, traction_rights_info): they are null in the projection, not zero.
//
// Row contract, checked on every page before anything is projected or returned (--raw included; shapeProblem in data-common.mjs):
// what all 5 captures carried on EVERY row is required, and a row that lacks it or has it in another type is SCHEMA_MISMATCH, never
// a null in the projection. Required: promotion_id and product_id (non-empty); the value columns title, cover, price, origin_price,
// is_haitao, status, open_status, cos_ratio, cos_ratio_low, cos_ratio_up, cos_ratio_sug, return_ratio, seven_day_gmv,
// seven_day_order_num, seven_day_kol_num, over_limit, is_channel_main_product (each must exist as a key; null and "" are values);
// first_cate_v2 { id, name }; cos_info { exist_ladder_cos, exist_fixed_cos, cos_ratio_types: list }; strategy_info { all_strategy_id,
// strategy_kol_num, kol_type: list, kol_infos: list of objects }; all_cos_ratio_data: a list of objects { cos_ratio_type, cos_range,
// cos_ratio_range_normal, cos_ratio_range_ad: lists }. Optional, because the captures show them absent on some rows: strategy_id,
// is_next_day_close, is_one_day_close, is_has_alliance_channel, promotion_tag (null when absent) and the containers low_cos_limit_info
// { has_low_cos_strategy, low_cos_limit, is_low_cos_all_strategy } and traction_rights_info { excellent_cos_ratio,
// estimate_exposure_kol_num, rights_type, rights_unlock } (null when absent or null; any other type is a mismatch; the columns inside are
// each optional — a real row of 2026-09-29 carried the container without three of them). `total` is a real row count here (it exceeded the first page on the full-page captures): rows read beyond it are also
// SCHEMA_MISMATCH — 0 next to rows is what the other 百应 endpoints answer, and "everything was read" would then be a false claim.
//
// Creator identity: strategy_info.kol_infos names the directed creators of a strategy (uid, u_name, picture). It is not what a product
// list is for, so the default projection keeps only their number and types (strategy.kolCount, strategy.kolTypes); the entries are in --raw.
//
// Enumerations and units:
// - status (row, and the filter): 1 运营封禁, 2 推广中, 3 策略关闭, 4 抖店下架, 5 / 6 平台清退 — the page's status tag map and
//   its filter options (front-end module of the capture, 2026-09-28). Seen on rows: 2 and 4. A filter of 2 answered rows
//   whose status is 2, and the unfiltered list carried 2 and 4, which is consistent with those codes. A code not in the map
//   keeps its number and statusName null. (The filter's option list of another tab names 3 商家关闭.)
// - open_status: seen 2 on every row. The front end's enum for the 可屏蔽破价 / 低内容质量达人 switch (OperateRiskKol) is Price 1 / Close 2 / Content 3 / All 4
//   (module 4318 @84924; promotion-risk-shield.mjs has the table); that this field is that switch is inferred from the component, not shown by an answer: code only.
// - price, origin_price, seven_day_gmv: integers; 百应's shared price component draws price / 100 as yuan (fen), but that was not
//   checked against this table's own column: unit unverified, the platform's number is passed on unconverted.
// - cos_ratio, cos_ratio_low/up (commission rate) and cos_ratio_sug (a string): small integers in the capture, consistent with
//   percentage points, a negative value where none is set; return_ratio was the same negative sentinel on every row.
//   Unit unverified (the financial page's cos_ratio is a different scale: 1/10000), the numbers are passed on unchanged.
// No non-empty row of the other status values (1, 3, 5, 6) was seen; nor paging past the first page of any view.

import { readJson, readList, rowsField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { checkCounted, checkRows, nameOf, partOf, sent, shapeProblem, viewOption } from './data-common.mjs';

/** The page's status tag map for a delivered product (see the header for how far it is established). */
export const STATUS_NAMES = Object.freeze({ 1: '运营封禁', 2: '推广中', 3: '策略关闭', 4: '抖店下架', 5: '平台清退', 6: '平台清退' });

/** What every captured row carried, and what only some did (see the header, "Row contract"). */
const ROW_SHAPE = Object.freeze({
    keys: ['title', 'cover', 'price', 'origin_price', 'is_haitao', 'status', 'open_status', 'cos_ratio', 'cos_ratio_low', 'cos_ratio_up', 'cos_ratio_sug',
        'return_ratio', 'seven_day_gmv', 'seven_day_order_num', 'seven_day_kol_num', 'over_limit', 'is_channel_main_product'],
    objects: {
        first_cate_v2: { keys: ['id', 'name'] },
        // cos_ratio_types: absent on the rows of products without any strategy (status 3 策略关闭, kol_type []): 33 of the 917 rows of the whole table read on 2026-10-21 (every captured row
        // of 2026-09-28 had it); those rows lack all_cos_ratio_data too, and nothing else
        cos_info: { keys: ['exist_ladder_cos', 'exist_fixed_cos'], optionalLists: { cos_ratio_types: null } },
        strategy_info: { keys: ['all_strategy_id', 'strategy_kol_num'], lists: { kol_type: null, kol_infos: {} } },
    },
    // absent on the strategy-less rows (status 3, kol_type []), with cos_info.cos_ratio_types: see above
    optionalLists: { all_cos_ratio_data: { keys: ['cos_ratio_type'], lists: { cos_range: null, cos_ratio_range_normal: null, cos_ratio_range_ad: null } } },
    optional: {
        low_cos_limit_info: { keys: ['has_low_cos_strategy', 'low_cos_limit', 'is_low_cos_all_strategy'] },
        // Live sampling 2026-09-29: the container came on a real row WITHOUT estimate_exposure_kol_num, rights_type and rights_unlock (the
        // captured rows had all four): the columns are optional one by one, the container must still be an object.
        traction_rights_info: {},
    },
});

const MAIN_FILTERS = {
    apply_filter: '0', buy_filter: '0', flow_filter: '0', strategy_kol_filter: '0', strategy_cos_filter: '0',
    promotion_kol_filter: '0', product_tag_filter: '0',
};
const MAIN_FILTERS_AFTER_PRODUCT = { re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0' };

/** How each captured query is built, in the page's key order (`page_size` next to pageSize is only on the main table). */
export const VIEWS = Object.freeze({
    all: {
        label: '全部 (推广管理 main table)',
        query: (page, size, product) => ({
            page: String(page), pageSize: String(size), page_size: String(size), status: '0', ...MAIN_FILTERS,
            product_info: product ?? '', ...MAIN_FILTERS_AFTER_PRODUCT,
        }),
    },
    'qianchuan-benefit': {
        label: 'status 2 + qianchuan_benefit_filter',
        query: (page, size) => ({ page: String(page), pageSize: String(size), status: '2', qianchuan_benefit_filter: 'true' }),
    },
    'ad-cost': {
        label: 'status 2 + ad_cost_filter',
        query: (page, size) => ({ page: String(page), status: '2', pageSize: String(size), ad_cost_filter: '1' }),
    },
    'price-level': {
        label: 'status 0 + price_level_filter',
        query: (page, size) => ({ status: '0', price_level_filter: '1', page: String(page), pageSize: String(size) }),
    },
});

/** The filter part of a view's query (everything but the paging keys), as reported in the result. */
export function viewFilters(view, product) {
    const { page, pageSize, page_size: pageSizeToo, ...filters } = VIEWS[view].query(1, 20, product);
    return filters;
}

/** The row sizes the page sent for this endpoint (10, 20 and 50). */
export const PAGE_SIZES = Object.freeze([10, 20, 50]);

export const options = {
    ...LIST_OPTIONS, view: { type: 'string' }, product: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin delivered-products — the shop's 已推广商品 in 精选联盟, with status and commission (read only)

  --view <v>           all (default: the 推广管理 main table) | qianchuan-benefit | ad-cost | price-level — the other three are
                       the page's widget requests, named by their filter parameter; what they mean beyond that is unverified
                       (on the capture day price-level answered the same total as all, so the platform may not apply it)
  --product <text>     the page's product search (product_info: a title text or product ids joined by commas); view all only
  --page-size <n>      rows per request: 10, 20 (default) or 50 — the sizes the page sent
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows: promotionId, productId, title, category, price / originPrice / sevenDay.gmv (integers, unit unverified — 百应 shows its
prices as value / 100 yuan elsewhere), status with statusName (1 运营封禁, 2 推广中, 3 策略关闭, 4 抖店下架, 5 / 6 平台清退, from the
page's front end; other codes keep statusName null), openStatus (code only), cosRatio / cosRatioLow / cosRatioUp /
cosRatioSuggested and returnRatio (the platform's numbers, unit unverified, negative = none set), cos, allCosRatio,
strategy { id, allStrategyId, kolTypes, kolCount } (the directed creators' uid and name are only in --raw), lowCosLimit,
tractionRights. A key the captures show absent on some rows (strategy.id, isNextDayClose, isOneDayClose, hasAllianceChannel,
promotionTag, lowCosLimit, tractionRights) is null. A column or container that every captured row carried but the answer
lacks or retypes (say cos_info as a string) is SCHEMA_MISMATCH, never a null; so is a total smaller than the rows read.
An empty result means "this shop answered no rows for this view" — not that it has no promotion. Not verified: other
filter values, other status codes, paging past the first page, and the HTTP form (百应 enforces the page signature on
most endpoints; an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

/**
 * One delivered product as projected: the documented columns above. deliveredPage has already checked the required parts, so a null
 * here is a part the captures show absent on some rows (or a null the platform sent), never a part the answer lost.
 */
export function deliveredRow(p) {
    const cate = partOf(p.first_cate_v2);
    const cos = partOf(p.cos_info);
    const strategy = partOf(p.strategy_info);
    const low = partOf(p.low_cos_limit_info);
    const rights = partOf(p.traction_rights_info);
    const ranges = (v) => (Array.isArray(v) ? v : null);
    return {
        promotionId: p.promotion_id,
        productId: p.product_id,
        title: sent(p.title),
        cover: sent(p.cover),
        category: cate ? { id: sent(cate.id), name: sent(cate.name) } : null,
        price: sent(p.price),
        originPrice: sent(p.origin_price),
        isHaitao: typeof p.is_haitao === 'boolean' ? p.is_haitao : null,
        status: sent(p.status),
        statusName: nameOf(STATUS_NAMES, p.status),
        openStatus: sent(p.open_status),
        cosRatio: sent(p.cos_ratio),
        cosRatioLow: sent(p.cos_ratio_low),
        cosRatioUp: sent(p.cos_ratio_up),
        cosRatioSuggested: sent(p.cos_ratio_sug),
        returnRatio: sent(p.return_ratio),
        sevenDay: { gmv: sent(p.seven_day_gmv), orderNum: sent(p.seven_day_order_num), kolNum: sent(p.seven_day_kol_num) },
        cos: cos ? { ladder: sent(cos.exist_ladder_cos), fixed: sent(cos.exist_fixed_cos), types: ranges(cos.cos_ratio_types) } : null,
        allCosRatio: Array.isArray(p.all_cos_ratio_data)
            ? p.all_cos_ratio_data.map((r) => ({
                type: sent(r?.cos_ratio_type), range: ranges(r?.cos_range), normalRange: ranges(r?.cos_ratio_range_normal), adRange: ranges(r?.cos_ratio_range_ad),
            }))
            : null,
        strategy: strategy || p.strategy_id !== undefined ? {
            id: sent(p.strategy_id),
            allStrategyId: sent(strategy?.all_strategy_id),
            kolTypes: ranges(strategy?.kol_type),
            kolCount: sent(strategy?.strategy_kol_num),
        } : null,
        lowCosLimit: low ? { has: sent(low.has_low_cos_strategy), limit: sent(low.low_cos_limit), allStrategy: sent(low.is_low_cos_all_strategy) } : null,
        overLimit: sent(p.over_limit),
        isChannelMainProduct: sent(p.is_channel_main_product),
        hasAllianceChannel: sent(p.is_has_alliance_channel),
        isNextDayClose: sent(p.is_next_day_close),
        isOneDayClose: sent(p.is_one_day_close),
        promotionTag: sent(p.promotion_tag),
        tractionRights: rights ? {
            excellentCosRatio: sent(rights.excellent_cos_ratio), estimateExposureKolNum: sent(rights.estimate_exposure_kol_num),
            rightsType: sent(rights.rights_type), rightsUnlock: sent(rights.rights_unlock),
        } : null,
    };
}

/** The rows and total of one 已推广商品 answer, checked against the contract above: promotion_id, product_id and the row contract. */
export function deliveredPage(json, what = '已推广商品') {
    rowsField(json, 'data', what, { id: 'promotion_id' });
    const list = rowsField(json, 'data', what, { id: 'product_id' });
    checkRows(list, 'data', what, (row) => shapeProblem(row, ROW_SHAPE));
    return { list, total: totalField(json, 'total', what) };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = viewOption(opts, Object.keys(VIEWS), 'all');
    const product = opts.product;
    if (product !== undefined) {
        if (view !== 'all') throw usageError('--product applies to the all view only: the other views were captured without a search text');
        if (product.trim() === '') throw usageError('--product needs a text (a title text or product ids joined by commas)');
    }
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 50 });
    if (!PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be ${PAGE_SIZES.join(', ')} (the sizes the page sent)`);
    const t = await makeTransport(site, opts, ctx);
    try {
        let seen = 0;
        const list = await readList({
            name: `百应已推广商品 ${view}`, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({ site, path: '/pc/api/promotion/getDeliveredProductList', query: VIEWS[view].query(page, pageSize, product?.trim()) });
                const what = `已推广商品 ${view} page ${page}`;
                const answer = deliveredPage(await readJson(t, site, request, { what }), what);
                seen += answer.list.length;
                checkCounted(seen, answer.total, what);
                return answer;
            },
            rowKey: (p) => p.promotion_id,
            project: opts.raw ? null : deliveredRow,
        });
        return {
            result: {
                site: site.id, command: 'delivered-products', view, label: VIEWS[view].label,
                filters: viewFilters(view, product?.trim()), ...list,
            },
        };
    } finally {
        t.close();
    }
}
