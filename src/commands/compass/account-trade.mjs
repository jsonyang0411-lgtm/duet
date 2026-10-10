// `compass account-trade`: the trade figures of one of the shop's own Douyin accounts — payment amount, orders, buyers, refunds, exposure and click counts and the rates between them, last 30 days — 罗盘
// 交易 › 账号交易分析 (the page captured as "account"; CP-02). Read only. The accounts to choose from are `compass account-list`; the daily course is `compass account-trade-trend`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/account_transaction/transaction_overview
//   date_type 23 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 30 days the page's date picker gives, ending the last day with data - yesterday in the daytime), activity_id "", visual "all", selected_index = pay_amt,sameday_pay_refund_amt,settle_amt,
//   refund_amt_ratio,pay_cnt,real_refund_cnt,refund_amt,pay_ucnt,avg_pay_user_amt,gpm,product_show_ucnt,product_click_ucnt,product_show_cnt,product_click_cnt,product_show_click_pv_ratio,
//   product_click_pay_pv_ratio (the page's 16 cards; the answer named exactly these, in this order), version "1", author_id — with both app headers (x-e2e-platform: compass and Agw-Js-Conv:
//   str, both on the captured request). The index set, visual and version are the only values seen; no option changes them or the window.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { attributes: [ { index_name, index_display, index_tip, index_uuid } × 16 ], metrics: { <index_name>: { value { unit, value },
//   out_period_ratio { unit, value } } × 16 } } ] (exactly one row) }. Units by WORD, per indicator as captured: price — pay_amt, sameday_pay_refund_amt, settle_amt, refund_amt, avg_pay_user_amt,
//   gpm; number — pay_cnt, real_refund_cnt, pay_ucnt, product_show_ucnt, product_click_ucnt, product_show_cnt, product_click_cnt; ratio — refund_amt_ratio, product_show_click_pv_ratio,
//   product_click_pay_pv_ratio. A different unit word for an indicator is a changed answer (SCHEMA_MISMATCH), not a new unit. out_period_ratio was unit "nan" (no value: the page shows "-") on all
//   16, with a 0 beside it — read as no value (null), never as a change of 0. The labels (index_display) and hover texts (index_tip) are the page's; the platform's own Chinese names for the
//   indicators are passed on. Inside the capture the window's 30 daily pay_amt and refund_amt points of account-trade-trend add up to the cards' pay_amt and refund_amt (so the two answers
//   are one scale), and the four carrier rows of carrier_overview add up to pay_amt; none of this says what the scale is in yuan: the unit word price is read as fen only by the front end's
//   enum pairing (analysis-common.mjs stringUnit), not compared with the page's display.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The page (/shop/account-analysis) asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_account_transaction_analysis and path /shop/account-analysis before it asks the cards (capture account.json, 2026-09-28: the configuration at record 79, this request at 96), and the cards are asked with
// the picker's value (account-common.mjs has the page code and the one-picker finding); the picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in the early hours the
// day before. This command used to send the 30 days ending yesterday by the clock; it needs --author-id, so the 02:38 sweep on 2026-10-10 did not run it (exit 2); run at 03:18 the same night with an author id
// taken from a saved output of account-list it answered [PLATFORM_ERROR] st 100003 「参数校验失败」 (the main window's follow-up; the configurations read at 02:44 said the last day with data was 2026-10-08).
// That is not st 100008 「日期校验失败」, so the refusal does not name the window as its cause. It now reads the configuration first and alone
// (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the
// 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from).
// A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the cards are asked, with its own error: nothing falls back to
// "yesterday" and nothing is retried; a missing or malformed --author-id is a usage error before anything is opened, so it never reads the configuration.
// SEEN LIVE, once: this command with the configuration read first, at 03:49 on 2026-10-10 (page transport, read only, with an author id taken from a saved output of account-list; the main window's live
// results of that night, cpw-live-findings.md, kept outside the repository): exit 0, the 近30天 window ending 2026-10-08, the platform's last day with data, where the old command, sending the clock's
// window, had been refused with st 100003 at 03:18. That pair is all that was seen of the cause: the refusal did not name the window.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, the author id taken from that sweep's own outputs;
// docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no
// [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form of the configuration read (over HTTP only the shop_product_list picker's configuration was read, at 02:56).
//
// Not seen: another account, another window, a zero-transaction account's shape, an out_period_ratio with a number. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needObject, needString, runRead, stringUnit } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { ACCOUNT_PICKER, authorIdOption } from './account-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/mall/account_transaction/transaction_overview';
const WHAT = '罗盘账号交易概览';
/** The date picker of the page these cards belong to (账号交易分析, /shop/account-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = ACCOUNT_PICKER;
/** The page's 16 cards in its order, with the unit word each carried on the capture. */
export const CARDS = Object.freeze([
    ['pay_amt', 'price'], ['sameday_pay_refund_amt', 'price'], ['settle_amt', 'price'], ['refund_amt_ratio', 'ratio'], ['pay_cnt', 'number'], ['real_refund_cnt', 'number'], ['refund_amt', 'price'],
    ['pay_ucnt', 'number'], ['avg_pay_user_amt', 'price'], ['gpm', 'price'], ['product_show_ucnt', 'number'], ['product_click_ucnt', 'number'], ['product_show_cnt', 'number'],
    ['product_click_cnt', 'number'], ['product_show_click_pv_ratio', 'ratio'], ['product_click_pay_pv_ratio', 'ratio'],
].map(Object.freeze));

export const options = { 'author-id': { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass account-trade — 罗盘 账号交易分析: the trade figures of one of the shop's own Douyin accounts, last 30 days (read only)

  --author-id <id>     the account (an authorId of dy compass account-list; required)
${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes the
configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: this command, which sent
the 30 days ending yesterday (2026-10-09), answered st 100003 「参数校验失败」 at 03:18 on 2026-10-10 (the platform's last day with data was 2026-10-08, read at 02:44; that is not the date-check code st 100008,
so the refusal did not name the window). When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the cards are asked — and the result's window says it too: window { dateType,
dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification
wall, a login that is gone, another shape) ends the run before the cards request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. The page's 16 cards, visual all, version 1: the only values seen sent, so none is offered.
Result: metrics [{ indicator, label (the platform's Chinese name), definition (its hover text), unit, unitCode, value, changeRatio }] in the page's order. unitCode is the platform's unit word:
price (shown as fen = 分 by the front end's enum pairing: the page shows 元 = / 100; not compared with the page's display), number (a count), ratio (a fraction). changeRatio is the change
against the previous period when the platform sends one and null when it says "nan" (no value), which it did on every card of the capture; a 0 beside "nan" is not a change of 0.
Seen live once (03:49 on 2026-10-10, page transport, read only): exit 0 with the picker's window, 近30天 ending 2026-10-08, the platform's last day with data, where the old command, sending the clock's window,
had been refused with st 100003 at 03:18. That pair is all that was seen of the cause: the refusal did not name the window.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, the author id taken from that sweep's own outputs;
docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display and the scale of the amounts, other accounts or windows, the shape for an account without transactions, other days than that run, the HTTP form (the configuration
read included).
`;

/** The cards of one transaction_overview answer, checked against the contract above. Exported for tests. */
export function accountCardsOf(json, what = WHAT) {
    const data = rowsField(json, 'data', what);
    if (data.length !== 1) throw mismatch(what, `"data" holds ${data.length} rows, not the one row the capture held`);
    const row = data[0];
    const attrs = rowsField(row, 'attributes', what);
    const metrics = needObject(row, 'metrics', what);
    if (attrs.length !== CARDS.length || attrs.some((a, i) => a?.index_name !== CARDS[i][0])) throw mismatch(what, `"attributes" does not name the 16 cards ${CARDS[0][0]}, … in the page's order`);
    if (Object.keys(metrics).length !== CARDS.length || CARDS.some(([name]) => !Object.hasOwn(metrics, name))) throw mismatch(what, '"metrics" does not hold exactly the 16 cards named by "attributes"');
    return {
        metrics: CARDS.map(([name, word], i) => {
            const w = `${what} ${name}`;
            const a = attrs[i];
            const label = needString(a, 'index_display', w);
            const tip = needString(a, 'index_tip', w);
            needInteger(a, 'index_uuid', w);
            const m = metrics[name];
            if (!isObject(m) || !isObject(m.value) || !isObject(m.out_period_ratio)) throw mismatch(w, 'the metric has no value / out_period_ratio pair');
            const u = stringUnit(m.value.unit, w);
            if (u.unitCode !== word) throw mismatch(w, `the unit is "${u.unitCode.slice(0, 20)}", not "${word}" as on the capture`);
            if (typeof m.value.value !== 'number' || !Number.isFinite(m.value.value)) throw mismatch(w, '"value.value" is missing or not a number');
            const r = m.out_period_ratio;
            let changeRatio;
            if (r.unit === 'nan') changeRatio = null;
            else if (r.unit === 'ratio' && typeof r.value === 'number' && Number.isFinite(r.value)) changeRatio = r.value;
            else throw mismatch(w, `out_period_ratio is ${typeof r.unit === 'string' ? `in unit "${r.unit.slice(0, 20)}"` : 'malformed'}, neither "nan" (no value) nor a ratio number`);
            return { indicator: name, label: label === '' ? null : label, definition: tip === '' ? null : tip, unit: u.unit, unitCode: u.unitCode, value: m.value.value, changeRatio };
        }),
    };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'account-trade', label: WHAT, path: PATH, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        check: (o) => { authorIdOption(o['author-id']); },
        query: (w, o) => ({
            ...windowQuery(w), activity_id: '', visual: 'all', selected_index: CARDS.map(([n]) => n).join(','), version: '1', author_id: authorIdOption(o['author-id']),
        }),
        extra: (o) => ({ authorId: authorIdOption(o['author-id']) }),
        read: (json) => accountCardsOf(json),
    });
}
