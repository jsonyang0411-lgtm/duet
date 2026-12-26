// `warehouses`: the two warehouse pages of /app-order/warehouse/* — 仓库管理 (the seller's own warehouses) and 仓库优先级 (their priority). Read only:
// no warehouse is added, edited, deleted or re-ordered. Their frontend is `fulfillmentlogisticsark`, with its own signing profile (src/ark/warehouse.mjs).

import { XhsError, usageError } from '../errors.mjs';
import { WAREHOUSE_APP, WAREHOUSE_KINDS, WAREHOUSE_PAGE_MAX, warehouseQuery } from '../ark/warehouse.mjs';
import { warehouseList } from '../ark/stock.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, kind: { type: 'string' } };

export const help = `xhs warehouses — the warehouse pages (read only)

  --kind <k>     manage (仓库管理, default) | priority (仓库优先级)
${PAGING_HELP}${PAGE_HELP}
The lists are read as the pages read them (page_size, page_no) and checked against the count the platform reports. The account these were built on has
no warehouse of its own, so the rows have never been seen: they are returned as the platform sends them and marked sensitive (a warehouse may carry an
address and a contact). "xhs stock --warehouses" is a different list: the drop-down of the stock filters (product/query_warehouse). Nothing is changed.
`;

export async function run(opts, ctx) {
    const kind = String(opts.kind ?? 'manage');
    if (!Object.hasOwn(WAREHOUSE_KINDS, kind)) throw usageError(`--kind must be one of ${Object.keys(WAREHOUSE_KINDS).join(', ')} (got "${kind}")`);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: WAREHOUSE_PAGE_MAX });
    const { path, label } = WAREHOUSE_KINDS[kind];
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: `${label} list`, pageSize, maxPages,
            readPage: async (page) => {
                const inner = warehouseList((await readPlatform(t, req(site, path, { query: warehouseQuery({ page, pageSize }) }), { timeoutMs, app: WAREHOUSE_APP })).data, `the ${label} list`);
                return { list: inner.warehouses, total: inner.count };
            },
        });
        noteIncomplete(ctx, `${label} list`, r);
        if (r.rows.length > 0) rawWarning(ctx, 'each warehouse as the platform sends it (its row structure has never been seen; it may hold an address and a contact)');
        return {
            result: {
                site: site.id, kind, label, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                warehouses: r.rows,
                note: r.rows.length === 0 ? 'the list is empty; the row structure of this list has never been seen' : 'rows are returned as the platform sends them; their structure has not been verified',
            },
            sensitive: r.rows.length > 0,
        };
    });
}
