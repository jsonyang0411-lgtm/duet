// `compass aftersales-operators`: the shop's after-sales handlers (operators) ranked by their case counts over the last 30 days — 罗盘 体验 › 售后分析 › 售后明细 (page
// /shop/service/aftersales-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28, two identical captures): GET /compass_api/shop/promise/after_sale_analysis/detail_operator
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", is_asc false, page_no, page_size 5. Only these values have
//   been seen sent, so no sort or window option is offered.
//
// Answer contract (seen 2026-09-28, page 1 holding the only row): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size,
//   total } } — rows at the top level. A row's columns are FLAT value cells, cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } }: operator_name (text),
//   aftsale_cnt, rfnd_only_aftsale_cnt, return_rfnd_cnt, rfsd_aftsale_cnt, shop_blamed_aftsale_cnt (unit 5, count), aftsale_rfsd_rate, shop_blamed_rate (unit 4, a fraction),
//   rfnd_only_selfdur and return_rfnd_selfdur (unit 5 HERE — the same names are unit 2, TIME, on the after-sales core card; the number is passed on unconverted with its own code).
//   meta lists the ten columns in the page's order. What each column counts is read from its name (rfsd = refused, shop_blamed = attributed to the shop): not established.
//
// Not seen: a page after the first, an empty list, a cell of unit 6 in a row. HTTP form: not yet checked.

import { CONV_HEADERS, LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatNumber, flatText, listHelp, mismatch, runList } from './analysis-common.mjs';
import { windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/detail_operator';
export const PAGE_SIZE = 5;
export const COLUMNS = Object.freeze(['aftsale_cnt', 'rfnd_only_aftsale_cnt', 'rfnd_only_selfdur', 'return_rfnd_cnt', 'return_rfnd_selfdur', 'rfsd_aftsale_cnt', 'aftsale_rfsd_rate', 'shop_blamed_aftsale_cnt', 'shop_blamed_rate']);
const WHAT = '罗盘售后处理人明细';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass aftersales-operators — 罗盘 售后分析: the after-sales handlers and their case counts, last 30 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); ordered as the platform answers with is_asc false — the only values seen sent to this
endpoint, so no other is offered.
Each row: operatorName and metrics — { value, unit, unitCode } for aftsale_cnt, rfnd_only_aftsale_cnt, return_rfnd_cnt, rfsd_aftsale_cnt, shop_blamed_aftsale_cnt (count),
aftsale_rfsd_rate, shop_blamed_rate (a fraction) and rfnd_only_selfdur, return_rfnd_selfdur (coded unit 5 = count on this table although the core card codes the same names as
time: the platform's number is passed on unconverted, so read them together with their code). A cell of unit none has value null, never 0. What each column counts is read from
its name only. total is the platform's own count.
Not verified: the page's display, pages after the first, an empty list, the durations' unit, the HTTP form.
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
        command: 'aftersales-operators', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last30', headers: CONV_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', is_asc: 'false', page_no: String(page), page_size: String(pageSize) }),
        readPage: operatorPage,
        rowKey: (row) => nameOf(row),
        project: operatorRow,
    });
}
