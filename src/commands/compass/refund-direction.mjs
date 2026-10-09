// `compass refund-direction`: the 罗盘 退款分析 page's 退款去向 table — refunding users by where they went afterwards, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/refund_direction/list with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0, refund_stage_type
// -1, sort_field refund_ucnt, is_asc false, page_no from 1 and page_size 10. The page says this module supports no refund-time,
// account or carrier filter, and shows nothing for 大促 / 自定义 windows. Only these values have been seen, so no filter is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.refund_direction_table.compass_general_table_value with basic_meta, data (rows),
// meta and page_result { page_no, page_size, total }. A row's cell_info holds refund_destination_type (a text cell whose
// value_str is a CODE — "-1", "5", "3" in the capture; the page turns it into words with a lookup this project has not read,
// so no name is given), refund_ucnt (index_values { value, value_ratio, last_value, last_period_change, out_period_ratio }; unit 5
// = a count of users, value_ratio a fraction) and an operation button; a row may carry children, rows of the same shape (codes
// "1" and "2" under one row). THE TOTAL WAS 0 while the table held rows, so the read never trusts a total of 0 next to rows: it
// falls back to "a page shorter than page_size is the last", and the platform's own number is reported as platformTotal.
//
// Not seen: a table whose total matches its rows, more than one page, a code name.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, at, metricColumn, mismatch, moduleOf, pageWindow, tableListHelp, tablePaging, tableOf, textColumn, todayOf, windowQuery, windowResult } from './common.mjs';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-direction — 罗盘 退款分析: the 退款去向 table, refunding users by destination (read only)

${tableListHelp(10)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), all stages, sorted by
refund_ucnt descending. No other window, sort or filter has been seen for this endpoint, so none is offered; --page-size is at
most 10 (the page's own) and a bare run is one request, the page's first view. Each row: destination (the platform's CODE for the refund destination, as a string; no name is
given because the page's own lookup was not read), metrics.refund_ucnt (the number of refunding users, unit count; share = its
fraction of the total, lastValue / change / changeRatio for the comparison) and children[] (rows of the same shape, or null when
the row has none). The platform's page_result.total was 0 next to a non-empty table in the capture, so the read ignores a total
of 0 when rows are present and stops on a short page; total is then null and platformTotal shows the platform's number
(complete false: the request may not have reached the end; raise --max-pages or --limit).
An empty rows list with complete true is the platform's own empty table; a missing or malformed list, row id or total is an error
([SCHEMA_MISMATCH], exit 1), never an empty result.
${PROJECTION_NOTE}
Not verified: other windows and filters, code names, more than one page, HTTP.
`;

const directionId = (r) => at(r, 'cell_info.refund_destination_type.value.value_str');

function directionRow(r, what, top = true) {
    const info = r.cell_info;
    let children = null;
    if (top && r.children !== undefined) {
        if (!Array.isArray(r.children)) throw mismatch(what, '"children" is not a list');
        children = r.children.map((c, i) => {
            if (!c || typeof c !== 'object' || !c.cell_info || typeof c.cell_info !== 'object') throw mismatch(what, `children[${i}] has no cell_info`);
            return directionRow(c, what, false);
        });
    }
    return {
        destination: textColumn(info, 'refund_destination_type', what),
        metrics: { refund_ucnt: metricColumn(info, 'refund_ucnt', what) },
        ...(top ? { children } : {}),
    };
}

/** One page of the table: rows and the platform's total. Exported for tests. */
export function directionPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'refund_direction_table', what), what, { id: directionId });
    return { list, total };
}

export const directionProjection = (what = '罗盘退款去向') => (r) => directionRow(r, what);

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 10 });
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    let platformTotal;
    try {
        const list = await readList({
            name: '罗盘退款去向', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘退款去向 page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/refund_direction/list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', refund_stage_type: '-1',
                        page_size: String(pageSize), page_no: String(page), sort_field: 'refund_ucnt', is_asc: 'false',
                    },
                });
                const { list: rows, total } = directionPage(await readJson(t, site, request, { what }), what);
                if (platformTotal === undefined) platformTotal = total;
                // A total of 0 next to rows contradicts itself (seen 2026-09-28): it must not end the read.
                return { list: rows, total: total === 0 && rows.length > 0 ? null : total };
            },
            rowKey: directionId,
            project: opts.raw ? null : directionProjection(),
        });
        return {
            result: {
                site: site.id, command: 'refund-direction', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', refundStageType: -1, refundStageTypeName: 'All' },
                platformTotal: platformTotal ?? null, ...list,
            },
        };
    } finally {
        t.close();
    }
}
