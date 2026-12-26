// `data-blocks`: the 数据中心 block catalog (block arkBlockKeyVaildDateList). Read only.

import { CATALOG_BLOCK } from '../ark/datacenter.mjs';
import { readBlocks } from './data-read.mjs';
import { PAGE_HELP, PAGE_OPTIONS, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, grep: { type: 'string' } };

export const help = `xhs data-blocks — every 数据中心 data block: key, name, page, first date, retention (read only, 1 request)

  --grep <text>        keep blocks whose key, name or page contains this text
${PAGE_HELP}
Read a block with: xhs data --block <key>.
`;

export function catalogRows(block, grep) {
    const rows = block.rows.map((r) => ({ blockKey: r.blockKey, blockName: r.blockName, page: r.productUrl ?? null, minDate: r.minDtm ?? null, retentionDays: r.lifecycle ?? null }));
    if (!grep) return rows;
    return rows.filter((r) => [r.blockKey, r.blockName, r.page].some((v) => String(v ?? '').includes(grep)));
}

export async function run(opts, ctx) {
    return withPage(opts, ctx, async (p) => {
        const [block] = await readBlocks(p, [{ blockKey: CATALOG_BLOCK, filterMap: { dateType: -1 } }]);
        const rows = catalogRows(block, opts.grep);
        return { result: { site: p.site.id, total: block.rows.length, shown: rows.length, blocks: rows } };
    });
}
