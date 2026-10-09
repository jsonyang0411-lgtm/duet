// `compass refund-realtime`: the 罗盘 退款分析 page's 退款 overview for yesterday (the page's real_time_overview request).
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/real_time_overview with date_type 20 (近1天), begin_date = end_date = yesterday
// ("YYYY/MM/DD 00:00:00") and activity_id "". Despite its name the page asked for yesterday, not for today: this is the only
// window seen for THIS endpoint, so no --date is offered. (Other endpoints' date_type 20 answers are not evidence for this one.)
//
// Answer (seen 2026-09-28): data.module_data.apply_refund and data.module_data.real_refund, each { data_type,
// compass_general_multi_index_card_value } whose data[0].refund_amt is { index_value: { value, out_period_ratio }, extension: {
// refund_amt_trend: { cell_type, chart } } }. apply_refund had a value (unit 3 = fen) and out_period_ratio (unit 4, 较上周期);
// real_refund had only { unit 6 } (no value) and an out_period_ratio. The names are the platform's own (read as "applied"
// and "actual" refunds; which is which on the page's screen was not read there), the trend charts are not projected (--raw).
//
// Not seen: a real_refund with a value, other windows.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, cardOf, indicatorRows, mismatch, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-realtime — 罗盘 退款分析: the refund overview for yesterday (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's own request for this overview: 近1天, date_type 20, yesterday (Beijing time) — the page asks for yesterday
although the endpoint is called real_time_overview. No other window has been seen for this endpoint, so none is offered.
applyRefund and realRefund are the platform's own names (apply_refund, real_refund); each carries refund_amt with its value and
unit (fen = 分, the page shows 元 = value / 100; none = the platform sent no value, not 0) and changeRatio (较上周期).
There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Not verified: other windows, HTTP.
`;

/** The two refund_amt metrics of one real_time_overview answer, checked against the contract above. Exported for tests. */
export function realtimeRefund(json) {
    const what = '罗盘退款概览';
    const one = (key) => {
        const { values } = cardOf(moduleOf(json, key, what), `${what} ${key}`);
        const row = indicatorRows(values, ['refund_amt'], `${what} ${key}`).rows[0];
        if (!row.present) throw mismatch(`${what} ${key}`, 'the card has no refund_amt');
        return row;
    };
    return { applyRefund: one('apply_refund'), realRefund: one('real_refund') };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('yesterday', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/trade/refund_analyse_v2/real_time_overview',
            query: { ...windowQuery(w), activity_id: '' },
        });
        const json = await readJson(t, site, request, { what: '罗盘退款概览' });
        return {
            result: { site: site.id, command: 'refund-realtime', window: windowResult(w), ...(opts.raw ? { response: json } : realtimeRefund(json)) },
        };
    } finally {
        t.close();
    }
}
