// `compass product-flow-overview`: the shop's product traffic overview — exposure, click and payment users of the whole shop's
// products and their conversion rates — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_overview_card
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "", is_activity
//   false, index_selected = product_show_cnt,product_show_ucnt,product_click_cnt,product_click_ucnt,
//   product_new_cus_click_ucnt_rate,product_old_cus_click_ucnt_rate,pay_ucnt,product_show_click_converse_uv_rate,
//   product_click_pay_converse_uv_rate,product_show_pay_converse_uv_rate,per_user_price,gmv_per_user (the page's 12 cards; the
//   answer's meta named exactly these, in this order). The only window offered is 近7天 (date_type 21, the 7 days of the page's
//   date picker, see below): no other date_type was ever sent to this endpoint.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis
// (merchandise/static/js/async/shop_product_flow_analysis.6ece8382.js @12847, controlled), whose value the page puts in a React context (@13355) that every section reads (useContext(…).dateValue) and spreads
// into its request: the overview card (shop_product_flow_analysis.6ece8382.js: the context read @6323 and @8692, the request - flow_overview_card, module 68146's icy - @7005 and @9447, called with
// `{...dateValue, index_selected}`). The capture product-traffic.json (2026-09-28) has ONE data_range_v2 request (data_type product_flow_analysis, path /shop/commodity/traffic-analysis), at record 58, before
// every data request (records 70 … 81; this endpoint's request is at record 70), so the picker is established by the capture's order (evidence A for the request) and by the page's code (evidence B for the
// section's use of the context). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending
// yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass product-flow-overview` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 (the line "product-flow-overview
// [PLATFORM_ERROR] st 100008 :: 商品流量概览: st <digits> — 日期校验失败" of the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was
// 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs: one GET, the picker's own request, before the card request) and takes the window from it: the
// configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77,
// another shape) ends the run before the card request, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, twice: this command with the configuration read first, at 03:52 and
// again at 04:07 on 2026-10-10 (page transport, read only; the main window's runs of that night, kept outside the repository): exit 0 both times, with the window 2026-10-02 … 2026-10-08 - the configuration's entry
// for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused
// the clock's at 02:38 (st 100008).
// SEEN LIVE again, twice in the daytime: this command in the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10 (page transport, read only, default arguments;
// docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and
// no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info } ] (exactly one row), meta: [{ index_name,
//   index_display, index_tip }…], extra: { update_time } }. cell_info.<name>.<name>_index_value and .<name>_index_values
//   (the same content twice) = { cell_type, index_values: { value { unit, value }, out_period_ratio, ahead, benchmark } }.
// Labels (the answer's own meta): product_show_cnt 商品曝光次数, product_show_ucnt 商品曝光人数, product_click_cnt 商品点击次数,
// product_click_ucnt 商品点击人数, product_new_cus_click_ucnt_rate 新客点击占比, product_old_cus_click_ucnt_rate 老客点击占比,
// pay_ucnt 商品成交人数, product_show_click_converse_uv_rate 曝光点击率, product_click_pay_converse_uv_rate 点击支付率,
// product_show_pay_converse_uv_rate 曝光支付率, per_user_price 客单价, gmv_per_user UV价值.
// Units (common.mjs codes): counts 5, the rates and shares 4 (fractions), per_user_price and gmv_per_user 3 (fen), out_period_ratio 4,
// ahead 4 (a fraction in [0, 1] on all 12 cards), benchmark in the unit of its value. The six funnel figures of
// product-flow-funnel were exactly equal to the same figures here (same window). `ahead` and `benchmark` are read from their
// names alone (what peers, what percentile: not stated by anything captured); the page's display was not compared.
// extra.update_time is the platform's own data-time text (19 characters); it is passed on as `updateTime` unchanged — its time
// zone is not stated.
//
// meta must name every one of the 12 indicators the request asked for (the rows come from meta, so an empty or short meta would
// read as "no indicators"): otherwise SCHEMA_MISMATCH. One it names but the row does not carry is listed with present false.
//
// Not seen: any other window, an empty card, a shop with no traffic, other index sets. HTTP form: not yet checked (the configuration read included).

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { pickerFields } from './common.mjs';
import { RANK_DATE_TYPE_NAME, flowCardRows, windowQuery } from './market-common.mjs';
import { pickerWindow } from './picker-window.mjs';

const WHAT = '商品流量概览';
/** The date picker of the page this command reads (商品流量分析, /shop/commodity/traffic-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' });

export const INDEXES = [
    'product_show_cnt', 'product_show_ucnt', 'product_click_cnt', 'product_click_ucnt', 'product_new_cus_click_ucnt_rate',
    'product_old_cus_click_ucnt_rate', 'pay_ucnt', 'product_show_click_converse_uv_rate', 'product_click_pay_converse_uv_rate',
    'product_show_pay_converse_uv_rate', 'per_user_price', 'gmv_per_user',
];

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass product-flow-overview — 罗盘 商品流量分析: the shop's product traffic cards (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21): the 7 days the page's date picker gives, ending the last day the
platform has data for — usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's date
configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before
any other, alone — before the card request) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both
(not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations
read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says
so on stderr — [WINDOW_NOT_YESTERDAY], before the card request — and the result's window says it too: window { begin, end,
latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) } (dateType and
dateTypeName stay at the top of the result). A configuration that cannot be read (an error, a verification wall, a login that is
gone, another shape) ends the run before the card request, with its own error: nothing falls back to "yesterday" and nothing is
retried. Over --transport http the same read goes first. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what
the page reads.
No other window has been seen sent to this endpoint, so none is offered. Each row: indicator (the platform's name), label (the page's own head text),
present, unit (fen = 分, the page shows 元 = / 100; count; ratio = a fraction, the page shows × 100 %), unitCode, value,
changeRatio (较上周期, a fraction), ahead (a fraction in [0, 1]) and benchmark (a figure in the value's unit) — the last two
read from their names alone. An indicator the answer names but does not carry is listed with present false and null numbers, and
in "missing". updateTime is the platform's own data-time text. The 12 cards: 商品曝光次数, 商品曝光人数, 商品点击次数,
商品点击人数, 新客点击占比, 老客点击占比, 商品成交人数, 曝光点击率, 点击支付率, 曝光支付率, 客单价, UV价值.
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, default arguments;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, other windows, what ahead / benchmark compare against, other days than those runs, the HTTP form (the configuration read included).
`;

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the cards wait for the window it gives: so does this command - one read, alone, before the card request
        const window = await pickerWindow(t, site, ctx, PICKER, 'last7', WHAT);
        const request = buildRequest({
            site, path: '/compass_api/shop/product/product_flow_analysis/flow_overview_card',
            query: { ...windowQuery(window), activity_id: '', is_activity: 'false', index_selected: INDEXES.join(',') },
        });
        const json = await readJson(t, site, request, { what: WHAT });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const shaped = flowCardRows(json, WHAT, INDEXES);
        const updated = json.extra?.update_time;
        return {
            result: {
                site: site.id, command: 'product-flow-overview', dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end, ...pickerFields(window) },
                ...(opts.raw ? { response: json } : {
                    updateTime: typeof updated === 'string' && updated ? updated : null,
                    ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows,
                }),
            },
        };
    } finally {
        t.close();
    }
}
