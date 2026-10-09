// `compass settlement-overview`: the 罗盘 结算分析 page's overview cards — 结算金额, 广告消耗 and their ratios, last 7 days.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/overview/index_card with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, operate_type 0, content_type 0,
// traffic_channel 1 and the page's 6 indicators in index_selected. Only 0 / 0 / 1 have been seen for this endpoint (the pickers'
// names are in trade.mjs), so no filter is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.homepage_core_index.compass_general_multi_index_card_value, the trade page's card
// shape: basic_meta, data[0] with the 6 asked indicators (each { index_value: { value, last_value, last_period_change,
// out_period_ratio, benchmark, extra_value } }), meta and an `extra` object of display strings (not projected). Units:
// settlement_amt_pay_time and ad_costed_amt 3 = fen, the two expense ratios 4 = a fraction, the two efficiency ratios 5 (a
// money-to-money ratio, the platform's own number). ad_costed_amt and its ratio with refund equalled the settlement command's
// figures for the same window (settlement.mjs), so the units are the same.
//
// Not seen: an indicator with no value (unit 6) on this page, other windows or filters.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { CONTENT_TYPES, EFFICIENCY_NOTE, OPERATE_TYPES, PROJECTION_NOTE, TRAFFIC_CHANNELS, cardOf, indicatorRows, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

/** The 6 indicators the page asks for, in its order; --indicators may pick from them, nothing else has been seen. */
export const OVERVIEW_INDICATORS = Object.freeze([
    'settlement_amt_pay_time', 'ad_costed_amt', 'ad_costed_expense_ratio_with_refund', 'overall_ad_costed_expense_ratio_without_refund',
    'shop_targeted_efficiency_ratio_without_refund', 'ad_costed_efficiency_ratio_without_refund',
]);

export const options = { indicators: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-overview — 罗盘 结算分析: the overview cards for the last 7 days (read only)

  --indicators <list>  comma-separated, from the page's 6 indicators (default: all 6, in the page's order)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店 · 不限载体 · 不限投放时段.
No other window or filter has been seen for this endpoint, so none is offered. Each row: value and lastValue (the 7 days
before) with their unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction; count = the platform's code for the
efficiency ratios, which are money-to-money ratios; none = the platform sent no value, not 0), change, changeRatio (较上周期)
and the peer figure benchmark with benchmarkType / benchmarkName. An indicator the answer does not carry is listed in
missing. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
${EFFICIENCY_NOTE}
Not verified: other windows and filters, HTTP.
`;

export function overviewIndicators(opts) {
    if (opts.indicators === undefined) return OVERVIEW_INDICATORS;
    const names = opts.indicators.split(',').map((s) => s.trim()).filter(Boolean);
    if (names.length === 0) throw usageError('--indicators is empty');
    const unknown = names.filter((n) => !OVERVIEW_INDICATORS.includes(n));
    if (unknown.length > 0) {
        throw usageError(`--indicators: ${unknown.join(', ')} is not one of the 6 indicators the page asks for`, `Offered: ${OVERVIEW_INDICATORS.join(', ')}`);
    }
    const twice = names.filter((n, i) => names.indexOf(n) !== i);
    if (twice.length > 0) throw usageError(`--indicators: ${[...new Set(twice)].join(', ')} is listed twice`);
    return names;
}

/** Rows of one overview/index_card answer for the asked indicators, checked against the contract above. Exported for tests. */
export function overviewRows(json, names) {
    const what = '罗盘结算概览';
    const { values } = cardOf(moduleOf(json, 'homepage_core_index', what), what);
    return indicatorRows(values, names, what);
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const names = overviewIndicators(opts);
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense/overview/index_card',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', index_selected: names.join(','), operate_type: '0',
                content_type: '0', traffic_channel: '1',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘结算概览' });
        const shaped = opts.raw ? null : overviewRows(json, names);
        return {
            result: {
                site: site.id, command: 'settlement-overview', window: windowResult(w),
                filters: {
                    operateType: 0, operateName: OPERATE_TYPES[0], contentType: 0, contentName: CONTENT_TYPES[0],
                    trafficChannel: 1, trafficChannelName: TRAFFIC_CHANNELS[1],
                },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
