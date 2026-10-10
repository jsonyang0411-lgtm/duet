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
// The days the answer covers are reported, not required to be the days asked for (CHANGED 2026-10-10). At 02:38 on 2026-10-10 `dy compass logistics-trend` with no arguments answered [SCHEMA_MISMATCH]
// :: 罗盘物流时效趋势 shipStage metrics[0] (shipRate) series[0]: a point is dated "2026-10-02" where the window's day is 2026-10-03; the answer's shape is not the one this command was built on
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands). It had asked for the 7 days ending yesterday by the clock (endDate 20261009) and the 物流 gateway
// (/shopuser/support) did not refuse the date, as the compass_api endpoints do with st 100008; the first point of the first series was a day before the first day asked for. The 物流 page has no
// date picker and asks no date configuration (capture logistics.json: no data_range_v2 request; the logistics app's code under bundles/compass/.../ecom/logistics-project/ffa/static/js does not name
// data_range at all); it sends endDate = yesterday of the browser's clock (the helper D in async/883.e888444d.js around @13734; the requests at async/5838.203845d4.js @143400)
// and draws the chart from the points' OWN dates: iD (async/5838.203845d4.js @40000) merges the series by each point's date, sorts by it and labels the axis MM/DD from it, never comparing
// it with the day it asked for. This command does the same: it reads the days the series cover and reports them (answerWindow { begin, end, sameAsWindow }; one [ANSWER_WINDOW_DIFFERS]
// line on stderr when they are not exactly the days asked for), but it accepts nothing it cannot account for - seven points per series, consecutive calendar days (YYYY-MM-DD, ascending),
// the same days in every series of every metric of every stage, the last of them no later than the day asked for; anything else is SCHEMA_MISMATCH as before. The request is unchanged
// (the clock's 7 days) and `window` stays the days asked for.
// SEEN LIVE: this command with the change, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept outside the
// repository, the service section): exit 0 with answerWindow 2026-10-02 … 2026-10-08 for the window 2026-10-03 … 2026-10-09 that was asked for, and the one [ANSWER_WINDOW_DIFFERS] note -
// the gateway answered the seven days ending 2026-10-08, one day before the last day asked for; all but one of the 38 date configurations the main window read at 02:44 gave 2026-10-08 as
// the last day with data too. NOT SEEN: other hours or days than those two runs (02:38, 03:48); the HTTP form.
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
The 物流 page has no date picker and asks no date configuration (unlike most 罗盘 pages), so the window stays the clock's.
The days the platform answers are reported, not required to be the days asked for: at 02:38 on 2026-10-10 this command was refused by its own answer check — the first point was dated
2026-10-02 where the first day asked for was 2026-10-03 — so the 物流 gateway did not refuse the date (as the compass_api endpoints do, st 100008) but answered an earlier series. With the days
reported, the same command at 03:48 on 2026-10-10 (page transport, read only) answered, exit 0, with answerWindow 2026-10-02 … 2026-10-08 for the window 2026-10-03 … 2026-10-09 it asked for, and the one
[ANSWER_WINDOW_DIFFERS] line: the seven days ending 2026-10-08, one day before the last day asked for (all but one of the 38 date configurations read at 02:44 gave 2026-10-08 as the last day with
data too). The page draws its chart from the points' own dates, and so does this command: every point carries the date the platform gave it, and answerWindow
{ begin, end, sameAsWindow } says which days the series cover (sameAsWindow false: not exactly the days of window, which stays the days asked for) — and then one line on stderr,
[ANSWER_WINDOW_DIFFERS]. Only this is accepted: seven points in every series, consecutive
calendar days (YYYY-MM-DD, ascending), the same days in every series of every metric of every stage, the last of them no later than the day asked for; anything else (a later end, a gap, a
repeated or reordered day, a date that is not a day, series that disagree with each other) is refused (SCHEMA_MISMATCH).
Result: window (the days asked for), answerWindow, updatedAt / updatedTimestamp (the platform's dataUpdateTime) and stages: shipStage (5 metrics), collectStage (3), arriveStage (5) — each
{ stage, metrics: [{ key, name (the page's label), unit ("percentage", "hour", "cnt": the platform's word), positiveTrendGood (true when a rising line is good), series: [{ group
("shop" | "industry"), groupType, points: [{ date, value, momRatio, promotionLabel }] }] }] }. momRatio is the platform's number (its scale was not verified; null where absent),
promotionLabel the platform's text for a promotion day (null where absent).
Not verified: the page's display, what momRatio is, other windows, other hours and days than those two runs (02:38 and 03:48 on 2026-10-10), the HTTP form.
`;

export function run(opts, ctx) {
    let answered = null; // the days the answer covers: set by read, reported in every mode (--raw too) through extra - runRead calls read before extra
    return runRead(opts, ctx, {
        command: 'logistics-trend', label: WHAT, path: PATH, method: 'POST', headers: LOGISTICS_POST_HEADERS, window: 'last7', windowOut,
        query: () => ({}),
        body: (w) => windowBody(w),
        read: (json, w) => {
            const { answerWindow, ...shaped } = trendOf(json, WHAT, windowDays(w));
            answered = answerWindow;
            if (!answerWindow.sameAsWindow) {
                const n = windowDays(w).length;
                ctx?.note?.(`[ANSWER_WINDOW_DIFFERS] ${WHAT}: the platform answered the ${n} days ${answerWindow.begin} … ${answerWindow.end}, not the ${n} days ${w.begin} … ${w.end} that were asked for; the points carry the platform's own dates`);
            }
            return shaped;
        },
        extra: () => ({ answerWindow: answered }),
    });
}
