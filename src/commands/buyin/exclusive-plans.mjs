// `buyin exclusive-plans`: the shop's 专属计划 (the exclusive-plan page, /dashboard/activity/exclusive-plan; function BY-03).
//
// Same request the page sends (captured 2026-09-28): GET /api/exclusive/getExclusivePlanList?page&pageSize&promotion_status&sample_style, pages counted
// from 1, page size 20, promotion_status 0 and sample_style 0 (the page's defaults; the filter values the page has beyond them were not captured, so
// they are not offered). 百应 enforces the page signature on most endpoints (an unsigned request gets an empty 200); whether this one accepts an
// unsigned request over HTTP has not been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Answer contract (seen 2026-09-28, EMPTY only): { st, code, msg, extra: { log_id, now }, data: [], total: 0 }. No plan row has been seen, so rows are
// shapes only by default (field names and value types, two levels deep, no value; --raw returns them as sent, plans-common.mjs says why); each must be an
// object with fields; a list that is missing or not a list, a total that is not a count, a number above 2^53 in a row and more rows than the total are
// SCHEMA_MISMATCH. Nothing about the meaning of a row, its ids or its units is known.

import { readJson, readList, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ROWS_HELP, flatListPage, rowHash, rowShape, rowsAre } from './plans-common.mjs';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin exclusive-plans — 专属计划 of the shop (read only)

  --page-size <n>      rows per request (default 20, at most 20: what the page sends)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                return the rows exactly as the platform sends them (the default rows are shapes only, see below)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

${ROWS_HELP}

The request is the page's own with its default filter (promotion_status 0, sample_style 0). Rows are the platform's own: no plan row has been seen
on a non-empty answer, so their fields, ids and units are not documented. An empty result means "this shop, this default filter, answered no
rows" — not that the shop has no exclusive plan of any kind. Not verified: non-empty rows, other filters, paging past the first page, and the
HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 20 });
    const t = await makeTransport(site, opts, ctx);
    try {
        let seen = 0;
        const list = await readList({
            name: '百应专属计划', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/api/exclusive/getExclusivePlanList',
                    query: { page: String(page), pageSize: String(pageSize), promotion_status: '0', sample_style: '0' },
                });
                const what = `专属计划 page ${page}`;
                const answer = flatListPage(await readJson(t, site, request, { what }), what, seen);
                seen += answer.list.length;
                return answer;
            },
            rowKey: rowHash,
            project: opts.raw ? null : rowShape,
        });
        return { result: { site: site.id, command: 'exclusive-plans', filters: { promotion_status: '0', sample_style: '0' }, rowsAre: rowsAre(opts.raw), ...list } };
    } finally {
        t.close();
    }
}
