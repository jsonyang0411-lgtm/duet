// `compass search-overview`: the 罗盘 搜索分析 overview's core search indicators (page /shop/search/traffic-analysis).
//
// Same request the page sends (captured 2026-09-28, the page's default view):
//   GET /compass_api/shop/mall/search_analysis/overview_data
//   begin_date / end_date "YYYY/MM/DD 00:00:00", date_type 21, operate_type 0, content_type 0.
// The window is the page's 近7天 (date_type 21). It is the only window this endpoint was ever seen with, so it is the only one
// offered; other date_type values (20, 23, 1, 2 …) and other begin / end pairs have not been sent to it and their answers are unknown.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 搜索 › 流量分析 page asks GET /compass_api/config_center/data_range_v2 with data_type compass_search_core_data and
// path /shop/search/traffic-analysis before it asks this request (capture search-overview.json, 2026-09-28: the configuration at record 166, overview_data at 170), and the picker ends its 近7天 window at the last
// day the platform has data for - usually yesterday, in the early hours the day before. The page asks the configuration of three pickers on load (records 163 and 165: search_operation_diagnosis; 166:
// compass_search_core_data), so which one this request follows is established from the page code, not from the order: the core-data section's picker is built with bizType "compass_search_core_data", its onChange
// writes the dateValue into the page's core-data store, and the store's getCoreData sends overview_data with that dateValue (search/static/js/async/search_traffic_analysis.ad0bff86.js @17731, @193612, @132568);
// the 诊断 cards have a picker of their own, search_operation_diagnosis (@126431), which is the one compass search-diagnosis reads. This command used to send the 7 days ending yesterday by the clock; at 02:38
// on 2026-10-10 `dy compass search-overview` with no arguments answered [PLATFORM_ERROR] st 621100702 :: 罗盘搜索概况: st <digits> — 系统内部异常，请稍后重试 (found live, read only, in the main window's sweep of
// the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). That is NOT the date refusal (st 100008) that 48 of those commands got, so it
// is not known that the window was the cause: the same defaults had worked in the daytime (2026-09-29, the 7 days 09-22 … 09-28). The command now reads the configuration first and alone (src/commands/compass/
// picker-window.mjs: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the
// window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform
// error, a verification wall 76, a login that is gone 77, another shape) ends the run before the request, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): with the configuration read first this command exited 0 at 03:52 - the window 近7天 2026-10-02 … 2026-10-08, which is the
// configuration's range and the platform's last day with data, and one [WINDOW_NOT_YESTERDAY] note - and exited 0 again at 04:08 on this code. At 02:38, with the clock's window (ending 2026-10-09), it had answered
// st 621100702 (above): with the picker's window it answered, and no run of the clock's window after 02:38 is recorded, so the window and the later hour are not told apart.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display; the HTTP form of the configuration read (over HTTP only the shop_product_list picker's was read, at 02:56).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { mall_search_core_data: {
//   compass_general_multi_index_card_value: { basic_meta: [{ index_name }…], data: [ { <index>: { index_value: { value,
//   last_value, out_period_ratio } }, … } ], meta: [] }, data_type } } } }. Each cell is { unit, value }.
// basic_meta named six indicators (pay_amt, pay_cnt, pay_amt_ratio, search_show_ucnt, search_click_ratio,
// search_click_pay_ucnt_ratio) and data[0] carried five of them — pay_amt_ratio was named but not carried. Such an
// indicator is listed as present: false with null numbers (and in `missing`), never zeroed. The page's own code explains this
// one: its five cards are pay_amt, pay_cnt, search_show_ucnt, search_click_ratio and search_click_pay_ucnt_ratio, and
// pay_amt_ratio is the value of the trend's 「按占比」 (by share) switch — trend_type pay_amt is 「按金额」 (by amount). The card is
// ONE row (data held exactly one on the capture): an answer whose data list is empty, or holds more than one row (which one is the
// shop's?), has not been seen and is SCHEMA_MISMATCH here, not "no search data" and not the first row of several.
//
// Labels: the card configuration in the page's own bundle (captured with the page) gives the five cards' heads: pay_amt
// 搜索用户支付金额, pay_cnt 搜索订单量, search_show_ucnt 搜索曝光人数, search_click_ratio 搜索点击率, search_click_pay_ucnt_ratio
// 搜索点击成交率 (INDICATOR_LABELS; null for any other name). Units: the front end's enumeration (market-common.mjs): pay_amt 3
// (PRICE: fen), pay_cnt 5, search_show_ucnt 5, search_click_ratio 4, search_click_pay_ucnt_ratio 4 (RATIO), out_period_ratio 4.
// In that capture out_period_ratio equalled value / last_value − 1 for all five indicators (to 1e-6), and the seven daily
// pay_amt points of overview_data_trend (another endpoint, same window) summed exactly to this card's pay_amt, so the two
// share a unit. A cell whose unit is 6 has no value and gives null numbers (market-common.mjs cellValue), even when the platform
// sends a value next to it. What "search" covers in each figure is the platform's definition, not verified. Page display was not
// compared.
//
// Not seen: a shop with no search traffic (an empty card), other date types, the operate_type / content_type values the
// page offers besides 0. HTTP form: not yet checked against the page transport.

import { objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { pickerFields } from './common.mjs';
import { RANK_DATE_TYPE_NAME, cellValue as num, isObject, mismatch, nameOf, unitName, windowQuery } from './market-common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this card belongs to (搜索 › 流量分析, /shop/search/traffic-analysis; the core-data section's): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'compass_search_core_data', path: '/shop/search/traffic-analysis' });
const LABEL = '罗盘搜索概况';

/** The page's own heads of its five cards (the card configuration in the captured 搜索分析 bundle); other names have none. */
export const INDICATOR_LABELS = Object.freeze({
    pay_amt: '搜索用户支付金额', pay_cnt: '搜索订单量', search_show_ucnt: '搜索曝光人数', search_click_ratio: '搜索点击率',
    search_click_pay_ucnt_ratio: '搜索点击成交率',
});

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass search-overview — 罗盘 搜索分析 overview: the shop's core search indicators (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own 近7天 (date_type 21) — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before).
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes the
configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), answered st 621100702 「系统内部异常，请稍后重试」 (not the date refusal st 100008);
the configurations read at 02:44 said the platform's last day with data was 2026-10-08, and with the picker's window (2026-10-02 … 2026-10-08) the command exited 0 at 03:52 and again at 04:08
(read only, page transport, default arguments) - no run of the clock's window after 02:38 is recorded, so the window and the later hour are not told apart. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the
page's request — and the result's window says it too: { begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that
cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the page's request, with its own error: nothing falls back to "yesterday" and nothing is retried.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. No other window has been seen sent to this endpoint, so none is offered.
Each row: indicator (the platform's name), label (the page's own head: pay_amt 搜索用户支付金额, pay_cnt 搜索订单量,
search_show_ucnt 搜索曝光人数, search_click_ratio 搜索点击率, search_click_pay_ucnt_ratio 搜索点击成交率; null for any other
name), value and lastValue (the previous period) with their unit (fen = 分, the page shows 元 = value / 100; ratio = a
fraction, the page shows × 100 %; count; none = no value), changeRatio = the page's 较上周期 (value / lastValue − 1).
An indicator the answer names but does not carry is listed with present: false and null numbers, and in "missing" —
pay_amt_ratio is such a one: it belongs to the trend's 按占比 switch, not to the cards.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display
(no row was compared with it), other windows, a shop without search traffic; other days than those runs; the HTTP form (the configuration read included: over HTTP only the
shop_product_list picker's was read, at 02:56).
`;

/**
 * Indicator rows from one overview_data answer, checked against the shape above. Indicators named by basic_meta come first,
 * in its order; any the card carries beyond them follow. Exported for tests.
 */
export function indicatorRows(json, what = 'search-overview') {
    const module = objectField(objectField(json, 'data', what), 'module_data', what);
    const card = objectField(objectField(module, 'mall_search_core_data', what), 'compass_general_multi_index_card_value', what);
    const named = rowsField(card, 'basic_meta', what, { id: 'index_name' }).map((m) => m.index_name);
    const cards = rowsField(card, 'data', what);
    if (cards.length !== 1 || !isObject(cards[0])) throw mismatch(what, `"data" is not exactly one indicator row (it has ${cards.length})`);
    const values = cards[0];
    const names = [...named, ...Object.keys(values).filter((k) => !named.includes(k))];
    const missing = [];
    const rows = names.map((name) => {
        if (!(name in values)) {
            missing.push(name);
            return { indicator: name, label: nameOf(INDICATOR_LABELS, name), present: false, unit: null, unitCode: null, value: null, lastValue: null, changeRatio: null };
        }
        const iv = objectField(values[name], 'index_value', `${what} ${name}`);
        const unitCode = iv.value?.unit ?? null;
        return {
            indicator: name,
            label: nameOf(INDICATOR_LABELS, name),
            present: true,
            unit: unitName(unitCode),
            unitCode,
            value: num(iv.value),
            lastValue: num(iv.last_value),
            changeRatio: num(iv.out_period_ratio),
        };
    });
    return { rows, missing };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the card waits for the window it gives: so does this command - one read, alone, before the request
        const window = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/mall/search_analysis/overview_data',
            query: { ...windowQuery(window), operate_type: '0', content_type: '0' },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const shaped = indicatorRows(json);
        return {
            result: {
                site: site.id, command: 'search-overview', dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end, ...pickerFields(window) },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
