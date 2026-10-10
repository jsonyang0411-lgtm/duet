// The two date pickers of the 罗盘 结算分析 page (/shop/settlement-analysis), named for the shared picker code (picker-window.mjs): the six 结算 commands `compass settlement`, `settlement-overview`,
// `settlement-trend`, `settlement-breakdown`, `settlement-ads` and `settlement-ad-items` take their window from the picker of the page section their request belongs to, read from the picker's configuration
// and not computed from the clock. This module holds the two pickers and their evidence and nothing else: the request, the window, the note and the failures are picker-window.mjs's and date-windows.mjs's
// (PICKER_ENDPOINTS), the same code every other converted command goes through.
//
// WHY: at 02:38 on 2026-10-10 (read only, page transport, the main window; its facts file of that night, compass-night-windows-facts.md, kept outside the repository, section 2) the six commands each answered
// st 100008 「日期校验失败」 with no arguments, because each had sent a window ending "yesterday" (2026-10-09, computed from the clock) and the platform refuses a window that ends after its last day
// with data, which at that hour was the day before (the 38 data_range_v2 configurations read at 02:44 said 2026-10-08, but for one, the live list's, which said 2026-10-09). This page does not ask data_range_v2.
//
// WHAT THE 结算分析 PAGE DOES (grade A for the requests, from the capture settlement.json of 2026-09-28; grade B for what the page code does with them): the page is the one of the 36 page captures in the
// compass evidence directory whose date pickers ask GET /compass_api/config_center/date_range_v3 - two requests, records 62 and 68, before its dated data requests (94 on), with the query key scene_key (and
// the _lid and signature parameters the page's SDK adds) and the headers x-e2e-platform: compass and Agw-Js-Conv: str; the capture has no data_range_v2 request, and no other of the 36 captures has a
// date_range_v3 request (counted per capture on 2026-10-10). The two scene_key values are the two scene keys the page code names - record 62 is trade_shop_trade_income_expense_overview, record 68
// trade_income_expense_ad_analysis (compared against the capture as equal / not equal; no value of a capture was printed). The page code (transaction/static/js/7897.3717e506.js @530418, the date picker's
// unified date-range call): when the scene's API switch dateRangeV3 is on it asks date_range_v3 with { scene_key: <the picker's data_type, its bizType or else the scene's key> }, and hands the answer's `data`
// on as { max_date, current_date, data_range_map, activity_info, common_use_type, no_common_use_type } - the fields of a data_range_v2 answer; otherwise it asks data_range_v2 with { data_type }. The
// answers in the capture have those fields (presence and types checked, no value printed), with an entry of its own for 近7天 (21) and one for 近30天 (23), the 21 entry equal to the window the page's data
// requests then carried (2026-09-21 … 2026-09-27) and max_date the last of those days. So the picker's rule (date-windows.mjs quickWindowOf: the date type's own range when it sets both dates, otherwise
// the days ending max_date) applies to this answer as it is; only the request differs.
//
// WHICH COMMAND FOLLOWS WHICH PICKER: the page has TWO pickers, one per scene (shop_settlement_analysis.b85ea8fd.js). Both defaulted to 近7天 in the capture and every data request carried the same window, so the
// capture itself does not tell the two apart - the page code does.
//   OVERVIEW_PICKER, the 收支概览 section's (storageKey trade_settlement_financial_summary_date, @125317), whose value the section's context keeps as dateValue (@100139, @120004): `settlement` (the module
//     income_expense_index_v3, @137343), `settlement-overview` (overview/index_card, @114743), `settlement-trend` (overview/index_trend, @64068) and `settlement-breakdown` (overview/pie_chart, @64877).
//   AD_PICKER, the 投放分析 section's (storageKey ad_cost_analysis_date, @49627), whose value is the form's date_info: `settlement-ads` (ad_analysis/index_card, @12749) and `settlement-ad-items`
//     (ad_analysis/item_list, @2175).
//
// How a command uses it: it names its picker (`export const PICKER = OVERVIEW_PICKER` or `AD_PICKER`) and, once it has its transport, calls picker-window.mjs pickerWindow(t, site, ctx, PICKER, 'last7', LABEL) in
// place of pageWindow('last7', todayOf(ctx)): ONE read of the configuration (GET date_range_v3 with scene_key and both headers - date-windows.mjs PICKER_ENDPOINTS has the request), alone, before any request of
// its own; one note on stderr ([WINDOW_NOT_YESTERDAY]) when the window does not end yesterday; the result's window carries latestDate, endsYesterday and from (common.mjs windowResult). A configuration that cannot be
// read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the data request, with its own error: nothing falls back to "yesterday" and nothing is retried.
//
// SEEN LIVE (2026-10-10, page transport, read only; the main window's facts file of that night, section 5, and its live results of that night, both kept outside the repository): the configurations of BOTH scenes were read once at 03:46 on 2026-10-10
// (`dy api --execute`, one GET each, the header Agw-Js-Conv: str alone): st 0, the fields of a data_range_v2 answer, max_date 2026-10-08, data_range_map keys 2-8, 20, 21, 22, 23, 24 and 29 - an entry of its own for 近1天 (20), 2026-10-08 … 2026-10-08, which the
// data_range_v2 answers of 02:44 did not have -, 21 = 2026-10-02 … 2026-10-08 and 23 = 2026-09-09 … 2026-10-08, max_range 0. The six commands were then run once each with the configuration read first, at 04:06 the same night (no arguments): exit 0, with the window
// of their picker, accepted by the platform on their endpoints, which had answered the clock's window with st 100008 at 02:38 and still at 03:48 (before they were converted).
// Every run of the six with the configuration read first was made on 2026-10-10. The daytime sweeps of that day (07:47 and 09:14, docs/VALIDATION.md sections 49 and 50) did not show the six alike, so what they showed is
// told in each command's own header, not here: at 09:14 the picker of settlement, settlement-overview, settlement-trend and settlement-breakdown had yesterday's data (a window that ends yesterday, no note); the picker of
// settlement-ads and settlement-ad-items still ended the day before. NOT SEEN: for settlement-ads and settlement-ad-items the daytime form (a window that ends yesterday); for all six, other days and the HTTP form of the
// configuration read.

/** The 收支概览 section's picker (the page's income / expense overview: the 收支指标 cards, the trend and the structure chart): GET date_range_v3 with this scene_key. */
export const OVERVIEW_PICKER = Object.freeze({ endpoint: 'date_range_v3', sceneKey: 'trade_shop_trade_income_expense_overview' });
/** The 投放分析 section's picker (the page's ad analysis: the 广告消耗 card and the table of videos): GET date_range_v3 with this scene_key. */
export const AD_PICKER = Object.freeze({ endpoint: 'date_range_v3', sceneKey: 'trade_income_expense_ad_analysis' });
