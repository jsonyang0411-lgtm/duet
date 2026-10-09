// `compass account-trade`: the trade figures of one of the shop's own Douyin accounts — payment amount, orders, buyers, refunds, exposure and click counts and the rates between them, last 30 days — 罗盘
// 交易 › 账号交易分析 (the page captured as "account"; CP-02). Read only. The accounts to choose from are `compass account-list`; the daily course is `compass account-trade-trend`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/account_transaction/transaction_overview
//   date_type 23 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", visual "all", selected_index = pay_amt,sameday_pay_refund_amt,settle_amt,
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
// Not seen: another account, another window, a zero-transaction account's shape, an out_period_ratio with a number. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needObject, needString, runRead, stringUnit } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { authorIdOption } from './account-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/mall/account_transaction/transaction_overview';
const WHAT = '罗盘账号交易概览';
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
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); the page's 16 cards, visual all, version 1: the only values seen sent, so none is offered.
Result: metrics [{ indicator, label (the platform's Chinese name), definition (its hover text), unit, unitCode, value, changeRatio }] in the page's order. unitCode is the platform's unit word:
price (shown as fen = 分 by the front end's enum pairing: the page shows 元 = / 100; not compared with the page's display), number (a count), ratio (a fraction). changeRatio is the change
against the previous period when the platform sends one and null when it says "nan" (no value), which it did on every card of the capture; a 0 beside "nan" is not a change of 0.
Not verified: the page's display and the scale of the amounts, other accounts or windows, the shape for an account without transactions, the HTTP form.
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
        command: 'account-trade', label: WHAT, path: PATH, window: 'last30', headers: APP_HEADERS,
        check: (o) => { authorIdOption(o['author-id']); },
        query: (w, o) => ({
            ...windowQuery(w), activity_id: '', visual: 'all', selected_index: CARDS.map(([n]) => n).join(','), version: '1', author_id: authorIdOption(o['author-id']),
        }),
        extra: (o) => ({ authorId: authorIdOption(o['author-id']) }),
        read: (json) => accountCardsOf(json),
    });
}
