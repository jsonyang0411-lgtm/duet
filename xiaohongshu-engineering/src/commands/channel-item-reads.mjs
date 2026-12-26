// The reads the 渠道商品 commands share (channel-item writes, channel-items reads, item-delete --channel): each takes the command's guarded `read(path, spec)` and returns the strictly
// read answer. Nothing here sends by itself — every request goes through `read`, which is readPlatform (src/read-guard.mjs).
//
// publish_render is an XYS-enforced endpoint (HTTP 406 without the page's signature: probed 2026-10-16/19), so these reads need the page transport; `requireRenderTransport` says so before anything is asked.

import { XhsError, usageError } from '../errors.mjs';
import { CHANNEL_PATHS, parseRender, readItemRender, renderBody } from '../ark/channel-item.mjs';
import { readChannelRows } from '../ark/channel-copy.mjs';
import { AUDIT_LABEL } from '../ark/item-write.mjs';
import { readListAfter } from '../ark/item-maintain.mjs';
import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { requestedTransport, readPages, listField } from './named.mjs';

import { readShop } from './item-maintain-read.mjs';

/**
 * The rows of a 商品管理 list answer. The list view (the search_item_detail_option of 商品管理 — inventory-risk and lock info) leaves the list key out when the total is 0 for a filter on item
 * ids (seen 2026-10-14 for an unknown id), while a keyword with no match answers `items: []` (read 2026-10-19): a total of 0 with no key is an empty list, any other missing list stays a
 * changed answer. The picker's drawer asks a different body and its answers carry the key: it does not use this.
 */
export function listRows(data, what) {
    if (data !== null && typeof data === 'object' && !Array.isArray(data) && data.items === undefined && data.total === 0) return [];
    return listField(data, 'items', what);
}

const CHANNEL_PAGE_SIZE = 100;
const CHANNEL_MAX_PAGES = 50;

/** The render of an item (a main item's for a create: `create` true) read strictly: { render, read } — `read` is the item facts of readItemRender. */
export async function readRenderOf(read, itemId, { create = false } = {}) {
    const out = await read(CHANNEL_PATHS.render, { body: renderBody({ itemId, create }) });
    const render = parseRender(out.data, create ? '渠道商品创建的渲染读' : '商品的渲染读');
    return { render, read: readItemRender(render, create ? '主商品' : '商品') };
}

/** Every channel item of the account, whole or an error: [{ itemId, orig, deleted }] (the children of a main item are the rows whose orig is its id). */
export async function readChannelList(read) {
    const r = await readPages({
        name: 'channel items', pageSize: CHANNEL_PAGE_SIZE, maxPages: CHANNEL_MAX_PAGES, rowKey: (row) => row?.item_id,
        readPage: async (pageNo) => {
            const data = (await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', channel: true, pageNo, pageSize: CHANNEL_PAGE_SIZE }) })).data;
            return { list: listRows(data, 'the channel item list'), total: data.total };
        },
    });
    if (!r.complete) throw new XhsError('SCHEMA_MISMATCH', `the channel item list could not be read completely (${r.problems.join('; ') || r.stop}); nothing is judged on part of a list`, { hint: 'Nothing was sent.' });
    return { rows: readChannelRows(r.rows), raw: r.rows };
}

export { AUDIT_LABEL };

/** The list row of one item in the given view, picked (null when the list does not carry it). */
export async function readListRow(read, itemId, channel) {
    const data = (await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: [itemId], pageSize: 1, channel }) })).data;
    readListAfter(data, itemId);   // strict: an items list (or none with a total of 0), only the asked item, at most one row
    return Array.isArray(data.items) && data.items.length === 1 ? data.items[0] : null;
}

/** The channel items made from one main item. */
export const childrenOf = (list, mainItemId) => list.rows.filter((c) => c.orig === mainItemId && !c.deleted);

/**
 * Why this tool does not make a channel item of a main item with `skuCount` SKUs: its way back is the delete, and the delete of more SKUs than the platform's synchronous limit
 * (get_common_config SYNC_BATCH_THRESHOLD, 15 on 2026-10-19) is the page's asynchronous form, which is not built — `--sku-id` is not offered for a channel item either, so such an
 * item could be made here and never deleted here. null when the item can be made and deleted.
 */
export async function deleteLimitProblem(read, skuCount) {
    const { threshold } = await readShop(read);
    return skuCount > threshold
        ? `the main item has ${skuCount} SKUs, more than the platform's synchronous limit of ${threshold} for a delete: the channel item made from it could not be deleted by this tool (that delete is the page's asynchronous form, which is not built), so it is not made`
        : null;
}

/** The render is XYS-enforced: a direct HTTP read is answered 406, so a command that needs it takes the page transport only. */
export function requireRenderTransport(opts, ctx, what) {
    const t = requestedTransport(opts, ctx);
    if (t !== 'page') {
        throw usageError(`${what} reads publish_render, which the platform answers only with the page's own signature (HTTP 406 without it: tested 2026-10-16); asked for "${t}"`,
            'Use the page transport (the default) and unset XHS_TRANSPORT if it is set.');
    }
}
