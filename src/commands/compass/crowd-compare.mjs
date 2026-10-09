// `compass crowd-compare`: the shop's PAYING CROWD (成交人群) profile — who bought over the last 7 days, by sex, age, province and consumption level, each with its share of the
// crowd and the platform's TGI — 罗盘 竞争 › 竞店分析 › 人群对比 (page /shop/race-contrast; CP-10). Read only. Aggregate shares of a crowd, never individual buyers. The page compares
// the shop's crowd with the crowds of competitor shops (compare_ids); none was chosen when it was captured, so this is the shop's own crowd only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/portrait/product_card_analysis/store_crowd_compare
//   crowd_scope 2, compare_ids "" (no competitor chosen), date_type 21, end_date / begin_date (10-digit EPOCH SECONDS: 00:00 Beijing time of the window's last / first day — the
//   captured pair was six days apart, ending yesterday), is_activity false, single false. Headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request).
// crowd_scope: the page's own tab list is [{ value: 2, name: 成交人群 (paying crowd) }, { value: 1, name: 访问人群 (visiting crowd) }] with 2 selected first
// (shop_market/static/js/6179.e53cece4.js @27093, and its tab event names 2 「成交人群」); only 2 has been seen SENT, so no other crowd scope is offered.
//
// Answer contract (seen 2026-09-28, one capture): { st: 0, msg: "", data: { age_dis, consumer_dis, province_dis, sex_dis } } — each { display (the page's title), unit ("ratio"),
// data_result: [{ display_name (empty), horizontal (the category's label), origin_value (a whole number), point_name (a code naming the series: one, the shop's own), vertical (the
// category's share of the crowd, a fraction), tgi (a number) }] } — 7 age groups, 8 consumption levels, 5 provinces, 2 sexes. Inside the capture every share was between 0 and 1,
// each distribution's shares summed to 1 and equalled origin_value over the distribution's total (the sum is not asserted: a list cut to its top entries would not sum to 1). What
// the TGI is compared with (the platform calls it the target group index) and what origin_value counts were not established.
//
// Not seen: a competitor in compare_ids (more than one series per category), the visiting crowd, another window, an empty distribution, a crowd too small to show. HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import {
    READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needNumber, needObject, runRead, stringUnit,
} from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';

export const PATH = '/compass_api/shop/portrait/product_card_analysis/store_crowd_compare';
const WHAT = '罗盘人群对比';
/** The page's crowd scope tab that was seen sent: 2 = 成交人群 (the page's own tab name). */
export const CROWD_SCOPE = 2;
export const CROWD_SCOPE_NAME = '成交人群';
/** The four distributions of the answer: its key, the name this command gives it. */
const DISTRIBUTIONS = Object.freeze({ sex_dis: 'sex', age_dis: 'age', province_dis: 'province', consumer_dis: 'consumer' });

export const options = { ...READ_OPTIONS };

export const help = `dy compass crowd-compare — 罗盘 人群对比: the profile of the shop's paying crowd (sex, age, province, consumption level), last 7 days (read only)

Aggregate shares of the crowd, never individual buyers.
${READ_HELP}
Window: the page's own 近7天 (date_type 21; begin_date / end_date sent as epoch seconds of 00:00 Beijing time, the 7 days ending yesterday). The crowd is the page's 成交人群
(paying crowd, crowd_scope 2), no competitor chosen (compare_ids empty) — the only combination seen sent, so no crowd scope, competitor or window option is offered.
Result: window, crowdScope { code, name }, and sex / age / province / consumer — each { label (the page's title), unit ("ratio": the shares are fractions), items: [{ label (the
category), share (a fraction between 0 and 1), count (the platform's origin_value), tgi (the platform's number), point (the platform's code for the series), name (display_name,
null when empty) }] } in the platform's order. The shares summed to 1 in the capture; that is not asserted. What the TGI is measured against and what count counts were not
established.
Not verified: the page's display, a competitor's crowd, the visiting crowd, another window, an empty distribution, the HTTP form.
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
        command: 'crowd-compare', label: WHAT, path: PATH, headers: APP_HEADERS, window: 'last7',
        query: (w) => ({ crowd_scope: String(CROWD_SCOPE), compare_ids: '', date_type: w.dateType, end_date: String(epochOf(w.end)), begin_date: String(epochOf(w.begin)), is_activity: 'false', single: 'false' }),
        extra: () => ({ crowdScope: { code: CROWD_SCOPE, name: CROWD_SCOPE_NAME } }),
        read: (json) => crowdCompareOf(json),
    });
}
