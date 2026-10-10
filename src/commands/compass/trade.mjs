// `compass trade`: the 罗盘 交易分析 page's core indicators for the last 7 days (全店, 不限载体, 不限投放时段).
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/core_index_v3
// with date_type 21 (近7天), begin_date = 6 days before the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"),
// activity_id "", is_activity false, operate_type 0, content_type 0, traffic_channel 1 and the page's 31 indicators in
// index_selected. The page's pickers give the numbers their names (front-end bundle text, captured 2026-09-28): operate_type
// 0 全店 / 1 自营 / 2 合作; content_type 0 不限 / 1 直播 / 2 短视频 / 3 商品卡 / 4 其他 / 5 图文; traffic_channel 1 不限 / 2 全域+乘方
// 投放时段 / 3 标准+品牌投放 / 4 非投放时段. Only 0 / 0 / 1 have been seen in a request for this endpoint, so no filter is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered. (core_index_v3 of the home page is another endpoint: core-index.mjs.)
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 交易分析 page (全店成交分析) asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_transaction_overview_v3 and path /shop/business-part before it asks this card (capture business-part.json, 2026-09-28: the configuration at record 94, the card at 139), and the picker ends its
// 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send what the capture showed in the daytime, the 7 days ending
// yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass trade` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 (found live, read only, in the main window's
// sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone
// (src/commands/compass/picker-window.mjs: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its
// max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot
// be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE, once: this command with the configuration read first, at 03:11 on 2026-10-10 (page transport, read only; the main window's facts file of that night, compass-night-windows-facts.md, kept outside the repository,
// section 4): exit 0, the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one
// [WINDOW_NOT_YESTERDAY] note. The platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10). HTTP: this command has none (HTTP_UNSUPPORTED: the platform refused the card request without the page's signature, 2026-09-29), so --transport http is refused before
// anything is sent and the configuration read changes nothing about that; the offline tests still run the command's HTTP form (their fetch stand-in answers the configuration first) so the day the card is
// answered over HTTP the order is known to be right.
//
// Answer (seen 2026-09-28): data.module_data.homepage_core_index.compass_general_multi_index_card_value, the same card the
// home page's core_index_v3 answers: basic_meta [{ index_name }] and data[0], a map from each asked indicator to
// { index_value: { value, last_value, last_period_change, out_period_ratio, benchmark, extra_value.benchmark_type } }, each
// cell { unit, value }. All 31 asked indicators came back, none more. Units, checked inside the capture (not against the
// page's display): 3 = fen for the 15 money indicators (per_usr_pay_amt equalled pay_amt / pay_ucnt, gpm equalled pay_amt /
// product_show_cnt × 1000), 4 = a fraction for the 8 ratios (refund_amt_rate equalled refund_amt_pay_time / pay_amt,
// product_show_click_ucnt_ratio equalled product_click_ucnt / product_show_ucnt), 5 = a count for the other 8. The 7-day figure
// value equalled the sum of the trade trend's last 7 daily points (trade-trend.mjs) and last_value the sum of its first 7, so
// the comparison period is the 7 days before the window. benchmark is the peer figure named by benchmark_type (0 同行基准,
// 1 同行标杆, 2 同行顶尖, 3 同行中间值: the front end's own list).
//
// Not seen: an indicator with no value (unit 6) on this page, other windows, other filters, a card with no data item.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { CONTENT_TYPES, OPERATE_TYPES, PROJECTION_NOTE, TRAFFIC_CHANNELS, cardOf, indicatorRows, moduleOf, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this card belongs to (交易分析 / 全店成交分析, /shop/business-part): its configuration is read first, and the window follows from it (see "Date rule" above). */
export const PICKER = Object.freeze({ biz: 'shop_transaction_overview_v3', path: '/shop/business-part' });
const LABEL = '罗盘交易核心指标';

/** The 31 indicators the page asks for, in its order; --indicators may pick from them, nothing else has been seen. */
export const TRADE_INDICATORS = Object.freeze([
    'income_amt', 'pay_amt', 'pay_cnt', 'pay_ucnt', 'per_usr_pay_amt', 'ship_amt', 'payin3d_pay_ship_amt_rate', 'net_income_amt',
    'settlement_amt_pay_time', 'settlement_amt', 'refunded_pay_amt_pay_time', 'refund_pay_qc_plat_coupon_amt_pay_time',
    'refund_pay_plat_cost_amt_pay_time', 'refund_amt_pay_time', 'rfndsuc_amt_pay_time', 'refund_order_cnt_pay_time',
    'refund_amt_rate', 'refund_amt', 'rfndsuc_amt', 'refund_order_cnt', 'product_show_ucnt', 'product_click_ucnt',
    'product_show_click_ucnt_ratio', 'product_click_pay_ucnt_ratio', 'product_show_pay_ucnt_ratio', 'gpm', 'product_show_cnt',
    'product_click_cnt', 'product_show_click_cnt_ratio', 'product_click_pay_cnt_ratio', 'product_show_pay_cnt_ratio',
]);

const FILTERS = Object.freeze({ operate_type: 0, content_type: 0, traffic_channel: 1 });

export const options = { indicators: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade — 罗盘 交易分析: the core indicators for the last 7 days (read only)

  --indicators <list>  comma-separated, from the page's 31 indicators (default: all 31, in the page's order)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店 · 不限载体 · 不限投放时段. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any
other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found
live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end
yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a
login that is gone, another shape) ends the run before the card request, with its own error: nothing falls back to "yesterday" and nothing is retried. (--transport http is refused for this command before
anything is sent - HTTP_UNSUPPORTED: the platform refused the card request without the page's signature; the configuration read changes nothing about that.)
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window or filter has been seen for this endpoint, so none is offered; the result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with
data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
Each row: value and lastValue (the 7 days before) with their unit (fen = 分, the page shows 元 = value / 100; ratio = a
fraction; count; none = the platform sent no value, not 0), change = value − lastValue, changeRatio = 较上周期, and the peer
figure benchmark with benchmarkType / benchmarkName. An indicator the answer does not carry is listed in missing.
There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Seen live once (03:11 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's last day with data) and the one
note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows and filters; other days than that run; HTTP (none: see above).
`;

export function tradeIndicators(opts) {
    if (opts.indicators === undefined) return TRADE_INDICATORS;
    const names = opts.indicators.split(',').map((s) => s.trim()).filter(Boolean);
    if (names.length === 0) throw usageError('--indicators is empty');
    const unknown = names.filter((n) => !TRADE_INDICATORS.includes(n));
    if (unknown.length > 0) {
        throw usageError(`--indicators: ${unknown.join(', ')} is not one of the 31 indicators the page asks for`, `Offered: ${TRADE_INDICATORS.join(', ')}`);
    }
    const twice = names.filter((n, i) => names.indexOf(n) !== i);
    if (twice.length > 0) throw usageError(`--indicators: ${[...new Set(twice)].join(', ')} is listed twice`);
    return names;
}

/** Rows of one core_index_v3 answer for the asked indicators, checked against the contract above. Exported for tests. */
export function tradeRows(json, names) {
    const what = LABEL;
    const { values } = cardOf(moduleOf(json, 'homepage_core_index', what), what);
    return indicatorRows(values, names, what);
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const names = tradeIndicators(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the card waits for the window it gives: so does this command - one read, alone, before the card's request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/core_index_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', operate_type: String(FILTERS.operate_type),
                content_type: String(FILTERS.content_type), index_selected: names.join(','), traffic_channel: String(FILTERS.traffic_channel),
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        const shaped = opts.raw ? null : tradeRows(json, names);
        return {
            result: {
                site: site.id, command: 'trade', window: windowResult(w),
                filters: {
                    operateType: FILTERS.operate_type, operateName: OPERATE_TYPES[FILTERS.operate_type],
                    contentType: FILTERS.content_type, contentName: CONTENT_TYPES[FILTERS.content_type],
                    trafficChannel: FILTERS.traffic_channel, trafficChannelName: TRAFFIC_CHANNELS[FILTERS.traffic_channel],
                },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
