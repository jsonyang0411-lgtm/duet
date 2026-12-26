// The reads the maintenance writes (item-delete, item-member-price, item-logistics) make before and after they send: the shop's freeze and synchronous limit, the item's list row and its
// SKU rows. A helper of those commands, not a command of its own. Every read goes through readPlatform (the read guard) and is signed as itemark; nothing here sends a change.
//
// `withItemReader` is what their `--read-current` preview runs in: the page transport only — a command that can write is never sent over direct HTTP, not even to look (the same rule
// as item-notes.mjs `withNoteReader` with `pageOnly`, which item-note-set's `--read-current` uses).

import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { CONFIG_BODY, SHOP_PATHS, readSellerFreeze, readSyncThreshold } from '../ark/item-write.mjs';
import { MAINTAIN_APP, MAINTAIN_SKU_OPTION, readMaintainItem, readMaintainSkus } from '../ark/item-maintain.mjs';
import { readPlatform } from '../platform.mjs';
import { listField, req, requirePageTransport, withPage } from './named.mjs';

/**
 * Run `fn(read)` on a connected transport, `read(path, spec, readOpts)` being a guarded read signed as itemark. The run is held to the page transport (`writes: true`): the command
 * this serves can write, and such a command is never sent over direct HTTP, not even to look.
 */
export async function withItemReader(opts, ctx, fn) {
    return withPage(opts, ctx, ({ site, t, timeoutMs }) => {
        const read = (path, spec = {}, ropts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: MAINTAIN_APP, ...ropts });
        return fn(read, { site });
    }, { writes: true });
}

/** The shop's state the page reads before an edit: whether the whole shop is frozen and the synchronous limit (units) of a batch. */
export async function readShop(read) {
    const sellerFreeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
    const threshold = readSyncThreshold((await read(SHOP_PATHS.config, { body: CONFIG_BODY })).data);
    return { sellerFreeze, threshold };
}

/**
 * The 商品管理 list's row of ONE item (null when the list does not carry it: a wrong id, an item that is gone, a channel item). `itemOpts.channel` asks the 渠道商品 view instead
 * (is_channel true: the list is a separate view per kind).
 */
export async function readListedItem(read, itemId, itemOpts = {}) {
    const data = (await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: [itemId], pageSize: 1, channel: itemOpts.channel === true }) })).data;
    // an item the view does not carry is answered with a total of 0 and no "items" key (seen 2026-10-14 for an unknown id): that is "not in the list", not a changed answer
    const empty = data !== null && typeof data === 'object' && data.items === undefined && data.total === 0;
    return readMaintainItem(empty ? [] : listField(data, 'items', 'items'), itemId, itemOpts);
}

/** The item's SKU rows (get_skus_by_item_ids, the maintenance writes' detail options) with the extras the write needs. */
export async function readItemSkus(read, itemId, skuOpts = {}) {
    const data = (await read(ITEM_PATHS.skus, { body: { itemIds: [itemId], searchSkuDetailOption: { ...MAINTAIN_SKU_OPTION } } })).data;
    return readMaintainSkus(data, itemId, skuOpts);
}

/** The item row and, when the item is listed (and `skus` is not switched off), its SKU rows. */
export async function readItemAndSkus(read, itemId, { itemOpts = {}, skuOpts = {}, skus = true } = {}) {
    const item = await readListedItem(read, itemId, itemOpts);
    if (!item || !skus) return { item, skus: [] };
    return { item, skus: await readItemSkus(read, itemId, skuOpts) };
}

/**
 * --read-current: the preview that reads (read only) so it can say what --execute would do; nothing is sent. `gather(read)` is the command's own reading and judging, the same
 * function --execute runs first.
 */
export async function runReadCurrent(opts, ctx, gather, what) {
    requirePageTransport(opts, ctx);
    ctx.note(`[READ] --read-current: reading ${what} (read only); nothing is sent`);
    return withItemReader(opts, ctx, (read) => gather(read));
}

/** What --execute would do, from the judgement `j` the command made of what it read. */
export function executeWould(j, describe = () => ({})) {
    if (j.conflict) return { outcome: 'STATE_CONFLICT', why: j.conflict };
    if (j.atDesired) return { outcome: 'NO_CHANGE_NEEDED', ...(j.why ? { why: j.why } : {}) };
    return { outcome: 'SEND', ...describe(j) };
}
