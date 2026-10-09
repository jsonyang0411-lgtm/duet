// `compass logistics-timeout`: how many of the shop's orders are past their fulfilment deadline, by stage — 罗盘 › 物流 (page /shop/logistics-analysis on
// compass.jinritemai.com; CP-12). Read only. It counts orders per indicator; it lists no order, buyer or address.
//
// The request the page sends (captured 2026-09-28): GET /shopuser/support/getTimeoutOrderCount with no query at all, header Agw-Js-Conv: str (and no other of the app's).
//
// Answer contract (seen 2026-09-28, one capture): { errno, st, msg, code: 0, data: { stageList: [5 × { stageKey ("pending_ship", "collect", "dispatch", "transfer",
// "delivery", each once), stageName, stageDesc, indicators: [{ indicatorName, desc, timeOutOrderCount (whole number), jumpUrl (a link with a query string; no identifier in
// any of the 9) }] }] (2 indicators per stage but the last, which had 1), updateTime (10-digit epoch seconds), hasFulfillmentTimeoutOrder (bool) }, page, total, size }.
// In the capture hasFulfillmentTimeoutOrder was true and some count was above 0; that this flag means "some count is above 0" was NOT established.
//
// Not seen: an account without timeout orders (all counts 0, the flag false), an empty stage list. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { LOGISTICS_GET_HEADERS, timeoutOf } from './logistics-common.mjs';

export const PATH = '/shopuser/support/getTimeoutOrderCount';
const WHAT = '罗盘物流超时订单数';

export const options = { ...READ_OPTIONS };

export const help = `dy compass logistics-timeout — 罗盘 物流: the number of orders past their fulfilment deadline, by stage and indicator (read only)

${READ_HELP}
Window: none — the page asks for the current counts with no parameters. It counts orders: no order, buyer or address is listed.
Result: updatedAt / updatedTimestamp (the platform's updateTime, Beijing time / epoch seconds), hasFulfillmentTimeoutOrder (the platform's flag; that it means "some count
is above 0" was not established) and stages, in the platform's order — each { stage (the platform's key: pending_ship, collect, dispatch, transfer, delivery), name,
description, indicators: [{ name, description, timeoutOrderCount, link }] }; link is the platform's own link for the indicator (a page path with a query string).
Not verified: the page's display, an account without timeout orders, what the flag means, the HTTP form.
`;

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'logistics-timeout', label: WHAT, path: PATH, headers: LOGISTICS_GET_HEADERS, window: null,
        query: () => ({}),
        read: (json) => timeoutOf(json, WHAT),
    });
}
