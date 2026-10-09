// `compass search-overview`: the 罗盘 搜索分析 overview's core search indicators (page /shop/search/traffic-analysis).
//
// Same request the page sends (captured 2026-09-28, the page's default view):
//   GET /compass_api/shop/mall/search_analysis/overview_data
//   begin_date / end_date "YYYY/MM/DD 00:00:00", date_type 21, operate_type 0, content_type 0.
// The window is the page's 近7天 (date_type 21, the 7 days ending yesterday, Beijing time). It is the only window this
// endpoint was ever seen with, so it is the only one offered; other date_type values (20, 23, 1, 2 …) and other begin / end
// pairs have not been sent to it and their answers are unknown.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { mall_search_core_data: {
//   compass_general_multi_index_card_value: { basic_meta: [{ index_name }…], data: [ { <index>: { index_value: { value,
//   last_value, out_period_ratio } }, … } ], meta: [] }, data_type } } } }. Each cell is { unit, value }.
// basic_meta named six indicators (pay_amt, pay_cnt, pay_amt_ratio, search_show_ucnt, search_click_ratio,
// search_click_pay_ucnt_ratio) and data[0] carried five of them — pay_amt_ratio was named but not carried. Such an
// indicator is listed as present: false with null numbers (and in `missing`), never zeroed. The page's own code explains this
// one: its five cards are pay_amt, pay_cnt, search_show_ucnt, search_click_ratio and search_click_pay_ucnt_ratio, and
// pay_amt_ratio is the value of the trend's 「按占比」 (by share) switch — trend_type pay_amt is 「按金额」 (by amount). The card is
// ONE row (data held exactly one on the capture): an answer whose data list is empty, or holds more than one row (which one is the
// shop's?), has not been seen and is SCHEMA_MISMATCH here, not "no search data" and not the first row of several.
//
// Labels: the card configuration in the page's own bundle (captured with the page) gives the five cards' heads: pay_amt
// 搜索用户支付金额, pay_cnt 搜索订单量, search_show_ucnt 搜索曝光人数, search_click_ratio 搜索点击率, search_click_pay_ucnt_ratio
// 搜索点击成交率 (INDICATOR_LABELS; null for any other name). Units: the front end's enumeration (market-common.mjs): pay_amt 3
// (PRICE: fen), pay_cnt 5, search_show_ucnt 5, search_click_ratio 4, search_click_pay_ucnt_ratio 4 (RATIO), out_period_ratio 4.
// In that capture out_period_ratio equalled value / last_value − 1 for all five indicators (to 1e-6), and the seven daily
// pay_amt points of overview_data_trend (another endpoint, same window) summed exactly to this card's pay_amt, so the two
// share a unit. A cell whose unit is 6 has no value and gives null numbers (market-common.mjs cellValue), even when the platform
// sends a value next to it. What "search" covers in each figure is the platform's definition, not verified. Page display was not
// compared.
//
// Not seen: a shop with no search traffic (an empty card), other date types, the operate_type / content_type values the
// page offers besides 0. HTTP form: not yet checked against the page transport.

import { beijingDate, objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { RANK_DATE_TYPE_NAME, cellValue as num, isObject, last7Days, mismatch, nameOf, nowOf, unitName, windowQuery } from './market-common.mjs';

/** The page's own heads of its five cards (the card configuration in the captured 搜索分析 bundle); other names have none. */
export const INDICATOR_LABELS = Object.freeze({
    pay_amt: '搜索用户支付金额', pay_cnt: '搜索订单量', search_show_ucnt: '搜索曝光人数', search_click_ratio: '搜索点击率',
    search_click_pay_ucnt_ratio: '搜索点击成交率',
});

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass search-overview — 罗盘 搜索分析 overview: the shop's core search indicators (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered.
Each row: indicator (the platform's name), label (the page's own head: pay_amt 搜索用户支付金额, pay_cnt 搜索订单量,
search_show_ucnt 搜索曝光人数, search_click_ratio 搜索点击率, search_click_pay_ucnt_ratio 搜索点击成交率; null for any other
name), value and lastValue (the previous period) with their unit (fen = 分, the page shows 元 = value / 100; ratio = a
fraction, the page shows × 100 %; count; none = no value), changeRatio = the page's 较上周期 (value / lastValue − 1).
An indicator the answer names but does not carry is listed with present: false and null numbers, and in "missing" —
pay_amt_ratio is such a one: it belongs to the trend's 按占比 switch, not to the cards. Not verified: the page's display,
other windows, a shop without search traffic.
`;

/**
 * Indicator rows from one overview_data answer, checked against the shape above. Indicators named by basic_meta come first,
 * in its order; any the card carries beyond them follow. Exported for tests.
 */
export function indicatorRows(json, what = 'search-overview') {
    const module = objectField(objectField(json, 'data', what), 'module_data', what);
    const card = objectField(objectField(module, 'mall_search_core_data', what), 'compass_general_multi_index_card_value', what);
    const named = rowsField(card, 'basic_meta', what, { id: 'index_name' }).map((m) => m.index_name);
    const cards = rowsField(card, 'data', what);
    if (cards.length !== 1 || !isObject(cards[0])) throw mismatch(what, `"data" is not exactly one indicator row (it has ${cards.length})`);
    const values = cards[0];
    const names = [...named, ...Object.keys(values).filter((k) => !named.includes(k))];
    const missing = [];
    const rows = names.map((name) => {
        if (!(name in values)) {
            missing.push(name);
            return { indicator: name, label: nameOf(INDICATOR_LABELS, name), present: false, unit: null, unitCode: null, value: null, lastValue: null, changeRatio: null };
        }
        const iv = objectField(values[name], 'index_value', `${what} ${name}`);
        const unitCode = iv.value?.unit ?? null;
        return {
            indicator: name,
            label: nameOf(INDICATOR_LABELS, name),
            present: true,
            unit: unitName(unitCode),
            unitCode,
            value: num(iv.value),
            lastValue: num(iv.last_value),
            changeRatio: num(iv.out_period_ratio),
        };
    });
    return { rows, missing };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const window = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/mall/search_analysis/overview_data',
            query: { ...windowQuery(window), operate_type: '0', content_type: '0' },
        });
        const json = await readJson(t, site, request, { what: '罗盘搜索概况' });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const shaped = indicatorRows(json);
        return {
            result: {
                site: site.id, command: 'search-overview', dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
