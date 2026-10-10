// `compass aftersales-operators`: the shop's after-sales handlers (operators) ranked by their case counts over the last 30 days — 罗盘 体验 › 售后分析 › 售后明细 (page
// /shop/service/aftersales-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28, two identical captures): GET /compass_api/shop/promise/after_sale_analysis/detail_operator
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending the last day the platform has data for - yesterday on the capture's day), activity_id "", is_asc false,
//   page_no, page_size 5. Only these values have been seen sent, so no sort or window option is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 售后分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_after_sale_analysis and path /shop/service/aftersales-analysis before it asks this table (capture aftersales.json, 2026-09-28: the configuration at record 70, the two
// identical table requests at 85 and 87; the page code feeds the table - async/7861.03e08dfd.js, GET detail_operator through module 52756 (async/606.cbd892b2.js) with apiParams = the page
// context's commonParams - from the page's one picker - promise-common.mjs has the evidence for both pages, the sections that read the picker's window and the picker's rule), and the
// picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 30 days ending yesterday by
// the clock; at 02:38 on 2026-10-10 that was refused: `dy compass aftersales-operators` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘售后处理人明细 page 1: st <digits> — 日期校验失败
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days
// before the day). It now reads the configuration first and alone (picker-window.mjs, through runList's spec.picker: one GET, the picker's own request) and takes the window from it: the
// configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on
// stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a
// login that is gone 77, another shape) ends the run before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE: this command with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept
// outside the repository, the service section): exit 0, two requests (the configuration, page 1 - the default run reads page 1 only), 近30天 2026-09-09 … 2026-10-08 - the platform's last day
// with data was then 2026-10-08 - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); a page after the first; the HTTP form of the configuration read.
//
// Answer contract (seen 2026-09-28, page 1 holding the only row): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size,
//   total } } — rows at the top level. A row's columns are FLAT value cells, cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } }: operator_name (text),
//   aftsale_cnt, rfnd_only_aftsale_cnt, return_rfnd_cnt, rfsd_aftsale_cnt, shop_blamed_aftsale_cnt (unit 5, count), aftsale_rfsd_rate, shop_blamed_rate (unit 4, a fraction),
//   rfnd_only_selfdur and return_rfnd_selfdur (unit 5 HERE — the same names are unit 2, TIME, on the after-sales core card; the number is passed on unconverted with its own code).
//   meta lists the ten columns in the page's order. What each column counts is read from its name (rfsd = refused, shop_blamed = attributed to the shop): not established.
//
// Not seen: a page after the first, an empty list, a cell of unit 6 in a row. HTTP form: not yet checked (the configuration read first included).

import { CONV_HEADERS, LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatNumber, flatText, listHelp, mismatch, runList } from './analysis-common.mjs';
import { windowQuery } from './common.mjs';
import { AFTERSALES_PICKER } from './promise-common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/detail_operator';
export const PAGE_SIZE = 5;
export const COLUMNS = Object.freeze(['aftsale_cnt', 'rfnd_only_aftsale_cnt', 'rfnd_only_selfdur', 'return_rfnd_cnt', 'return_rfnd_selfdur', 'rfsd_aftsale_cnt', 'aftsale_rfsd_rate', 'shop_blamed_aftsale_cnt', 'shop_blamed_rate']);
const WHAT = '罗盘售后处理人明细';
/** The date picker of the page this command reads (售后分析, /shop/service/aftersales-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = AFTERSALES_PICKER;

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass aftersales-operators — 罗盘 售后分析: the after-sales handlers and their case counts, last 30 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone, once for the whole listing) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
Ordered as the platform answers with is_asc false — the only values seen sent to this endpoint, so no sort or other window is offered. One request per page, the configuration before the first.
Each row: operatorName and metrics — { value, unit, unitCode } for aftsale_cnt, rfnd_only_aftsale_cnt, return_rfnd_cnt, rfsd_aftsale_cnt, shop_blamed_aftsale_cnt (count),
aftsale_rfsd_rate, shop_blamed_rate (a fraction) and rfnd_only_selfdur, return_rfnd_selfdur (coded unit 5 = count on this table although the core card codes the same names as
time: the platform's number is passed on unconverted, so read them together with their code). A cell of unit none has value null, never 0. What each column counts is read from
its name only. total is the platform's own count.
Seen live (03:48 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the configuration,
page 1 - page 1 only, as the default run reads) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, an empty list, the durations' unit, other days than that run, the HTTP form (the configuration read included).
`;

const nameOf = (row) => row?.cell_info?.operator_name?.operator_name_value?.value?.value_str;

/** One page of the list, checked against the contract above. Exported for tests. */
export function operatorPage(json, what = WHAT) {
    const page = flatIn(json, what, { id: nameOf, idName: 'operator name', paged: true, meta: true });
    for (const c of ['operator_name', ...COLUMNS]) if (!page.meta.some((m) => m.index_name === c)) throw mismatch(what, `"meta" does not name the column ${c}`);
    return page;
}

/** One row as documented in the help. Exported for tests. */
export function operatorRow(row) {
    return { operatorName: flatText(row, 'operator_name', WHAT), metrics: Object.fromEntries(COLUMNS.map((c) => [c, flatNumber(row, c, WHAT)])) };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'aftersales-operators', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last30', picker: PICKER, headers: CONV_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', is_asc: 'false', page_no: String(page), page_size: String(pageSize) }),
        readPage: operatorPage,
        rowKey: (row) => nameOf(row),
        project: operatorRow,
    });
}
