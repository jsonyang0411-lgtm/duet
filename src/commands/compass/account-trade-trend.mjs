// `compass account-trade-trend`: the daily payment and refund amounts of one of the shop's own Douyin accounts — 罗盘 交易 › 账号交易分析 (the page captured as "account"; CP-02). Read only. The
// 16 cards for the window are `compass account-trade`; the accounts are `compass account-list`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/account_transaction/transaction_overview/trend
//   date_type 23 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", selected_index pay_amt,refund_amt, author_id — with both app headers
//   (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request). No option changes the window or the indicators.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { attributes: [ { index_name, index_display, index_tip } × 2 ], multi_trends: { <index_name>: { display "", trends: [ { x "MM/DD", y }
//   × 119 ], type 1, unit 2 } } } ] (exactly one row), extra: { begin_date "89", end_date "118", focused_begin_date "74", focused_end_date "118" } }. The series holds consecutive days ending at the
//   window's last day (labels 06/01 … 09/27 on the capture) and extra names POSITIONS in it (day-chart-common.mjs): the window is 89 … 118, the focused range 74 … 118. The unit code of a line is 2 on
//   both: in THIS older format it is not the front end's TIME (the values are amounts) — the code is passed on, unnamed. What is established inside the capture: the window's 30 pay_amt points add up
//   to the pay_amt card of account-trade and the 30 refund_amt points to its refund_amt card (same account, same window), so both answers are on one scale; which scale in yuan was not compared
//   with the page's display.
//
// Every label must be the day its place in the series says, every point a number, both lines the same length, and the extra positions must sit at the window's first and last day, or the answer is
// SCHEMA_MISMATCH. Not seen: another account or window, a series of another length, an account without transactions. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, mismatch, needInteger, needObject, needString, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { authorIdOption } from './account-common.mjs';
import { chartDays, checkLabels } from './day-chart-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/mall/account_transaction/transaction_overview/trend';
export const INDICATORS = Object.freeze(['pay_amt', 'refund_amt']);
const WHAT = '罗盘账号交易趋势';

export const options = { 'author-id': { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass account-trade-trend — 罗盘 账号交易分析: the daily payment and refund amounts of one of the shop's own Douyin accounts (read only)

  --author-id <id>     the account (an authorId of dy compass account-list; required)
${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); the indicators are the page's own two (pay_amt, refund_amt). The series holds consecutive days ending at the
window's last day (119 on the capture), the window being the last 30 of them.
Result: window, days (the number of points), from / to, focus { begin, end } (the range the page compares), and indicators [{ indicator, label (the platform's Chinese name), definition, unitCode, points:
[{ date, value, inWindow }] }]. unitCode is the platform's number for the line (2 on the capture; not the front end's time unit in this older format, so no unit name is given). On the capture the
window's 30 pay_amt points add up to the pay_amt card of dy compass account-trade (and the refund ones to its refund_amt), so both are on one scale; the scale in yuan was not compared with the
page's display.
Not verified: the page's display, other accounts or windows, a series of another length, an account without transactions, the HTTP form.
`;

/** The series of one transaction_overview/trend answer, checked against the contract above, for `w` (pageWindow('last30')). Exported for tests. */
export function accountTrendOf(json, w, what = WHAT) {
    const data = rowsField(json, 'data', what);
    if (data.length !== 1) throw mismatch(what, `"data" holds ${data.length} rows, not the one row the capture held`);
    const row = data[0];
    const attrs = rowsField(row, 'attributes', what);
    if (attrs.length !== INDICATORS.length || attrs.some((a, i) => a?.index_name !== INDICATORS[i])) throw mismatch(what, `"attributes" does not name ${INDICATORS.join(', ')} in that order`);
    const trends = needObject(row, 'multi_trends', what);
    if (Object.keys(trends).join() !== INDICATORS.join()) throw mismatch(what, `"multi_trends" does not hold exactly ${INDICATORS.join(', ')}`);
    const lines = INDICATORS.map((name) => {
        const line = needObject(trends, name, what);
        needString(line, 'display', `${what} ${name}`);
        needInteger(line, 'type', `${what} ${name}`);
        const code = needInteger(line, 'unit', `${what} ${name}`);
        return { name, code, points: rowsField(line, 'trends', `${what} ${name}`) };
    });
    const count = lines[0].points.length;
    if (lines.some((l) => l.points.length !== count)) throw mismatch(what, `the lines hold ${lines.map((l) => l.points.length).join(' and ')} points; they must be one series of the same days`);
    const { dates, begin, end, focusBegin, focusEnd } = chartDays(json?.extra, count, w, what);
    return {
        days: count, from: dates[0], to: dates[count - 1], focus: { begin: dates[focusBegin], end: dates[focusEnd] },
        indicators: lines.map((l, k) => {
            const label = needString(attrs[k], 'index_display', `${what} ${l.name}`);
            const tip = needString(attrs[k], 'index_tip', `${what} ${l.name}`);
            l.points.forEach((p, i) => {
                if (p === null || typeof p !== 'object' || Array.isArray(p)) throw mismatch(what, `${l.name} point ${i} is not an object`);
                if (typeof p.y !== 'number' || !Number.isFinite(p.y)) throw mismatch(`${what} ${l.name} point ${i}`, '"y" is missing or not a number');
            });
            checkLabels(l.points.map((p) => p.x), dates, `${what} ${l.name}`);
            return {
                indicator: l.name, label: label === '' ? null : label, definition: tip === '' ? null : tip, unitCode: l.code,
                points: l.points.map((p, i) => ({ date: dates[i], value: p.y, inWindow: i >= begin && i <= end })),
            };
        }),
    };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'account-trade-trend', label: WHAT, path: PATH, window: 'last30', headers: APP_HEADERS,
        check: (o) => { authorIdOption(o['author-id']); },
        query: (w, o) => ({ ...windowQuery(w), activity_id: '', selected_index: INDICATORS.join(','), author_id: authorIdOption(o['author-id']) }),
        extra: (o) => ({ authorId: authorIdOption(o['author-id']) }),
        read: (json, w) => accountTrendOf(json, w),
    });
}
