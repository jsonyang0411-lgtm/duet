// `compass refund`: the 罗盘 退款分析 page — refund by stage, and the refund-reason table — for a date window.
//
// Same requests the page (/shop/trade-analysis/refund-analysis) sends (captured 2026-09-28), the page's default
// window being 近7天 (date_type 21, begin = 7 days ago, end = yesterday):
// - GET /compass_api/shop/trade/refund_analyse_v2/analyse → one card per refund stage (total_refund, saling_refund,
//   ship_refund, received_refund, received_return_refund, unknown_refund), each with refund_amt, refund_ucnt,
//   refund_cnt, refund_amt_rate (value, value_ratio = share of the total, out_period_ratio = 较上周期);
// - GET …/reason_compose_list → the reason table, paged by page_no / page_size, page_result.total;
// - GET …/code_map_name → names for the reason codes (refund_code_map_name, at the top level of the answer).
// Cells and units: see common.mjs.
//
// Window: --days 7 (21, the page's default), 1 (20) or 30 (23) end yesterday, as the page's quick options;
// --date <day> reads one past day as 日 (date_type 2), the type that answered the home page's own numbers.

import { DyError, usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions, beijingDate, dateOption } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { cell, cellNumber } from './common.mjs';

const STAGES = ['total_refund', 'saling_refund', 'ship_refund', 'received_refund', 'received_return_refund', 'unknown_refund'];
const STAGE_METRICS = ['refund_amt', 'refund_ucnt', 'refund_cnt', 'refund_amt_rate'];
const DAYS = { 1: '20', 7: '21', 30: '23' };

export const options = {
    ...LIST_OPTIONS, days: { type: 'string' }, date: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass refund — 罗盘 退款分析: refund by stage and the refund-reason table (read only)

  --days <n>           1 | 7 | 30: the page's 近N天 ending yesterday (default 7, as the page)
  --date <date>        one past day, YYYY-MM-DD (instead of --days)
${LIST_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Each metric: value with its unit (fen = 分; ratio = a fraction; count; none = no value, the page shows "-"),
share = the stage's share of the total, changeRatio = 较上周期. --page-size and --limit apply to the reason table.
`;

export function refundWindow(opts, today = beijingDate(0)) {
    const yesterday = beijingDate(-1, Date.parse(`${today}T12:00:00+08:00`));
    if (opts.date !== undefined) {
        if (opts.days !== undefined) throw usageError('give --days or --date, not both');
        const d = dateOption(opts, 'date');
        if (d >= today) throw usageError(`--date must be a past day (today is ${today}, Beijing time)`);
        return { dateType: '2', begin: d, end: d };
    }
    const days = opts.days ?? '7';
    if (!(days in DAYS)) throw usageError('--days must be 1, 7 or 30');
    const begin = beijingDate(-(Number(days) - 1), Date.parse(`${yesterday}T12:00:00+08:00`));
    return { dateType: DAYS[days], begin, end: yesterday };
}

function windowQuery(w) {
    return {
        refund_time_type: '0', date_type: w.dateType,
        end_date: `${w.end.replace(/-/g, '/')} 00:00:00`, begin_date: `${w.begin.replace(/-/g, '/')} 00:00:00`,
        activity_id: '', is_activity: 'false',
    };
}

function metric(iv) {
    return { ...cell(iv?.value), share: cellNumber(iv?.value_ratio), changeRatio: cellNumber(iv?.out_period_ratio) };
}

/** Stage rows from the analyse answer; a stage the answer does not carry is listed in `missing`. */
export function stageRows(json) {
    const what = 'refund analyse';
    const modules = objectField(objectField(json, 'data', what), 'module_data', what);
    const missing = [];
    const rows = [];
    for (const stage of STAGES) {
        const card = modules[stage]?.compass_general_multi_index_card_value;
        const values = Array.isArray(card?.data) ? card.data[0] : undefined;
        if (!values || typeof values !== 'object') {
            missing.push(stage);
            continue;
        }
        rows.push({
            stage,
            name: cell(values.refund_stage_name?.index_value?.value).value,
            ...Object.fromEntries(STAGE_METRICS.map((m) => [m, metric(values[m]?.index_value)])),
        });
    }
    if (rows.length === 0) throw new DyError('SCHEMA_MISMATCH', `${what}: none of the refund stage cards (${STAGES.join(', ')}) is in the answer`);
    return { rows, missing };
}

/** One page of the reason table: rows and the table's total. */
export function reasonPage(json, what) {
    const table = objectField(objectField(objectField(objectField(json, 'data', what), 'module_data', what),
        'refund_reason_detail_table', what), 'compass_general_table_value', what);
    return { list: rowsField(table, 'data', what), total: totalField(objectField(table, 'page_result', what), 'total', what) };
}

export function reasonRow(r, names = {}) {
    const c = r.cell_info ?? {};
    const code = cell(c.refund_reason?.value).value;
    return {
        reason: code,
        reasonName: (code && names[code]) || null,
        refund_amt_rate: metric(c.refund_amt_rate?.index_values),
        refund_amt: metric(c.refund_amt?.index_values),
        refund_cnt: metric(c.refund_cnt?.index_values),
        subReasons: Array.isArray(r.children) ? r.children.length : null,
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = refundWindow(opts);
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    const base = '/compass_api/shop/trade/refund_analyse_v2';
    const t = await makeTransport(site, opts, ctx);
    try {
        const analyse = await readJson(t, site, buildRequest({
            site, path: `${base}/analyse`,
            query: { ...windowQuery(w), refund_stage_type: '-1', content_type: '0', sale_type: '0', sort_field: '', is_asc: 'false', page_no: '1', page_size: '1' },
        }), { what: '退款分析 analyse' });
        const names = await readJson(t, site, buildRequest({ site, path: `${base}/code_map_name` }), { what: '退款原因名称' });
        const nameMap = names.refund_code_map_name && typeof names.refund_code_map_name === 'object' ? names.refund_code_map_name : {};
        const reasons = await readList({
            name: '退款原因', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `退款原因 page ${page}`;
                const request = buildRequest({
                    site, path: `${base}/reason_compose_list`,
                    query: {
                        ...windowQuery(w), sale_type: '0', page_no: String(page), page_size: String(pageSize), content_type: '0',
                        search_reason_type: '1', refund_stage_type: '-1', index_selected: 'refund_amt_rate,refund_amt,refund_cnt',
                        sort_field: '', is_asc: 'false', needShowV1ExtraCol: 'true',
                    },
                });
                return reasonPage(await readJson(t, site, request, { what }), what);
            },
            project: opts.raw ? null : (r) => reasonRow(r, nameMap),
        });
        const stages = opts.raw ? { rows: analyse, missing: [] } : stageRows(analyse);
        return {
            result: {
                site: site.id, command: 'refund', dateType: w.dateType, window: { begin: w.begin, end: w.end },
                ...(stages.missing.length ? { missingStages: stages.missing } : {}),
                stages: stages.rows, reasons,
            },
        };
    } finally {
        t.close();
    }
}
