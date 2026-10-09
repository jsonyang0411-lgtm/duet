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
Result: by, dimension, stage, order { column, method }, updatedAt / updatedTimestamp (the platform's dataUpdateTime), total (the platform's own count of rows) and rows,
each { dim, metrics }. dim is { productId, name, image } (product), { siteCode, name, express { code, name, url } } (site) or { from, to } — each { provinceCode, province,
cityCode, city } — (route). metrics has the platform's 21 metrics (shouldShipOrdCnt, shouldCollectTrackCnt, shouldArriveTrackCnt, shipIntimeRate, payShipDurAvg,
shipTimeoutCnt, stockoutRate, stockoutOrderCnt, collectIntimeRate, shipCollectDurAvg, collectTimeoutCnt, arriveIntimeRate, collectArriveDurAvg, payCollectDurAvg,
collectShiptransDurAvg, shiptransDelivDurAvg, delivArriveDurAvg, shiptransTimeoutCnt, transTimeoutCnt, signTimeoutCnt, lineStandardDay), each { value, unit (the platform's
word: "cnt", "percentage", "hour"), m2m (change against the previous period), peer (the peers' figure), ratio (a share), denominator } with null where the platform sends none.
The names are the platform's field names; their exact meaning is the page's (not verified here).
Not verified: the page's display, pages after the first, an empty breakdown, other stages or sorts, the HTTP form.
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
