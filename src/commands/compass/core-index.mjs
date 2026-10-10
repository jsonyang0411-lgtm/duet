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
//
// 近1天 without a day is the page's picker's day (CHANGED 2026-10-10). `--date-type 20` with no `--date` used to be a usage error (the day defaulted to today, and 20 is "yesterday only"); it now asks for the page's own
// 近1天: the home page asks GET /compass_api/config_center/data_range_v2 with data_type shop_transaction_overview_v3 and path /shop on load, before its first core_index_v3 (capture compass-shop.json, 2026-09-28: the
// configuration at record 72, core_index_v3 at 108 with date_type 1), its header picker is built with bizType "shop_transaction_overview_v3" (shop_home/static/js/async/shop_home.cb4bfbe2.js @5961), and clicking 近1天
// made the page send core_index_v3 with date_type 20 and begin = end = yesterday (compass-day-1.json, a daytime capture). The picker's 近1天 is the configuration's range for date type 20 when it sets both bounds, else its
// max_date, the last day with data - which is yesterday in the daytime and, in the early hours, the day before (the configurations read at 02:44 on 2026-10-10 had no range of their own for 20, and max_date 2026-10-08).
// The command reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET), asks the card for that day (begin_date = end_date, date_type 20), writes one [WINDOW_NOT_YESTERDAY] note on
// stderr when it is not yesterday (Beijing), and reports it in the result's window (latestDate, endsYesterday, from). A configuration that cannot be read ends the run before the card, with its own error: nothing
// falls back to "yesterday" and nothing is retried. Every other call is as it was and reads no configuration: the default is 实时 (date_type 1, today), `--date <past day>` is 日 (2), and `--date <yesterday>
// --date-type 20` is the caller's day (still "yesterday only", by the clock: the platform may refuse it before its data is out, and then says so). SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): the default call (实时, which reads no
// configuration) answered at 02:38 and again at 04:08 (exit 0); the 近1天 path (--date-type 20 alone) was not run at either time. NOT SEEN: the home page's configuration (shop_transaction_overview_v3, /shop) - it was
// not among the configurations read at 02:44 or 03:46 - or its 近1天 request in the early hours; this command's 近1天 path with the configuration read first, against the platform (offline tests only); the HTTP form of the
// configuration read.

import { readJson, beijingDate, dateOption, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { UNITS, cellNumber as num, dayStamp, todayOf, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the home page (/shop): the one whose 近1天 `--date-type 20` without a day takes (see the header). Its configuration is read first, and the day follows from it. */
export const PICKER = Object.freeze({ biz: 'shop_transaction_overview_v3', path: '/shop' });
const LABEL = '罗盘首页核心指标';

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
  --date-type <n>      1 实时 (today only) | 2 日 (a past day) | 20 近1天 (with --date: yesterday only; with no --date: the page's own 近1天, the day its date picker gives)
                       (default: 1 for today, 2 for a past day — what answered the page's own numbers)
  --indicators <list>  comma-separated indicator names (default: the page's 16)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Each row: value and lastValue with their unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction,
the page shows × 100 %; count; none = the platform sent no value, the page shows "-"), change = value − lastValue,
changeRatio = the page's 较上周期. With date_type 1 the platform ignores the date, so a past day is never read
with it.
--date-type 20 with no --date asks for the page's own 近1天: the home page's date picker gives the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before), read first
and alone (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before the card): the configuration's own range for date type 20 when it sets both bounds
(not 0), otherwise its max_date. The result then carries window { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 20, or max_date) }, and
when the day is not yesterday one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked. A configuration that cannot be read ends the run before the card, with its own error: nothing falls
back to "yesterday" and nothing is retried. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. A day you give with --date is yours: it is sent as given and no configuration
is read (at 02:38 on 2026-10-10 the platform refused windows ending yesterday on 48 other 罗盘 commands - st 100008 「日期校验失败」; --date-type 20 --date <yesterday> was not run then).
Not verified: --date-type 20 with the configuration read first, against the platform (offline tests only); the home page's configuration in the early hours; the HTTP form of that read.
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
    const today = todayOf(ctx);
    if (opts['date-type'] !== undefined && !/^\d+$/.test(opts['date-type'])) throw usageError('--date-type must be a number');
    // 近1天 with no day given is the page's own: the picker's day, which is not known until its configuration is read (see the header); every other call has its day from the caller or from the clock
    const viaPicker = opts['date-type'] === '20' && opts.date === undefined;
    const given = viaPicker ? null : dateOption(opts, 'date', today);
    const dateType = viaPicker ? '20' : dateTypeFor(given, opts['date-type'], today);
    const indicators = opts.indicators ? opts.indicators.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_INDICATORS;
    if (indicators.length === 0) throw usageError('--indicators is empty');
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the card waits for the day it gives: so does this call - one read, alone, before the card's request
        const w = viaPicker ? await pickerWindow(t, site, ctx, PICKER, 'yesterday', LABEL) : null;
        const date = w ? w.end : given;
        const day = dayStamp(date);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/homepage/core_index_v3',
            query: { begin_date: day, end_date: day, date_type: dateType, activity_id: '', index_selected: indicators.join(','), operate_type: '0' },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        const shaped = opts.raw ? null : indicatorRows(json, indicators);
        return {
            result: {
                site: site.id, command: 'core-index', date, dateType, dateTypeName: DATE_TYPES[dateType], ...(w ? { window: windowResult(w) } : {}),
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
