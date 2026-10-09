// `compass promotion-data`: the effect of the shop's marketing tools over the last 7 days — the summary of each metric (what it sold, what it discounted, coupons applied and used …) with its change
// against the previous period, its share of the whole shop and the industry figure, and the daily trend of every metric against the peers — 罗盘 销售分析 (page /shop/sell-analysis; CP-11). Read
// only. Two GETs the page makes (--part picks one); promotion-common.mjs has the requests, the answers and the page code they were read from.
//
//   summary  GET /marketing/marketing_data/v1/query_promotion_data_compass         date_type 2, date_range (JSON text of the 7 days ending yesterday), source_type
//   trend    GET /marketing/marketing_data/v1/query_promotion_data_trend_compass   the same three fields
// --source is the source_type the page sent: all (1, the whole shop's tools) or coupon (7, coupons only); no other value was seen sent, so none is offered. date_type 2 is the page's last 7 days
// (LAST_7_DAYS in its code); no other date_type was seen sent. Headers X-Ecom-Platform-Source: helpdesk|compass and Agw-Js-Conv: str, as the captured requests carry them.
//
// Not verified: the page's display, what each metric counts beyond the platform's own label, what ratio_trend -1 means, other sources / windows, the HTTP form.

import { usageError } from '../../errors.mjs';
import { READ_HELP, READ_OPTIONS, needObject, runParts, windowDays } from './analysis-common.mjs';
import { DATA_HEADERS, DATE_TYPE, dateRange, metricsOf, needMetricNames, sourceOf, trendMetricOf, windowOut } from './promotion-common.mjs';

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
Window: the last 7 days as the page sends it (date_type 2 = the marketing service's LAST_7_DAYS, date_range = the 7 days ending yesterday, Beijing midnight) — the only value seen sent.
Result (only the parts read):
  window   { dateType (2, the marketing service's own code, NOT 罗盘's 21), dateTypeName, begin, end }
  source   { source, sourceType }
  summary  { metrics: [{ metric, label (the platform's), value, change, rate, industry, series }] } — 14 metrics for all, 22 for coupon. A figure is { value, text, valueType, unit, percent }:
           unit count (valueType 1) | fen (2: the page prints it through its shared price formatter, 元 = value / 100) | rate (3: text is the platform's "12.34%", percent = value / 100) |
           number (4); any other valueType is "no value" (null, the page prints "-"). change is compare_data (the page's 较上周期) with the platform's ratio_trend (-1 / 0 / 1; what -1
           means is not established), rate is rate_data (the page's 占比全店), industry is null or { level, name, value } (the industry's own figure), series is data_val_list as sent
           (empty in every capture)
  trend    { metrics: [{ metric, label, series: [{ key, name, points: [{ date, timestamp, value }] }], sources }] } — series key 0 本店铺, 1 同行顶尖, 2 同行标杆, 3 同行基准 (the page's own enum), one
           point per window day; sources is the composition by tool ([{ sourceType, name, value }]; empty in every capture)
Every metric name the captures carried for the source (14 for all, 22 for coupon) must be present in the summary and in the trend: a metric that is missing is SCHEMA_MISMATCH, not "no data";
a name the captures never carried is read and passed on. In the trend series 0, 2 and 3 are required for every metric (series 1 was absent on market_pay_amount_per_user in both captures and may be).
Not verified: the page's display, what each metric counts, ratio_trend, other sources or windows, the HTTP form.
`;

export function run(opts, ctx) {
    const src = sourceOf(opts.source);
    if (src === null) throw usageError(`--source must be one of: all, coupon (or 1, 7); got "${String(opts.source).slice(0, 40)}"`, 'Only the source_type values the page was seen to send are offered.');
    const query = (w) => ({ date_type: DATE_TYPE, date_range: dateRange(w), source_type: String(src.sourceType) });
    return runParts(opts, ctx, {
        command: 'promotion-data', window: 'last7', windowOut, headers: DATA_HEADERS, extra: { source: src },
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
                    return { metrics: names.map((n) => trendMetricOf(n, data[n], label, days)) };
                },
            },
        },
    });
}
