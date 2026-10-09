// `compass date-windows`: which date windows a 罗盘 page offers and up to which day it has data — the configuration most pages' date pickers load first (CP-17). Read only.
//
// The request (grade A: each of the 31 page captures of 2026-09-28 has it, 48 requests in all — method, path, query keys, headers and the answer's shape; the query VALUES are grade
// B, from the page code, because this project's capture reader does not print values): GET /compass_api/config_center/data_range_v2 with the header Agw-Js-Conv: str and the query
// data_type, path. 46 of the 48 captured requests carry data_type and path, two data_type alone (one of the two on the 短视频 › 自营 page, and the 退款 page's); 47 carry
// Agw-Js-Conv alone, one (the 退款 page's data_type-only request) also x-e2e-platform. The date picker sends { data_type: <its bizType>, path: window.location.pathname }
// (compass_cooperation/static/js/async/444.cf893708.js @3521; the same picker is bundled in the other apps, e.g. search/static/js/7671.10f98e24.js @3207) — the form 46 captured
// requests have, and the one this command copies, with Agw-Js-Conv only; the two data_type-only requests come from other readers of the configuration (the transaction app
// also declares its own data_range_v2 request, transaction/static/js/7897.3717e506.js @37852), whose call sites were not traced. data_type is a name each page's picker is given:
// the page code names, among others, shop_traffic_analysis (商品卡流量分析), shop_product_list (商品列表),
// product_flow_analysis (商品流量), compass_search_core_data and search_operation_diagnosis (搜索), search_operation_word_rank (搜索词), shop_live_review (直播复盘),
// live_overview_core_data and live_overview_live_list (直播概览), shop_live_host_analysis (主播), shop_author_cooperate and shop_author_cooperate_list (达人),
// shop_promise_after_sale_analysis (售后), shop_promise_customer_analysis (客服), shop_product_card_list (商品卡列表), shop_market_category_overview (类目), video_rebuild (短视频).
// Which name a page passed on the capture is not visible to this project's reader; the caller names the picker (--biz) and, as the page does, its page path (--path).
//
// Answer contract (48 answers, one shape): { st: 0, msg, data: { activity_info: [{ project_id, project_name, start_date, end_date }], common_use_type: [date type…],
// no_common_use_type: [date type…], data_range_map: { "<date type>": { min_date, max_date, max_range } }, max_date, current_date } }. How the page reads it (444.cf893708.js
// @3521): common_use_type are the picker's quick options, no_common_use_type the rest (minus those already quick); a date type's min_date / max_date bound what can be picked
// (epoch seconds; the page caps them at max_date, the last day with data, end of day; for 近1天 / 近7天 / 近30天 the picker takes min_date … max_date as the window only when
// both are set, not 0, and otherwise the 1 / 7 / 30 days ending max_date: Y, 444.cf893708.js @794); max_range is the longest custom span (自定义支持至多连续 N 天, default 31; months for
// 自定义月); activity_info are the 大促 options (project_id is what a page then sends as activity_id with date_type 100, start / end in epoch seconds). current_date is passed
// through by the page code without being read; it is given as the platform's number. Date type names are the page's own enum and labels (实时 1, 自然日 2, 自然周 3, 自然月 4,
// 自然年 5, 本月 6, 本年 7, 本周 8, 近1天 20, 近7天 21, 近30天 23, 近90天 24, weekPeriod 25, monthPeriod 26, 近15天 28, 大促 100, 自定义月 998, 自定义 999; the two without a
// Chinese label have none in the page code).
//
// Not seen in a way this reader can check: which data_type each captured request carried, an empty activity list's meaning, a date type outside the enum (kept, no name). HTTP
// form: not yet checked.

import { usageError } from '../../errors.mjs';
import { rowsField } from '../../read.mjs';
import { CONV_HEADERS, READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needObject, needString, runRead } from './analysis-common.mjs';

export const PATH = '/compass_api/config_center/data_range_v2';
const WHAT = '罗盘日期配置';

/**
 * The page's date type enum (code → [enum name, Chinese label | null]): the labels of its label map (444.cf893708.js module 36736, $Q), and 近90天 / 近15天 for ninety / fifteen,
 * which the picker builds as "近" + n + "天" (g(90, …), g(15, …) in the same file); weekPeriod and monthPeriod have no label there.
 */
export const DATE_TYPES = Object.freeze({
    1: ['realTime', '实时'], 2: ['date', '自然日'], 3: ['week', '自然周'], 4: ['month', '自然月'], 5: ['year', '自然年'], 6: ['mtd', '本月'], 7: ['ytd', '本年'], 8: ['wtd', '本周'],
    20: ['yesterday', '近1天'], 21: ['seven', '近7天'], 23: ['thirty', '近30天'], 24: ['ninety', '近90天'], 25: ['weekPeriod', null], 26: ['monthPeriod', null], 28: ['fifteen', '近15天'],
    100: ['promotion', '大促'], 998: ['custom_month', '自定义月'], 999: ['custom', '自定义'],
});

const BIZ = /^[a-z][a-z0-9_]{1,63}$/;
const PAGE_PATH = /^\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+){0,8}$/;

/** --biz (required) and --path (optional), checked before anything is sent. */
export function pickerOf(opts) {
    const biz = opts.biz;
    if (biz === undefined) throw usageError('--biz is required: the name of the page\'s date picker (data_type), for example shop_traffic_analysis');
    if (typeof biz !== 'string' || !BIZ.test(biz)) throw usageError(`--biz must be a picker name of lower-case letters, digits and _ (got "${String(biz).slice(0, 40)}")`);
    const path = opts.path;
    if (path !== undefined && (typeof path !== 'string' || !PAGE_PATH.test(path))) throw usageError(`--path must be a page path like /shop/traffic-analysis (got "${String(path).slice(0, 60)}")`);
    return { biz, path: path ?? null };
}

export const options = { biz: { type: 'string' }, path: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass date-windows — 罗盘 date picker configuration: the windows a page offers, the bounds of each and the last day with data (read only)

  --biz <name>         the page's date picker name, sent as data_type (required). Names in the page code include shop_traffic_analysis (商品卡流量分析),
                       shop_product_list (商品列表), product_flow_analysis (商品流量), compass_search_core_data, search_operation_diagnosis (搜索),
                       shop_live_review (直播复盘), live_overview_core_data (直播概览), shop_author_cooperate (达人), shop_promise_after_sale_analysis (售后),
                       shop_promise_customer_analysis (客服), shop_product_card_list (商品卡列表), video_rebuild (短视频)
  --path <path>        the page's path, sent as path, as the picker sends window.location.pathname (for example /shop/traffic-analysis); left out, the
                       request carries data_type alone, as two of the 48 captured requests did
${READ_HELP}
One request: GET ${PATH}?data_type=<biz>[&path=<path>] (the date picker's first request on 31 of the 37 captured pages — the 结算 page's picker asks
date_range_v3 instead, which this command does not read; nothing is changed).
Result: latestDate (max_date: the last day with data, Beijing date; also latestTimestamp), currentDate (the platform's current_date as sent: the page does not read it),
quickTypes and moreTypes (the picker's quick options and the rest, each { dateType, code, name } with the page's enum name and label), ranges [{ dateType, code, name,
from, to (Beijing dates of min_date / max_date; a 0 is shown as 1970-01-01 — for 近1天 / 近7天 / 近30天 the picker then takes the 1 / 7 / 30 days ending latestDate as
the window instead), maxRange (the longest custom span: days, months for 自定义月) }] and activities [{ id (project_id: what a page sends as
activity_id with date_type 100), name, from, to }] (大促). A date type outside the page's enum keeps its number with code and name null.
Not verified: which picker name each page uses on the platform (the capture's values are not readable here), the meaning of current_date, the HTTP form.
`;

/** Epoch seconds as a Beijing date (YYYY-MM-DD); a value that is not a whole number of 0 or more is a changed answer. Exported for search-diagnosis.mjs. */
export function day(v, what, label) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw mismatch(what, `"${label}" is not a count of seconds`);
    return new Date(v * 1000 + 8 * 3600e3).toISOString().slice(0, 10);
}

/** A date type code as { dateType, code, name }. */
function typeOf(n, what) {
    if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw mismatch(what, 'a date type is not a whole number');
    const known = Object.hasOwn(DATE_TYPES, n) ? DATE_TYPES[n] : null;
    return { dateType: n, code: known ? known[0] : null, name: known ? known[1] : null };
}

/** The configuration of one data_range_v2 answer, checked against the contract above. Exported for tests. */
export function dateWindowsOf(json, what = WHAT) {
    const data = needObject(json, 'data', what);
    const quick = rowsField(data, 'common_use_type', what).map((n) => typeOf(n, `${what} common_use_type`));
    const quickSet = new Set(quick.map((t) => t.dateType));
    // the page drops from the "more" list what is already a quick option
    const more = rowsField(data, 'no_common_use_type', what).map((n) => typeOf(n, `${what} no_common_use_type`)).filter((t) => !quickSet.has(t.dateType));
    const map = needObject(data, 'data_range_map', what);
    const ranges = Object.entries(map).map(([k, r]) => {
        // digits only: Number() would also read " 21", "2e1" or "0x15" as a date type
        if (!/^\d{1,9}$/.test(k)) throw mismatch(what, `data_range_map has a key that is not a date type ("${k.slice(0, 20)}")`);
        const w = `${what} data_range_map.${k}`;
        if (!isObject(r)) throw mismatch(w, 'the entry is not an object');
        const maxRange = needInteger(r, 'max_range', w);
        if (maxRange < 0) throw mismatch(w, '"max_range" is negative');
        return { ...typeOf(Number(k), w), from: day(r.min_date, w, 'min_date'), to: day(r.max_date, w, 'max_date'), maxRange };
    });
    const activities = rowsField(data, 'activity_info', what).map((a, i) => {
        const w = `${what} activity_info[${i}]`;
        if (!isObject(a)) throw mismatch(w, 'the entry is not an object');
        // a JSON number on all 48 captured answers, although every one of those requests carried Agw-Js-Conv: str, under which the gateway answers 64-bit ids as text
        // (analysis-common.mjs CONV_HEADERS) — so project_id does not look like a 64-bit field. A number above 2^53 would still be refused (SCHEMA_MISMATCH), never rounded.
        const id = needInteger(a, 'project_id', w);
        if (id <= 0) throw mismatch(w, '"project_id" is not an id');
        return { id: String(id), name: needString(a, 'project_name', w), from: day(a.start_date, w, 'start_date'), to: day(a.end_date, w, 'end_date') };
    });
    const latest = needInteger(data, 'max_date', what);
    return {
        latestDate: day(latest, what, 'max_date'), latestTimestamp: latest, currentDate: needInteger(data, 'current_date', what),
        quickTypes: quick, moreTypes: more, ranges, activities,
    };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'date-windows', label: WHAT, path: PATH, window: null, headers: CONV_HEADERS,
        check: (o) => { pickerOf(o); },
        query: (_w, o) => { const p = pickerOf(o); return p.path === null ? { data_type: p.biz } : { data_type: p.biz, path: p.path }; },
        extra: (o) => { const p = pickerOf(o); return { biz: p.biz, path: p.path }; },
        read: (json) => dateWindowsOf(json),
    });
}
