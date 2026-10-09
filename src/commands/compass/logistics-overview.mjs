// `compass logistics-overview`: the shop's logistics timeliness over the last 7 days, by stage (ship, collect, arrive), against the peers — 罗盘 › 物流 (page
// /shop/logistics-analysis on compass.jinritemai.com; CP-12). Read only (the request is a POST, but it is a read: it sends the window and gets figures).
//
// The request the page sends (captured 2026-09-28): POST /shopuser/support/getTimelinessOverview, JSON body { dateType: "7d", endDate: "YYYYMMDD" (yesterday, Beijing
// time), judgeMode: true, industryCompareLevel: "base" }, headers Content-Type application/json and Agw-Js-Conv: str (logistics-common.mjs has the evidence and the
// reason there is no x-e2e-platform). Only these values have been seen sent, so no window, judge-mode or compare-level option is offered.
//
// Answer contract (seen 2026-09-28, one capture): { errno, st, msg, code: 0, data: { shipStage: { rate, duration, timeoutCnt, stockoutRate, stockoutOrderCnt },
// collectStage: { rate, duration, timeoutCnt }, arriveStage: { rate, duration, transTimeoutCnt, dispatchTimeoutCnt, signTimeoutCnt }, dataUpdateTime (10-digit epoch seconds) }, page,
// total, size }. Every metric is { value, unit ("percentage" | "hour" | "cnt"), m2m: { value, unit } (absent on one), peerAverage: { value, unit, m2m }, denominator (on the
// rates) }. What each metric name means is the platform's: the answer carries no labels (the trend carries them: dy compass logistics-trend), so the keys are passed on as
// they are. Inside the capture the peer figure of every metric was in the metric's own unit; whether `m2m` is a change in percent or in percentage points was not established.
//
// Not seen: another window, a metric without its peer figure, a null figure, an account without shipments (the platform's answer then). HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { LOGISTICS_POST_HEADERS, overviewOf, windowBody, windowOut } from './logistics-common.mjs';

export const PATH = '/shopuser/support/getTimelinessOverview';
const WHAT = '罗盘物流时效概览';

export const options = { ...READ_OPTIONS };

export const help = `dy compass logistics-overview — 罗盘 物流: the shop's shipping timeliness by stage against the peers, last 7 days (read only)

${READ_HELP}
Window: the page's own 近7天 (dateType "7d", endDate = yesterday, Beijing time); judgeMode true and compare level "base" as the page sends them — the only values
seen sent, so none is offered. The request is a POST that only reads.
Result: updatedAt (the platform's dataUpdateTime, Beijing time; also updatedTimestamp, its epoch seconds) and stages, in the platform's order: shipStage (发货),
collectStage (揽收), arriveStage (签收 / 到达) — each { stage, metrics: [{ key, value, unit, m2m, peer, ratio, denominator }] }. unit is the platform's own word
("percentage", "hour", "cnt"); m2m is the platform's name for the change against the previous period ({ value, unit percentage }; null where the platform sends none);
peer is the peers' figure { value, unit, m2m } in the same unit; denominator is the count a rate was taken over. The metric keys are the platform's (rate, duration,
timeoutCnt, stockoutRate …): the answer carries no labels — dy compass logistics-trend carries the page's names for the same metrics.
Not verified: the page's display, what m2m is computed from, other windows, an account without shipments, the HTTP form.
`;

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'logistics-overview', label: WHAT, path: PATH, method: 'POST', headers: LOGISTICS_POST_HEADERS, window: 'last7', windowOut,
        query: () => ({}),
        body: (w) => windowBody(w),
        read: (json) => overviewOf(json, WHAT),
    });
}
