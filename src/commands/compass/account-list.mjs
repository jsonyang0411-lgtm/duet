// `compass account-list`: the shop's own Douyin accounts that the 账号交易分析 page offers for analysis — 罗盘 交易 › 账号交易分析 (the page captured as "account"; CP-02). Read only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/account_transaction/account_list
//   date_type 23 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 30 days the page's date picker gives, ending the last day with data - yesterday in the daytime) — with the header Agw-Js-Conv: str ONLY
//   (the captured request carries no x-e2e-platform; the other two endpoints of this page carry both). The page SDK adds the signature. No option changes the window.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The page (/shop/account-analysis) asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_account_transaction_analysis and path /shop/account-analysis before it asks this list (capture account.json, 2026-09-28: the configuration at record 79, account_list at 84), and the list is asked
// with the picker's value (account-common.mjs has the page code and the one-picker finding); the picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in the early
// hours the day before. This command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass account-list` with no arguments was ACCEPTED (exit 0, window 2026-09-10 …
// 2026-10-09, 1 request) although the configurations read at 02:44 said the last day with data was 2026-10-08 (found live, read only, in the main window's sweep of the 107 罗盘 read commands) - accepted does
// not mean the page would have asked for that window. It now reads the configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request) and takes the
// window from it: the configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so
// on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is
// gone 77, another shape) ends the run before the list is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE, once: this command with the configuration read first, at 03:49 on 2026-10-10 (page transport, read only, no arguments; the main window's live results of that night, cpw-live-findings.md, kept
// outside the repository): exit 0, the 近30天 window 2026-09-09 … 2026-10-08, ending the platform's last day with data. The platform accepted the picker's window on this endpoint, as it had accepted the
// clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read (over HTTP only the
// shop_product_list picker's configuration was read, at 02:56).
//
// Answer contract (seen 2026-09-28, 1 account): { st: 0, msg: "", data: [ { base_info: { author_base_info: { author_id (digits as text), author_nick_name, aweme_id (digits as text),
//   fans_count (a whole number), author_logo, UrlList [], app_id "", uri "" } } } … ] } — no paging, no total. The logo, the image list, app_id and uri are left out of the default
//   projection (--raw keeps them). Whether the answer is limited to accounts with transactions in the window is not known (the capture had one account).
//
// Not seen: an empty list, several accounts, another window. HTTP form: not yet checked.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, mismatch, needId, needNumber, needObject, needString, runRead } from './analysis-common.mjs';
import { windowQuery } from './common.mjs';
import { rowsField } from '../../read.mjs';
import { ACCOUNT_PICKER } from './account-common.mjs';

export const PATH = '/compass_api/shop/mall/account_transaction/account_list';
const WHAT = '罗盘账号列表';
/** The date picker of the page this list belongs to (账号交易分析, /shop/account-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = ACCOUNT_PICKER;

export const options = { ...READ_OPTIONS };

export const help = `dy compass account-list — 罗盘 账号交易分析: the shop's own Douyin accounts offered for analysis (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes the
configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was accepted (exit 0) although the platform's last day with data was 2026-10-08 (read at 02:44); accepted is not what the page
would have asked for. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the list is asked — and the result's window says it too: window { dateType,
dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification
wall, a login that is gone, another shape) ends the run before the list request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. No other window has been seen sent, so none is offered.
Result: count and accounts [{ authorId (the value dy compass account-trade / account-trade-trend take as --author-id), name, awemeId, fansCount }]. The logo, the image list, app_id and uri are
left out (--raw has them). The answer is one list without a total.
Seen live once (03:49 on 2026-10-10, page transport, read only): exit 0 with the picker's window, 近30天 2026-09-09 … 2026-10-08, ending the platform's last day with data - the platform accepted the picker's
window on this endpoint, as it had accepted the clock's at 02:38.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, an empty list, several accounts, another window, whether the list is limited to accounts with transactions, other days than that run, the HTTP form (the
configuration read included).
`;

/** The accounts of one account_list answer, checked against the contract above. Exported for tests. */
export function accountsOf(json, what = WHAT) {
    const list = rowsField(json, 'data', what);
    const seen = new Set();
    const accounts = list.map((row, i) => {
        const w = `${what} row ${i}`;
        if (row === null || typeof row !== 'object' || Array.isArray(row)) throw mismatch(what, `row ${i} of "data" is not an object`);
        const a = needObject(needObject(row, 'base_info', w), 'author_base_info', w);
        const authorId = needId(a.author_id, w, 'author_id');
        if (seen.has(authorId)) throw mismatch(what, `the account ${authorId} is listed twice`);
        seen.add(authorId);
        if (!Array.isArray(a.UrlList)) throw mismatch(w, '"UrlList" is missing or not a list');
        for (const k of ['author_logo', 'app_id', 'uri']) needString(a, k, w);
        const fans = needNumber(a, 'fans_count', w);
        if (!Number.isInteger(fans) || fans < 0) throw mismatch(w, '"fans_count" is not a whole number of 0 or more');
        const name = needString(a, 'author_nick_name', w);
        return { authorId, name, awemeId: needId(a.aweme_id, w, 'aweme_id'), fansCount: fans };
    });
    return { count: accounts.length, accounts };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'account-list', label: WHAT, path: PATH, window: 'last30', picker: PICKER, headers: CONV_HEADERS,
        query: (w) => windowQuery(w),
        read: (json) => accountsOf(json),
    });
}
