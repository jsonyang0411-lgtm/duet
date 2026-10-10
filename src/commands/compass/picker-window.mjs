// The window a 罗盘 command sends is the window its PAGE's date picker would send — read from the picker's configuration, not computed from the clock.
//
// SEEN LIVE (2026-10-10, read only, page transport, the main window; its facts file of that night, compass-night-windows-facts.md, kept outside the repository, sections 1 and 2): at 02:38 every 罗盘 read command
// was run once with no arguments; 48 of the 107 answered st 100008 「日期校验失败」, because
// each had sent a window ending "yesterday" (2026-10-09, computed from the clock: common.mjs pageWindow, market-common.mjs last7Days) and the platform refuses a window that ends after its last day with
// data, which at that hour was the day before. The same night's configurations (`compass date-windows`, 02:44, 38 picker / page pairs) all said max_date 2026-10-08 (one, the live list's, 2026-10-09), with the
// same twelve data_range_map keys (2 3 4 5 6 7 8 21 22 23 24 29): an entry for 近7天 and one for 近30天 that are exactly the 7 / 30 days ending max_date, none for 近1天. `compass product-list`, which reads
// the configuration first (product-list.mjs), was run at 02:34 the same night and worked (the main window's report): window 2026-10-02 … 2026-10-08, complete.
//
// What the pages do (grade A for the request: 31 of the 37 captured pages have a data_range_v2 request — date-windows.mjs; in the three captures this module's worked examples are built on —
// business-part.json, aftersales.json, card-list.json, re-read for this module — the configuration request comes before the page's first data request: record 94 against 139, 70 against 90, 93
// against 102; grade B for the rest, from the page code as date-windows.mjs cites it): the date picker sends GET /compass_api/config_center/data_range_v2 with { data_type: <its bizType>, path:
// window.location.pathname }, and for 近1天 / 近7天 / 近30天 (date types 20 / 21 / 23) takes the configuration's own range for the type when it sets both dates, otherwise the 1 / 7 / 30 days
// ending max_date (compass_cooperation 444.cf893708.js @794, merchandise 452.50e6b389.js @6226 — the rule is date-windows.mjs quickWindowOf). The page asks for its data with that window. A command
// that names its page's picker does the same, in the same order: ONE read of the configuration, alone, before any of its own requests; the window follows; one note on stderr says so when the
// window does not end yesterday. Nothing falls back to "yesterday": a configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the
// run before any other request, with its own error, and nothing is retried.
//
// How a command uses it
//   - It names the picker: { biz, path } — biz is the picker's bizType (what the page sends as data_type), path the page's pathname. Two captured requests carried data_type alone (path null; an omitted
//     path is a TypeError, not a guess); `headers` ([[name, value]]) names the headers a picker's captured request carried when they are not the usual one, Agw-Js-Conv: str (date-windows.mjs configRequest).
//     A page whose picker asks a sibling of data_range_v2 names that endpoint: { endpoint: 'date_range_v3', sceneKey } (the 结算 page's two pickers) or { endpoint: 'live_rank/data_range', biz, path } (the live
//     rank board); date-windows.mjs PICKER_ENDPOINTS has the three requests as captured, and a picker that does not fit its endpoint is a TypeError before anything is sent.
//   - A command that runs through a shared runner (analysis-common.mjs runRead / runList / runParts, market-common.mjs runWindowList / runRankBoard) puts `picker` in its spec, and the runner does the rest.
//   - A command that computes its window itself calls pickerWindow once it has its transport, in place of pageWindow(kind, todayOf(ctx)) / last7Days(today), and reports the window with
//     common.mjs windowResult (which then adds latestDate, endsYesterday and from) or, for an output of its own, `...pickerFields(w)`.
//   - Kind today (实时, date type 1) never reads a configuration and stays the clock's: pickerWindow answers pageWindow('today') and sends nothing. A runner spec that names a picker with window today
//     (or with no window) is the command's bug and a TypeError before anything is opened.
//
// SEEN LIVE (2026-10-10, read only; the same facts file, sections 4 and 5): with the configuration read first, `compass product-list` at 02:34 (exit 0, the one note, the window 2026-10-02 … 2026-10-08, complete) and, at 03:11 the
// same night, the three commands this module's worked examples are - `compass trade`, `compass aftersales-handling` and `compass card-list` (page 1 only) - each exit 0 with the window the configuration gave, ending its
// max_date, the one note, accepted by the platform on its own endpoint (each had answered st 100008 at 02:38 with the clock's window). Over HTTP, without the page signature, the configuration of the shop_product_list
// picker was read at 02:56 (`compass date-windows --transport http` answered it, and `compass product-list --transport http` read it and page 1 after it). The configurations of date_range_v3 (both scene keys) and of live_rank/data_range were read at 03:46.
// At 05:22 the same night, on the tree with every converted command merged, the 罗盘 read commands were each run once with default arguments (the six that need an id with one taken from the run's own outputs;
// docs/VALIDATION.md section 48): each command that reads a picker's configuration in its default form answered, exit 0, with the window the configuration gave (ending 2026-10-08) and its one note - the 结算 commands and
// ad-material-rank on date_range_v3 and rank-live on live_rank/data_range among them. Not run that way: a use that is not the default (core-index --date-type 20, refund --days 1 or 30, any filter or option) and the
// list read follow-product / unfollow-product make before their write.
// SEEN LIVE in the daytime (2026-10-10, read only, page transport, default arguments, the six that need an id with one taken from the sweep's own outputs; docs/VALIDATION.md sections 49, 50 and 51): the 罗盘 read commands
// were run again, each once, in three sweeps that began at 07:47, at 09:14 and at 15:34 (category-price-products not in the first: the script gave it no price band, a local usage error, nothing sent; the third ran the 37
// commands whose picker had not published yesterday's data at 09:14), and every command that was run exited 0. The pickers published yesterday's data at very different hours: the 商品列表 picker's (shop_product_list) between
// 07:36 and 07:46, the 交易 pickers' between 08:21 and 09:02; the 售后 (shop_promise_after_sale_analysis) and 搜索 (compass_search_core_data) pickers still named 2026-10-08 when read every 15 minutes from 09:18 until 11:03:53,
// and named 2026-10-09 at 15:34 (they were not read between those two). Of the 79 commands that take their window from a page's date picker, 11 had a window that ends yesterday (2026-10-09) and no note at 07:47:
// card-list, live-review, product-flow-conversion, product-flow-funnel, product-flow-loss, product-flow-loss-card, product-flow-overview, product-flow-sources, product-flow-trend, product-list, rank-live; 42 had at 09:14
// (those 11 among them); the other 37 still had a window ending 2026-10-08 (the day before yesterday) and the one note at 07:47 and at 09:14, and a window that ends yesterday and no note at 15:34: ad-material-rank,
// aftersales-core, aftersales-handling, aftersales-operators, aftersales-products, aftersales-tips, competitor-mine, core-crowd, crowd-compare, customer-core, customer-intent-detail, customer-intent, customer-staff,
// customer-tips, rank-shop-benchmark, rank-shop, rank-video, search-overview, search-terms, search-trend, settlement-ad-items, settlement-ads, talent-audience, talent-list, talent-overview, talent-search,
// video-after-watch-counts, video-after-watch, video-authors, video-core, video-distribution, video-flow-source, video-list, video-products, video-supply, video-top, video-trend. So the daytime form (the window ends
// yesterday and no note is written) was seen for all 79 commands on 2026-10-10: for 11 at 07:47 and again at 09:14, for the other 31 of the 42 at 09:14, for the other 37 at 15:34. The header and the help of each of the 79
// commands name their daytime sweeps.
// NOT SEEN: other days than 2026-10-10, pages after the first of a list, what the answers held against the page's display, and the HTTP form of any other picker's read. Which picker belongs to which request on a page with
// several (the pages for 商品卡流量, the 商品榜 pages, 搜索, 短视频 › 自营) is each command's own evidence.

import { readJson } from '../../read.mjs';
import { PAGE_WINDOWS, mismatch, pageWindow, todayOf, yesterdayOf } from './common.mjs';
import { checkPicker, configRequest, quickWindowOf } from './date-windows.mjs';

/** The relative kinds a picker has a rule for: common.mjs pageWindow's yesterday (近1天, date type 20), last7 (近7天, 21) and last30 (近30天, 23). 实时 (today, date type 1) is not one of them. */
export const PICKER_KINDS = Object.freeze(['yesterday', 'last7', 'last30']);

/**
 * The date configuration of `picker` read once — one GET on `t` for `site`, through readJson, of the endpoint the picker names (data_range_v2 unless it names date_range_v3 or live_rank/data_range:
 * date-windows.mjs PICKER_ENDPOINTS), `what` "<label> date configuration (<endpoint>)" — and the window the picker
 * takes from it for `kind`: { kind, dateType, dateTypeName, begin, end, latestDate, from }. dateType is the page's date_type as a query sends it ('20' | '21' | '23'), begin / end are Beijing
 * days, latestDate is the configuration's last day with data (null when it names none), `from` says which part of the configuration gave the window ("data_range_map 21", "max_date − 6 days",
 * "max_date"). A configuration that gives no window — no last day with data and no range of its own for the type: the page would have no date to ask with — is SCHEMA_MISMATCH. Any failure of the
 * read (an error of the platform, a wall, a login answer, another shape) is thrown as it is; nothing is retried. `label` leads the messages: the command's own words for what it reads.
 * The clock plays no part, and this reports nothing on stderr: notePickerWindow does that.
 */
export async function readPickerWindow(t, site, picker, kind, label) {
    if (!PICKER_KINDS.includes(kind)) {
        throw new TypeError(kind === 'today' ? 'a today (实时) window reads no date configuration: it stays the clock\'s' : `unknown window kind ${String(kind)}`);
    }
    const endpoint = checkPicker(picker);
    const w = PAGE_WINDOWS[kind];
    const what = `${label} date configuration (${endpoint.name})`;
    const json = await readJson(t, site, configRequest(site, picker), { what });
    const picked = quickWindowOf(json, Number(w.dateType), w.days, what);
    if (picked === null) {
        throw mismatch(what, `the configuration has no last day with data (max_date is 0) and no range of its own for ${w.name}, so the page would have no date to ask with`);
    }
    return { kind, dateType: w.dateType, dateTypeName: w.name, begin: picked.begin, end: picked.end, latestDate: picked.latestDate, from: picked.from };
}

/**
 * The window does not end yesterday (Beijing; the injected clock of a test, ctx.now, else the real one): one note on stderr through ctx.note — most often because the platform has not got
 * yesterday's data yet (the early hours), which is the platform's last day with data and not a fault; the window is what the page's picker takes. Answers the window with `endsYesterday` set —
 * the form common.mjs windowResult reports. The words are product-list's [WINDOW_NOT_YESTERDAY] note, with `label` for the command.
 */
export function notePickerWindow(ctx, label, window) {
    const yesterday = yesterdayOf(ctx);
    const endsYesterday = window.end === yesterday;
    if (!endsYesterday) {
        const has = window.latestDate === null ? 'the date configuration names no last day with data' : `the platform has data up to ${window.latestDate}`;
        const why = window.end < yesterday ? `yesterday's data (${yesterday}) is not ready yet` : `it ends after yesterday (${yesterday})`;
        ctx?.note?.(`[WINDOW_NOT_YESTERDAY] ${label}: ${has}; the ${window.dateTypeName} window is ${window.begin} … ${window.end} — ${why}`);
    }
    return { ...window, endsYesterday };
}

/**
 * The window of a command for `kind` — yesterday | last7 | last30 (the picker's) or today (the clock's) — in one call: read the picker's configuration (readPickerWindow: one request, alone), note
 * (notePickerWindow), answer { kind, dateType, dateTypeName, begin, end, latestDate, from, endsYesterday }. A command that makes its own transport calls this first, before every request of its own,
 * where it used to call pageWindow(kind, todayOf(ctx)) / last7Days(today); kind today answers the clock's window and sends nothing.
 */
export async function pickerWindow(t, site, ctx, picker, kind, label) {
    if (kind === 'today') return pageWindow('today', todayOf(ctx));
    return notePickerWindow(ctx, label, await readPickerWindow(t, site, picker, kind, label));
}
