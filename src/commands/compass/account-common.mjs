// What `compass account-list`, `account-trade` and `account-trade-trend` share (罗盘 交易 › 账号交易分析, the page captured as "account"; CP-02): the account option and the page's OLD answer format.
//
// The page analyses the shop's own Douyin accounts one at a time. Its endpoints (/compass_api/shop/mall/account_transaction/*) answer in the older format, not the module_data one of the
// other pages: { st: 0, msg: "", data: [ … ] } with rows of { attributes: [ { index_name, index_display, index_tip, index_uuid } ], metrics: { <index_name>: { value: { unit, value },
// out_period_ratio: { unit, value } } } } — units named by WORD (price, number, ratio; "nan" = no value), the pairing with the front end's unit enum being price = fen, number = count (the
// bundles' `d.PRICE="price"` next to `_[_.PRICE=3]`, the same reading analysis-common.mjs stringUnit makes; not compared with the page's display here: the module map calls the amounts'
// scale unproven) — and the window is 近30天 (date_type 23: the 30 days the page's date picker gives, see below). Every account-scoped request carries author_id, the account chosen on the page (from account_list).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The page (/shop/account-analysis; its capture is account.json) asks GET /compass_api/config_center/data_range_v2 with
// data_type shop_account_transaction_analysis and path /shop/account-analysis before anything else (capture account.json, 2026-09-28: the configuration at record 79, account_list at 84, the trend at 95, the
// cards at 96), and each of the three requests takes its dates from what that picker gave. The page code (transaction/static/js/async/shop_business_analysis.b151fc57.js): the page component hands
// dataType "shop_account_transaction_analysis" to its header component (@62534), which builds the picker with that bizType (@1950; 近30天 is the default type when the URL names none, @5057), asks the account
// list with the picker's value { date_type, begin_date, end_date, activity_id } once it has one (@5784; the request function $j is module 98850 of transaction/static/js/7291.591ec080.js, @1254, whose last
// request is account_transaction/account_list) and hands the value to the page's state (changeDate, @8870); the overview card reads { date_type, begin_date, end_date, activity_id, visual, selected_index,
// version 1 } from that state and adds author_id (@26041 … 27502; the request function uMw is module 2280 of transaction/static/js/7897.3717e506.js, @67053: account_transaction/transaction_overview) and the
// trend reads { date_type, begin_date, end_date, activity_id, selected_index, author_id } (@24404; kAs, @67309: …/transaction_overview/trend), both only once the picker has given its value (and the trend not for
// the real-time type). The page has ONE picker, so there is no choice between pickers: the same bundle also holds the header of the 交易分析 (全店成交分析) page (/shop/business-part; @65385, default bizType
// shop_transaction_overview_v3, the picker `compass trade` names), and what tells the two apart is the dataType the account page passes. The three commands name it as ACCOUNT_PICKER and read its configuration first and alone through runRead's spec.picker
// (picker-window.mjs); the window is the picker's 近30天: the configuration's range for date type 23 when it sets both dates, else the 30 days ending its max_date, the last day the platform has data for -
// usually yesterday, in the early hours the day before. The request carries begin_date and end_date, so the trend's answer marks that very window inside its series (day-chart-common.mjs checks it against
// the window the request asked for).

import { usageError } from '../../errors.mjs';

/** The date picker of the 账号交易分析 page (/shop/account-analysis), which serves all three commands: its configuration is read first, and the window follows from it (see the header). */
export const ACCOUNT_PICKER = Object.freeze({ biz: 'shop_account_transaction_analysis', path: '/shop/account-analysis' });

/** --author-id: the account the page has selected, as the digits account_list gave it (required, written plainly). */
export function authorIdOption(v) {
    if (v === undefined) throw usageError('--author-id is required (an author_id of dy compass account-list)');
    if (typeof v !== 'string' || !/^[1-9]\d{0,31}$/.test(v)) throw usageError(`--author-id must be an account id of digits without leading zeros (got "${String(v).slice(0, 40)}")`);
    return v;
}
