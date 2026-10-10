// `compass logistics-breakdown`: the shop's shipping timeliness broken down by product, by logistics site or by route, last 7 days, worst first — 罗盘 › 物流 (page
// /shop/logistics-analysis on compass.jinritemai.com; CP-12). Read only (a POST that reads).
//
// The request the page sends (captured 2026-09-28, once per tab): POST /shopuser/support/getTimelinessDimList, JSON body { dateType: "7d", endDate: "YYYYMMDD" (yesterday),
// judgeMode: true, industryCompareLevel: "base", dimensionType, orderColumn, orderMethod: "asc", stage, page: 1, pageSize: 5 } with the headers of logistics-common.mjs. The three
// tabs sent exactly these combinations, and only these are offered: product → stage "ship", orderColumn "shipIntimeRate"; site → "collect", "collectIntimeRate"; route →
// "sign", "lineArriveOntimeRate" (each ascending: the least punctual first). Another stage or sort column for a dimension was not seen sent, so it is not offered. The
// page size 5 is the page's own and the largest offered.
//
// Answer contract (seen 2026-09-28, three captures): { errno, st, msg, code: 0, data: { dataList: [row], total, page, pageSize (both echo the request's), dataUpdateTime (10-digit
// epoch seconds) }, page, total, size }. A row: dim (product: { productInfo: { productId (a 19-digit text), productName, productImg (URL) } }; site: { siteInfo: { siteCode, siteName,
// express: { express, expressName, expressUrl } } }; route: { sendAddress, receiveAddress: { provinceCode, provinceName, cityCode, cityName } }) and 21 metrics, every one on every row of
// every capture (shouldShipOrdCnt … lineStandardDay, see BREAKDOWN_METRICS), each { value, unit ("cnt" | "percentage" | "hour"), and on some m2m / peerAverage / ratio }. Totals seen: the
// product listing had more rows than one page (5 shown of more), the site listing fewer (all shown), the route listing more. Rows are ordered by the platform (worst first for the
// sort above); this command keeps that order.
//
// Window: this page has no date picker (logistics-common.mjs), so the window is the clock's - the 7 days ending yesterday, Beijing time - and the result's window is the days ASKED for. The answer names no day it
// covers: the one time it carries is dataUpdateTime (the result's updatedAt), so no days answered are reported, as logistics-trend reports them from its points' own dates. The page labels the window it shows
// from the overview answer's dataUpdateTime - the days ending the day of dataUpdateTime when it is set, else the day asked for (async/883.e888444d.js, export a2 of module 21604, used at async/5838.203845d4.js
// @145252 on the overview's data) - but what that time was at night was not recorded, so no answer window is derived from it here. SEEN LIVE: this command with no arguments (the product tab, page 1), at 02:38
// and again at 03:48 on 2026-10-10 (page transport, read only; the main window's sweep and live findings, kept outside the repository): accepted for the days ending 2026-10-09, exit 0, one request; at 03:48,
// while the platform's last day with data was 2026-10-08, logistics-trend - the same gateway, the same window in the body - asked for 2026-10-03 … 2026-10-09 answered the seven days 2026-10-02 … 2026-10-08 (its answerWindow). Which days this command's figures cover at such an hour was not read.
//
// Not seen: a page after the first, an empty breakdown, another stage or sort, a dim of another shape. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, listHelp, needId, runList } from './analysis-common.mjs';
import {
    DIMENSIONS, LOGISTICS_POST_HEADERS, breakdownPage, breakdownRow, windowBody, windowOut,
} from './logistics-common.mjs';

export const PATH = '/shopuser/support/getTimelinessDimList';
export const PAGE_SIZE = 5;
const WHAT = '罗盘物流时效明细';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS, by: { type: 'string' } };

export const help = `dy compass logistics-breakdown — 罗盘 物流: the shipping timeliness by product, logistics site or route, last 7 days, least punctual first (read only)

  --by <dimension>     product (default) | site | route — the page's three tabs (商品 / 站点 / 线路维度)
${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近7天 (dateType "7d", endDate = yesterday, Beijing time), judgeMode true, compare level "base". Each dimension is read with the stage and the
sort the page's tab sends, the only combinations seen: product → stage ship, by shipIntimeRate; site → collect, by collectIntimeRate; route → sign, by
lineArriveOntimeRate — all ascending, so the least punctual come first. No other stage or sort is offered. The request is a POST that only reads.
The 物流 page has no date picker, so the window is the clock's and the result's window is the days ASKED for: the answer names no day it covers (it carries dataUpdateTime, reported as updatedAt, and the figures),
so no days answered are reported. At 03:48 on 2026-10-10 (page transport, read only), while the platform's last day with data was 2026-10-08, logistics-trend — the same gateway, the same window in the body — asked for
2026-10-03 … 2026-10-09 answered the seven days 2026-10-02 … 2026-10-08 (its answerWindow); this command, run with no arguments (the product tab, page 1) at 02:38 and at 03:48, was accepted for the days ending 2026-10-09 (exit 0,
one request) — which days its figures cover at such an hour was not read.
Result: by, dimension, stage, order { column, method }, updatedAt / updatedTimestamp (the platform's dataUpdateTime), total (the platform's own count of rows) and rows,
each { dim, metrics }. dim is { productId, name, image } (product), { siteCode, name, express { code, name, url } } (site) or { from, to } — each { provinceCode, province,
cityCode, city } — (route). metrics has the platform's 21 metrics (shouldShipOrdCnt, shouldCollectTrackCnt, shouldArriveTrackCnt, shipIntimeRate, payShipDurAvg,
shipTimeoutCnt, stockoutRate, stockoutOrderCnt, collectIntimeRate, shipCollectDurAvg, collectTimeoutCnt, arriveIntimeRate, collectArriveDurAvg, payCollectDurAvg,
collectShiptransDurAvg, shiptransDelivDurAvg, delivArriveDurAvg, shiptransTimeoutCnt, transTimeoutCnt, signTimeoutCnt, lineStandardDay), each { value, unit (the platform's
word: "cnt", "percentage", "hour"), m2m (change against the previous period), peer (the peers' figure), ratio (a share), denominator } with null where the platform sends none.
The names are the platform's field names; their exact meaning is the page's (not verified here).
Not verified: the page's display, pages after the first, an empty breakdown, other stages or sorts, which days the figures cover when the platform's last day with data is earlier than yesterday, the HTTP form.
`;

/** --by: one of the three dimensions (own keys only: "constructor" and "__proto__" are not dimensions); default product. */
function byOption(v) {
    if (v === undefined) return 'product';
    if (typeof v !== 'string' || !Object.hasOwn(DIMENSIONS, v)) throw usageError(`--by must be one of: ${Object.keys(DIMENSIONS).join(', ')} (got "${String(v).slice(0, 40)}")`);
    return v;
}

export function run(opts, ctx) {
    const by = byOption(opts.by);
    const dim = DIMENSIONS[by];
    return runList(opts, ctx, {
        command: 'logistics-breakdown', label: WHAT, path: PATH, method: 'POST', headers: LOGISTICS_POST_HEADERS, pageSize: PAGE_SIZE, window: 'last7', windowOut,
        query: () => ({}),
        body: (page, pageSize, w) => ({ ...windowBody(w), dimensionType: by, orderColumn: dim.orderColumn, orderMethod: 'asc', stage: dim.stage, page, pageSize }),
        readPage: (json, what, kept, { page, pageSize }) => {
            const got = breakdownPage(json, what, by, page, pageSize);
            if (kept.updatedAt === undefined) { kept.updatedAt = got.updatedAt; kept.updatedTimestamp = got.updatedTimestamp; }
            return { list: got.list, total: got.total };
        },
        rowKey: (row) => (by === 'product' ? needId(row.dim.productInfo.productId, WHAT, 'productId') : dim.key(row.dim)),
        project: (row) => breakdownRow(row, by, WHAT),
        extra: (o, kept) => ({
            by, dimension: dim.name, stage: dim.stage, order: { column: dim.orderColumn, method: 'asc' }, updatedAt: kept.updatedAt, updatedTimestamp: kept.updatedTimestamp,
        }),
    });
}
