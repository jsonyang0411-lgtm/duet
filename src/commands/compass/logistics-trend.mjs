// `compass logistics-trend`: the daily trend of the shop's logistics timeliness metrics, last 7 days, shop against industry — 罗盘 › 物流 (page
// /shop/logistics-analysis on compass.jinritemai.com; CP-12). Read only (a POST that reads).
//
// The request the page sends (captured 2026-09-28): POST /shopuser/support/getTimelinessTrend, JSON body { dateType: "7d", endDate: "YYYYMMDD" (yesterday, Beijing time),
// judgeMode: true, industryCompareLevel: "base" } — the same body as the overview — with the headers of logistics-common.mjs. No other value has been seen sent.
//
// Answer contract (seen 2026-09-28, one capture): { errno, st, msg, code: 0, data: { shipStage, collectStage, arriveStage: { metrics: [{ metricKey, metricName (the page's
// Chinese label), unit ("percentage" | "hour" | "cnt"), positiveTrendGood (bool), series: [{ groupKey, groupType, points: [{ date "YYYY-MM-DD", value, momRatio?,
// promotionLabel? }] }] }] }, dataUpdateTime }, page, total, size }. Ship has 5 metrics, collect 3, arrive 5. Every metric had two series, groupKey = groupType = "shop" and
// "industry" (each once); every series had 7 points, the same 7 dates in every series, strictly increasing, the last one the request's endDate. momRatio (a whole number of
// unknown scale) was on some points and not others; promotionLabel (a text) on some. Inside the capture every metric's key names differ between this answer and the overview
// (shipRate here, rate there), so the two answers are not joined by name. positiveTrendGood says whether a rising line is good (true on the three rates that should rise).
//
// Not seen: another window, a point without a value, a metric with one series, an empty trend. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, runRead, windowDays } from './analysis-common.mjs';
import { LOGISTICS_POST_HEADERS, trendOf, windowBody, windowOut } from './logistics-common.mjs';

export const PATH = '/shopuser/support/getTimelinessTrend';
const WHAT = '罗盘物流时效趋势';

export const options = { ...READ_OPTIONS };

export const help = `dy compass logistics-trend — 罗盘 物流: the daily trend of the shipping timeliness metrics, shop against industry, last 7 days (read only)

${READ_HELP}
Window: the page's own 近7天 (dateType "7d", endDate = yesterday, Beijing time), the only one seen sent — none is offered. The request is a POST that only reads.
Result: updatedAt / updatedTimestamp (the platform's dataUpdateTime) and stages: shipStage (5 metrics), collectStage (3), arriveStage (5) — each { stage, metrics: [{ key,
name (the page's label), unit ("percentage", "hour", "cnt": the platform's word), positiveTrendGood (true when a rising line is good), series: [{ group ("shop" |
"industry"), groupType, points: [{ date, value, momRatio, promotionLabel }] }] }] }. Every series is exactly the 7 days of the window, in order; a series of another
length or a day out of place is refused. momRatio is the platform's number (its scale was not verified; null where absent), promotionLabel the platform's text for a
promotion day (null where absent).
Not verified: the page's display, what momRatio is, other windows, the HTTP form.
`;

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'logistics-trend', label: WHAT, path: PATH, method: 'POST', headers: LOGISTICS_POST_HEADERS, window: 'last7', windowOut,
        query: () => ({}),
        body: (w) => windowBody(w),
        read: (json, w) => trendOf(json, WHAT, windowDays(w)),
    });
}
