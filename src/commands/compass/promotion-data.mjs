// `compass promotion-data`: the effect of the shop's marketing tools over the last 7 days — the summary of each metric (what it sold, what it discounted, coupons applied and used …) with its change
// against the previous period, its share of the whole shop and the industry figure, and the daily trend of every metric against the peers — 罗盘 销售分析 (page /shop/sell-analysis; CP-11). Read
// only. Two GETs the page makes (--part picks one); promotion-common.mjs has the requests, the answers and the page code they were read from.
//
//   summary  GET /marketing/marketing_data/v1/query_promotion_data_compass         date_type 2, date_range (JSON text of the window; as captured, the 7 days ending the capture day's yesterday - the page's date picker gives it, see below), source_type
//   trend    GET /marketing/marketing_data/v1/query_promotion_data_trend_compass   the same three fields
// --source is the source_type the page sent: all (1, the whole shop's tools) or coupon (7, coupons only); no other value was seen sent, so none is offered. date_type 2 is the page's last 7 days
// (LAST_7_DAYS in its code); no other date_type was seen sent. Headers X-Ecom-Platform-Source: helpdesk|compass and Agw-Js-Conv: str, as the captured requests carry them.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 销售分析 page asks GET /compass_api/config_center/data_range_v2 with data_type promotion_tool_analysis and path
// /shop/sell-analysis once on load, before the marketing service's requests (capture sell.json, 2026-09-28: the configuration at record 57, the coupon list at 58, the summary and the trend at 64 and 65), and the
// picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. The page has this one picker only, and its code says the marketing request's window
// is the picker's: the component R of marketing/static/js/async/shop_business_part.70b3db70.js builds the picker with bizType "promotion_tool_analysis" and turns its value, on every change, into the request's
// date_type (the marketing service's own enum: the picker's 近7天 -> LAST_7_DAYS, 2) and date_range { end_time_str, start_time_str, start_time, end_time } from the picker's begin_date / end_date. This command used
// to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass promotion-data` with no arguments answered [SCHEMA_MISMATCH] :: 罗盘营销数据趋势 coupon_apply_cnt series 0: has 6 points,
// not the 7 days of the window (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the platform did not refuse the request). The command now reads the configuration
// first and alone, once for both parts (src/commands/compass/picker-window.mjs, through runParts' spec.picker: one GET, the picker's own request), and takes the window from it: the configuration's range for 近7天
// (data_range_map 21) when it sets both dates, else the 7 days ending its max_date; date_range is built from it exactly as before. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another
// shape) ends the run before the first part, with its own error: nothing falls back to "yesterday" and nothing is retried.
//
// The six points were not a day the platform lacked (SEEN LIVE, 2026-10-10 03:52, the main window, read only, page transport; key names and days only): with the picker's window, 2026-10-02 … 2026-10-08, the
// platform's trend answer held, for every indicator looked at (coupon_apply_cnt, coupon_use_cnt, market_discount_amt, market_exposure_conversion_rate), the seven days 2026-10-02 … 2026-10-08 in series 1, 2 and 3 and
// SIX in series 0 (the shop's own), 2026-10-02 … 2026-10-07 - the newest day of the window was not in it - and every point carried its own timestamp. The command, which then still demanded one point per day of the
// window, refused that answer: at 03:52 with the words it had at 02:38, and again at 04:08 on its final code. A series can end before the window does, so the trend is now read by the points' own timestamps: every point is
// dated by its timestamp (a Beijing midnight), a series is accepted when its days are consecutive days of the window, in order, a series that holds fewer days than the window is listed in the result (trend.shortSeries:
// the days it holds and on which metrics) and said once on stderr ([TREND_SERIES_SHORT]), and a point on a day outside the window, a gap, a repeated day, a day out of order or a time that is not Beijing midnight
// is still SCHEMA_MISMATCH. A series with no point at all is empty, as before.
// SEEN LIVE, the reading of a short series, three times on 2026-10-10 (the sweeps of the 罗盘 read commands that began at 05:22, at 07:47 and at 09:14; page transport, read only, default arguments;
// docs/VALIDATION.md sections 48, 49 and 50; key names, days and stderr tags only): exit 0 each time, trend.shortSeries held ONE entry - series 0 (the shop's own series), on all 14 metrics of the trend - and stderr
// carried one [TREND_SERIES_SHORT] note. At 05:22 and at 07:47, in the window 2026-10-02 … 2026-10-08, it held 2026-10-02 … 2026-10-07 (6 days); at 09:14, in the window 2026-10-03 … 2026-10-09 that ends yesterday,
// it held 2026-10-03 … 2026-10-08 (6 days): the shop's own series lacked the window's newest day even when the picker's last day with data was yesterday. Series 1, 2 and 3 were not short.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); a short series on another day, a series short by more than one day or short at its start, a short comparison series
// (series 1, 2 and 3 were not short in any of the three runs); the numbers of the trend and of the summary against the rows of the page; the HTTP form of the configuration read.
//
// Not verified: the page's display, what each metric counts beyond the platform's own label, what ratio_trend -1 means, other sources / windows, the HTTP form.

import { usageError } from '../../errors.mjs';
import { READ_HELP, READ_OPTIONS, needObject, runParts, windowDays } from './analysis-common.mjs';
import { pickerFields } from './common.mjs';
import { DATA_HEADERS, DATE_TYPE, dateRange, metricsOf, needMetricNames, shortSeriesNote, shortSeriesOf, sourceOf, trendMetricOf, windowOut } from './promotion-common.mjs';

/** The date picker of the page (销售分析, /shop/sell-analysis): its configuration is read first, once for both parts, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'promotion_tool_analysis', path: '/shop/sell-analysis' });
const WINDOW_LABEL = '罗盘营销数据';

export const PATHS = Object.freeze({
    summary: '/marketing/marketing_data/v1/query_promotion_data_compass',
    trend: '/marketing/marketing_data/v1/query_promotion_data_trend_compass',
});
const LABELS = Object.freeze({ summary: '罗盘营销数据汇总', trend: '罗盘营销数据趋势' });

export const options = { source: { type: 'string' }, part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass promotion-data — 罗盘 销售分析 营销数据: the effect of the marketing tools over the last 7 days (read only)

  --source <s>         all (1, every marketing tool; default) | coupon (7, coupons only) — the only two values seen sent
  --part <p>           read only one of the two: summary | trend (default: both, two requests)
${READ_HELP}
Window: the last 7 days as the page sends it (date_type 2 = the marketing service's LAST_7_DAYS, date_range = the 7 days the page's date picker gives, Beijing midnight) — the only value seen sent. The
picker's window ends the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before). The command reads the picker's date configuration first (GET
/compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before the first part, alone, once for both parts) and takes the configuration's own range for 近7天
(min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent
the 7 days ending yesterday (2026-10-09), got a trend whose series 0 held 6 points ([SCHEMA_MISMATCH]); the configurations read at 02:44 said the platform's last day with data was 2026-10-08, and with the picker's
window (2026-10-02 … 2026-10-08) the trend read at 03:52 held the seven days in series 1, 2 and 3 and six in series 0 (see trend). When the window
does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the first part — and the result's window says it too. A configuration that cannot be read (an error, a verification
wall, a login that is gone, another shape) ends the run before the first part, with its own error: nothing falls back to "yesterday" and nothing is retried. compass date-windows --biz ${PICKER.biz} --path
${PICKER.path} shows what the page reads.
Result (only the parts read):
  window   { dateType (2, the marketing service's own code, NOT 罗盘's 21), dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }
  source   { source, sourceType }
  summary  { metrics: [{ metric, label (the platform's), value, change, rate, industry, series }] } — 14 metrics for all, 22 for coupon. A figure is { value, text, valueType, unit, percent }:
           unit count (valueType 1) | fen (2: the page prints it through its shared price formatter, 元 = value / 100) | rate (3: text is the platform's "12.34%", percent = value / 100) |
           number (4); any other valueType is "no value" (null, the page prints "-"). change is compare_data (the page's 较上周期) with the platform's ratio_trend (-1 / 0 / 1; what -1
           means is not established), rate is rate_data (the page's 占比全店), industry is null or { level, name, value } (the industry's own figure), series is data_val_list as sent
           (empty in every capture)
  trend    { metrics: [{ metric, label, series: [{ key, name, points: [{ date, timestamp, value }] }], sources }], shortSeries? } — series key 0 本店铺, 1 同行顶尖, 2 同行标杆, 3 同行基准 (the page's own enum);
           a point's date is its own timestamp's day (a Beijing midnight). A series holds the window's days - or fewer: consecutive days of the window (on 2026-10-10 the shop's own series ended a day before the
           window did). Then shortSeries lists each series and run of days that is short - [{ key, name, from, to, days, metrics }], ordered by series then by the days held, the metrics being those that have it - and
           one note on stderr says so ([TREND_SERIES_SHORT], after the window's note); a result without a short series has no shortSeries. A series with no point at all is empty, not short. A point on a day
           outside the window, a gap, a repeated day, a day out of order or a time that is not Beijing midnight is SCHEMA_MISMATCH. sources is the composition by tool ([{ sourceType, name, value }]; empty in
           every capture)
Every metric name the captures carried for the source (14 for all, 22 for coupon) must be present in the summary and in the trend: a metric that is missing is SCHEMA_MISMATCH, not "no data";
a name the captures never carried is read and passed on. In the trend series 0, 2 and 3 are required for every metric (series 1 was absent on market_pay_amount_per_user in both captures and may be).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Seen live, the reading of a short series, three times on 2026-10-10 (the sweeps of the 罗盘 read commands that began at 05:22, at 07:47 and at 09:14; page transport, read only, default arguments;
docs/VALIDATION.md sections 48, 49 and 50; key names, days and stderr tags only): exit 0 each time, trend.shortSeries held ONE entry - series 0 (the shop's own series), on all 14 metrics
of the trend - and stderr carried one [TREND_SERIES_SHORT] note. At 05:22 and at 07:47, in the window 2026-10-02 … 2026-10-08, it held 2026-10-02 … 2026-10-07 (6 days); at 09:14, in
the window 2026-10-03 … 2026-10-09 that ends yesterday, it held 2026-10-03 … 2026-10-08 (6 days): the shop's own series lacked the window's newest day even when the picker's last day with data was
yesterday. Series 1, 2 and 3 were not short. (The trend of 03:52 on 2026-10-10 had the shape above; the command refused it then, as it demanded every day.)
Not verified: the page's display, what each metric counts, ratio_trend, other sources or windows, other days than those runs, the HTTP form; a short series on another day, a series short by more than
one day or short at its start, a short comparison series (series 1, 2 and 3 were not short in any of the three runs), the numbers against the page.
`;

export function run(opts, ctx) {
    const src = sourceOf(opts.source);
    if (src === null) throw usageError(`--source must be one of: all, coupon (or 1, 7); got "${String(opts.source).slice(0, 40)}"`, 'Only the source_type values the page was seen to send are offered.');
    const query = (w) => ({ date_type: DATE_TYPE, date_range: dateRange(w), source_type: String(src.sourceType) });
    return runParts(opts, ctx, {
        command: 'promotion-data', window: 'last7', picker: PICKER, windowLabel: WINDOW_LABEL, windowOut: (w) => ({ ...windowOut(w), ...pickerFields(w) }), headers: DATA_HEADERS, extra: { source: src },
        parts: {
            summary: {
                label: LABELS.summary, path: PATHS.summary, query,
                read: (json, w, label) => ({ metrics: metricsOf(needObject(needObject(json, 'data', label), 'stats_data', label), label, src.source) }),
            },
            trend: {
                label: LABELS.trend, path: PATHS.trend, query,
                read: (json, w, label) => {
                    const data = needObject(json, 'data', label);
                    const names = Object.keys(data);
                    needMetricNames(names, src.source, label);
                    const days = windowDays(w);
                    const metrics = names.map((n) => trendMetricOf(n, data[n], label, days));
                    // a series may hold fewer days than the window (read live on 2026-10-10): said once on stderr and listed in the result, never left out
                    const short = shortSeriesOf(metrics, days);
                    if (short.length > 0) ctx?.note?.(shortSeriesNote(label, days, short, metrics.length));
                    return { metrics, ...(short.length > 0 ? { shortSeries: short } : {}) };
                },
            },
        },
    });
}
