// `buyin data-selection`: the 数据 › 选品广场 page (data-square/selection) — the square's seven-day totals and chart, the operation
// overview cards, trends, the three diagnosis / comparison models, and the 同行 shop ranking (function BY-13).
//
// Same requests the page (/dashboard/data-square/selection) sends (captured 2026-09-28, every answer non-empty, HTTP 200, code 0),
// one view each:
//   square    GET /api/selectionSquareData/getSelectionSquareDataOverview?cycle_time=2&start_time=&end_time=
//   overview  GET /pc/api/operation/overview?time_range=2&data_type=0
//   trend     GET /pc/api/operation/trend?time_range=2&trend_type=0,1&data_type=0
//   diagnose  GET /pc/api/operation/model?time_range=2&data_module=0        (answer key selection_diagnose)
//   flow      GET /pc/api/operation/model?time_range=2&data_module=1        (selection_flow_diagnose)
//   compare   GET /pc/api/operation/model?time_list=<YYYYMMDD>,<YYYYMMDD>&data_module=2   (selection_merchant_compare)
//   book      GET /pc/api/operation/book?time_range=2&Page=1&PageSize=10&type=0&main_industry_id=<n>&level=<n>
// compare's time_list is what the page's 同行对比 drawer sends: from 8 days before today to 2 days before today (Beijing time; the
// capture day 2026-09-28 sent 20260920,20260926). book's main_industry_id and level are the square answer's industry_id and
// gmv_level — the page reads them from getSelectionSquareDataOverview first (front-end code of the capture; equal in the capture:
// checked), so view book asks the square first, and `all` reuses that answer. The page's guard is "only when industry_id is set".
// The page SDK adds a_bogus / verifyFp / fp; 百应 enforces the page signature on most endpoints and whether these endpoints
// accept an unsigned request over HTTP has not been tried (an empty 200 is reported as SCHEMA_MISMATCH).
//
// Only the values the captured requests carried are offered: time_range / cycle_time 2 (the page's default 近7天; the page's own
// TimeRange enum has 昨日 / 近7天 / 近30天 / 近90天 but only 2 was captured), data_type 0, trend_type 0,1, data_module 0 / 1 / 2, book
// type 0 (the square ranking; the page's other tab, 搜索曝光榜, sends another type whose request was not captured) and PageSize 10.
//
// Answer contract (seen 2026-09-28), all in the envelope { st, code, msg, data, total: 0, extra }:
// - square: data { show_cnt_element, click_cnt_element, pick_cnt_element, publish_content_cnt_element, sale_content_cnt_element,
//   gmv_element: each { cnt: int, change: int }; chart: 7 × { date: "YYYYMMDD", show_cnt, click_cnt, pick_cnt, publish_content_cnt,
//   sale_content_cnt, gmv } ; industry_id: int; industry_name; gmv_level: int }. Each element's cnt equals the sum of its chart column
//   over the seven days (checked on the capture), so cnt is the window total. The unit of gmv and of change is unverified.
//   `change` was 99999 on the elements whose cnt was 0 (their chart column all zero) in the capture: it looks like a "no comparison
//   base" marker, but that is not proven, so it is passed on unchanged as the integer it is — never converted to null or 0.
// - overview: data { items: [{ name, value, unit, overstep, rise, change, hover, type }], period: [2 × "YYYYMMDD"], latest_time,
//   main_industry_id }. Display strings as in data-common.mjs.
// - trend: data { lines: [{ name, trend_type: int, items: [{ time: "YYYYMMDD", num: int }] }], period: null }.
// - diagnose: data.selection_diagnose { type, bar_items: [{ name, value, compare_value, index }], area_items: [{ name, value,
//   merchant_compare, self_compare, trend: bool, hover, desc }] } (desc "middle" / "low" seen; unverified as an enum).
// - flow: data.selection_flow_diagnose.suggestions [{ name, product: [{ name, img, product_id }], action: [{ tag, tip, href }] }]
//   (product ids are 19-digit strings, so no precision is lost; the picture URL is left out).
// - compare: data.selection_merchant_compare { bar: [{ compare_item, items: [{ date: "MM/DD", item: { name, tip_hover, value,
//   compare_value } }] }], detail: { items: [{ name, tip_hover, value, compare_value }] } }; compare_value is "" where the page sends
//   no compare_id (projected as null).
// - book: data { book: [{ type: int, shops: [{ id, name, category, shop_logo, rank, change, exp_index, url, up_down? }] }],
//   book_detail: { the same keys for the caller's own shop }, HasMore: bool }. The page reads the list whose type equals the
//   requested type. The page pages with Page (from 1) and PageSize 10 and reads HasMore; total is 0. rank is a digit string, change
//   an int (rank change), exp_index an int; up_down is absent on some rows. shop_logo and url are left out of the projection.
//   Row contract (book; SCHEMA_MISMATCH, never a null, when it is not met): every captured shop carried id (non-empty text), name,
//   category, rank, change and exp_index as keys ("" and null are values); up_down was absent on 2 of the 10, so it is optional (null when
//   absent). book_detail, the caller's own entry, is an object with the same id, name, category, rank, change and exp_index when the
//   answer has it; absent or null it is `own: null`, and a list, a text or a number there is a mismatch.
// Nothing is converted or summed.

import { DyError, usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { beijingDate, listOptions, objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    TIME_RANGE, blankToNull, cardOf, checkRows, compactDay, isShown, isText, isoDay, mismatch, partOf, periodOf, sent, shapeProblem, shiftDay, trendItems, viewOption,
} from './data-common.mjs';

export const VIEWS = Object.freeze(['square', 'overview', 'trend', 'diagnose', 'flow', 'compare', 'book', 'all']);
/** What `all` reads, in the page's order of reading them (book last: it needs the square's industry). */
export const ALL_VIEWS = Object.freeze(['square', 'overview', 'trend', 'diagnose', 'flow', 'compare', 'book']);

const BOOK_TYPE = 0;
const BOOK_PAGE_SIZE = 10;

export const options = {
    view: { type: 'string' }, limit: { type: 'string' }, 'max-pages': { type: 'string' }, raw: { type: 'boolean' }, ...LIST_OUTPUT_OPTIONS,
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin data-selection — 数据 › 选品广场: square totals and chart, overview, trend, diagnosis models, 同行 shop ranking (read only)

  --view <v>           square (default) | overview | trend | diagnose | flow | compare | book | all
                       one request each; book asks the square first (2 requests), all reads every view (7 requests)
  --limit <n>          book only: stop after this many shops
  --max-pages <n>      book only: stop after this many requests for the ranking (default 1: ten shops, as the page's first view)
  --raw                keep the platform's whole answer (book: the shops' rows as sent)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The window is the page's default 近7天 (time_range / cycle_time 2); compare sends the page's own 同行对比 window (8 days before to
2 days before today, Beijing time). No other window is offered because no other code was captured. Values are the platform's own
(counts as integers, cards as display strings with the platform's unit); the unit of gmv and of every change is unverified and
nothing is converted or summed. square: cards { show, click, pick, publishContent, saleContent, gmv } each { cnt, change } (on the
capture cnt equalled the sum of its chart column, so it is the window total), the 7-day chart, industry { id, name } and gmvLevel.
book: shops as ranked with rank, change, expIndex, upDown, plus own (the caller's own entry as the platform sends it, null when
it sends none); reportedTotal is the platform's total (0 on the captured answer, so not a count), total is null, complete is true
only when the platform said there is no more (HasMore false). A shop or own entry that lacks a column every captured shop carried
(name, category, rank, change, exp_index), or a book_detail that is not an object, is SCHEMA_MISMATCH, never a null.
A change of 99999 next to a cnt of 0 was seen on some square cards; it looks like a "no comparison base" marker but is unproven, so
it is passed on unchanged.
An empty result means "this view answered no rows" — not that the shop has no selection-square activity. Not verified: other
windows, the book type of the other tab (搜索曝光榜), non-empty answers on other days, and the HTTP form (an empty 200 is reported
as SCHEMA_MISMATCH, never as no data).
`;

// ---- answer checks and projections, one per view ----

const isInt = Number.isInteger;

const SQUARE_ELEMENTS = Object.freeze({
    show: 'show_cnt_element', click: 'click_cnt_element', pick: 'pick_cnt_element', publishContent: 'publish_content_cnt_element',
    saleContent: 'sale_content_cnt_element', gmv: 'gmv_element',
});
const SQUARE_CHART = Object.freeze({
    showCnt: 'show_cnt', clickCnt: 'click_cnt', pickCnt: 'pick_cnt', publishContentCnt: 'publish_content_cnt', saleContentCnt: 'sale_content_cnt', gmv: 'gmv',
});

/** The 选品广场 answer: totals per element, the seven-day chart, the industry and its gmv level. */
export function squareOf(json, what) {
    const data = objectField(json, 'data', what);
    const cards = {};
    for (const [name, key] of Object.entries(SQUARE_ELEMENTS)) {
        const el = objectField(data, key, what);
        if (!isInt(el.cnt) || !isInt(el.change)) throw mismatch(what, `"${key}" has no integer cnt and change`);
        cards[name] = { cnt: el.cnt, change: el.change };
    }
    const chart = checkRows(rowsField(data, 'chart', what), 'chart', what,
        (r) => (!isText(r.date) ? 'has no "date"' : Object.values(SQUARE_CHART).every((k) => isInt(r[k])) ? null : 'has a chart column that is not an integer'));
    if (!isInt(data.industry_id) || !isText(data.industry_name) || !isInt(data.gmv_level)) {
        throw mismatch(what, '"industry_id", "industry_name" or "gmv_level" is missing or of another type');
    }
    return {
        industry: { id: data.industry_id, name: data.industry_name },
        gmvLevel: data.gmv_level,
        cards,
        chart: chart.map((r) => ({ date: isoDay(r.date), day: r.date, ...Object.fromEntries(Object.entries(SQUARE_CHART).map(([name, key]) => [name, r[key]])) })),
    };
}

/** The 概览 cards (with the platform's `overstep` text), the period and the latest day. */
export function overviewOf(json, what) {
    const data = objectField(json, 'data', what);
    const items = checkRows(rowsField(data, 'items', what), 'items', what,
        (r) => (!isInt(r.type) ? 'has no integer "type"' : !isText(r.name) ? 'has no "name"' : !isShown(r.value) ? 'has no "value"' : null));
    const period = rowsField(data, 'period', what);
    if (period.length !== 2 || !period.every(isText)) throw mismatch(what, '"period" is not the two ends of the window');
    if (!isText(data.latest_time)) throw mismatch(what, '"latest_time" is missing');
    return {
        cards: items.map((it) => cardOf(it, ['overstep'])),
        period: periodOf(period),
        latestTime: { date: isoDay(data.latest_time), raw: data.latest_time },
        mainIndustryId: sent(data.main_industry_id),
    };
}

/** The 趋势 lines: each { trendType, name, items: [{ time, date, num }] }. */
export function trendOf(json, what) {
    const data = objectField(json, 'data', what);
    const lines = checkRows(rowsField(data, 'lines', what), 'lines', what,
        (r) => (!isInt(r.trend_type) ? 'has no integer "trend_type"' : !Array.isArray(r.items) ? 'has no "items" list' : null));
    return { lines: lines.map((l, i) => ({ trendType: l.trend_type, name: blankToNull(l.name), items: trendItems(l.items, what, `lines[${i}].items`) })) };
}

/** data_module 0: bars (my shop against the compared value) and area rows with the platform's comparison texts. */
export function diagnoseOf(json, what) {
    const d = objectField(objectField(json, 'data', what), 'selection_diagnose', what);
    const bars = checkRows(rowsField(d, 'bar_items', what), 'bar_items', what, (r) => (!isText(r.name) ? 'has no "name"' : !isShown(r.value) ? 'has no "value"' : null));
    const areas = checkRows(rowsField(d, 'area_items', what), 'area_items', what, (r) => (!isText(r.name) ? 'has no "name"' : !isShown(r.value) ? 'has no "value"' : null));
    return {
        type: sent(d.type),
        bars: bars.map((r) => ({ index: sent(r.index), name: r.name, value: r.value, compareValue: sent(r.compare_value) })),
        areas: areas.map((r) => ({
            name: r.name, value: r.value, merchantCompare: sent(r.merchant_compare), selfCompare: sent(r.self_compare),
            trend: typeof r.trend === 'boolean' ? r.trend : null, desc: sent(r.desc), hover: sent(r.hover),
        })),
    };
}

/** data_module 1: the flow-diagnosis suggestions, each with its products and actions (the picture URL is left out). */
export function flowOf(json, what) {
    const d = objectField(objectField(json, 'data', what), 'selection_flow_diagnose', what);
    const suggestions = checkRows(rowsField(d, 'suggestions', what), 'suggestions', what,
        (r) => (!Array.isArray(r.product) ? 'has no "product" list' : !Array.isArray(r.action) ? 'has no "action" list' : null));
    return {
        suggestions: suggestions.map((s, i) => ({
            name: sent(s.name),
            products: checkRows(s.product, `suggestions[${i}].product`, what, (r) => (typeof r.product_id === 'string' && r.product_id !== '' ? null : 'has no product_id'))
                .map((p) => ({ productId: p.product_id, name: sent(p.name) })),
            actions: checkRows(s.action, `suggestions[${i}].action`, what, () => null).map((a) => ({ tag: sent(a.tag), tip: sent(a.tip), href: sent(a.href) })),
        })),
    };
}

/** data_module 2: the compare bars per day and the detail rows; "" compare values (no compare_id was sent) are null. */
export function compareOf(json, what) {
    const c = objectField(objectField(json, 'data', what), 'selection_merchant_compare', what);
    const bar = checkRows(rowsField(c, 'bar', what), 'bar', what, (r) => (!Array.isArray(r.items) ? 'has no "items" list' : null));
    const detail = checkRows(rowsField(objectField(c, 'detail', what), 'items', what), 'detail.items', what, (r) => (!isText(r.name) ? 'has no "name"' : null));
    const cell = (item) => ({ name: sent(item.name), tipHover: blankToNull(item.tip_hover), value: sent(item.value), compareValue: blankToNull(item.compare_value) });
    return {
        bars: bar.map((b, i) => ({
            compareItem: sent(b.compare_item),
            items: checkRows(b.items, `bar[${i}].items`, what, (r) => (!isText(r.date) ? 'has no "date"' : !partOf(r.item) ? 'has no "item" object' : null)).map((r) => ({ date: r.date, ...cell(r.item) })),
        })),
        detail: detail.map(cell),
    };
}

const shopRow = (s) => ({
    id: s.id, name: sent(s.name), category: sent(s.category), rank: sent(s.rank), change: sent(s.change), expIndex: sent(s.exp_index),
    upDown: typeof s.up_down === 'boolean' ? s.up_down : null,
});

/** The columns every captured shop of the ranking carried, and the caller's own entry; up_down is optional (absent on some shops). */
const SHOP_SHAPE = Object.freeze({ keys: ['name', 'category', 'rank', 'change', 'exp_index'] });
const OWN_SHAPE = Object.freeze({ keys: ['id', 'name', 'category', 'rank', 'change', 'exp_index'] });

/** One book answer: the shops of the list whose type is `type`, the caller's own entry and HasMore. */
export function bookPage(json, what, type = BOOK_TYPE) {
    const data = objectField(json, 'data', what);
    const lists = checkRows(rowsField(data, 'book', what), 'book', what, (r) => (!isInt(r.type) ? 'has no integer "type"' : !Array.isArray(r.shops) ? 'has no "shops" list' : null));
    const list = lists.find((l) => l.type === type);
    if (!list) throw mismatch(what, `"book" has no list of type ${type}`);
    checkRows(list.shops, 'shops', what, (r) => (isText(r.id) && r.id !== '' ? shapeProblem(r, SHOP_SHAPE) : 'has no id'));
    if (typeof data.HasMore !== 'boolean') throw mismatch(what, '"HasMore" is not true/false');
    // The caller's own entry: absent or null is "the platform sent none"; any other type, or a missing column, is a changed answer.
    if (data.book_detail !== undefined && data.book_detail !== null) {
        const problem = shapeProblem({ book_detail: data.book_detail }, { objects: { book_detail: OWN_SHAPE } });
        if (problem) throw mismatch(what, `data ${problem}`);
    }
    return { shops: list.shops, own: partOf(data.book_detail), hasMore: data.HasMore, reportedTotal: totalField(json, 'total', what) };
}

/** The window the page's 同行对比 drawer sends as time_list: 8 days before today to 2 days before today, "YYYYMMDD,YYYYMMDD". */
export function compareTimeList(today) {
    return `${compactDay(shiftDay(today, -8))},${compactDay(shiftDay(today, -2))}`;
}

// ---- the run ----

const SIMPLE = {
    square: { label: '选品广场 square', path: '/api/selectionSquareData/getSelectionSquareDataOverview', query: () => ({ cycle_time: TIME_RANGE.code, start_time: '', end_time: '' }), read: squareOf },
    overview: { label: '选品广场 overview', path: '/pc/api/operation/overview', query: () => ({ time_range: TIME_RANGE.code, data_type: '0' }), read: overviewOf },
    trend: { label: '选品广场 trend', path: '/pc/api/operation/trend', query: () => ({ time_range: TIME_RANGE.code, trend_type: '0,1', data_type: '0' }), read: trendOf },
    diagnose: { label: '选品广场 diagnose', path: '/pc/api/operation/model', query: () => ({ time_range: TIME_RANGE.code, data_module: '0' }), read: diagnoseOf },
    flow: { label: '选品广场 flow', path: '/pc/api/operation/model', query: () => ({ time_range: TIME_RANGE.code, data_module: '1' }), read: flowOf },
    compare: { label: '选品广场 compare', path: '/pc/api/operation/model', query: (today) => ({ time_list: compareTimeList(today), data_module: '2' }), read: compareOf },
};

/** The query of one book request (the page's key order). */
export function bookQuery(square, page) {
    return { time_range: TIME_RANGE.code, Page: String(page), PageSize: String(BOOK_PAGE_SIZE), type: String(BOOK_TYPE), main_industry_id: String(square.industry.id), level: String(square.gmvLevel) };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = viewOption(opts, VIEWS, 'square');
    const views = view === 'all' ? ALL_VIEWS : [view];
    const wantsBook = views.includes('book');
    if (!wantsBook && (opts.limit !== undefined || opts['max-pages'] !== undefined)) {
        throw usageError('--limit and --max-pages apply to the book ranking only (use --view book or --view all)');
    }
    // One page of the ranking by default: it can hold many thousands of shops.
    const paging = listOptions({ ...opts, 'max-pages': opts['max-pages'] ?? '1' }, { defaultPageSize: BOOK_PAGE_SIZE, maxPageSize: BOOK_PAGE_SIZE });
    const today = beijingDate(0, (ctx.now ?? Date.now)());
    const t = await makeTransport(site, opts, ctx);
    try {
        const result = { site: site.id, command: 'data-selection', view, timeRange: TIME_RANGE, requests: {} };
        let square = null;
        for (const name of views) {
            if (name === 'book') continue;
            const spec = SIMPLE[name];
            const query = spec.query(today);
            const json = await readJson(t, site, buildRequest({ site, path: spec.path, query }), { what: spec.label });
            const shaped = spec.read(json, spec.label);
            if (name === 'square') square = shaped;
            result.requests[name] = query;
            result[name] = opts.raw ? { response: json } : shaped;
        }
        if (wantsBook) {
            if (!square) {
                // The page asks the square first and ranks within its industry and level.
                const spec = SIMPLE.square;
                const json = await readJson(t, site, buildRequest({ site, path: spec.path, query: spec.query() }), { what: spec.label });
                square = spec.read(json, spec.label);
                result.requests.square = spec.query();
            }
            if (square.industry.id <= 0) {
                throw new DyError('NO_INDUSTRY', '选品广场 book: the square names no industry (industry_id is not positive), so no ranking request was sent',
                    { hint: 'The page asks for the ranking only when the square answer carries an industry; this is not an empty ranking.' });
            }
            let hasMore = null;
            let own = null;
            let reportedTotal = null;
            let seen = 0;
            const list = await readList({
                name: '选品广场 同行店铺榜', ...paging, firstPage: 1,
                readPage: async (page) => {
                    const what = `选品广场 book page ${page}`;
                    const query = bookQuery(square, page);
                    const json = await readJson(t, site, buildRequest({ site, path: '/pc/api/operation/book', query }), { what });
                    const answer = bookPage(json, what);
                    if (page === 1) result.requests.book = query;
                    seen += answer.shops.length;
                    hasMore = answer.hasMore;
                    if (page === 1) own = opts.raw ? partOf(json.data.book_detail) : answer.own && shopRow(answer.own);
                    reportedTotal = answer.reportedTotal;
                    // HasMore decides, not the page length or the platform's total (0, not a count). The pager gets a lower bound while the
                    // platform says there is more (seen + 1: a short page does not end the read) and the exact count once it says there is
                    // not; neither number is reported.
                    return { list: answer.shops, total: answer.hasMore ? seen + 1 : seen };
                },
                rowKey: (s) => s.id,
                project: opts.raw ? null : shopRow,
            });
            result.book = { reportedTotal, ...list, total: null, complete: list.complete && hasMore === false, own };
        }
        return { result };
    } finally {
        t.close();
    }
}
