// `compass product-list`: the shop's OWN products with their trade and traffic figures — 罗盘 商品 › 商品列表
// (page /shop/commodity/product-list; CP-07). Read only.
//
// SEEN LIVE — the request the page sends by default (captured 2026-09-28, page 1, twice): GET /compass_api/shop/product/product/product_list
//   with, in this order, date_type 21, begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday — then the last day the platform had data for), is_activity false,
//   activity_id "", key_word "", index_selected = receive_amt,pay_amt_exclude_refund,trans_amt,pay_amt,pay_cnt,ad_costed_amt,
//   ad_cost_ratio,qc_ad_cost,pay_refund_success_amt,product_show_ucnt,product_click_ucnt,pay_ucnt,net_trans_amt,
//   product_show_pay_converse_uv_rate (the page's column set), sale_type 1, content_type 1, cate_ids "", cate_ids_original "0",
//   product_tab 0, only_abnormal false, only_drop_gmv false, only_drop_product_show false, use_customize_gmv false,
//   use_customize_product_show false, abnormal_threshold_gmv 0, abnormal_threshold_product_show 0, new_version true,
//   page_no, page_size 10 (then the page SDK's signing params).
// The page sent this request twice with identical answers; the two differed in one field only, cate_ids_original ("" then
// "0", the second after its category filter initialised): the later one, "0", is sent. With no option this command sends exactly
// that request, its keys in that order. No sort field was sent: the answer came ordered by pay_amt_exclude_refund, descending (the
// answer's meta marks that column; see sortedColumns). Page 1 was also sampled live on 2026-09-29 (page and HTTP, once each).
// SEEN LIVE — every later page (2026-10-08, docs/VALIDATION.md section 31; page transport, identity MATCH): the command as it was then
//   (before --all) read pages 2 and 3 with --max-pages 3, and with --max-pages 80 all 67 pages of the list in 39 s — complete, as many distinct
//   product ids as the total — each page in page 1's form with only page_no changed and no sort field: the fields and values --all sends. Its keys
//   then began begin_date, end_date, date_type; they now follow the capture's order, the page's own. The platform answered both orders.
// SEEN LIVE — page size and a few requests at a time (2026-10-09, read-only probes; page transport): page_size 10 answers, and 20, 50, 100 and 200 are each REFUSED
//   ({ st: 602, msg: "分页参数错误" }), so the number of requests cannot be cut with a bigger page. Reading the whole list with several requests in flight
//   (page 1 alone for the total, then the rest): 4 in flight 9.4 s (a request's median 545 ms), 8 in flight 6.4 s (median 515 ms, slowest 1.7 s), against about 39 s
//   one after another (2026-10-08) — each time complete, every product id once, as many ids as the total, no short page, one total. The HTTP form was not measured.
// SEEN LIVE — two other windows and a tab (2026-10-09, docs/VALIDATION.md section 34; page transport, identity MATCH): --window 30d --all (date_type 23) read to its end, complete, every product id once,
//   as many ids as the total; --window 1d (date_type 20), page 1 only; --tab advertised --all (product_tab 7) read to its end, complete. And --all itself with four pages in flight, the default: the
//   whole list, complete, and the same rows in the same order as one page after another (section 41, the same day).
//
// FROM THE PAGE'S CODE — evidence B; of what follows only the windows 1d / 30d and the 投放商品 tab were seen sent live (the paragraph above), the rest NOT (the bundle store, compass/merchandise/static/js/async/shop_product_list.7c16de40.js, read
// 2026-10-08; offsets are character positions in that file):
// - the request builder (@27265) spreads, in this order: the page's date state (date_type, begin_date, end_date, is_activity, activity_id: @18721),
//   key_word, index_selected, sale_type, content_type (4 on the two 商品卡 tabs, whatever the 载体 control says), cate_ids, cate_ids_original,
//   product_tab, only_abnormal, then — ONLY when the tab is 全部 / 全店成交TOP20 / 近7天上架 / 关注商品 / 投放商品 AND the window is 近7天 or 近1天 AND
//   sale_type and content_type are both 全部 — the six fields only_drop_gmv, only_drop_product_show, use_customize_gmv, use_customize_product_show,
//   abnormal_threshold_gmv, abnormal_threshold_product_show (left out otherwise), then new_version true and the paging fields. The two
//   abnormal_threshold_* carry the shop's stored 1-day thresholds on 近1天 and its 7-day thresholds otherwise, and use_customize_* its two flags,
//   as the page reads them on every load — GET /compass_api/shop/product_card/common/get_abnormal_threshold (@34926; product-thresholds.mjs reads
//   it) — applying a stored number only when it is not 0 and a flag only when it is true; the list waits for that read (ready … && ek, @28692; ek
//   is set in the read's finally, @35505, so a failed read leaves 0 / false). The captured request carried false / 0, the values of that shop
//   then. With no drop filter this command sends those CAPTURED values (CAPTURED_THRESHOLDS; the result's thresholds says source "captured"), not
//   the shop's stored ones: the two requests differ once the shop's thresholds are changed (on the page, or with compass product-thresholds-set),
//   and whether the rows then differ is not known. With a drop filter it reads the thresholds first and sends what the page would ("shop").
// - paging and sort (the shared table hook, @6162; defaults @28692): page_no / page_size from the pagination, 10 rows; a click on a column head
//   sends sort_field = that column's index_name and is_asc = true (ascending) / false (descending), back on page 1, merged after page_no /
//   page_size. A column can be sorted when the answer's meta gives it a numeric `sorted` (sorter: isNumber(sorted), @3892; see sortableColumns),
//   and the column the answer is ordered by carries sorted 1 (ascending) or -1 (descending) — the bundle's own enum (@1283): desc -1, asc 1 (with
//   0 default and ±2 / ±3 "single" variants the hook does not mark). The page's own later pages very probably carry the column page 1 marks: the
//   hook keeps it (from meta's sorted, @3246) as the table's controlled sortOrder (@3892), and handleTableChange builds sort_field / is_asc from
//   the sorter on every page change (@6162) — not captured. This command sends page 1's form on every page (no sort field unless --sort), and
//   that was seen to work without them (section 31 above: all 67 pages, as many distinct ids as the total).
// - windows (the rule CHANGED on 2026-10-10, see below): the date picker is configured per page by GET /compass_api/config_center/data_range_v2, which it sends as { data_type: <its bizType>,
//   path: window.location.pathname } (async/452.50e6b389.js @8940, the request built @9468). The list page gives the picker bizType "shop_product_list", showMore false, controlled, defaultType 近7天
//   (shop_product_list.7c16de40.js @153813 and @155476), and the page's route is /shop/commodity/product-list (merchandise main.720ba9db.js @3585; docs/captures/compass-2026-09-28.md names it as the page
//   of the capture, whose data_range_v2 request has the keys data_type and path and the one header Agw-Js-Conv — values are not readable by the capture reader) — that request is what this command sends
//   FIRST. The picker offers only the date types that answer lists in common_use_type (@13782). For the quick types 近1天 (20), 近7天 (21) and 近30天 (23) the range is the config's own
//   data_range_map[type] min_date … max_date when it sets both (not 0), and only otherwise [max_date − 0 / 6 / 29 days, max_date], max_date being the last day the platform has data for (the picker's
//   k(e, n, t, i), @6226, applied @12596), sent as date_type with begin_date / end_date "YYYY/MM/DD 00:00:00" (@13928). This command takes the window the same way (date-windows.mjs quickWindowOf): its
//   window does not depend on the clock. It used to read no config, take max_date for yesterday in Beijing time and assume no data_range_map entry for 20 / 21 / 23 — true whenever the platform has
//   yesterday's data (the 近7天 capture and every live read of 2026-09-28 … 10-09 were consistent with it), false in the early hours: at 02:04 on 2026-10-10 the configuration's max_date was
//   2026-10-08 and the platform answered a window ending 2026-10-09 with { st: 100008, msg: 日期校验失败 } (found live, read only, page transport). 近1天 is coded into this page (the threshold rule
//   above names it); 近30天 is the shared picker's (other 罗盘 endpoints were seen live with 23 = the 30 days ending yesterday). 实时 (1) shows another table with other requests (@104282), not this
//   endpoint; natural day / week / month, 大促 and 自定义 depend on values of the date config this command does not take: none is offered.
// - filters (@40382 … @46324): the search box 可搜索商品名称/ID → key_word, as typed; 商品类目, a cascader over data.tree.children of GET
//   /compass_api/shop/product/category_overview/product_category (@34674; the default value [0] when the tree has children) → cate_ids = the
//   picked path of category_ids joined by "," less a trailing number 0, cate_ids_original = the whole path; 售卖类型 全部 1 / 自营 2 / 合作 3
//   → sale_type; 载体 全部 1 / 直播 2 / 短视频 3 / 商品卡 4 / 图文 5 → content_type (fixed to 商品卡 on the 商品卡 tabs); the tabs (@16090) 全部 0 /
//   全店成交TOP20 1 / 商品卡成交TOP20 2 / 商品卡流量高转化低 3 (shown with 近7天 only, @37096) / 近7天上架 4 / 投放商品 7 / 关注商品 5 →
//   product_tab; 仅看不达标商品 → only_abnormal; 仅看成交异常下降的商品 / 仅看流量异常下降的商品 → only_drop_gmv / only_drop_product_show, shown only
//   where the six fields are sent.
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: [row…], meta: [column heads…], page_result:
//   { page_no: 1, page_size: 10, total } } — the rows are at the top level of the answer (not under module_data).
// Each row { cell_info, extra }. Metric cells are nested: cell_info.<name>.<name>_index_values = { cell_type, children: [],
// index_values: { value { unit, value }, last_value?, benchmark?, out_period_ratio?, extra_value: {} } }; product_info holds
// text cells product_id_value (19-digit string), product_name_value, product_image_value, product_tags_value, shop_id_value,
// abnormal_status_value ("1" or ""), is_tracked_value (""); fluctuation_analysis is a text cell (value_str, 波动分析). The
// shop's own figures are EXACT (no lower / upper). extra carries a page UI payload (ai_analyze_button_info): not projected.
// The column labels come from the answer's own meta (page UI text): product_info 商品信息, pay_amt_exclude_refund
// 退款后用户支付金额(支付时间), fluctuation_analysis 波动分析, receive_amt 结算金额, trans_amt 成交金额, pay_amt 用户支付金额,
// pay_cnt 成交订单数, ad_costed_amt 投放消耗(店铺被投), ad_cost_ratio 投放费比（剔除退款、店铺被投）, qc_ad_cost 投放消耗(推商品),
// pay_refund_success_amt 退款金额(支付时间), product_show_ucnt 商品曝光人数, product_click_ucnt 商品点击人数, pay_ucnt 成交人数,
// net_trans_amt 净成交金额, product_show_pay_converse_uv_rate 曝光支付率（人数）.
// Units (common.mjs codes): the money columns (receive_amt, trans_amt, pay_amt, pay_amt_exclude_refund, ad_costed_amt,
// qc_ad_cost, pay_refund_success_amt, net_trans_amt) 3 (fen); pay_cnt, pay_ucnt, product_show_ucnt, product_click_ucnt 5
// (count); ad_cost_ratio and product_show_pay_converse_uv_rate 4 (a fraction); out_period_ratio 4. Corroboration: the ten rows'
// pay_amt summed to a share (below 1, above 0.01) of the same shop's 交易 overview pay_amt for the same window, so the unit is the
// overview's; and for the products that also appear in the product-card list (card-list), pay_amt and pay_cnt of the two
// endpoints were exactly equal on half of the shared products and never larger on the card side (a card is a subset of a
// product). The page's value formatter shows a unit-3 figure as value × 0.01 with "¥" (market-common.mjs); the page display was not
// compared. out_period_ratio equalled value / last_value − 1 on the one cell that carried all three. The cells' `benchmark` is not
// projected: it was one constant per column (identical on all ten rows), in another unit code than the column's value, and nothing
// captured says what it is (--raw keeps it).
//
// Every row must carry all 14 metric cells (each with its index_values; all 20 captured rows did, unit 6 inside for "no number"),
// or it is SCHEMA_MISMATCH.
//
// Reading every page (--all): the date configuration is read first and alone (the window is not known before it), then page 1 alone (its answer gives the total), then the other pages with up to --concurrency requests in flight (4 with --all on the page transport,
// 1 — one after another — without --all and over HTTP, where 4 was not measured), until the rows reach the platform's total, an empty page, or the page cap (the hard ceiling: CEILING_PAGES).
// The pages are put together in PAGE order, whatever order they answer in, and the read ends where a read one after another would have ended it (paging.mjs readConcurrently;
// a page asked for ahead of that point is dropped, and so is what it said — see readPages). The read is complete only when nothing went wrong on the way; otherwise `complete` is false
// and `incomplete` says why (incompleteReasons): a page that carried fewer rows than it holds by its page number and its total (short, or
// empty), more rows than the page size, a total that changed between pages, a product id on two rows, more rows than the total, the cap, the
// ceiling or --limit. A page that opens with the same first row as an earlier one ends the run (SCHEMA_MISMATCH: the page number is not honoured).
//
// What the list carries is the platform's: on 2026-10-08 (近7天) it carried 664 products where 抖店's 全部 tab had 729 — 654 in both, 75 of the
// catalogue not in the list, 10 of the list not in 全部 (section 31). The help points to `fxg products-tab --tab all` for the catalogue.
//
// Seen live with the date configuration read first (2026-10-10 02:34, read only, page transport, a clean export of this change, while the platform's last day with data was 2026-10-08): --all with the
// default 近7天 — the configuration had an entry of its own for 21 (window.from "data_range_map 21"), the window sent was 2026-10-02 … 2026-10-08, 66 pages, complete, [WINDOW_NOT_YESTERDAY] on stderr
// (docs/VALIDATION.md section 46; the old command had been refused at 02:04 under the same configuration).
// SEEN LIVE again, twice in the daytime: this command with the date configuration read first, default arguments (so page 1 of the default 近7天), in the sweeps of the 罗盘 read commands that began
// at 07:47 and at 09:14 on 2026-10-10 (page transport, read only; docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0
// with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// Not seen: other days (every run with the configuration read first was made on 2026-10-10), a window that does not end yesterday sent for 近1天 or 近30天, a configuration with no entry of its own for 21 / 23 (every configuration read that night had one, and none had one for 20)
// or with no max_date, the filters, the sorts, the tabs other than 投放商品 and the windows other than 近7天, 近30天 and (page 1 of) 近1天 (evidence B above), an incomplete report of a real list,
// an empty list, rows without a product id, a row whose fluctuation_analysis is empty, the category tree's values (only its shape), the HTTP form of every page after the first, of the category tree
// and of the thresholds; the ceiling (never reached). The HTTP form of the date configuration read WAS seen, once: 2026-10-10 02:56, a session file, no page signature — the configuration answered
// (also alone, through `compass date-windows --transport http`) and page 1 after it (window 2026-10-02 … 2026-10-08, 10 of 658 rows; docs/VALIDATION.md section 46).

import { usageError, DyError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { LIST_OUTPUT, LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { MAX_CONCURRENCY, pageWasTaken } from '../../paging.mjs';
import { beijingDate, concurrencyOption, haltOn, objectField, readJson, readList, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS, chooseTransport } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS } from './common.mjs';
import { configRequest, quickWindowOf } from './date-windows.mjs';
import {
    firstPageHasRows, flatListPage, groupText, idText, isObject, mismatch, nestedIndexText, nestedMetric, nowOf, windowQuery,
} from './market-common.mjs';
import { readThresholds } from './product-thresholds.mjs';

export const INDEXES = [
    'receive_amt', 'pay_amt_exclude_refund', 'trans_amt', 'pay_amt', 'pay_cnt', 'ad_costed_amt', 'ad_cost_ratio', 'qc_ad_cost',
    'pay_refund_success_amt', 'product_show_ucnt', 'product_click_ucnt', 'pay_ucnt', 'net_trans_amt', 'product_show_pay_converse_uv_rate',
];
export const PATH = '/compass_api/shop/product/product/product_list';
export const CATEGORY_PATH = '/compass_api/shop/product/category_overview/product_category';
const PAGE_SIZE = 10;
/**
 * The requests in flight with --all when --concurrency is not given: measured 2026-10-09 on the PAGE transport (9.4 s for the whole list, against about 39 s one after another).
 * Over HTTP it was not measured, so there the default stays 1 (--concurrency still asks for more).
 */
export const ALL_CONCURRENCY = 4;
const LABEL = '商品列表';
/** The picker's name (data_type) and the page's path (window.location.pathname) the date configuration is asked with: the product list page's (see the header). */
export const PICKER = 'shop_product_list';
export const PAGE_PATH = '/shop/commodity/product-list';
const DATE_CONFIG = `${LABEL} date configuration (data_range_v2)`;

/**
 * The most pages one run reads (--all, --limit, --max-pages): 500 list requests, 5,000 rows at the page's 10 a page — with the date configuration (always), the category tree
 * (--category) and the thresholds (--only-drop-*) read first, at most 503 requests a run (and an --expect-* identity check's one GET before them).
 */
export const CEILING_PAGES = 500;

/**
 * The quick windows the page's date picker builds (see the header): the page's date_type, its label, the days — the config's own range for the type when it sets one, else this many days
 * ending the config's max_date (the last day with data). 7d, 1d and 30d were seen sent to this endpoint; the offsets are the picker's (evidence B).
 */
export const WINDOWS = Object.freeze({
    '7d': Object.freeze({ dateType: '21', label: '近7天', days: 7 }),
    '1d': Object.freeze({ dateType: '20', label: '近1天', days: 1 }),
    '30d': Object.freeze({ dateType: '23', label: '近30天', days: 30 }),
});

/** 售卖类型 (sale_type), the page's cascader options. */
export const SALE_TYPES = Object.freeze({
    all: Object.freeze({ code: 1, label: '全部' }), self: Object.freeze({ code: 2, label: '自营' }), cooperate: Object.freeze({ code: 3, label: '合作' }),
});

/** 载体 (content_type), the page's radio buttons. */
export const CONTENT_TYPES = Object.freeze({
    all: Object.freeze({ code: 1, label: '全部' }), live: Object.freeze({ code: 2, label: '直播' }), video: Object.freeze({ code: 3, label: '短视频' }),
    card: Object.freeze({ code: 4, label: '商品卡' }), article: Object.freeze({ code: 5, label: '图文' }),
});

/** The list's tabs (product_tab), in the page's order. */
export const TABS = Object.freeze({
    all: Object.freeze({ code: 0, label: '全部' }),
    top20: Object.freeze({ code: 1, label: '全店 成交TOP20' }),
    'card-top20': Object.freeze({ code: 2, label: '商品卡 成交TOP20' }),
    'card-low-cvt': Object.freeze({ code: 3, label: '商品卡 流量高转化低' }),
    new: Object.freeze({ code: 4, label: '近7天上架' }),
    advertised: Object.freeze({ code: 7, label: '投放商品' }),
    followed: Object.freeze({ code: 5, label: '关注商品' }),
});
const CARD_TABS = new Set([TABS['card-top20'].code, TABS['card-low-cvt'].code]);
const THRESHOLD_TABS = new Set([TABS.all.code, TABS.top20.code, TABS.new.code, TABS.followed.code, TABS.advertised.code]);

/**
 * The six abnormal-threshold fields as captured (that shop then: no custom threshold, every number 0) — sent when no drop filter is asked, where the
 * page sends the shop's stored ones (see the header; the result's thresholds says source "captured").
 */
export const CAPTURED_THRESHOLDS = Object.freeze({
    pay: Object.freeze({ customized: false, oneDay: 0, sevenDays: 0 }), flow: Object.freeze({ customized: false, oneDay: 0, sevenDays: 0 }),
});

const LIST_ONLY = ['page-size', 'limit', 'max-pages', 'concurrency', 'all', 'raw', 'fields', 'format', 'window', 'keyword', 'category', 'sale-type', 'content-type', 'tab',
    'only-abnormal', 'only-drop-gmv', 'only-drop-flow', 'sort', 'order'];

export const options = {
    'page-size': { type: 'string' }, limit: { type: 'string' }, 'max-pages': { type: 'string' }, concurrency: { type: 'string' }, all: { type: 'boolean' }, raw: { type: 'boolean' }, ...LIST_OUTPUT_OPTIONS,
    window: { type: 'string' }, keyword: { type: 'string' }, category: { type: 'string' }, 'list-categories': { type: 'boolean' },
    'sale-type': { type: 'string' }, 'content-type': { type: 'string' }, tab: { type: 'string' },
    'only-abnormal': { type: 'boolean' }, 'only-drop-gmv': { type: 'boolean' }, 'only-drop-flow': { type: 'boolean' },
    sort: { type: 'string' }, order: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const names = (table) => Object.keys(table).join(' | ');

export const help = `dy compass product-list — 罗盘 商品列表: the shop's own products with their sales and traffic figures (read only)

Every product the 罗盘 list carries for the window, with its 罗盘 figures — the last 7 days (近7天, ending the last day the platform has data for: usually yesterday, in the early hours the day before):
  node bin/dy.mjs compass product-list --all --out products.json        (in the project folder; dy … the same once linked)
The last 30 days: add --window 30d; that last day only: --window 1d. Without --all only page 1 (10 products) is read.
The list is not the catalogue: which products it carries is the platform's choice. On 2026-10-08 (近7天) it listed 664 products where
抖店's 全部 tab had 729 — 75 of the catalogue were not in the list, and 10 of its products not in 全部 (docs/VALIDATION.md, section 31).
For every product read the catalogue too — node bin/dy.mjs fxg products-tab --tab all (its own complete says whether it read every
page) — and join on productId; a product without a row here gets no figures from this command.
Needs: Chrome-Debug logged in to 罗盘 (the default page transport), or a session file with --transport http.

Paging:
  --all                read every page until the platform's total is reached (at most ${CEILING_PAGES} pages = ${CEILING_PAGES * PAGE_SIZE} rows a run)
  --max-pages <n>      stop after this many pages (default 1: page 1 only; 0 = every page, the same as --all; at most ${CEILING_PAGES})
  --limit <n>          stop after this many rows (reads as many pages as the limit needs)
  --page-size <n>      rows a page, at most ${PAGE_SIZE} (the page's own size; default ${PAGE_SIZE}). The platform refuses a bigger page: 20, 50, 100 and 200 were each
                       tried on 2026-10-09 and answered st 602 「分页参数错误」 — the number of requests cannot be cut that way
  --concurrency <n>    page requests in flight at once, 1 to ${MAX_CONCURRENCY} (default ${ALL_CONCURRENCY} with --all or --max-pages 0 on the page transport, otherwise 1: one after another — also over --transport http, where more
                       in flight was not measured). Page 1 is read alone (its answer gives the total), then at most <n> of the other pages are in flight. The pages are put together in
                       page order, whatever order they answer in, and complete means what it means one page after another (see Result): a short or empty page, a repeated product id, a
                       changed total and the caps are reported the same. A read that ends early (an empty page, a changed total) may have asked up to 2 x <n> - 1 pages more than a read one
                       after another would have, and those are dropped. A request that fails (a wall, a login answer, a refusal, a changed answer) stops new requests from starting (over
                       --transport http the requests still waiting for their turn in the transport's pause between requests are not sent either); the ones in flight are waited for, nothing
                       is retried, and the error is the most urgent of the pages that failed — a wall, then a login that is gone, then the rest, and of equal urgency the lowest page's —
                       the run has no rows.
  --raw                keep every field the platform returned instead of the projected columns
  Over --transport http the transport's own pause between requests (DY_HTTP_MIN_INTERVAL_MS) spaces the requests out; the page transport adds no pause. Timing (2026-10-08 / 10-09, the page transport, the whole list each time, complete): 67 pages one after another took about 39 s; with 4 in
  flight 9.4 s (a request's median 545 ms), with 8 in flight 6.4 s. The date configuration (every run), --category and the thresholds read add one request each before the pages: at most ${CEILING_PAGES + 3}
  requests a run (one more with an --expect-* identity check).
Window:
  --window <w>         7d (default) — 近7天, date_type 21: the 7 days ending the last day the platform has data for — usually yesterday, in the early hours the day before
                       1d — 近1天, date_type 20: that last day; 30d — 近30天, date_type 23: the 30 days ending it
                       The window is what the page's date picker takes. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2,
                       data_type shop_product_list, path /shop/commodity/product-list; one request, before any other, alone) and takes, for the type, the configuration's own range
                       (min_date … max_date) when it sets both (not 0), otherwise the days ending its max_date (the last day with data); the picker offers only the types the
                       configuration lists. The clock does not decide: found live at 02:04 on 2026-10-10, the configuration's last day with data was 2026-10-08, and a window
                       ending yesterday (2026-10-09) was refused by the platform (st 100008 「日期校验失败」). When the window does not end yesterday (Beijing) one note says so
                       on stderr — [WINDOW_NOT_YESTERDAY], before any list is asked — and the result's window says it too (endsYesterday false). A configuration that cannot
                       be read (an error, a verification wall, a login that is gone, another shape) ends the run before any list request, with its own error: nothing falls back to "yesterday"
                       and nothing is retried. Over --transport http the same read goes first (answered once without the page signature, 2026-10-10: the configuration, then page 1).
                       compass date-windows --biz shop_product_list --path /shop/commodity/product-list shows what the page reads.
Filters — the page's own controls; each default is the page's default (all products):
  --keyword <text>     the search box 可搜索商品名称/ID (key_word, sent as given)
  --category <ids>     a 商品类目 path: <first-level id>[,<second-level id>[,…]] (cate_ids); checked against the picker's tree, read first
  --list-categories    only print the 商品类目 picker's tree (one GET), to find the ids for --category
  --sale-type <t>      售卖类型 (sale_type): ${Object.entries(SALE_TYPES).map(([k, v]) => `${k} ${v.label}`).join(', ')} (default all)
  --content-type <t>   载体 (content_type): ${Object.entries(CONTENT_TYPES).map(([k, v]) => `${k} ${v.label}`).join(', ')} (default all)
  --tab <t>            tab (product_tab; default all): ${Object.entries(TABS).slice(0, 4).map(([k, v]) => `${k} ${v.label}`).join(', ')},
                       ${Object.entries(TABS).slice(4).map(([k, v]) => `${k} ${v.label}`).join(', ')}
                       (the 商品卡 tabs fix 载体 to 商品卡; card-low-cvt only with 7d)
  --only-abnormal      仅看不达标商品 (only_abnormal)
  --only-drop-gmv      仅看成交异常下降的商品 (only_drop_gmv); --only-drop-flow 仅看流量异常下降的商品 (only_drop_product_show). The page offers
                       both only on the all / top20 / new / advertised / followed tabs with 1d or 7d and sale and content type all; the
                       shop's thresholds are read first (GET get_abnormal_threshold) and sent as the page sends them
  Thresholds: where the page sends its six abnormal-threshold fields (the tabs, windows and types --only-drop-* needs), it sends the shop's
  stored thresholds, which it reads on every load. Without --only-drop-* this command sends the values captured on 2026-09-28 (no custom
  threshold, every number 0), not the shop's stored ones: the two differ once the shop's thresholds are changed (on the page, or with
  compass product-thresholds-set), and whether the rows then differ is not known. The result's thresholds says which were sent.
Sort (default: as the platform answers — by pay_amt_exclude_refund, largest first):
  --sort <metric>      one of the metrics below (sort_field, sent on every page); --order desc (default) | asc (is_asc)
                       sort.confirmed: page 1's answer marks exactly that column and order as its order; sort.sortable: page 1's column
                       head for it carries a numeric sorted, which is what makes a column sortable on the page
Transport and output:
${LIST_OUTPUT_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
  --out <file>         write the JSON result to a file

Result: window { begin, end, latestDate, endsYesterday, from } — the dates sent (Beijing days), the configuration's last day with data, whether the window ends yesterday, and which part of the
configuration gave it (data_range_map <type> or max_date − N days) — dateType, dateTypeName, then total (the platform's own count), returned, pages, complete, and rows. complete is true only when every page was read and nothing
went wrong; otherwise incomplete lists each reason: the page cap or --limit, the ceiling, a page with fewer rows than its page number and
the total leave for it (short or empty), more rows than the page size, a total that changed between pages, a product id on two rows, more
rows than the total. An error on any page (a refusal, a verification wall, a login answer, a changed answer) ends the run with no rows
(with --format ndjson the rows of the pages before it are already written and the last line says the run failed); nothing is retried. thresholds: { source "captured" | "shop", pay, flow } — the six fields' values as sent — or null when the request carries
none. sortedBy is the column page 1's meta marks as the order; with --sort, sort { field, order, confirmed, sortable } as above.
Each row: productId, name, tags, abnormalStatus ("1" on abnormal products, else null), tracked (重点关注, null when empty),
fluctuationAnalysis (波动分析) and metrics — the shop's OWN figures, exact: { unit, unitCode, value, lastValue, changeRatio }, changeRatio =
较上周期 (a fraction), lastValue the previous period (both null when the cell has none). Units: fen = 分 — the page shows 元, value / 100
(1234 fen = ¥12.34); count; ratio = a fraction (the page shows × 100 %). The cells' benchmark is left out (--raw keeps it).
Metrics (labels from the page's own column heads): receive_amt 结算金额, trans_amt 成交金额, pay_amt 用户支付金额, pay_amt_exclude_refund
退款后用户支付金额(支付时间), pay_cnt 成交订单数, ad_costed_amt 投放消耗(店铺被投), ad_cost_ratio 投放费比（剔除退款、店铺被投）, qc_ad_cost
投放消耗(推商品), pay_refund_success_amt 退款金额(支付时间), product_show_ucnt 商品曝光人数, product_click_ucnt 商品点击人数, pay_ucnt 成交人数,
net_trans_amt 净成交金额, product_show_pay_converse_uv_rate 曝光支付率（人数）.
Evidence: the default request was seen live (page 1: 2026-09-28 / 29), and every later page too (2026-10-08: all 67 pages of the list,
each in page 1's form with only page_no changed and no sort field, complete, as many distinct ids as the total) — the fields and values
--all sends. Seen live since (2026-10-09, docs/VALIDATION.md section 34): --window 30d --all and --tab advertised --all, each read to its end and complete, and --window 1d (page 1
only); with four pages in flight the whole list was read complete and gave the same rows in the same order as one page after another (section 41). The filters, the other tabs, the
sort and the category and thresholds reads come from the page's own code and were NOT seen sent live; neither was a real list's incomplete report. The date configuration read first (2026-10-10) is the
picker's own request; this command reading it first and taking the window from it was seen live (2026-10-10 02:34, 近7天 with --all: the window sent was 2026-10-02 … 2026-10-08 while the
platform's last day with data was 2026-10-08, complete; section 46) — 近1天 and 近30天 were not run that way.
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, default arguments: page 1 of the default 近7天;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, other days than those runs,
the category tree's values, the HTTP form of every page after the first and of the other extra reads (the date configuration read and page 1 answered over HTTP once, 2026-10-10).
`;

/** One page of the product list, checked against the contract above. Exported for tests. */
export function productListPage(json, what = 'product-list') {
    return flatListPage(json, what, (row) => groupText(row, 'product_info', 'product_id_value'), 'product id', INDEXES);
}

export function productRow(row) {
    return {
        productId: groupText(row, 'product_info', 'product_id_value'),
        name: groupText(row, 'product_info', 'product_name_value'),
        tags: groupText(row, 'product_info', 'product_tags_value'),
        abnormalStatus: groupText(row, 'product_info', 'abnormal_status_value'),
        tracked: groupText(row, 'product_info', 'is_tracked_value'),
        fluctuationAnalysis: nestedIndexText(row, 'fluctuation_analysis'),
        metrics: Object.fromEntries(INDEXES.map((m) => [m, nestedMetric(row, m)])),
    };
}

// ---- the window ----------------------------------------------------------------------------------------------------------

/**
 * The quick window the page's date picker takes for a window kind, from the date configuration it read (`config`: the data_range_v2 answer; date-windows.mjs checks it and quickWindowOf
 * is the picker's rule): { kind, dateType, name, begin, end, latestDate, from } — the type's own range when the configuration sets one, else the days ending its last day with data;
 * `latestDate` is that last day (null when the configuration names none) and `from` says which part of the configuration gave the window. A configuration with no last day with data
 * and no range of its own for the type gives no window — the page would have no date to ask the list with — and is SCHEMA_MISMATCH: nothing falls back to "yesterday".
 */
export function windowOf(kind, config, what = DATE_CONFIG) {
    if (!Object.hasOwn(WINDOWS, kind)) throw new TypeError(`unknown window ${kind}`);
    const w = WINDOWS[kind];
    const picked = quickWindowOf(config, Number(w.dateType), w.days, what);
    if (picked === null) {
        throw mismatch(what, `the configuration has no last day with data (max_date is 0) and no range of its own for ${w.label}, so the page would have no date to ask the list with`);
    }
    return { kind, dateType: w.dateType, name: w.label, begin: picked.begin, end: picked.end, latestDate: picked.latestDate, from: picked.from };
}

/**
 * The date configuration read once, on the picker's own request (date-windows.mjs configRequest: data_type, path, Agw-Js-Conv), and the window taken from it. Any failure — an error of the
 * platform, a wall (76), a login that is gone (77), an answer of another shape — ends the run with that error before anything else is asked; there is no fallback and no retry.
 */
async function readWindow(t, site, kind) {
    const json = await readJson(t, site, configRequest(site, { biz: PICKER, path: PAGE_PATH }), { what: DATE_CONFIG });
    return windowOf(kind, json, DATE_CONFIG);
}

/**
 * The window does not end yesterday (Beijing): one note on stderr, before any list is asked — most often because the platform has not got yesterday's data yet (the early hours), which is
 * the platform's last day with data and not a fault; the window is what the page's picker takes.
 */
function noteWindow(window, yesterday, ctx) {
    if (window.end === yesterday) return;
    const has = window.latestDate === null ? 'the date configuration names no last day with data' : `the platform has data up to ${window.latestDate}`;
    const why = window.end < yesterday ? `yesterday's data (${yesterday}) is not ready yet` : `it ends after yesterday (${yesterday})`;
    ctx.note?.(`[WINDOW_NOT_YESTERDAY] ${LABEL}: ${has}; the ${window.name} window is ${window.begin} … ${window.end} — ${why}`);
}

// ---- options ---------------------------------------------------------------------------------------------------------------

/** One value of a fixed table, by its option name: { name, code, label }; anything else is a usage error. */
function pick(table, option, value, fallback) {
    const name = value === undefined ? fallback : value;
    if (!Object.hasOwn(table, name)) throw usageError(`--${option} must be one of ${names(table)} (got "${value}")`);
    return { name, ...table[name] };
}

/**
 * Paging, validated: { pageSize, limit, maxPages, cap, all, concurrency } where `cap` names what bounds the read: 'default' (page 1), 'max-pages',
 * 'limit' (as many pages as the limit needs) or 'ceiling' (--all, or a limit beyond the ceiling); `concurrency` is --concurrency, or ALL_CONCURRENCY when
 * every page is asked for (--all, --max-pages 0) on the page transport, and 1 otherwise — also over HTTP (`transportKind` 'http'), where 4 was not measured.
 */
export function pagingOf(opts, transportKind = 'page') {
    const pageSize = positiveInt(opts, 'page-size', PAGE_SIZE);
    if (pageSize > PAGE_SIZE) throw usageError(`--page-size must be at most ${PAGE_SIZE}`);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    let all = opts.all === true;
    let maxPages = null;
    let cap = null;
    if (opts['max-pages'] !== undefined) {
        const v = String(opts['max-pages']);
        if (!/^\d+$/.test(v)) throw usageError(`--max-pages must be a whole number, 0 for every page (got "${v}")`);
        const n = Number(v);
        if (n === 0) all = true;
        else if (all) throw usageError('--all reads every page; give --all or --max-pages <n>, not both');
        else if (n > CEILING_PAGES) throw usageError(`--max-pages must be at most ${CEILING_PAGES} (the ceiling of one run); --all reads every page up to it`);
        else [maxPages, cap] = [n, 'max-pages'];
    }
    if (all) [maxPages, cap] = [CEILING_PAGES, 'ceiling'];
    else if (maxPages === null) [maxPages, cap] = limit === null ? [1, 'default'] : [CEILING_PAGES, 'ceiling'];
    if (limit !== null && Math.ceil(limit / pageSize) < maxPages) [maxPages, cap] = [Math.ceil(limit / pageSize), 'limit'];
    return {
        pageSize, limit, maxPages, cap, all,
        concurrency: concurrencyOption(opts, { max: MAX_CONCURRENCY, fallback: all && transportKind === 'page' ? ALL_CONCURRENCY : 1 }),
        ...(opts[LIST_OUTPUT] ? { [LIST_OUTPUT]: opts[LIST_OUTPUT] } : {}),
    };
}

/** A --category path: ids (digits) joined by commas, from the first level down. */
function categoryPathOf(value) {
    if (value === undefined) return null;
    const ids = String(value).split(',');
    if (!ids.every((x) => /^\d+$/.test(x))) {
        throw usageError(`--category must be category ids joined by commas, from the first level down, digits only (got "${value}")`,
            'List the ids with --list-categories.');
    }
    return ids;
}

/**
 * The window and the filters, validated before anything is opened: { window, keyword, categoryPath, saleType, contentType, tab, onlyAbnormal,
 * onlyDropGmv, onlyDropFlow, sort }. The combinations the page does not offer are usage errors (see the header).
 */
export function filtersOf(opts) {
    const window = pick(WINDOWS, 'window', opts.window, '7d');
    const saleType = pick(SALE_TYPES, 'sale-type', opts['sale-type'], 'all');
    const tab = pick(TABS, 'tab', opts.tab, 'all');
    const contentType = pick(CONTENT_TYPES, 'content-type', opts['content-type'], 'all');
    if (opts.order !== undefined && opts.sort === undefined) throw usageError('--order goes with --sort');
    let sort = null;
    if (opts.sort !== undefined) {
        if (!INDEXES.includes(opts.sort)) throw usageError(`--sort must be one of the metrics: ${INDEXES.join(', ')} (got "${opts.sort}")`);
        const order = opts.order ?? 'desc';
        if (order !== 'desc' && order !== 'asc') throw usageError(`--order must be desc or asc (got "${order}")`);
        sort = { field: opts.sort, order };
    }
    const f = {
        window, keyword: opts.keyword ?? '', categoryPath: categoryPathOf(opts.category), saleType, contentType, tab,
        onlyAbnormal: opts['only-abnormal'] === true, onlyDropGmv: opts['only-drop-gmv'] === true, onlyDropFlow: opts['only-drop-flow'] === true, sort,
    };
    if (CARD_TABS.has(tab.code) && opts['content-type'] !== undefined && contentType.name !== 'card') {
        throw usageError(`the ${tab.label} tab fixes 载体 to 商品卡: --content-type must be card there, or left out`);
    }
    if (tab.code === TABS['card-low-cvt'].code && window.dateType !== WINDOWS['7d'].dateType) {
        throw usageError(`the page shows the ${tab.label} tab with 近7天 only: use --window 7d`);
    }
    if ((f.onlyDropGmv || f.onlyDropFlow) && !thresholdFieldsSent(f)) {
        throw usageError('the page offers 仅看成交 / 流量异常下降的商品 only on the all, top20, new, advertised and followed tabs, with the 1d or 7d window '
            + 'and --sale-type and --content-type all');
    }
    return f;
}

/** True when the page's request carries the six abnormal-threshold fields (the rule of the request builder; see the header). */
export function thresholdFieldsSent(f) {
    return THRESHOLD_TABS.has(f.tab.code) && (f.window.dateType === WINDOWS['7d'].dateType || f.window.dateType === WINDOWS['1d'].dateType)
        && f.saleType.code === SALE_TYPES.all.code && f.contentType.code === CONTENT_TYPES.all.code;
}

/** The defaults, as filtersOf({}) gives them. */
export const DEFAULT_FILTERS = Object.freeze(filtersOf({}));

// ---- the request -----------------------------------------------------------------------------------------------------------

/**
 * The query of one page, field for field as the page's request builder makes it and in its order — the capture's: the page's date state
 * (date_type, begin_date, end_date, is_activity, activity_id) first. `window` is windowOf(); `category` the resolved path (resolveCategoryPath)
 * or null for the page's default; `thresholds` what get_abnormal_threshold answered, or null for the captured values.
 */
export function productListQuery({ window, filters = DEFAULT_FILTERS, category = null, thresholds = null, page, pageSize = PAGE_SIZE }) {
    const f = { ...filters, window }; // the window sent decides the threshold rule, whatever filters.window says
    const dates = windowQuery(window);
    const q = {
        date_type: dates.date_type, begin_date: dates.begin_date, end_date: dates.end_date, is_activity: 'false', activity_id: '',
        key_word: filters.keyword, index_selected: INDEXES.join(','),
        sale_type: String(filters.saleType.code),
        content_type: String(CARD_TABS.has(filters.tab.code) ? CONTENT_TYPES.card.code : filters.contentType.code),
        cate_ids: category ? category.cateIds : '', cate_ids_original: category ? category.cateIdsOriginal : '0',
        product_tab: String(filters.tab.code), only_abnormal: String(filters.onlyAbnormal),
    };
    if (thresholdFieldsSent(f)) {
        const th = thresholds ?? CAPTURED_THRESHOLDS;
        const oneDay = window.dateType === WINDOWS['1d'].dateType;
        q.only_drop_gmv = String(filters.onlyDropGmv);
        q.only_drop_product_show = String(filters.onlyDropFlow);
        q.use_customize_gmv = String(th.pay.customized);
        q.use_customize_product_show = String(th.flow.customized);
        q.abnormal_threshold_gmv = String(oneDay ? th.pay.oneDay : th.pay.sevenDays);
        q.abnormal_threshold_product_show = String(oneDay ? th.flow.oneDay : th.flow.sevenDays);
    }
    q.new_version = 'true';
    q.page_no = String(page);
    q.page_size = String(pageSize);
    if (filters.sort) {
        q.sort_field = filters.sort.field;
        q.is_asc = String(filters.sort.order === 'asc');
    }
    return q;
}

// ---- the category tree (商品类目) -----------------------------------------------------------------------------------------------

/**
 * The picker's options — data.tree.children of the product_category answer — checked and projected as [{ id, name, children }] (children []
 * when a node has none). The shape seen (2026-09-28, one capture, structure only): data.tree { category_id, category_name, children: [{ category_id
 * (int), category_name, children? }] }, three levels below the root. A tree without children is no category (the page then picks none); a node
 * that is not an object, has no numeric category_id or no category_name text, or children that are not a list is SCHEMA_MISMATCH.
 */
export function categoryTreeOf(json, what = `${LABEL} category tree`) {
    const tree = objectField(objectField(json, 'data', what), 'tree', what);
    if (tree.children === undefined || tree.children === null) return [];
    const walk = (list, where) => list.map((n, i) => {
        const at = `${where}[${i}]`;
        if (!isObject(n)) throw mismatch(what, `${at} is not an object`);
        const id = idText(n.category_id);
        if (id === null) throw mismatch(what, `${at} has no numeric category_id`);
        if (typeof n.category_name !== 'string') throw mismatch(what, `${at} has no category_name text`);
        if (n.children !== undefined && n.children !== null && !Array.isArray(n.children)) throw mismatch(what, `${at}.children is not a list`);
        return { id, name: n.category_name, children: Array.isArray(n.children) ? walk(n.children, `${at}.children`) : [] };
    });
    return walk(rowsField(tree, 'children', what), 'tree.children');
}

/**
 * A --category path resolved in the answer's tree (categoryTreeOf must have passed): { path, names, cateIds, cateIdsOriginal }. Each id must be one
 * option of its level, the first id one of the first level; cate_ids_original is the path joined by ",", cate_ids the same less a last id whose
 * category_id is the NUMBER 0 (the page compares 0 === id). An id the tree does not have there is CATEGORY_NOT_FOUND (the list is not read).
 */
export function resolveCategoryPath(json, path, what = `${LABEL} category tree`) {
    let level = json?.data?.tree?.children ?? [];
    let last = null;
    const ids = [];
    const labels = [];
    path.forEach((id, depth) => {
        const hits = (Array.isArray(level) ? level : []).filter((n) => idText(n?.category_id) === id);
        if (hits.length === 0) {
            throw new DyError('CATEGORY_NOT_FOUND', `--category: ${id} is not ${depth === 0 ? 'a first-level category' : `a category under ${ids.join(',')}`} of the 商品类目 picker; the list was not read`,
                { hint: 'List the ids with --list-categories; a path starts at the first level.' });
        }
        if (hits.length > 1) throw mismatch(what, `category ${id} occurs ${hits.length} times at one level of the tree`);
        [last] = hits;
        ids.push(idText(last.category_id));
        labels.push(last.category_name);
        level = last.children;
    });
    const original = ids.join(',');
    return { path: ids, names: labels, cateIds: last.category_id === 0 ? ids.slice(0, -1).join(',') : original, cateIdsOriginal: original };
}

/** The tree read once: { json, tree }. The page's request carries no query; its captured headers are x-e2e-platform and Agw-Js-Conv. */
async function readCategoryTree(t, site) {
    const what = `${LABEL} category tree (product_category)`;
    const json = await readJson(t, site, buildRequest({ site, path: CATEGORY_PATH, query: {}, headers: APP_HEADERS }), { what });
    return { json, tree: categoryTreeOf(json, what), what };
}

// ---- reading the pages ----------------------------------------------------------------------------------------------------

/** The column heads of an answer's meta, as the page's table reads them: the objects with an index_name. */
const metaHeads = (json) => (Array.isArray(json?.meta) ? json.meta : []).filter((m) => isObject(m) && typeof m.index_name === 'string');

/** The columns an answer's meta marks as its order — sorted 1 (asc) or -1 (desc), the page's own enum — as [{ field, order }], in meta order. */
export function sortedColumns(json) {
    return metaHeads(json).filter((m) => m.sorted === 1 || m.sorted === -1).map((m) => ({ field: m.index_name, order: m.sorted === 1 ? 'asc' : 'desc' }));
}

/** The columns an answer's meta lets the page sort — a numeric `sorted`, whatever its value (the table's sorter: isNumber(sorted), @3892) — by index_name. */
export function sortableColumns(json) {
    return metaHeads(json).filter((m) => typeof m.sorted === 'number').map((m) => m.index_name);
}

/**
 * Why a read is not complete, from what each page carried (`facts`: [{ page, rows, total }] in reading order), what readList made of it (`list`)
 * and the paging asked (pagingOf). Each reason { reason, …, message }; none when the read is complete. The rows due on a page are the rows it holds
 * by its page number and its own total, as the page's table pages (page_no / page_size): min(page size, total − (page − 1) × page size), never
 * below 0 — so one short page does not make the pages after it look short, and a page past the end is due none.
 */
export function incompleteReasons({ facts, list, paging }) {
    const out = [];
    const add = (r, message) => out.push({ ...r, message });
    let before = 0;
    for (const f of facts) {
        const due = Math.max(0, Math.min(paging.pageSize, f.total - (f.page - 1) * paging.pageSize));
        if (f.rows > paging.pageSize) {
            add({ reason: 'page-overfull', page: f.page, rows: f.rows, pageSize: paging.pageSize },
                `page ${f.page} carried ${f.rows} rows, more than the ${paging.pageSize} asked for: the platform did not page as asked`);
        } else if (f.rows < due) {
            if (f.rows === 0) add({ reason: 'empty-page', page: f.page, due }, `page ${f.page} carried no rows where its total said ${due} were due; the read stopped there`);
            else add({ reason: 'short-page', page: f.page, rows: f.rows, due }, `page ${f.page} carried ${f.rows} rows where its total said ${due} were due`);
        }
        before += f.rows;
    }
    if (new Set(facts.map((f) => f.total)).size > 1) {
        const totals = facts.map((f) => ({ page: f.page, total: f.total }));
        add({ reason: 'total-changed', totals }, `the platform's total changed while the pages were read (${totals.map((x) => `page ${x.page}: ${x.total}`).join(', ')})`);
    }
    if (list.duplicateIds) {
        const ids = [...new Set(list.duplicateIds)];
        add({ reason: 'duplicate-ids', ids }, `${ids.length} product id(s) came back on more than one row: the list moved while it was read, and rows may be missing`);
    }
    if (list.totalExceeded) add({ reason: 'total-exceeded', ...list.totalExceeded }, `more rows (${list.totalExceeded.returned}) than the platform's total (${list.totalExceeded.reported})`);
    // The read stopped at its cap when the last page was not empty and the rows had not reached that page's total (paging.mjs reads on otherwise).
    const last = facts.at(-1);
    const capped = facts.length === paging.maxPages && last && last.rows > 0 && before < last.total;
    if ((capped && paging.cap === 'limit') || list.returned < before) add({ reason: 'limit', limit: paging.limit }, `--limit ${paging.limit} stopped the read`);
    else if (capped && paging.cap === 'ceiling') {
        add({ reason: 'ceiling', pages: facts.length, ceiling: CEILING_PAGES },
            `stopped at the ceiling of ${CEILING_PAGES} pages a run reads; narrow the list (--category, --keyword, --sale-type, --content-type, --tab) to read the rest`);
    } else if (capped) {
        add({ reason: 'page-cap', pages: facts.length, cap: paging.cap },
            `${facts.length === 1 ? 'only page 1 was' : `only the first ${facts.length} pages were`} read (${paging.cap === 'default' ? 'the default' : '--max-pages'}); --all reads every page`);
    }
    return out;
}

/**
 * Every page asked for, through readList (paging.mjs: page 1 alone, then up to paging.concurrency requests in flight, put together in page order; no retry; a page that opens
 * with the same first row as an earlier one is SCHEMA_MISMATCH), with what each page carried kept for incompleteReasons. Answers { list, facts, firstJson }.
 * `facts` are the pages the read TOOK, in page order: with requests in flight a page can come back after the answer that ended the read (an empty page, a changed total) and
 * is not part of the list — judging it would report a short or empty page that the read never needed.
 */
async function readPages(t, site, { window, filters, category, thresholds, paging, raw }) {
    const carried = [];
    let firstJson = null;
    const list = await readList({
        name: LABEL, pageSize: paging.pageSize, limit: paging.limit, maxPages: paging.maxPages, firstPage: 1, concurrency: paging.concurrency, onHalt: haltOn(t), [LIST_OUTPUT]: paging[LIST_OUTPUT],
        readPage: async (page, pageSize) => {
            const what = `${LABEL} page ${page}`;
            const request = buildRequest({ site, path: PATH, query: productListQuery({ window, filters, category, thresholds, page, pageSize }) });
            const json = await readJson(t, site, request, { what });
            const got = firstPageHasRows(productListPage(json, what), page, what);
            carried.push({ page, rows: got.list.length, total: got.total });
            if (page === 1) firstJson = json;
            return got;
        },
        rowKey: (row) => groupText(row, 'product_info', 'product_id_value'),
        project: raw ? null : productRow,
    });
    const facts = carried.filter((f) => pageWasTaken(f.page, { firstPage: 1, pages: list.pages })).sort((a, b) => a.page - b.page);
    return { list, facts, firstJson };
}

/** --list-categories: the picker's tree and nothing else. Combined with an option of the list it is a usage error. */
async function listCategories(opts, ctx) {
    const extra = LIST_ONLY.filter((o) => opts[o] !== undefined);
    if (extra.length) throw usageError(`--list-categories prints the category tree only; it does not go with --${extra.join(', --')}`);
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        const { tree } = await readCategoryTree(t, site);
        return { result: { site: site.id, command: 'product-list', categories: tree } };
    } finally {
        t.close();
    }
}

/**
 * `transport` (the third argument; the CLI passes none): a transport the caller made for this site and checked itself — `dy overview products` reads this list on the 罗盘
 * transport it prepared with the other two sites. The command then reads on it and leaves it open (the caller closes it); without one it makes and closes its own, as always.
 */
export async function run(opts, ctx, { transport = null } = {}) {
    if (opts['list-categories'] === true) return listCategories(opts, ctx);
    const site = SITES.compass;
    // Every option is checked before the transport exists: a usage error sends nothing and opens nothing. How the requests travel decides how many are in flight by default.
    const paging = pagingOf(opts, transport?.kind ?? chooseTransport(opts, ctx));
    const filters = filtersOf(opts);
    const t = transport ?? await makeTransport(site, opts, ctx);
    try {
        // The page's date picker reads its configuration first and the list waits for the window it gives: so does this command — one read, alone, before every other request.
        const window = await readWindow(t, site, filters.window.name);
        const yesterday = beijingDate(-1, nowOf(ctx));
        noteWindow(window, yesterday, ctx);
        let category = null;
        if (filters.categoryPath) {
            const found = await readCategoryTree(t, site);
            category = resolveCategoryPath(found.json, filters.categoryPath, found.what);
        }
        const thresholds = filters.onlyDropGmv || filters.onlyDropFlow ? await readThresholds(t) : null;
        const { list, facts, firstJson } = await readPages(t, site, { window, filters, category, thresholds, paging, raw: opts.raw === true });
        const incomplete = incompleteReasons({ facts, list, paging });
        if (!list.complete && incomplete.length === 0) {
            incomplete.push({ reason: 'unexplained', returned: list.returned, total: list.total, message: `${list.returned} rows of a total of ${list.total}` });
        }
        const complete = list.complete && incomplete.length === 0;
        const sortedBy = sortedColumns(firstJson);
        const sort = filters.sort
            ? {
                ...filters.sort,
                confirmed: sortedBy.length === 1 && sortedBy[0].field === filters.sort.field && sortedBy[0].order === filters.sort.order,
                sortable: sortableColumns(firstJson).includes(filters.sort.field),
            }
            : null;
        if (!complete) ctx.note?.(`[INCOMPLETE] ${LABEL}: ${list.returned} of ${list.total} rows — ${incomplete.map((r) => r.message).join('; ')}`);
        if (sort && !sort.confirmed) {
            ctx.note?.(`[SORT_NOT_CONFIRMED] asked ${sort.field} ${sort.order}; page 1's answer marks ${sortedBy.length ? sortedBy.map((s) => `${s.field} ${s.order}`).join(', ') : 'no column'} as its order`
                + `${sort.sortable ? '' : `; its column heads offer no sort on ${sort.field}`}`);
        }
        const { rows, ...counts } = list;
        return {
            result: {
                site: site.id, command: 'product-list', dateType: window.dateType, dateTypeName: window.name,
                window: { begin: window.begin, end: window.end, latestDate: window.latestDate, endsYesterday: window.end === yesterday, from: window.from },
                filters: {
                    keyword: filters.keyword, category: category ? { path: category.path, names: category.names } : null,
                    saleType: filters.saleType.name, contentType: CARD_TABS.has(filters.tab.code) ? 'card' : filters.contentType.name, tab: filters.tab.name,
                    onlyAbnormal: filters.onlyAbnormal, onlyDropGmv: filters.onlyDropGmv, onlyDropFlow: filters.onlyDropFlow,
                },
                // the six abnormal-threshold fields as sent: read from the shop ("shop") or the captured values ("captured"); null when none is sent
                thresholds: thresholdFieldsSent(filters) ? { source: thresholds ? 'shop' : 'captured', ...(thresholds ?? CAPTURED_THRESHOLDS) } : null,
                sortedBy, ...(sort ? { sort } : {}),
                ...counts, complete, ...(incomplete.length ? { incomplete } : {}), rows,
            },
        };
    } finally {
        if (transport === null) t.close();
    }
}
