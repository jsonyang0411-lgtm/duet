// `compass card-traffic-sources`: where the shop's 商品卡 traffic came from — the 流量来源 tree of 罗盘 商品 › 商品卡流量分析 (the page captured as "card-traffic",
// /shop/traffic-analysis; CP-06), each source with its figures and its sub-sources. Read only.
//
// The request (one, the page's own first view; evidence grade A for the method, path, query keys, headers and the answer's shape — the 2026-09-28 capture of the
// page shows it — and B for the query VALUES, which this project's capture reader does not print):
//   GET /compass_api/shop/product_card/shelves_analysis/enter_source_v2 with the headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request) and the
//   query keys in the captured order date_type, end_date, begin_date, is_activity, activity_id, page_no, page_size, is_asc, flow_split, scene_identity.
//   Values, from the page's code (search/static/js/async/shop_traffic_analysis.283f2b3c.js @81239 calls `(0,Y.Unz)(…)`; Unz is enter_source_v2 in
//   search/static/js/7251.0a717ee5.js): the date part is the page's date state — the same object the page's core_data
//   request is made from (@3779: { date_type, end_date, begin_date, is_activity, activity_id }, the captured key order), whose captured value is 近7天 (date_type 21, the 7
//   days ending the last day the platform has data for - on the capture's day, yesterday, is_activity false, activity_id "": card-traffic-core.mjs); then page_no 1, page_size 10, is_asc false (no sort chosen: sort_field is left out, as
//   on the capture), flow_split = the page's split (state default "promote", 按投放时段拆分; "channel", 按渠道拆分, is the other choice and the only one in real time, @3007,
//   @100138) and scene_identity = the 指标配置 scene of that split (@98060: promote → shop_traffic_analysis_enter_source_promote, channel →
//   shop_traffic_analysis_enter_source_ad). The promote scene is one of the 18 scene identities captured on the page's index_config requests (index-config.mjs), the channel
//   one is not: only the default split has been seen loaded, so only it is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品卡流量分析 page (/shop/traffic-analysis) asks GET /compass_api/config_center/data_range_v2 for THREE date pickers when it loads -
// data_type shop_product_list, shop_traffic_analysis and shop_traffic_analysis_portrait, all with path /shop/traffic-analysis (capture card-traffic.json, 2026-09-28: records 82, 84 and 85; core_data at 91 and enter_source_v2 at 92) - so the
// ORDER of the captured requests does not say which one this request follows; the page's code does (evidence B; the same file as above): the flow tab (the page's default) renders the picker of shop_traffic_analysis (bizType @114765, the
// tab test @115635), whose onChange writes the store's `date` (changeData @3400), and both enter_source_v2 callers (@81274 and @91741, reading `date` at @80877 and @91272) spread that `date` into the request. shop_traffic_analysis_portrait
// (@114822) is the 人群画像 tab's picker and shop_product_list (@46848) the source-detail drawer's - the drawer whose own request this command does not make. The picker ends its 近7天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass card-traffic-sources` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」
// (the line "card-traffic-sources [PLATFORM_ERROR] st 100008 :: 罗盘商品卡流量来源: st <digits> — 日期校验失败" of the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the
// last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request, before the tree) and takes the window
// from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and
// the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the tree is asked, with its
// own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, twice: this command with the configuration read first, at 03:52 and again at 04:07 on 2026-10-10 (page transport, read only; the main window's
// runs of that night, kept outside the repository): exit 0 both times, with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last
// day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (the capture: one answer, a tree four levels deep): { st: 0, msg, data: { card_list: [node…], data_head: [{ index_name, index_display, index_uuid }…] } }.
//   data_head names the table's columns (6 on the capture: the indicators chosen in the 指标配置 drawer of the scene). A node: { head: { enter_source_info: {
//   enter_shop_source, enter_shop_source_display } }, index: { <indicator>: { index_name, index_display, index_tip, value { unit, value }, change_value { unit, value },
//   total_value {} } … } (15 indicators on each node the capture reader showed — it shows the first node of each list in full, so the others' indicator sets were not seen
//   one by one: the reader requires none of the 15 by name), second_enter_shop_source?: [node…] (its sub-sources), page_result?: { page_no, page_size, total } }.
//   Units are WORDS (the page's 指标配置 answers for this page use price / number / ratio: index-config.mjs); price is read as fen by the front end's enum pairing (card-traffic-core.mjs),
//   "nan" is the front end's word for "no value". The page code also reads a head with author_info.author_id instead of enter_source_info (a cooperating author as a source, @82342);
//   no such node was in the capture, so such a node is read with its author id only (grade B).
//   page_result.total of a node counts its sub-sources: the page lists the first ones and, on a top-level node whose total is above 5, adds a row 「共 N 条，点击查看更多」 that opens a
//   drawer with another request (@92418, @67823). That drawer's request was never captured and is not made here: a node whose total is above the sub-sources it carries is listed in
//   `moreSources`, and `complete` is false.
//
// Not seen: the channel split, a real-time window, another window, an author node, a top-level list as long as the page size (the top level carries no total: a full page is
// reported as topLevelFull and complete false, since more rows may exist), the drawer's request.
// HTTP form: not yet checked (the same page's card-traffic-core is not in HTTP_UNSUPPORTED either; neither has been run over HTTP), the configuration read included.

import { APP_HEADERS, windowQuery } from './common.mjs';
import {
    READ_HELP, READ_OPTIONS, isObject, mismatch, needId, needInteger, needObject, needString, runRead,
} from './analysis-common.mjs';
import { RANGE_UNITS, nameOf } from './market-common.mjs';
import { totalField } from '../../read.mjs';

export const PATH = '/compass_api/shop/product_card/shelves_analysis/enter_source_v2';
export const SPLIT = 'promote';
export const SCENE = 'shop_traffic_analysis_enter_source_promote';
export const PAGE_SIZE = 10;
/** How deep a tree is read before it is called a changed answer (the capture was four levels deep). */
export const MAX_DEPTH = 8;
const WHAT = '罗盘商品卡流量来源';
/** The date picker of the page's flow tab (商品卡流量分析, /shop/traffic-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_traffic_analysis', path: '/shop/traffic-analysis' });

export const options = { ...READ_OPTIONS };

export const help = `dy compass card-traffic-sources — 罗盘 商品卡流量分析: where the product-card traffic came from, as the page's source tree with figures (read only)

${READ_HELP}
One request, the page's first view: GET ${PATH} with the page's own window (近7天, date_type 21), split 按投放时段拆分
(flow_split promote) and that split's indicator scene (${SCENE}), page 1 of 10 top-level rows, no sort. No other window or split has been seen sent, so none
is offered (the page's other split, 按渠道拆分, is not offered: never captured).
Window: the 7 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's date configuration first
(GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone — before the tree) and takes the configuration's own range for 近7天 (min_date … max_date)
when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09),
was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before the tree is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from
(data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the tree is asked, with its own error: nothing falls
back to "yesterday" and nothing is retried. Over --transport http the same read goes first. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
Result: columns (the table's columns as the platform names them: indicator, label, uuid — the indicators chosen in the page's 指标配置 drawer), indicators (every indicator the
nodes carry: indicator, label, definition = the platform's hover text) and sources: the tree, each node { source (the platform's code), name (its display name), authorId (only
on a node that is a cooperating author: page code, never seen), level, path (the source codes from the top), metrics { <indicator>: { value, unit, unitCode, changeRatio,
changeUnitCode } }, childrenTotal (how many sub-sources the platform counts; null when it gave no count), children [...] }. unitCode is the platform's word (price / number /
ratio); unit fen = 分 for price (the page shows 元 = / 100; not compared with the page's display), count, ratio (a fraction); a value the platform marked "nan" or did not send
is null, never 0. changeRatio is the change against the previous period (the page's 「较上周期」) as the platform sends it, and changeUnitCode the unit word it comes with, by
which the page formats it (the same page's core_data sends "ratio" there, a fraction; this answer's words were not readable here).
complete is false when a node counts more sub-sources than it carries: the page shows the first ones and opens a drawer for the rest with another request, which this
command does not make; moreSources lists those nodes (path, shown, total). The top level carries no total: topLevel says how many rows came back, and when they fill the
page's 10 rows (topLevelFull) there may be more top-level sources than came back, so complete is false then too (the page itself asks for these 10 only).
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (amounts in yuan), the channel split, other windows, author nodes, the drawer's request, other days than those runs, the HTTP form (the configuration read included).
`;

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** A { unit, value } figure of this answer as { value, unit, unitCode }: the unit a word (absent or empty: none), the value a number or null ("nan" or absent). */
export function figure(x, what, label) {
    if (x === undefined || x === null) return { value: null, unit: null, unitCode: null };
    if (!isObject(x)) throw mismatch(what, `${label} is not an object`);
    if (x.unit !== undefined && typeof x.unit !== 'string') throw mismatch(what, `${label} has a unit that is not a word`);
    if (x.value !== undefined && x.value !== null && !isNumber(x.value)) throw mismatch(what, `${label} has a value that is not a number`);
    const word = typeof x.unit === 'string' && x.unit !== '' ? x.unit : null;
    // "nan" is the front end's word for unit 6, no value: whatever number sits next to it is not a figure
    const value = word === 'nan' || !isNumber(x.value) ? null : x.value;
    return { value, unit: word === null ? null : nameOf(RANGE_UNITS, word), unitCode: word };
}

/** The columns of the table (data_head), checked: every entry names an indicator. Exported for tests. */
export function columnsOf(data, what = WHAT) {
    const head = data.data_head;
    if (!Array.isArray(head)) throw mismatch(what, '"data_head" is not a list');
    return head.map((h, i) => {
        if (!isObject(h)) throw mismatch(what, `data_head[${i}] is not an object`);
        const indicator = needString(h, 'index_name', `${what} data_head[${i}]`);
        if (indicator === null) throw mismatch(what, `data_head[${i}] names no indicator`);
        return { indicator, label: needString(h, 'index_display', `${what} data_head[${i}]`), uuid: needInteger(h, 'index_uuid', `${what} data_head[${i}]`) };
    });
}

/** The head of a node: { source, name, authorId } — a source (enter_source_info), or a cooperating author (author_info, page code only). */
function headOf(node, w) {
    const head = needObject(node, 'head', w);
    if (head.enter_source_info !== undefined) {
        const info = needObject(head, 'enter_source_info', w);
        const source = needString(info, 'enter_shop_source', `${w} enter_source_info`);
        if (source === null) throw mismatch(w, 'enter_source_info names no source');
        return { source, name: needString(info, 'enter_shop_source_display', `${w} enter_source_info`), authorId: null };
    }
    if (head.author_info !== undefined) {
        const info = needObject(head, 'author_info', w);
        return { source: null, name: null, authorId: needId(info.author_id, `${w} author_info`, 'author_id') };
    }
    throw mismatch(w, 'the head names neither a source (enter_source_info) nor an author (author_info)');
}

/** The metrics of a node's index as { <indicator>: { value, unit, unitCode, changeRatio } }, noting each indicator's label and hover text in `seen`. */
function metricsOf(node, w, seen) {
    const index = needObject(node, 'index', w);
    const names = Object.keys(index);
    if (names.length === 0) throw mismatch(w, 'the node carries no indicator (an empty index is not "no data")');
    const out = {};
    for (const name of names) {
        const m = index[name];
        const mw = `${w} ${name}`;
        if (!isObject(m)) throw mismatch(mw, 'the indicator entry is not an object');
        if (!isObject(m.value)) throw mismatch(mw, 'the indicator has no value cell');
        if (m.index_name !== undefined && typeof m.index_name !== 'string') throw mismatch(mw, '"index_name" is not a string');
        if (m.total_value !== undefined && m.total_value !== null && !isObject(m.total_value)) throw mismatch(mw, '"total_value" is not an object');
        const label = m.index_display === undefined || m.index_display === null ? null : needString(m, 'index_display', mw);
        const definition = m.index_tip === undefined || m.index_tip === null ? null : needString(m, 'index_tip', mw);
        const v = figure(m.value, mw, 'value');
        const change = figure(m.change_value, mw, 'change_value');
        // the page formats the change by its own unit word (q.y1 with change_value.unit, 「较上周期」), so the word is passed on with it
        out[name] = { value: v.value, unit: v.unit, unitCode: v.unitCode, changeRatio: change.value, changeUnitCode: change.unitCode };
        if (!seen.has(name)) seen.set(name, { indicator: name, label, definition });
    }
    return out;
}

/** One node and its sub-sources, depth first. */
function nodeOf(node, w, level, path, seen, more) {
    if (!isObject(node)) throw mismatch(w, 'the node is not an object');
    if (level > MAX_DEPTH) throw mismatch(w, `the tree is deeper than ${MAX_DEPTH} levels (the capture had 4)`);
    const head = headOf(node, w);
    const here = [...path, head.source ?? `author:${head.authorId}`];
    const metrics = metricsOf(node, w, seen);
    const kids = node.second_enter_shop_source;
    if (kids !== undefined && kids !== null && !Array.isArray(kids)) throw mismatch(w, '"second_enter_shop_source" is not a list');
    const childrenTotal = node.page_result === undefined || node.page_result === null ? null : totalField(needObject(node, 'page_result', w), 'total', `${w} page_result`);
    const children = (kids ?? []).map((k, i) => nodeOf(k, `${w} › ${i}`, level + 1, here, seen, more));
    if (childrenTotal !== null && childrenTotal > children.length) more.push({ path: here, shown: children.length, total: childrenTotal });
    return { ...head, level, path: here, metrics, childrenTotal, children };
}

/** The tree of one enter_source_v2 answer, checked against the contract above. Exported for tests. */
export function sourcesOf(json, what = WHAT) {
    const data = needObject(json, 'data', what);
    const columns = columnsOf(data, what);
    const list = data.card_list;
    if (!Array.isArray(list)) throw mismatch(what, '"card_list" is not a list');
    const seen = new Map();
    const more = [];
    const sources = list.map((node, i) => nodeOf(node, `${what} card_list[${i}]`, 1, [], seen, more));
    let nodes = 0;
    const count = (n) => { nodes += 1; n.children.forEach(count); };
    sources.forEach(count);
    // the top level carries no total: a top level that fills the page's 10 rows may have more rows than came back (the page asks for these 10 only)
    const topLevelFull = sources.length >= PAGE_SIZE;
    return { columns, indicators: [...seen.values()], topLevel: sources.length, topLevelFull, nodes, complete: more.length === 0 && !topLevelFull, moreSources: more, sources };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'card-traffic-sources', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        // the captured key order: the page's date state object first (date_type, end_date, begin_date, is_activity, activity_id), then the table's own fields
        query: (w) => {
            const d = windowQuery(w);
            return {
                date_type: d.date_type, end_date: d.end_date, begin_date: d.begin_date, is_activity: 'false', activity_id: '',
                page_no: '1', page_size: String(PAGE_SIZE), is_asc: 'false', flow_split: SPLIT, scene_identity: SCENE,
            };
        },
        extra: () => ({ splitBy: SPLIT, scene: SCENE }),
        read: (json) => sourcesOf(json),
    });
}
