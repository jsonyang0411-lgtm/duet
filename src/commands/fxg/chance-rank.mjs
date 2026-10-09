// `fxg chance-rank`: the 商机中心 clue ranking (线索榜单) for one category.
//
// Same request the 商机中心 page (/ffa/bu/NewBusinessCenter) sends (captured 2026-09-28): POST
// /api/commop/business_chance_center/clue/rank with the JSON body { rank_type: 4, recently_day_type: 2,
// category_path: { first_cid, second_cid }, page: { current, page_size: 10 } }, pages counted from 1. The page also puts a
// `_lid` in the body; it is not sent. Only rank_type 4 and recently_day_type 2 were ever sent by the captured page, so
// they are fixed here.
//
// Where the parameters come from (checked in the capture, ids compared in memory only): the category the page sent equals the
// category of the rank card whose rank_card_type is 4 (it also equals the type-0 card's), and rank_type 4 is that card's type — so
// `chance-cards` is where to find category ids, and rank_type looks like "the selected card's type" (an inference; only 4 was
// sent). What the list is called comes back in data.rank_name. recently_day_type 2 is a 7-day window:
// data.time_period.end_time − begin_time is exactly 7 days (both at 08:00:00 Beijing time, 13-digit milliseconds).
//
// Answer contract (seen 2026-09-28): { code: 0, message, data: { rank_name, clue_rank_items: [item…], total,
// time_period: { begin_time, end_time } } }. Each item carries clue_detail (clue_id, name, category ids and names,
// brand, price_min/price_max, gmv, order_num, labels, profits), clue_indicator (the old block: null in every field of every
// row), clue_indicator_v2 (the numbers the page shows), related_prods, clue_collect_info, clue_distribute_info,
// auto_submit_task and more. The page's listing came back in descending search_pv_cnt order (10 of 10 rows). data.total was
// well above the page's 10 rows: the platform's own count (whether it caps the ranking is not known).
//
// Units (checked against display strings in the same rows, counts only): demand_heat, search_pv_cnt, online_prod_cnt and
// online_shop_cnt each lie inside their own *_range display string (10 of 10, 10 of 10, 9 of 9 and 9 of 9 parseable rows), so
// they are not rescaled; pay_amount is yuan (inside pay_amount_range, whose bounds are ¥, in 9 of 9 parseable rows, and never
// inside it when read as fen); demand_supply_rate is demand_heat / online_prod_cnt (9 of 10 rows within 2%; the tenth is 0
// with a small quotient). The *_hb fields are the change against the previous period; each of the 70 seen values is >= -1
// and none reaches 5 in size, so they read as fractions — not proven. price_min / price_max, gmv, order_num and
// related_prods[].prod_price never showed a value that could fix a unit: unverified. clue_status, clue_channel (query_none_less,
// industry_selected), collect_status (2 in all rows), profit_active_status (0), goods_supply_platform_list (1) are the
// platform's codes, not mapped.
//
// Not seen: an empty ranking (data.clue_rank_items: []), other pages than the first (the capture holds one request),
// other rank_type / recently_day_type values (0 and 3 exist as rank card types; their rank requests were not captured),
// a request without category_path. Not offered: the collect / auto-submit / submit endpoints of the same page (they write).
//
// What is checked beyond the list, the total and clue_detail.clue_id (each a SCHEMA_MISMATCH on the page it arrives on, so the read
// stops there): an element of clue_label_list, profit_info_list or related_prods that is not an object (in every captured row
// they are objects; a null would crash the projection and a number would become a row of nulls, so both are refused);
// clue_indicator_v2 of another type than an object (absent or null is "no block": null); a time_period that is present but does
// not carry begin_time and end_time as numbers (absent, null or empty is "no window": null). Other optional blocks (collect,
// distribute, auto-submit, supply platforms) are not type-checked: what they do not carry as an object or list is null. --raw
// returns the platform's rows as they are and skips the checks of what the projection reads, but still refuses a malformed
// time_period (the window is reported in both forms).

import { readJson, readList, rowsField, objectField, totalField, beijingTime, LIST_OPTIONS } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { bizRequest, bool, chancePaging, chancePagingHelp, idOption, kindOf, listOrNull, mismatch } from './chance-common.mjs';

const RANK_TYPE = 4;
const RECENT_DAY_TYPE = 2;
const PAGE_SIZE = 10;

export const options = {
    ...LIST_OPTIONS, 'first-cid': { type: 'string' }, 'second-cid': { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg chance-rank — the 商机中心 clue ranking of one category (read only)

  --first-cid <id>     first-level category id (required; see chance-cards for the ids the page itself uses)
  --second-cid <id>    second-level category id (required)
${chancePagingHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sends the page's request with rank_type ${RANK_TYPE} and recently_day_type ${RECENT_DAY_TYPE} (the only values the page was seen to send; fixed). "window" is
the 7-day period the answer names. Rows come in the platform's order (descending search volume in the capture); total is the
platform's own count.
Units: indicators demandHeat, searchPvCnt, onlineProdCnt, onlineShopCnt are counts; payAmount is yuan; demandSupplyRate =
demandHeat / onlineProdCnt; *Hb is the change against the previous period (a fraction, not proven); *Range are the page's
display strings.
Empty: rows [] means the platform answered clue_rank_items []; a missing or malformed list is SCHEMA_MISMATCH, never an empty ranking.
Also SCHEMA_MISMATCH, on the page it arrives on: a label / profit / related-product entry that is not an object, a clue_indicator_v2 that is
neither an object nor null, a time_period that is present but not two numbers (--raw skips the first two). A block the row lacks is null.
Not verified: the units of priceMin, priceMax, gmv, orderNum and relatedProducts[].price; an empty ranking; pages after the first;
rank types other than 4; page sizes above ${PAGE_SIZE}; the HTTP form.
`;

function labelRow(l) {
    return {
        id: l.label_id ?? null, name: l.label_name ?? null, priority: l.label_priority ?? null,
        category: l.clue_label_category_info?.category_name ?? null, rankLevel: l.rank_level ?? null,
        isTopLevel: bool(l.is_top_level), isExplosive: bool(l.is_explosive),
    };
}

function profitRow(p) {
    return { id: p.profit_id ?? null, name: p.profit_name ?? null, activeStatus: p.profit_active_status ?? null };
}

function relatedRow(p) {
    return { productId: p.prod_id ?? null, name: p.prod_name ?? null, image: p.prod_image ?? null, sold: p.prod_saled ?? null, price: p.prod_price ?? null };
}

/** An element of a nested list has to be an object: anything else is a changed answer — not a crash, and not a row of nulls. */
function objectElement(v, where, field, i) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw mismatch(where, `element ${i} of "${field}" is not an object (it is ${kindOf(v)})`);
    return v;
}

function indicatorRow(v) {
    return {
        demandHeat: v.demand_heat ?? null, demandHeatHb: v.demand_heat_hb ?? null,
        demandSupplyRate: v.demand_supply_rate ?? null, demandSupplyRateHb: v.demand_supply_rate_hb ?? null,
        payAmount: v.pay_amount ?? null, payAmountHb: v.pay_amount_hb ?? null,
        onlineProdCnt: v.online_prod_cnt ?? null, onlineProdCntHb: v.online_prod_cnt_hb ?? null,
        onlineShopCnt: v.online_shop_cnt ?? null, onlineShopCntHb: v.online_shop_cnt_hb ?? null,
        payOrderCnt: v.pay_order_cnt ?? null, payOrderCntHb: v.pay_order_cnt_hb ?? null,
        searchPvCnt: v.search_pv_cnt ?? null, searchPvCntHb: v.search_pv_cnt_hb ?? null,
        ranges: {
            payAmount: v.pay_amount_range ?? null, onlineProdCnt: v.online_prod_cnt_range ?? null,
            onlineShopCnt: v.online_shop_cnt_range ?? null, demandHeat: v.demand_heat_range ?? null,
            payOrderCnt: v.pay_order_cnt_range ?? null, searchPvCnt: v.search_pv_cnt_range ?? null,
        },
    };
}

/**
 * One ranking row (a clue) as the projected columns; unknown or missing values are null, real zeros stay 0. `where` names the
 * page and row in a SCHEMA_MISMATCH. A row that rankPage accepted (an object with clue_detail.clue_id) projects without an
 * untyped error: what cannot be read is a typed mismatch.
 */
export function clueRow(item, where = '商机榜单') {
    const d = item.clue_detail;
    const v2 = item.clue_indicator_v2;
    const collect = item.clue_collect_info;
    const dist = item.clue_distribute_info;
    const task = item.auto_submit_task;
    if (v2 !== undefined && v2 !== null && (typeof v2 !== 'object' || Array.isArray(v2))) {
        throw mismatch(where, `"clue_indicator_v2" is neither an object nor null (it is ${kindOf(v2)})`);
    }
    return {
        clueId: d.clue_id,
        name: d.name ?? null,
        channel: d.clue_channel ?? null,
        status: d.clue_status ?? null,
        category: {
            firstCid: d.first_cid ?? null, firstName: d.first_name ?? null,
            secondCid: d.second_cid ?? null, secondName: d.second_name ?? null,
            thirdCid: d.third_cid ?? null, thirdName: d.third_name ?? null,
            path: d.category_path ?? null,
        },
        brand: { id: d.brand_id ?? null, name: d.brand_name ?? null, nameEn: d.brand_name_en ?? null },
        priceMin: d.price_min ?? null,
        priceMax: d.price_max ?? null,
        gmv: d.gmv ?? null,
        orderNum: d.order_num ?? null,
        image: d.product_pic_url ?? null,
        urgentRecruitment: bool(d.urgent_recruitment_tag),
        labels: listOrNull(d.clue_label_list, (l, i) => labelRow(objectElement(l, where, 'clue_label_list', i))),
        profits: listOrNull(d.profit_info_list, (p, i) => profitRow(objectElement(p, where, 'profit_info_list', i))),
        indicators: v2 ? indicatorRow(v2) : null,
        relatedProducts: listOrNull(item.related_prods, (p, i) => relatedRow(objectElement(p, where, 'related_prods', i))),
        collect: collect && typeof collect === 'object' ? { status: collect.collect_status ?? null, tips: collect.collect_tips ?? null } : null,
        distribute: dist && typeof dist === 'object' ? { hasAuth: bool(dist.has_auth), reason: dist.un_distribute_reason ?? null, code: dist.code ?? null } : null,
        autoSubmitTask: task && typeof task === 'object'
            ? { taskId: task.auto_submit_task_id ?? null, status: task.status ?? null, submitProdNum: task.submit_prod_num ?? null, beginTime: task.begin_time ?? null, endTime: task.end_time ?? null }
            : null,
        supplyPlatforms: Array.isArray(item.goods_supply_platform_list) ? item.goods_supply_platform_list : null,
        queryId: item.query_id ?? null,
    };
}

/**
 * The window of an answer's time_period (13-digit milliseconds) as Beijing time. Absent, null, or an object carrying neither
 * number is "no window" (null). A period that is there has to carry both as numbers, and anything else is SCHEMA_MISMATCH: a
 * window that silently became null would read as "the answer named none".
 */
export function windowOf(period, what = '商机榜单') {
    if (period === undefined || period === null) return null;
    if (typeof period !== 'object' || Array.isArray(period)) throw mismatch(what, `"time_period" is ${kindOf(period)}, not an object`);
    const { begin_time: b, end_time: e } = period;
    if ((b === undefined || b === null) && (e === undefined || e === null)) return null;
    if (!Number.isFinite(b) || !Number.isFinite(e)) throw mismatch(what, '"time_period" does not carry both begin_time and end_time as numbers');
    return { begin: beijingTime(b / 1000), end: beijingTime(e / 1000) };
}

/**
 * One answer's rows, total and page facts, checked against the contract above. With `project` (the default; --raw passes
 * false) every row is also projected once as the check — the result is thrown away — so a row the projection cannot read
 * stops the read on the page it arrived on instead of after the last page.
 */
export function rankPage(json, what = '商机榜单', { project = true } = {}) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'clue_rank_items', what);
    list.forEach((item, i) => {
        const d = item?.clue_detail;
        if (!d || typeof d !== 'object' || Array.isArray(d) || d.clue_id === undefined || d.clue_id === null || d.clue_id === '') {
            throw mismatch(what, `row ${i} of "clue_rank_items" has no clue_detail.clue_id`);
        }
    });
    if (project) list.forEach((item, i) => clueRow(item, `${what}, row ${i}`));
    return {
        list, total: totalField(data, 'total', what),
        rankName: typeof data.rank_name === 'string' ? data.rank_name : null, window: windowOf(data.time_period, what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const firstCid = idOption(opts, 'first-cid');
    const secondCid = idOption(opts, 'second-cid');
    const paging = chancePaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    let facts = null;
    try {
        const list = await readList({
            name: '商机榜单', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `商机榜单 page ${page}`;
                const request = bizRequest(site, 'clue/rank', {
                    body: {
                        rank_type: RANK_TYPE, recently_day_type: RECENT_DAY_TYPE,
                        category_path: { first_cid: firstCid, second_cid: secondCid },
                        page: { current: page, page_size: pageSize },
                    },
                });
                const answer = rankPage(await readJson(t, site, request, { what }), what, { project: !opts.raw });
                facts ??= { rankName: answer.rankName, window: answer.window };
                return { list: answer.list, total: answer.total };
            },
            rowKey: (item) => item.clue_detail.clue_id,
            project: opts.raw ? null : (item) => clueRow(item),
        });
        return {
            result: {
                site: site.id, command: 'chance-rank',
                request: { rankType: RANK_TYPE, recentlyDayType: RECENT_DAY_TYPE, firstCid, secondCid },
                rankName: facts?.rankName ?? null, window: facts?.window ?? null, ...list,
            },
        };
    } finally {
        t.close();
    }
}
