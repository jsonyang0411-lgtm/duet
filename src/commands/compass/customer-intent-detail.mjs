// `compass customer-intent-detail`: the second level of the customer-service intents — how the manual conversations (人工会话量) split into the platform's sub-intents over the last
// 30 days — 罗盘 体验 › 客服分析 › 意图明细 (page /shop/service/customer-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28, the first of two drill-down captures): GET /compass_api/shop/promise/customer_analysis/detail_intent
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", customer_type 1, first_intent_name 人工会话量 (the page's own
//   label of the first-level intent it drilled into — the label of manual_conv_cnt on the core card), intent_type 2, page_no, page_size 10. The second capture (intent_type 3 with
//   second_intent_name 全部) is the third level and is not offered: only the first drill-down is. No other first_intent_name has been seen, so none is offered.
//
// Answer contract (seen 2026-09-28, page 1 holding the only rows): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size,
//   total } }. A row: intent_name (a flat text cell, intent_name_value), manual_conv_cnt (a metric cell, manual_conv_cnt_index_values: value unit 5, value_ratio unit 4, out_period_ratio
//   unit 6 no value) and manual_conv_cnt_value_ratio (a metric cell whose value is unit 4: the share). meta lists the three columns.
//   THE FIRST ROW IS A SUMMARY ROW: its intent_name is 「全部」 (the label the page itself sends as second_intent_name for "all"), its count equalled the sum of the other rows' and
//   its share was 1. The answer's total counted the OTHER rows only (total 5 with 6 rows shown), so the summary row is set aside — at most one — and reported as `summary`, and only
//   the remaining rows are compared with the total and listed in `rows`.
//
// Not seen: a page after the first, an empty list, another first-level intent or level. HTTP form: not yet checked.

import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatMetric, flatText, listHelp, mismatch, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/detail_intent';
export const PAGE_SIZE = 10;
export const FIRST_INTENT = '人工会话量';
const WHAT = '罗盘客服意图明细';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass customer-intent-detail — 罗盘 客服分析: the sub-intents of the manual conversations, last 30 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time), customer_type 1, the drill-down into 人工会话量 (first_intent_name, intent_type 2) — the
only values seen sent for this level, so no other is offered.
Each row: intentName (the platform's text), manualConvCnt { value (count), unit, unitCode, lastValue, changeRatio, share, benchmark } and share (the row's
manual_conv_cnt_value_ratio, a fraction). The platform pins a summary row 「全部」 on top of the list (its count is the total of the others): it is returned as \`summary\`
(from the first page) and is not one of the rows. A cell of unit none has value null, never 0. total is the platform's own count of the rows without the summary.
Not verified: the page's display, pages after the first, an empty list, other intents and levels, the HTTP form.
`;

export const SUMMARY_NAME = '全部';
const nameOf = (row) => row?.cell_info?.intent_name?.intent_name_value?.value?.value_str;

/** One page of the list, checked against the contract above; the pinned 「全部」 row is stored in kept.summary (first page). Exported for tests. */
export function intentPage(json, what = WHAT, kept = {}) {
    const page = flatIn(json, what, { id: nameOf, idName: 'intent name', paged: true, meta: true, pinned: (row) => nameOf(row) === SUMMARY_NAME });
    for (const c of ['intent_name', 'manual_conv_cnt', 'manual_conv_cnt_value_ratio']) if (!page.meta.some((m) => m.index_name === c)) throw mismatch(what, `"meta" does not name the column ${c}`);
    if (page.pinned.length === 1 && kept.summary === undefined) kept.summary = intentRow(page.pinned[0]);
    return page;
}

/** One row as documented in the help. Exported for tests. */
export function intentRow(row) {
    const share = flatMetric(row, 'manual_conv_cnt_value_ratio', WHAT);
    return { intentName: flatText(row, 'intent_name', WHAT), manualConvCnt: flatMetric(row, 'manual_conv_cnt', WHAT), share: share.value };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'customer-intent-detail', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last30', headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', customer_type: '1', first_intent_name: FIRST_INTENT, intent_type: '2', page_no: String(page), page_size: String(pageSize) }),
        readPage: intentPage,
        rowKey: nameOf,
        project: intentRow,
        extra: (o, kept) => ({ summary: kept.summary ?? null }),
    });
}
