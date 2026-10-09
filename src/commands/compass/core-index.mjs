// `compass core-index`: the shop home page's core indicators (经营概况) for one day.
//
// Same request the 罗盘 home page sends: GET /compass_api/shop/common/homepage/core_index_v3 with
// begin_date = end_date = "YYYY/MM/DD 00:00:00", date_type, and the page's 16 indicators.
//
// date_type (front-end enum, compass shop_home bundle 2026-09-28): 1 实时, 2 日, 20 近1天, 21 近7天, 23 近30天,
// 3 周, 4 月, 100 大促, 999 自定义, … Seen live on 2026-09-28:
// - the page sends 1 for 实时 (today) and 20 for 近1天 (begin = end = yesterday);
// - with 1, the platform ignores the dates: 2026-09-20 and 2026-09-27 both answered today's card;
// - for 2026-09-27, 2 and 20 answered a card identical to the page's own 近1天 answer; 999 had the same values
//   but other comparison fields.
// So today is read with 1 and a past day with 2 (the 日 picker's type); 20 is accepted for yesterday. Range
// types (近7天, 周, 月, 自定义) need other begin/end pairs and are not offered.
//
// Answer: data.module_data.homepage_core_index.compass_general_multi_index_card_value.data[0] maps each indicator
// to index_value { value, last_value, last_period_change, out_period_ratio, benchmark, … }, each { unit, value }.
// Units, checked against the page's own display for 2026-09-27: 3 = 分 (the page shows value / 100 as 元),
// 5 = a count, 4 = a fraction (the page shows value × 100 %), 6 = no value (no `value` field; the page shows "-").
// last_period_change is value − last_value in the indicator's own unit; out_period_ratio is the page's 较上周期
// (value / last_value − 1; the page shows its size with an up/down arrow). For 实时 the page labels last_value 昨日.

import { readJson, beijingDate, dateOption, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { UNITS, cellNumber as num } from './common.mjs';

export const DEFAULT_INDICATORS = [
    'income_amt', 'pay_amt', 'settlement_amt_pay_time', 'pay_cnt', 'product_show_ucnt', 'product_click_ucnt',
    'per_usr_pay_amt', 'pay_ucnt', 'rfndsuc_amt', 'rfndsuc_amt_pay_time', 'refund_amt_rate', 'refund_amt',
    'refund_order_cnt', 'refund_order_cnt_pay_time', 'product_show_click_ucnt_ratio', 'product_click_pay_ucnt_ratio',
];

const DATE_TYPES = { 1: '实时', 2: '日', 20: '近1天' };

export const options = {
    date: { type: 'string' }, 'date-type': { type: 'string' }, indicators: { type: 'string' },
    raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass core-index — the 罗盘 home page's core indicators for one day (read only)

  --date <date>        YYYY-MM-DD (default: today, Beijing time)
  --date-type <n>      1 实时 (today only) | 2 日 (a past day) | 20 近1天 (yesterday only)
                       (default: 1 for today, 2 for a past day — what answered the page's own numbers)
  --indicators <list>  comma-separated indicator names (default: the page's 16)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Each row: value and lastValue with their unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction,
the page shows × 100 %; count; none = the platform sent no value, the page shows "-"), change = value − lastValue,
changeRatio = the page's 较上周期. With date_type 1 the platform ignores the date, so a past day is never read
with it.
`;

/** Indicator rows from the answer's card; indicators the card does not carry are listed, not zeroed. Exported for tests. */
export function indicatorRows(json, indicators) {
    const what = 'core-index';
    const card = json?.data?.module_data?.homepage_core_index?.compass_general_multi_index_card_value;
    const values = Array.isArray(card?.data) ? card.data[0] : null;
    if (!values || typeof values !== 'object') {
        throw new DyError('SCHEMA_MISMATCH', 'core-index: the answer has no indicator card (data.module_data.homepage_core_index)');
    }
    const missing = [];
    const rows = indicators.map((name) => {
        if (!(name in values)) {
            missing.push(name);
            return { indicator: name, present: false, unit: null, unitCode: null, value: null, lastValue: null, change: null, changeRatio: null };
        }
        const iv = objectField(values[name], 'index_value', `${what} ${name}`);
        const unitCode = iv.value?.unit ?? null;
        return {
            indicator: name,
            present: true,
            unit: UNITS[unitCode] ?? null,
            unitCode,
            value: num(iv.value),
            lastValue: num(iv.last_value),
            change: num(iv.last_period_change),
            changeRatio: num(iv.out_period_ratio),
        };
    });
    return { rows, missing };
}

/** The date_type to send for a date, or a usage error for a combination known not to read that day. */
export function dateTypeFor(date, requested, today) {
    const yesterday = beijingDate(-1, Date.parse(`${today}T12:00:00+08:00`));
    if (date > today) throw usageError(`--date ${date} is after today (${today}, Beijing time)`);
    const dt = requested ?? (date === today ? '1' : '2');
    if (!(dt in DATE_TYPES)) {
        throw usageError(`--date-type ${dt} is not offered: only 1 (实时), 2 (日) and 20 (近1天) have been checked against the page`);
    }
    if (dt === '1' && date !== today) {
        throw usageError(`--date-type 1 (实时) ignores the date and answers today's numbers; use 2 for ${date}`);
    }
    if (dt === '2' && date === today) throw usageError('--date-type 2 (日) is for a past day; today is read with 1 (实时)');
    if (dt === '20' && date !== yesterday) throw usageError(`--date-type 20 (近1天) is yesterday (${yesterday}) only`);
    return dt;
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const today = beijingDate(0);
    const date = dateOption(opts, 'date', today);
    if (opts['date-type'] !== undefined && !/^\d+$/.test(opts['date-type'])) throw usageError('--date-type must be a number');
    const dateType = dateTypeFor(date, opts['date-type'], today);
    const indicators = opts.indicators ? opts.indicators.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_INDICATORS;
    if (indicators.length === 0) throw usageError('--indicators is empty');
    const day = `${date.replace(/-/g, '/')} 00:00:00`;
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/homepage/core_index_v3',
            query: { begin_date: day, end_date: day, date_type: dateType, activity_id: '', index_selected: indicators.join(','), operate_type: '0' },
        });
        const json = await readJson(t, site, request, { what: '罗盘首页核心指标' });
        const shaped = opts.raw ? null : indicatorRows(json, indicators);
        return {
            result: {
                site: site.id, command: 'core-index', date, dateType, dateTypeName: DATE_TYPES[dateType],
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
