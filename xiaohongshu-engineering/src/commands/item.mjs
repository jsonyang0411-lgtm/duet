// `item`: given items and their SKUs (search_item_v2 filtered by item_ids, then get_skus_by_item_ids). Read only.

import { XhsError, usageError } from '../errors.mjs';
import { ITEM_APP, ITEM_FIELDS, ITEM_PATHS, SKU_READ_CHUNK, checkItemIds, pickFields, searchItemsBody, skuRow } from '../ark/items.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, listOption, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, 'item-id': { type: 'list' }, raw: { type: 'boolean' } };

export const help = `xhs item — given items with their SKUs (read only: one list request, then one SKU request per ten items)

  --item-id <id>       item id; repeatable or comma-separated, at most 20 (required)
  --raw                every field, as the platform sends it
${PAGE_HELP}
The list filter is checked: a row that was not asked for means the platform ignored the filter, and nothing
is returned. Prices are in 分 as the platform sends them.
`;

export async function run(opts, ctx) {
    const ids = listOption(opts['item-id']);
    if (ids.length === 0) throw usageError('--item-id is required');
    if (ids.length > 20) throw usageError('at most 20 --item-id per run');
    ctx.note(`reading ${1 + Math.ceil(ids.length / SKU_READ_CHUNK)} requests from 商品 (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const body = searchItemsBody({ tab: 'all', itemIds: ids, pageSize: ids.length });
        const data = (await readPlatform(t, req(site, ITEM_PATHS.list, { body }), { timeoutMs, app: ITEM_APP })).data;
        // A list that is absent is a changed answer, not "none of these items exist": listField throws instead of
        // letting every requested id read as notFound.
        const rows = listField(data, 'items', 'items');
        const { stray, missing } = checkItemIds(ids, rows);
        if (stray.length) {
            throw new XhsError('SCHEMA_MISMATCH', `the list answered ${stray.length} item(s) that were not asked for; the item_ids filter was not applied`,
                { hint: 'Nothing was returned. The platform may have renamed the filter: capture the 商品管理 page and compare.' });
        }
        // the platform takes ten item ids per call (SKU_READ_CHUNK): more items are more calls, their maps put together
        const skus = {};
        for (let i = 0; i < ids.length; i += SKU_READ_CHUNK) {
            const skuData = (await readPlatform(t, req(site, ITEM_PATHS.skus, { body: { itemIds: ids.slice(i, i + SKU_READ_CHUNK) } }), { timeoutMs, app: ITEM_APP })).data;
            const part = skuData?.skusMap;
            if (part === null || part === undefined || typeof part !== 'object' || Array.isArray(part)) {
                throw new XhsError('SCHEMA_MISMATCH', 'the SKU answer has no "skusMap" object; missing SKUs are not an empty result',
                    { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
            }
            Object.assign(skus, part);
        }
        return {
            result: {
                site: site.id,
                notFound: missing,
                items: rows.map((row) => ({
                    item: opts.raw ? row : pickFields(row, ITEM_FIELDS),
                    skus: (skus[row.item_id] ?? []).map((s) => (opts.raw ? s : skuRow(s))),
                })),
            },
        };
    });
}
