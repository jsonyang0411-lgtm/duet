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
// form: answered once without the page signature (2026-10-10 02:56, a session file, picker shop_product_list with its page path: the same configuration as the page transport gave that night;
// docs/VALIDATION.md section 46); other pickers were not asked over HTTP.

import { usageError } from '../../errors.mjs';
import { beijingDate, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { CONV_HEADERS, READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needObject, needString, runRead } from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';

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

/**
 * The endpoints a 罗盘 page's date picker reads its configuration from, by the name a picker gives (`picker.endpoint`; none: data_range_v2, the one 31 of the 37 captured pages ask - see above). Three are known, all
 * from the page captures of 2026-09-28 (grade A for the request: method, path, query keys and their order, headers), and all three answer the one shape dateWindowsOf / quickWindowOf read: the captured answers of
 * date_range_v3 and of live_rank/data_range were read through them unchanged, and the answers read live at 03:46 on 2026-10-10 had the same keys (the main window's facts file of that night, kept outside the repository, section 5).
 *   data_range_v2         GET /compass_api/config_center/data_range_v2?data_type=<biz>[&path=<path>]   header Agw-Js-Conv                  picker { biz, path } - path null: data_type alone (see above)
 *   date_range_v3         GET /compass_api/config_center/date_range_v3?scene_key=<sceneKey>             headers x-e2e-platform, Agw-Js-Conv  picker { endpoint, sceneKey } - the 结算 page's two pickers (settlement.json,
 *                         records 62 and 68: scene_key trade_shop_trade_income_expense_overview and trade_income_expense_ad_analysis); its answer has an entry of its own for 近1天 (date type 20)
 *   live_rank/data_range  GET /compass_api/shop/live/live_rank/data_range?data_type=<biz>&path=<path>  header Agw-Js-Conv                  picker { endpoint, biz, path } - the live rank board (rank-video.json, record 68:
 *                         data_type content_rank, path /shop/chance/rank-video); its answer has an entry for date type 1 and none for 20
 * `query` lists the request's query in the captured key order: the query key, the picker field it is read from, and whether the field is optional (it may then be null, and the key is left out). The captured URLs also
 * carry _lid, verifyFp, fp and a_bogus after these keys (the page's request layer and SDK add them); they are not part of the request built here. Not covered: GET /business_api/common/data_range?data_type=<n> (core-users.json, record 81),
 * whose answer is another shape ({ min_date, max_date } only).
 */
const queryKey = (key, from, optional = false) => Object.freeze({ key, from, optional });
export const PICKER_ENDPOINTS = Object.freeze({
    data_range_v2: Object.freeze({ path: PATH, headers: CONV_HEADERS, query: Object.freeze([queryKey('data_type', 'biz'), queryKey('path', 'path', true)]) }),
    date_range_v3: Object.freeze({ path: '/compass_api/config_center/date_range_v3', headers: APP_HEADERS, query: Object.freeze([queryKey('scene_key', 'sceneKey')]) }),
    'live_rank/data_range': Object.freeze({ path: '/compass_api/shop/live/live_rank/data_range', headers: CONV_HEADERS, query: Object.freeze([queryKey('data_type', 'biz'), queryKey('path', 'path')]) }),
});
/** The endpoint a picker that names none reads. */
export const DEFAULT_PICKER_ENDPOINT = 'data_range_v2';
const PICKER_FIELDS = Object.freeze({ biz: 'the name of the page\'s date picker, data_type', path: 'the page\'s pathname', sceneKey: 'the picker\'s scene, scene_key' });

/**
 * A picker as a command names it - { biz, path } (data_range_v2), { endpoint: 'date_range_v3', sceneKey } or { endpoint: 'live_rank/data_range', biz, path }, with optional `headers` ([[name, value]]: the headers of a
 * captured request that carried others than its endpoint's usual ones) - checked against its endpoint (PICKER_ENDPOINTS). Every field the endpoint's query is read from must be non-empty text; only an optional one
 * (data_range_v2's path) may be null instead, for a request that carries data_type alone - an OMITTED path is not null and is not guessed - and a field the endpoint's request does not carry must not be there. Anything else is
 * a TypeError: the command's bug, raised before anything is sent, not a request the page never made. Answers the endpoint's table entry with its `name`.
 */
export function checkPicker(picker) {
    if (picker === null || typeof picker !== 'object') {
        throw new TypeError('a picker is an object: { biz, path } (or { endpoint, sceneKey } / { endpoint, biz, path } for a sibling of data_range_v2): biz is the name of the page\'s date picker (data_type), path its pathname');
    }
    const name = picker.endpoint === undefined ? DEFAULT_PICKER_ENDPOINT : picker.endpoint;
    if (typeof name !== 'string' || !Object.hasOwn(PICKER_ENDPOINTS, name)) {
        throw new TypeError(`unknown date configuration endpoint ${typeof name === 'string' ? `"${name.slice(0, 40)}"` : String(name)}: a picker's endpoint is one of ${Object.keys(PICKER_ENDPOINTS).join(', ')} (none: ${DEFAULT_PICKER_ENDPOINT})`);
    }
    const endpoint = PICKER_ENDPOINTS[name];
    for (const [field, words] of Object.entries(PICKER_FIELDS)) {
        const value = picker[field];
        const q = endpoint.query.find((x) => x.from === field);
        if (q === undefined) {
            if (value !== undefined) throw new TypeError(`a ${name} picker has no ${field}: its request does not carry ${words}`);
        } else if (!(typeof value === 'string' && value !== '') && !(q.optional && value === null)) {
            throw new TypeError(`a ${name} picker needs ${field}, ${words}${q.optional ? ', or null for a request that carries data_type alone (an omitted one is not guessed)' : ''}`);
        }
    }
    return { name, ...endpoint };
}

/** The query the picker sends, in the captured key order (checkPicker says what a picker is): for data_range_v2 data_type (its bizType), then path (window.location.pathname) unless the picker's path is null; scene_key alone for date_range_v3. */
export function pickerQuery(picker) {
    const { query } = checkPicker(picker);
    return Object.fromEntries(query.filter((q) => picker[q.from] !== null).map((q) => [q.key, picker[q.from]]));
}

/**
 * The picker's request, built: GET the picker's endpoint (data_range_v2 unless it names another: PICKER_ENDPOINTS) with that query and the headers the captured requests of that endpoint carry (Agw-Js-Conv; the 结算
 * page's date_range_v3 also x-e2e-platform) - or the `headers` ([[name, value]]) the picker names, for a request that carried others (the 退款 page's data_type-only data_range_v2 request also sent x-e2e-platform). `run` below
 * sends it for the caller's picker; a command that needs the window its page's picker would take sends it for its own picker (compass product-list: src/commands/compass/product-list.mjs; the others:
 * picker-window.mjs) and reads the answer with dateWindowsOf / quickWindowOf - so the request and the contract are this file's, not copies of them. A picker that does not fit its endpoint is a TypeError (checkPicker).
 */
export function configRequest(site, picker) {
    const endpoint = checkPicker(picker);
    return buildRequest({ site, path: endpoint.path, query: pickerQuery(picker), headers: picker.headers ?? endpoint.headers });
}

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
Not verified: which picker name each page uses on the platform (the capture's values are not readable here), the meaning of current_date, the HTTP form of pickers other than shop_product_list (that one answered over HTTP once, 2026-10-10, without the page signature).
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

/**
 * The window the picker takes for one of its quick options — 近1天 / 近7天 / 近30天, date types 20 / 21 / 23, `days` 1 / 7 / 30 — from a configuration `json` (a data_range_v2 answer, checked
 * by dateWindowsOf; `what` leads its messages). The picker's own rule (k in merchandise/static/js/async/452.50e6b389.js @6226, applied @12596; the same function as Y in compass_cooperation
 * 444.cf893708.js @794): the date type's data_range_map entry, min_date … max_date, when BOTH are set (not 0); otherwise the `days` days ending max_date, the last day with data (the picker
 * takes the day `days - 1` days before it as the first); and with no max_date either (0) the picker has no window — null: the page asks for no list. Resolves { begin, end, latestDate, from }:
 * Beijing days; latestDate is the configuration's max_date as a day (null when it is 0); `from` says which part of the configuration gave the window ("data_range_map 21", "max_date − 6 days",
 * "max_date" for the one day), the words search-diagnosis.mjs uses for its 近7天. An entry whose range ends before it starts is SCHEMA_MISMATCH (no page was seen to send one). The clock plays
 * no part: "yesterday" is whatever the platform says its last day with data is.
 */
export function quickWindowOf(json, code, days, what = WHAT) {
    const config = dateWindowsOf(json, what);
    const latestDate = config.latestTimestamp ? config.latestDate : null;
    // the picker looks the entry up as data_range_map[code] and takes it only when min_date and max_date are both truthy (`t.max_date && t.min_date`); dateWindowsOf has checked both as whole
    // numbers of 0 or more, so 0 is the one value that sends the picker to its fallback
    const entry = json.data.data_range_map[String(code)];
    if (isObject(entry) && entry.min_date && entry.max_date) {
        const w = `${what} data_range_map.${code}`;
        const begin = day(entry.min_date, w, 'min_date');
        const end = day(entry.max_date, w, 'max_date');
        if (begin > end) throw mismatch(w, `the range starts (${begin}) after it ends (${end})`);
        return { begin, end, latestDate, from: `data_range_map ${code}` };
    }
    if (latestDate === null) return null;
    return { begin: beijingDate(-(days - 1), Date.parse(`${latestDate}T12:00:00+08:00`)), end: latestDate, latestDate, from: days === 1 ? 'max_date' : `max_date − ${days - 1} days` };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'date-windows', label: WHAT, path: PATH, window: null, headers: CONV_HEADERS,
        check: (o) => { pickerOf(o); },
        query: (_w, o) => pickerQuery(pickerOf(o)),
        extra: (o) => { const p = pickerOf(o); return { biz: p.biz, path: p.path }; },
        read: (json) => dateWindowsOf(json),
    });
}
