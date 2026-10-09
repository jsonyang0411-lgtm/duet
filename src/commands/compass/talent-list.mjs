// `compass talent-list`: the talents (达人) the shop cooperates with, with what each sold for the shop over the last 7 days — 罗盘 达人 › 合作达人 列表 (page /shop/talent-list;
// CP-09). Read only. What the page lists about a talent: name, ids and the figures below; nothing about the talent's audience.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/author/cooperate/list
//   is_asc false, page_no, page_size 10, date_type 21, end_date (yesterday, "YYYY/MM/DD 00:00:00"; no begin_date), index_selected "" (empty: the page's default columns),
//   with the header `Agw-Js-Conv: str` alone (the captured request carries it and no x-e2e-platform; analysis-common.mjs CONV_HEADERS — the 16-digit author ids need it to be
//   read exactly). Only these values have been seen sent, so no sort, column or window option is offered; the platform's own order is kept (the head marks pay_gmv as the sorted
//   column: sorted -1 next to is_asc false).
//
// Answer contract (seen 2026-09-28, page 1 holding every row: total 3, page size 10; NO BaseResp block on this endpoint): { st: 0, msg: "", data: { data_head: [8 × { index_name,
//   index_display, sorted (on one) }] (author, pay_product_nums, pay_gmv, pay_user_nums, pay_combo_nums, purchase_ucnt, refund_success_gmv, operation), data_result: [row…],
//   index_selected: [5 names], index_groups: [5 groups of selectable columns], page_result: { page_no, page_size, total } } }.
//   A row: { author_id (digits, as text), aweme_id (the talent's public short id), nickname, avatar (a URL, not read), operation (a link label, not read), rec_self_support
//   ("false" on all three: a text boolean; the platform's name is kept), and one key per metric head }. The metrics arrive as the page's own FORMATTED TEXT, never as numbers:
//   money as "¥99,999.99" (yuan, thousands separators, two decimals), counts as digits. They are passed on as { text, value, unit }: `text` exactly as the platform wrote it,
//   `value` only when the text is exactly one of those two patterns (money → fen, an integer; digits → count) and null otherwise (a dash, a figure in 万 …) — never guessed.
//
// Not seen: a page after the first, an empty list, a figure in 万 or a dash, a rec_self_support that is true, other selected columns. HTTP form: not yet checked.

import { rowsField, totalField } from '../../read.mjs';
import {
    CONV_HEADERS, LIST_OPTIONS, READ_HELP, READ_OPTIONS, isObject, listHelp, maybe, mismatch, needId, needObject, needString, runList,
} from './analysis-common.mjs';
import { dayStamp } from './common.mjs';
import { needName } from './talent-common.mjs';

export const PATH = '/compass_api/shop/author/cooperate/list';
export const PAGE_SIZE = 10;
const WHAT = '罗盘合作达人列表';
/** The heads that are not metrics (the others are, one key per head in each row). */
const PLAIN_HEADS = Object.freeze(['author', 'operation']);

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass talent-list — 罗盘 合作达人: the talents the shop cooperates with and what each sold, last 7 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the last 7 days as the page sends it (date_type 21, end_date = yesterday; no begin_date), the page's default columns, the platform's own order — the only values
seen sent, so no sort, column or window option is offered.
Each row: { authorId, awemeId (the talent's public short id), name, recSelfSupport (the platform's name; a boolean read from its "true" / "false" text),
metrics: { <indicator>: { text (exactly as the platform wrote it), value, unit } } }. The metrics come as the page's own formatted text; value is set only for money written as
"¥1,234.56" (→ fen, unit fen) or plain digits (→ count) and is null for any other text. The result's \`columns\` are the page's column heads
[{ indicator, label, sorted }] (sorted is the platform's mark on the column the list is ordered by). total is the platform's own count.
Not verified: the page's display, pages after the first, an empty list, other formats of the text (万, a dash), the HTTP form.
`;

/** The page's formatted figure as { text, value, unit }: "¥1,234.56" → fen, "1,234" → count; any other text keeps its text and has no value. Exported for tests. */
export function formatted(text, what) {
    if (typeof text !== 'string') throw mismatch(what, 'a figure is not a text');
    const money = /^¥(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(text);
    if (money) {
        const fen = Number(`${money[1].replace(/,/g, '')}${(money[2] ?? '').padEnd(2, '0')}`);
        return Number.isSafeInteger(fen) ? { text, value: fen, unit: 'fen' } : { text, value: null, unit: null };
    }
    const count = /^(\d{1,3}(?:,\d{3})*|\d+)$/.exec(text);
    if (count) {
        const n = Number(count[1].replace(/,/g, ''));
        return Number.isSafeInteger(n) ? { text, value: n, unit: 'count' } : { text, value: null, unit: null };
    }
    return { text, value: null, unit: null };
}

const metricHeads = (heads) => heads.filter((h) => !PLAIN_HEADS.includes(h.indicator)).map((h) => h.indicator);

/** One page, checked against the contract above; the heads of the first page are set aside in `kept.columns`. Exported for tests. */
export function talentPage(json, what = WHAT, kept = {}) {
    const data = needObject(json, 'data', what);
    const heads = rowsField(data, 'data_head', what).map((h, i) => {
        const w = `${what} data_head[${i}]`;
        if (!isObject(h)) throw mismatch(what, `data_head[${i}] is not an object`);
        return { indicator: needName(h, 'index_name', w), label: needString(h, 'index_display', w), sorted: maybe(h, 'sorted', w, (x) => Number.isSafeInteger(x), 'a whole number') };
    });
    if (new Set(heads.map((h) => h.indicator)).size !== heads.length) throw mismatch(what, '"data_head" lists a column twice');
    const list = rowsField(data, 'data_result', what);
    const total = totalField(needObject(data, 'page_result', what), 'total', what);
    if (list.length > total) throw mismatch(what, `"page_result.total" is ${total} but the page shows ${list.length} rows`);
    list.forEach((row, i) => {
        if (!isObject(row)) throw mismatch(what, `row ${i} is not an object`);
        for (const name of metricHeads(heads)) if (typeof row[name] !== 'string') throw mismatch(what, `row ${i} has no "${name}" text although the head lists it`);
    });
    if (kept.columns === undefined) kept.columns = heads;
    return { list, total };
}

const boolText = (v, what) => {
    if (v === 'true') return true;
    if (v === 'false') return false;
    throw mismatch(what, `"rec_self_support" is not "true" or "false"`);
};

/** One row as documented in the help; its metrics are the metric heads of `columns` (the page's heads), one text each. Exported for tests. */
export function talentRow(row, columns) {
    const w = `${WHAT} row`;
    return {
        authorId: needId(row.author_id, w, 'author_id'), awemeId: needString(row, 'aweme_id', w), name: needString(row, 'nickname', w),
        recSelfSupport: boolText(row.rec_self_support, w),
        metrics: Object.fromEntries(metricHeads(columns).map((k) => [k, formatted(row[k], `${w} ${k}`)])),
    };
}

export function run(opts, ctx) {
    let columns = []; // the heads of the first page: set by its reader before any row of it is projected
    return runList(opts, ctx, {
        command: 'talent-list', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', headers: CONV_HEADERS,
        query: (page, pageSize, w) => ({ is_asc: 'false', page_no: String(page), page_size: String(pageSize), date_type: w.dateType, end_date: dayStamp(w.end), index_selected: '' }),
        readPage: (json, what, kept) => {
            const page = talentPage(json, what, kept);
            columns = kept.columns;
            return page;
        },
        rowKey: (row) => needId(row?.author_id, WHAT, 'author_id'),
        project: (row) => talentRow(row, columns),
        extra: (opts, kept) => ({ columns: kept.columns ?? [] }),
    });
}
