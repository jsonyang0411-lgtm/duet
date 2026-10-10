// `compass crowd-compare`: the shop's PAYING CROWD (成交人群) profile — who bought over the last 7 days, by sex, age, province and consumption level, each with its share of the
// crowd and the platform's TGI — 罗盘 竞争 › 竞店分析 › 人群对比 (page /shop/race-contrast; CP-10). Read only. Aggregate shares of a crowd, never individual buyers. The page compares
// the shop's crowd with the crowds of competitor shops (compare_ids); none was chosen when it was captured, so this is the shop's own crowd only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/portrait/product_card_analysis/store_crowd_compare
//   crowd_scope 2, compare_ids "" (no competitor chosen), date_type 21, end_date / begin_date (10-digit EPOCH SECONDS: 00:00 Beijing time of the window's last / first day — the
//   captured pair was six days apart, ending the capture day's yesterday), is_activity false, single false. Headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request).
// crowd_scope: the page's own tab list is [{ value: 2, name: 成交人群 (paying crowd) }, { value: 1, name: 访问人群 (visiting crowd) }] with 2 selected first
// (shop_market/static/js/6179.e53cece4.js @27093, and its tab event names 2 「成交人群」); only 2 has been seen SENT, so no other crowd scope is offered.
//
// Answer contract (seen 2026-09-28, one capture): { st: 0, msg: "", data: { age_dis, consumer_dis, province_dis, sex_dis } } — each { display (the page's title), unit ("ratio"),
// data_result: [{ display_name (empty), horizontal (the category's label), origin_value (a whole number), point_name (a code naming the series: one, the shop's own), vertical (the
// category's share of the crowd, a fraction), tgi (a number) }] } — 7 age groups, 8 consumption levels, 5 provinces, 2 sexes. Inside the capture every share was between 0 and 1,
// each distribution's shares summed to 1 and equalled origin_value over the distribution's total (the sum is not asserted: a list cut to its top entries would not sum to 1). What
// the TGI is compared with (the platform calls it the target group index) and what origin_value counts were not established.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 竞店分析 page asks GET /compass_api/config_center/data_range_v2 with data_type shop_competitor_analysis and path
// /shop/race-contrast once on load, before this request (capture race-contrast.json, 2026-09-28: the configuration at record 69, store_crowd_compare at 73), and the picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. The page has this one picker only; the page code agrees, and says this section's window is the picker's: the page builds one picker
// with bizType "shop_competitor_analysis", its onChange (changeData) keeps the picker's begin_date / end_date as userDateParam, and the 人群对比 section sends { crowd_scope, compare_ids, ...userDateParam } - the dates
// in the picker's own form, epoch seconds (shop_market/static/js/6179.e53cece4.js @59601 the picker, @10251 the store, @27610 the section). The page shows the section only when the window starts at least 7 days
// before today, which a 近7天 window ending the last day with data does. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass crowd-compare` with no arguments was
// ACCEPTED with the window 2026-10-03 … 2026-10-09 (exit 0), a day after the platform's last day with data (2026-10-08; the configurations read at 02:44): accepted, not shown to be what the page would have asked -
// the rows it returned for that window were not compared with the page's. The command now reads the configuration first and alone (src/commands/compass/picker-window.mjs, through runRead's spec.picker: one GET,
// the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date; begin_date / end_date are written from it
// as before (00:00 Beijing time, epoch seconds). When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday,
// from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the request, with its own error: nothing falls back to "yesterday"
// and nothing is retried.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): with the configuration read first this command exited 0 at 03:52 - the window 近7天 2026-10-02 … 2026-10-08, which is the
// configuration's range and the platform's last day with data, and one [WINDOW_NOT_YESTERDAY] note - and exited 0 again at 04:08 on this code. The clock's window had been accepted at 02:38 (above), a day after the
// last day with data.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display, or against the rows the clock's window returned at 02:38 (the two were not compared); the HTTP form of the configuration read (over HTTP only the
// shop_product_list picker's was read, at 02:56).
//
// Not seen: a competitor in compare_ids (more than one series per category), the visiting crowd, another window, an empty distribution, a crowd too small to show. HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import {
    READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needNumber, needObject, runRead, stringUnit,
} from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';

export const PATH = '/compass_api/shop/portrait/product_card_analysis/store_crowd_compare';
const WHAT = '罗盘人群对比';
/** The date picker of the page (竞店分析, /shop/race-contrast): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_competitor_analysis', path: '/shop/race-contrast' });
/** The page's crowd scope tab that was seen sent: 2 = 成交人群 (the page's own tab name). */
export const CROWD_SCOPE = 2;
export const CROWD_SCOPE_NAME = '成交人群';
/** The four distributions of the answer: its key, the name this command gives it. */
const DISTRIBUTIONS = Object.freeze({ sex_dis: 'sex', age_dis: 'age', province_dis: 'province', consumer_dis: 'consumer' });

export const options = { ...READ_OPTIONS };

export const help = `dy compass crowd-compare — 罗盘 人群对比: the profile of the shop's paying crowd (sex, age, province, consumption level), last 7 days (read only)

Aggregate shares of the crowd, never individual buyers.
${READ_HELP}
Window: the page's own 近7天 (date_type 21; begin_date / end_date sent as epoch seconds of 00:00 Beijing time) — the 7 days the page's date picker gives, ending the last day the platform has data for (usually
yesterday, Beijing time; in the early hours the day before). The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path};
one request, before the crowd request, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data).
The clock does not decide: at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was accepted, a day after the platform's last day with data (2026-10-08, read at 02:44) - accepted,
not shown to be what the page asks. With the picker's window (2026-10-02 … 2026-10-08) the command exited 0 at 03:52 and again at 04:08 (read only, page transport, default arguments); the rows were not compared with the
clock's window's. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the crowd request — and the result's window says it too. A
configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the crowd request, with its own error: nothing falls back to "yesterday" and nothing is
retried. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. The crowd is the page's 成交人群 (paying crowd, crowd_scope 2), no competitor chosen (compare_ids empty) - the only
combination seen sent, so no crowd scope, competitor or window option is offered.
Result: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }, crowdScope { code, name }, and sex / age / province / consumer — each { label (the page's title), unit ("ratio": the shares are fractions), items: [{ label (the
category), share (a fraction between 0 and 1), count (the platform's origin_value), tgi (the platform's number), point (the platform's code for the series), name (display_name,
null when empty) }] } in the platform's order. The shares summed to 1 in the capture; that is not asserted. What the TGI is measured against and what count counts were not
established.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, a competitor's crowd, the visiting crowd, another window, an empty distribution, other days than those runs, the HTTP form (the configuration read included: over HTTP only the shop_product_list picker's was read, at 02:56);
no row was compared with the page's.
`;

/** 00:00 Beijing time of a YYYY-MM-DD as epoch seconds (the page's begin_date / end_date of this endpoint). */
export const epochOf = (date) => Date.parse(`${date}T00:00:00+08:00`) / 1000;

const isText = (v) => typeof v === 'string' && v !== '';
function text(obj, key, what) {
    if (!isText(obj?.[key])) throw mismatch(what, `"${key}" is ${obj?.[key] === undefined ? 'missing' : 'not a text'}`);
    return obj[key];
}

/** One distribution, checked: { label, unit, items }. A share is a fraction of 0 to 1; a count a whole number of 0 or more. */
export function distributionOf(d, key, what) {
    const x = needObject(d, key, what);
    const w = `${what} ${key}`;
    const u = stringUnit(x.unit, w);
    const items = rowsField(x, 'data_result', w).map((r, i) => {
        if (!isObject(r)) throw mismatch(w, `data_result[${i}] is not an object`);
        const share = needNumber(r, 'vertical', `${w} data_result[${i}]`);
        if (share < 0 || share > 1) throw mismatch(w, `data_result[${i}] has a share outside 0..1`);
        const count = needInteger(r, 'origin_value', `${w} data_result[${i}]`);
        if (count < 0) throw mismatch(w, `data_result[${i}] has a negative origin_value`);
        if (typeof r.display_name !== 'string') throw mismatch(w, `data_result[${i}] has no display_name text`);
        return {
            label: text(r, 'horizontal', `${w} data_result[${i}]`), share, count, tgi: needNumber(r, 'tgi', `${w} data_result[${i}]`), point: text(r, 'point_name', `${w} data_result[${i}]`),
            name: r.display_name === '' ? null : r.display_name,
        };
    });
    return { label: text(x, 'display', w), unit: u.unit ?? u.unitCode, items };
}

/** The whole answer: the four distributions, each required. Exported for tests. */
export function crowdCompareOf(json, what = WHAT) {
    const d = needObject(json, 'data', what);
    return Object.fromEntries(Object.entries(DISTRIBUTIONS).map(([key, name]) => [name, distributionOf(d, key, what)]));
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'crowd-compare', label: WHAT, path: PATH, headers: APP_HEADERS, window: 'last7', picker: PICKER,
        query: (w) => ({ crowd_scope: String(CROWD_SCOPE), compare_ids: '', date_type: w.dateType, end_date: String(epochOf(w.end)), begin_date: String(epochOf(w.begin)), is_activity: 'false', single: 'false' }),
        extra: () => ({ crowdScope: { code: CROWD_SCOPE, name: CROWD_SCOPE_NAME } }),
        read: (json) => crowdCompareOf(json),
    });
}
