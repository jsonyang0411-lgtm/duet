// `data`: read any 数据中心 block(s) through the gateway. Read only.

import { usageError } from '../errors.mjs';
import { dateFilter, DATE_SELECT } from '../ark/datacenter.mjs';
import { parseJsonOption } from '../request.mjs';
import { readBlocks } from './data-read.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS,
    block: { type: 'list' }, date: { type: 'string' }, filter: { type: 'string' },
    page: { type: 'string' }, size: { type: 'string' }, 'order-by': { type: 'string' },
};

export const help = `xhs data — read 数据中心 block(s) (read only, 1 request)

  --block <key>        block key, repeatable (several go in one request, like the pages do) (required)
  --date <d>           ${Object.keys(DATE_SELECT).join(' | ')} | START..END (default recent_7)
  --filter <json>      more filterMap fields, merged over the date (e.g. {"sellerManageType":"all"})
  --page / --size <n>  for list blocks (also sent as filterMap pageNo / pageSize, as the pages do)
  --order-by <f[:asc]> sort field of a list block (default desc)
${PAGE_HELP}
Cells come back flattened: a value, and <field>__ratio for the change against the previous period.
"columns" maps each key to the platform's own Chinese name.
`;

/** Options → the block elements of one request. Pure; exported for tests. */
export function elementsFromOptions(opts) {
    const keys = listOption(opts.block);
    if (keys.length === 0) throw usageError('--block is required (see xhs data-blocks)');
    const extra = parseJsonOption('filter', opts.filter);
    if (extra !== undefined && (extra === null || typeof extra !== 'object' || Array.isArray(extra))) throw usageError('--filter must be a JSON object');
    const filterMap = { ...dateFilter(opts.date ?? 'recent_7'), ...(extra ?? {}) };
    const el = (blockKey) => {
        const e = { filterMap: { ...filterMap }, blockKey };
        if (opts.page !== undefined || opts.size !== undefined) {
            const page = Number(opts.page ?? 1);
            const size = Number(opts.size ?? 10);
            if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1) throw usageError('--page and --size must be positive integers');
            Object.assign(e.filterMap, { pageNo: page, pageSize: size });
            Object.assign(e, { page, size });
        }
        if (opts['order-by']) {
            const [field, dir = 'desc'] = String(opts['order-by']).split(':');
            if (!['asc', 'desc'].includes(dir)) throw usageError('--order-by is field or field:asc / field:desc');
            e.orderBy = [{ field, orderBy: dir }];
        }
        return e;
    };
    return keys.map(el);
}

export async function run(opts, ctx) {
    const elements = elementsFromOptions(opts);
    return withPage(opts, ctx, async (p) => ({ result: { site: p.site.id, request: elements, blocks: await readBlocks(p, elements) } }));
}
