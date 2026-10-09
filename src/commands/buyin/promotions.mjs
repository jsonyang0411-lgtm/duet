// `buyin promotions`: the shop's 精选联盟 promotion plans (投商品 › 普通商品).
//
// Same request the page sends (captured 2026-09-28): GET /api/promotion/getList?page&pageSize&status&sample_style.
// 百应 enforces the page signature (an unsigned request gets an empty 200), which the page transport supplies.
// On the captured shop, statuses 0–4 with sample_style 0 answered an empty list, so the row fields and paging
// past one page have not been seen; rows are returned as the platform sends them.
//
// Answer contract (seen live 2026-09-28, empty only): { st, code, msg, extra, data: [], total: 0 }. Anything but
// a list in `data`, or no total, is SCHEMA_MISMATCH — an empty 200 (no signature) is already refused by readJson.

import { readJson, readList, rowsField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const options = { ...LIST_OPTIONS, status: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotions — 精选联盟 promotion plans of the shop (read only)

  --status <n>         the page's status filter (default 0, what the page sends first)
${LIST_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows are the platform's own; their fields have not been seen on a non-empty answer yet. An empty result
means "this shop, this status filter, answered no rows" — not that the shop has no plans of any kind.
`;

/** The rows and total of one 推广计划 answer, checked against the contract above. */
export function promotionPage(json, what = '推广计划') {
    return { list: rowsField(json, 'data', what), total: totalField(json, 'total', what) };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const status = opts.status ?? '0';
    if (!/^\d+$/.test(status)) throw usageError('--status must be a number');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '百应推广计划', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/api/promotion/getList',
                    query: { page: String(page), pageSize: String(pageSize), status, sample_style: '0' },
                });
                const what = `推广计划 page ${page}`;
                return promotionPage(await readJson(t, site, request, { what }), what);
            },
        });
        return { result: { site: site.id, command: 'promotions', status, ...list } };
    } finally {
        t.close();
    }
}
