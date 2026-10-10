// `compass account-trade-trend`: the daily payment and refund amounts of one of the shop's own Douyin accounts — 罗盘 交易 › 账号交易分析 (the page captured as "account"; CP-02). Read only. The
// 16 cards for the window are `compass account-trade`; the accounts are `compass account-list`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/account_transaction/transaction_overview/trend
//   date_type 23 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 30 days the page's date picker gives, ending the last day with data - yesterday in the daytime), activity_id "", selected_index pay_amt,refund_amt, author_id — with both app headers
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
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The page (/shop/account-analysis) asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_account_transaction_analysis and path /shop/account-analysis before it asks the trend (capture account.json, 2026-09-28: the configuration at record 79, this request at 95), and the trend is asked with
// the picker's value (account-common.mjs has the page code and the one-picker finding); the picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in the early hours the
// day before. This command used to send the 30 days ending yesterday by the clock; it needs --author-id, so the 02:38 sweep on 2026-10-10 did not run it (exit 2); run at 03:18 the same night with an author id
// taken from a saved output of account-list it answered [PLATFORM_ERROR] st 100003 「参数校验失败」 (the main window's follow-up; the configurations read at 02:44 said the last day with data was 2026-10-08).
// That is not st 100008 「日期校验失败」, so the refusal does not name the window as its cause. It now reads the configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's
// own request) and takes the window from it: the configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days ending its max_date. The answer's series ends at the window's last
// day and `extra` marks the window's first and last day inside it, so the series is checked against the window the request asked for - the picker's, whatever day it ends on. When the window does not end
// yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a
// verification wall 76, a login that is gone 77, another shape) ends the run before the trend is asked, with its own error: nothing falls back to "yesterday" and nothing is retried; a missing or malformed
// --author-id is a usage error before anything is opened, so it never reads the configuration.
// SEEN LIVE, once: this command with the configuration read first, at 03:49 on 2026-10-10 (page transport, read only, with an author id taken from a saved output of account-list; the main window's live
// results of that night, cpw-live-findings.md, kept outside the repository): exit 0, the 近30天 window ending 2026-10-08, the platform's last day with data, where the old command, sending the clock's
// window, had been refused with st 100003 at 03:18. That pair is all that was seen of the cause: the refusal did not name the window.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, the author id taken from that sweep's own outputs;
// docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no
// [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form of the configuration read (over HTTP only the shop_product_list picker's configuration was read, at 02:56).

import { READ_HELP, READ_OPTIONS, mismatch, needInteger, needObject, needString, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { ACCOUNT_PICKER, authorIdOption } from './account-common.mjs';
import { chartDays, checkLabels } from './day-chart-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/mall/account_transaction/transaction_overview/trend';
export const INDICATORS = Object.freeze(['pay_amt', 'refund_amt']);
const WHAT = '罗盘账号交易趋势';
/** The date picker of the page this trend belongs to (账号交易分析, /shop/account-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = ACCOUNT_PICKER;

export const options = { 'author-id': { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass account-trade-trend — 罗盘 账号交易分析: the daily payment and refund amounts of one of the shop's own Douyin accounts (read only)

  --author-id <id>     the account (an authorId of dy compass account-list; required)
${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes the
configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: this command, which sent
the 30 days ending yesterday (2026-10-09), answered st 100003 「参数校验失败」 at 03:18 on 2026-10-10 (the platform's last day with data was 2026-10-08, read at 02:44; that is not the date-check code st 100008,
so the refusal did not name the window). When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the trend is asked — and the result's window says it too: window { dateType,
dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification
wall, a login that is gone, another shape) ends the run before the trend request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. The indicators are the page's own two (pay_amt, refund_amt). The series holds consecutive days ending at the
window's last day (119 on the capture), the window being the last 30 of them.
Result: window, days (the number of points), from / to, focus { begin, end } (the range the page compares), and indicators [{ indicator, label (the platform's Chinese name), definition, unitCode, points:
[{ date, value, inWindow }] }]. unitCode is the platform's number for the line (2 on the capture; not the front end's time unit in this older format, so no unit name is given). On the capture the
window's 30 pay_amt points add up to the pay_amt card of dy compass account-trade (and the refund ones to its refund_amt), so both are on one scale; the scale in yuan was not compared with the
page's display.
Seen live once (03:49 on 2026-10-10, page transport, read only): exit 0 with the picker's window, 近30天 ending 2026-10-08, the platform's last day with data, where the old command, sending the clock's window,
had been refused with st 100003 at 03:18. That pair is all that was seen of the cause: the refusal did not name the window.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, the author id taken from that sweep's own outputs;
docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, other accounts or windows, a series of another length, an account without transactions, other days than that run, the HTTP form (the configuration read included).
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
        command: 'account-trade-trend', label: WHAT, path: PATH, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        check: (o) => { authorIdOption(o['author-id']); },
        query: (w, o) => ({ ...windowQuery(w), activity_id: '', selected_index: INDICATORS.join(','), author_id: authorIdOption(o['author-id']) }),
        extra: (o) => ({ authorId: authorIdOption(o['author-id']) }),
        read: (json, w) => accountTrendOf(json, w),
    });
}
