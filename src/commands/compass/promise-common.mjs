// Shared reader of the 罗盘 体验 (promise) indicator cards — CP-12: 售后分析 core_data and 客服分析 core_data. One GET each, the page's
// 近30天 window, no filter. See aftersales-core.mjs and customer-core.mjs for the requests.
//
// The answer shape (captured 2026-09-28, one answer per endpoint):
//   { st: 0, msg: "", data: [ { cell_info: { <name>: { <name>_chart: { cell_type, chart: { axis_config: [{ index_display, index_name }],
//       axis_data: { <name>: [ 30 points ] }, chart_type, item_type, unit_type: { <name>: code } } },
//     <name>_index_values: { cell_type, index_values: { value: { unit, value }, out_period_ratio, ahead?, benchmark?, value_ratio?,
//       extra_value: {…} } } } } } … ], meta: [ { index_name, index_display, index_tip, attribute } … ], extra: {…} }
// 售后 answered SIX rows of ONE indicator each (data: list(6)), 客服 ONE row of THREE (data: list(1)): the reader takes every entry
// of every row's cell_info as one indicator, and meta must name exactly the indicators the rows carry, once each (both captures
// did: 6 = 6 and 3 = 3) — anything else is a changed answer. An answer with no row, or a row with no indicator, is one too: an
// empty card is not "no data" (no empty answer was seen, so what a shop without after-sales gets is unknown).
//
// Units are the cells' own (common.mjs: 1 text, 3 fen, 4 fraction, 5 count, 6 none) plus 2 = TIME, which the page's front-end
// enum names (STR 1, TIME 2, PRICE 3, RATIO 4, NUMBER 5, NAN 6; compass_cooperation/static/js/main.df5f7b4c.js @3232). For a duration
// indicator the page's shared formatter reads a TIME number as SECONDS (`p.time`: hours = value / 3600 when that is at least 1,
// else minutes = value / 60; @2623); on the activity list the same code carries 10-digit epoch seconds. So `unit: "time"` and the
// platform's number are given, never a converted figure — what is compared with the page's display is nothing (no display was read).
// A cell whose unit is 6 has NO value even when a number sits next to it ({ unit: 6, value: 0 } is "-"), like everywhere else.
//
// Every indicator must carry its chart: exactly 30 points (one per window day), labelled "MM/DD", distinct — all 9 indicators captured did, and
// their labels were the window's 30 days in order (the projection's `date` maps a label to its window day, null when none matches). A missing
// chart, an empty or short series or another label kind is SCHEMA_MISMATCH, never a silent "no trend".
//
// What the projection leaves out (--raw keeps it): index_tip (the page's help text), the chart's config, item / chart types, extra
// (hit_grey, hover_index). `extra` on an indicator is its index_values.extra_value: the cells the platform sends there under their own
// names — 售后: influence_interval, peer_ratio_avg, refund_amt; 客服: twelve excellent_service_* / level / warning cells that carried
// only a unit in the capture. Their meanings are NOT established (only their names are known); they are passed on as cells.

import { objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, chartOf, mismatch, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';
import { cellValue } from './market-common.mjs';
import { pickerWindow } from './picker-window.mjs';

// THE WINDOW OF THESE PAGES IS THEIR DATE PICKER'S, NOT THE CLOCK'S (CHANGED 2026-10-10). Every command of the 售后分析 page (/shop/service/aftersales-analysis) and of the 客服分析 page
// (/shop/service/customer-analysis) used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10 the platform refused that on all of them whose line the main window's sweep recorded
// (st 100008 「日期校验失败」: its last day with data was then the day before yesterday - the facts file compass-night-windows-facts.md, kept outside the repository, sections 1 and 2). The pages
// do not use the clock: each has ONE date picker, which asks the platform for its date configuration first and ends its window at the last day the platform has data for. The evidence, per command
// in its own header, once here for both pages (picker names, paths, record numbers and offsets of page code only - no value of an account):
//  - the raw page captures of 2026-09-28 (read with the order-only helper, nothing printed but picker names, paths and dates): aftersales.json has GET data_range_v2 with data_type
//    shop_promise_after_sale_analysis and path /shop/service/aftersales-analysis at record 70, BEFORE every data request of the page - core_data 83, detail_operator 85 and 87,
//    core_data_scale_refund_v2 90, comment_scale_refund_left 91, get_tips_and_tools 92, comment_scale_refund_right 100 - all of them date_type 23 with one and the same 30 days; customer.json has data_type
//    shop_promise_customer_analysis and path /shop/service/customer-analysis at record 77, before get_tips_and_tools 86, core_data 88, customer_detail_list 91, core_data_intent 94 and detail_intent 97
//    and 110 (date_type 23, one and the same 30 days). There is no second data_range_v2 request on either page.
//  - the page code (the compass_promise app: bundles/compass/lf3-fe.ecombdstatic.com/obj/ecom-cdn-default/cmp/ecom/compass_promise/static/js/): the app has exactly TWO pickers - bizType
//    "shop_promise_after_sale_analysis" (async/shop_aftersalesAnalysis.52cc8409.js @49240) and "shop_promise_customer_analysis" (async/shop_customerServiceAnalysis.6afd64f1.js @80528), and no other bizType
//    anywhere in it. Each page's picker hands every window it takes to the page context (setCommonParams({ date_type, end_date, begin_date, activity_id }), @49634 / @80906) and every section of the page
//    reads its window from that context's commonParams, so a request of the page follows the page's one picker: 售后分析 - the core cards (core_data: shop_aftersalesAnalysis @47204), the scale card
//    (core_data_scale_refund_v2: async/1283.23005a51.js @17886), the operator table (async/7861.03e08dfd.js @1460: apiParams = commonParams, getData = the `vi` of module 52756, which is GET detail_operator - async/606.cbd892b2.js @4975), the product / reason tables
//    (comment_scale_refund_left / _right: async/1283 @22626 and @28938, apiParams = commonParams + the tab's selectors) and the tips (get_tips_and_tools: async/6186.119a7388.js @886,
//    commonParams + biz_id 21410 + the selectors); 客服分析 (all in async/shop_customerServiceAnalysis.6afd64f1.js) - core_data @76260, customer_detail_list @16142, core_data_intent @54785 and @57547,
//    detail_intent @43081 and get_tips_and_tools @80102 (biz_id 21210 + commonParams).
//  - the rule: the picker's hook is module 22338 of async/3691.a0394e99.js (@30365; each page imports it by that number: async/shop_aftersalesAnalysis @42722, async/shop_customerServiceAnalysis @6056). It asks GET data_range_v2 with { data_type: bizType, path: window.location.pathname }
//    (@33869) and, for 近1天 / 近7天 / 近30天, takes k(…, aX[type], data_range_map[type], max_date) (k @30627, the override @37074; aX = { 近1天 0, 近7天 6, 近30天 29 } in module 36736 @39595): the
//    configuration's entry min_date … max_date when both are set, else the N days ending max_date - date-windows.mjs quickWindowOf, the same picker code that compass_cooperation and merchandise carry. The
//    default window of both pages is 近30天 (defaultType falls back to it when the URL names no date_type).
// So a command of these two pages names its page's picker (AFTERSALES_PICKER / CUSTOMER_PICKER below), reads the configuration first and alone (picker-window.mjs), and sends the window it
// gives: the 30 days ending the last day the platform has data for. One [WINDOW_NOT_YESTERDAY] note on stderr when that is not yesterday (Beijing), and the result's window says it too
// (latestDate, endsYesterday, from). SEEN LIVE: all ten commands of the two pages with the configuration read first - at 03:48 on 2026-10-10 (page transport, read only, default arguments;
// the main window's live findings of that night, cpw-live-findings.md, kept outside the repository, the service section), aftersales-handling also at 03:11 (the facts file
// compass-night-windows-facts.md, section 4): each exit 0, two requests, 近30天 2026-09-09 … 2026-10-08 (the platform's last day with data was 2026-10-08) and the one [WINDOW_NOT_YESTERDAY]
// note. All ten had answered st 100008 with the clock's window at 02:38, so the platform accepted the picker's window on the endpoint each of the ten reads in a default run.
// SEEN LIVE again, in the daytime: all ten commands in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): each exit 0, two
// requests, 近30天 2026-09-10 … 2026-10-09 (the pickers' last day with data was 2026-10-09) and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); a page after the first of the four lists (aftersales-operators, aftersales-products,
// customer-intent-detail, customer-staff: the default run reads page 1); the --product-id form of aftersales-products (it needs an id); the HTTP form of the read.

/** The date picker of the 售后分析 page (async/shop_aftersalesAnalysis.52cc8409.js @49240; captured at record 70 of aftersales.json) - see the paragraph above for what makes it the picker of each command of the page. */
export const AFTERSALES_PICKER = Object.freeze({ biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' });
/** The date picker of the 客服分析 page (async/shop_customerServiceAnalysis.6afd64f1.js @80528; captured at record 77 of customer.json). */
export const CUSTOMER_PICKER = Object.freeze({ biz: 'shop_promise_customer_analysis', path: '/shop/service/customer-analysis' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The unit names of the cells here; own keys only. 2 is the front-end enum's TIME (see the header): a name, not a conversion. */
export const CARD_UNITS = Object.freeze({ 1: 'text', 2: 'time', 3: 'fen', 4: 'ratio', 5: 'count', 6: 'none' });
const unitLabel = (code) => (Object.hasOwn(CARD_UNITS, code) ? CARD_UNITS[code] : null);

/**
 * One value cell as { value, unit, unitCode }: absent or null is none of it; a cell must be an object with a numeric unit; a numeric
 * cell's `value`, when present, must be a finite number; unit 1 is text (value_str); unit 6 never carries a number.
 */
export function readCell(x, what) {
    if (x === undefined || x === null) return { value: null, unit: null, unitCode: null };
    if (!isObject(x)) throw mismatch(what, 'a value cell is not an object');
    if (typeof x.unit !== 'number' || !Number.isFinite(x.unit)) throw mismatch(what, 'a value cell has no numeric unit');
    if (x.unit === 1) {
        if (x.value_str !== undefined && typeof x.value_str !== 'string') throw mismatch(what, 'a text cell has a value_str that is not a string');
        return { value: typeof x.value_str === 'string' && x.value_str !== '' ? x.value_str : null, unit: 'text', unitCode: 1 };
    }
    if (x.value !== undefined && (typeof x.value !== 'number' || !Number.isFinite(x.value))) {
        throw mismatch(what, `a numeric cell (unit ${x.unit}) has a value that is not a number`);
    }
    return { value: cellValue(x), unit: unitLabel(x.unit), unitCode: x.unit };
}

/** The cells of an index_values.extra_value as { name: { value, unit, unitCode } } (an object of cells; any non-object entry is a changed answer). */
function extraCells(extra, what) {
    if (extra === undefined || extra === null) return {};
    if (!isObject(extra)) throw mismatch(what, '"extra_value" is not an object');
    return Object.fromEntries(Object.entries(extra).map(([k, x]) => {
        if (!isObject(x)) throw mismatch(what, `extra_value.${k} is not a cell`);
        return [k, readCell(x, `${what} extra_value.${k}`)];
    }));
}

/** One indicator's index_values as the projection: the value, the change against the last period, the peer lines and the extra cells. */
function indicatorOf(iv, what) {
    if (!isObject(iv)) throw mismatch(what, '"index_values" is not an object');
    if (!isObject(iv.value)) throw mismatch(what, 'the indicator has no value cell');
    const v = readCell(iv.value, what);
    const cell = (key) => (iv[key] === undefined || iv[key] === null ? null : readCell(iv[key], `${what} ${key}`));
    const ratio = cell('out_period_ratio');
    const share = cell('value_ratio');
    return {
        value: v.value, unit: v.unit, unitCode: v.unitCode,
        changeRatio: ratio === null ? null : ratio.value, ahead: cell('ahead'), benchmark: cell('benchmark'), valueRatio: share === null ? null : share.value,
        extra: extraCells(iv.extra_value, what),
    };
}

/** The days a card's chart covers: the 近30天 window (all 9 indicators captured carried exactly 30 points, one per window day). */
export const CARD_DAYS = 30;

const mmdd = (date) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;

/**
 * The points of an indicator's chart as [{ date, label, value }] — the chart's one series named like the indicator. Every one of the 9
 * indicators captured (6 after-sales, 3 customer) carried its chart with exactly CARD_DAYS points labelled "MM/DD", distinct, and equal to the
 * window's days in order; a missing chart, a series of another length, or labels of another kind are a changed answer (SCHEMA_MISMATCH), never
 * "no trend" or a short one. `date` is the window day whose MM/DD is the label, null when none (a label outside `window`, or no window given).
 */
function trendOf(node, name, what, window) {
    const holder = node[`${name}_chart`];
    if (holder === undefined || holder === null) throw mismatch(what, `${name} has no "${name}_chart" (every indicator seen carried its ${CARD_DAYS}-point chart)`);
    if (!isObject(holder) || !isObject(holder.chart)) throw mismatch(what, `${name}_chart has no chart object`);
    const chart = chartOf({ unify_chart_info: holder.chart }, `${what} chart`);
    const series = chart.series.find((s) => s.name === name);
    if (!series) throw mismatch(what, `the chart of ${name} has no series named ${name}`);
    if (series.points.length !== CARD_DAYS) throw mismatch(what, `the chart of ${name} has ${series.points.length} points for a ${CARD_DAYS}-day window`);
    const labels = series.points.map((p) => p.label);
    if (!labels.every((l) => /^\d{2}\/\d{2}$/.test(l))) throw mismatch(what, `the chart of ${name} has a point label that is not MM/DD`);
    if (new Set(labels).size !== labels.length) throw mismatch(what, `the chart of ${name} repeats a day`);
    const days = new Map();
    if (window) for (let d = Date.parse(`${window.begin}T00:00:00Z`); d <= Date.parse(`${window.end}T00:00:00Z`); d += 86400e3) {
        const day = new Date(d).toISOString().slice(0, 10);
        days.set(mmdd(day), day);
    }
    return {
        unit: series.unitCode === null ? null : unitLabel(series.unitCode), unitCode: series.unitCode,
        points: series.points.map((p) => ({ date: days.get(p.label) ?? null, label: p.label, value: p.value })),
    };
}

/**
 * The indicators of one card answer, in meta's order (the page's own): { indicators: [{ indicator, label, value, unit, unitCode,
 * changeRatio, ahead, benchmark, valueRatio, extra, trend }] }. `window` (pageWindow('last30')) only names the day of each chart label.
 * `charts: false` is for the cards that carry no chart at all (the promotion review's participation cards): trend is then null for every
 * indicator and no chart is looked for or required.
 */
export function promiseCards(json, what, window = null, { charts = true } = {}) {
    const rows = rowsField(json, 'data', what);
    if (rows.length === 0) throw mismatch(what, '"data" holds no row (an empty card is not "no data")');
    const meta = rowsField(json, 'meta', what, { id: 'index_name' });
    const entries = new Map();
    rows.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(what, `row ${i} of "data" has no cell_info`);
        const names = Object.keys(row.cell_info);
        if (names.length === 0) throw mismatch(what, `row ${i} of "data" carries no indicator`);
        for (const name of names) {
            if (entries.has(name)) throw mismatch(what, `the indicator ${name} occurs in more than one row`);
            entries.set(name, row.cell_info[name]);
        }
    });
    const named = meta.map((m) => m.index_name);
    if (new Set(named).size !== named.length) throw mismatch(what, '"meta" names an indicator twice');
    const unlisted = [...entries.keys()].filter((k) => !named.includes(k));
    const dropped = named.filter((n) => !entries.has(n));
    if (unlisted.length || dropped.length) {
        throw mismatch(what, `meta and the rows disagree (${dropped.length ? `named but not in the rows: ${dropped.slice(0, 3).join(', ')}` : ''}${dropped.length && unlisted.length ? '; ' : ''}${unlisted.length ? `in the rows but not named: ${unlisted.slice(0, 3).join(', ')}` : ''})`);
    }
    const indicators = meta.map((m) => {
        const name = m.index_name;
        const w = `${what} ${name}`;
        const node = entries.get(name);
        if (!isObject(node)) throw mismatch(w, 'the indicator entry is not an object');
        const cellNode = objectField(node, `${name}_index_values`, w);
        const iv = objectField(cellNode, 'index_values', w);
        const label = typeof m.index_display === 'string' && m.index_display !== '' ? m.index_display : null;
        return { indicator: name, label, ...indicatorOf(iv, w), trend: charts ? trendOf(node, name, w, window) : null };
    });
    return { indicators };
}

/**
 * One card command, end to end: the page's request (近30天 = date_type 23, activity_id ""), checked and projected. `spec`: command, label, path, picker - the date picker of the card's page
 * ({ biz, path }; AFTERSALES_PICKER / CUSTOMER_PICKER): the window is then the 30 days the picker's configuration gives, which is read FIRST and ALONE on the card's own transport
 * (picker-window.mjs) and reported on stderr when it does not end yesterday; a spec with no picker keeps the 30 days ending yesterday by the clock and the four window fields it always had (no
 * command is left that does this). Options are validated before the transport exists (there are none beyond the transport's and --raw, which the dispatcher has already parsed).
 */
export async function runPromiseCard(opts, ctx, spec) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        const window = spec.picker ? await pickerWindow(t, site, ctx, spec.picker, 'last30', spec.label) : pageWindow('last30', todayOf(ctx));
        const request = buildRequest({ site, path: spec.path, query: { ...windowQuery(window), activity_id: '' }, headers: APP_HEADERS });
        const json = await readJson(t, site, request, { what: spec.label });
        const shaped = promiseCards(json, spec.label, window);
        return { result: { site: site.id, command: spec.command, window: windowResult(window), ...(opts.raw ? { response: json } : shaped) } };
    } finally {
        t.close();
    }
}
