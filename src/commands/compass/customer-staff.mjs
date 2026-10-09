// `compass customer-staff`: the shop's customer-service staff with their conversation figures over the last 30 days — 罗盘 体验 › 客服分析 › 客服明细 (page
// /shop/service/customer-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/customer_analysis/customer_detail_list
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", is_asc false, page_no, page_size 10. Only these values have been seen
//   sent, so no sort or window option is offered.
//
// Answer contract (seen 2026-09-28, page 1 holding the only row): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size, total } } —
//   FLAT value cells, cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } }: customer_id and customer_name (text: the staff member's id and name — these are the
//   shop's own staff, not buyers), online_days, manual_conv_cnt, un_serv_conv_cnt, avg_reply_dur, valid_convcmnt_cnt, unsatisfied_convcmnt_cnt, unsatisfied_cmnt_cate1…7_convcmnt_cnt (all
//   unit 5, count — avg_reply_dur too, although the core card codes the same kind of figure as unit 2, TIME) and unsatisfied_convcmnt_rate (unit 4, a fraction). meta lists the sixteen
//   columns in the page's order. What the seven unsatisfied categories are is not established (the page's labels are in meta).
//
// Not seen: a page after the first, an empty list, a cell of unit 6 in a row. HTTP form: not yet checked.

import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatNumber, flatText, listHelp, mismatch, needId, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/customer_detail_list';
export const PAGE_SIZE = 10;
export const COLUMNS = Object.freeze([
    'online_days', 'manual_conv_cnt', 'un_serv_conv_cnt', 'avg_reply_dur', 'valid_convcmnt_cnt', 'unsatisfied_convcmnt_rate', 'unsatisfied_convcmnt_cnt',
    'unsatisfied_cmnt_cate1_convcmnt_cnt', 'unsatisfied_cmnt_cate2_convcmnt_cnt', 'unsatisfied_cmnt_cate3_convcmnt_cnt', 'unsatisfied_cmnt_cate4_convcmnt_cnt',
    'unsatisfied_cmnt_cate5_convcmnt_cnt', 'unsatisfied_cmnt_cate6_convcmnt_cnt', 'unsatisfied_cmnt_cate7_convcmnt_cnt',
]);
const WHAT = '罗盘客服明细';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass customer-staff — 罗盘 客服分析: the customer-service staff and their conversation figures, last 30 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); ordered as the platform answers with is_asc false — the only values seen sent to this
endpoint, so no other is offered.
Each row: customerId and customerName (the shop's own staff member) and metrics — { value, unit, unitCode } for online_days, manual_conv_cnt, un_serv_conv_cnt, avg_reply_dur,
valid_convcmnt_cnt, unsatisfied_convcmnt_cnt and the seven unsatisfied_cmnt_cate*_convcmnt_cnt (all coded count — avg_reply_dur too: the platform's number is passed on unconverted, read
it with its code) and unsatisfied_convcmnt_rate (a fraction). A cell of unit none has value null, never 0. What the seven categories are is not established (the page's labels are in the
answer's meta; --raw keeps them). total is the platform's own count.
Not verified: the page's display, pages after the first, an empty list, the durations' unit, the HTTP form.
`;

const idOf = (row) => row?.cell_info?.customer_id?.customer_id_value?.value?.value_str;

/** One page of the list, checked against the contract above. Exported for tests. */
export function staffPage(json, what = WHAT) {
    const page = flatIn(json, what, { id: idOf, idName: 'customer id', paged: true, meta: true });
    for (const c of ['customer_id', 'customer_name', ...COLUMNS]) if (!page.meta.some((m) => m.index_name === c)) throw mismatch(what, `"meta" does not name the column ${c}`);
    return page;
}

/** One row as documented in the help. Exported for tests. */
export function staffRow(row) {
    return {
        customerId: needId(flatText(row, 'customer_id', WHAT), WHAT, 'customer_id'), customerName: flatText(row, 'customer_name', WHAT),
        metrics: Object.fromEntries(COLUMNS.map((c) => [c, flatNumber(row, c, WHAT)])),
    };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'customer-staff', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last30', headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', is_asc: 'false', page_no: String(page), page_size: String(pageSize) }),
        readPage: staffPage,
        rowKey: idOf,
        project: staffRow,
    });
}
