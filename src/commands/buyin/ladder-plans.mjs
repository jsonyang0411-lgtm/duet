// `buyin ladder-plans`: the shop's 阶梯佣金 plans in the ladder list (the tiered-plan page, /dashboard/activity/tiered-plan; function BY-03).
//
// Same request the page sends (captured 2026-09-28): GET /api/ladder/getLadderPlanList?page&page_size, pages counted from 1, page size 10 (the page has no
// other parameter in the capture). 百应 enforces the page signature on most endpoints; whether this one accepts an unsigned request over HTTP has not
// been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Answer contract (seen 2026-09-28, EMPTY only): { st, code, msg, data: { total: 0, list: null }, total: 0, current: 1, extra: {…} }. The list is null (not
// []) when there is nothing — accepted only next to a block total of 0. No plan row has been seen, so rows are shapes only by default (field
// names and value types, two levels deep, no value; --raw returns them as sent, plans-common.mjs says why); each an object with fields; a list that is
// neither null nor a list, a total that is not a count, a number above 2^53 in a row and more rows than the total are SCHEMA_MISMATCH.

import { readJson, readList, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ROWS_HELP, blockPage, rowHash, rowShape, rowsAre } from './plans-common.mjs';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin ladder-plans — 阶梯佣金 plans (ladder list) of the shop (read only)

  --page-size <n>      rows per request (default 10, at most 10: what the page sends)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                return the rows exactly as the platform sends them (the default rows are shapes only, see below)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

${ROWS_HELP}

The request is the page's own (page, page_size). Rows are the platform's own: no plan row has been seen on a non-empty answer, so their fields, ids
and units are not documented. An empty result means "this shop answered no rows" — not that the shop has no ladder plan of any kind. Not verified:
non-empty rows, paging past the first page, and the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported as
SCHEMA_MISMATCH, never as no data).
`;

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 10 });
    const t = await makeTransport(site, opts, ctx);
    try {
        let seen = 0;
        const list = await readList({
            name: '百应阶梯佣金计划', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({ site, path: '/api/ladder/getLadderPlanList', query: { page: String(page), page_size: String(pageSize) } });
                const what = `阶梯佣金计划 page ${page}`;
                const answer = blockPage(await readJson(t, site, request, { what }), 'list', what, seen);
                seen += answer.list.length;
                return answer;
            },
            rowKey: rowHash,
            project: opts.raw ? null : rowShape,
        });
        return { result: { site: site.id, command: 'ladder-plans', rowsAre: rowsAre(opts.raw), ...list } };
    } finally {
        t.close();
    }
}
