// `item-delete`: DELETE one item (all its SKUs) or some SKUs of one item, the way the 商品管理 list's 删除 does (src/ark/item-delete.mjs).
//
// Write, buyer-visible, and IRREVERSIBLE: there is no restore call, the ids are not given out again, an item that is on sale is gone from the shop at once. Preview unless --execute: the
// exact request, nothing read, nothing sent. `--read-current` reads (read only) and says what --execute would do. With --execute: the platform's synchronous limit, the shop's
// freeze, the item's list row and its SKU rows are read (the page's own refusals — 定金预售 and a DELETE_SKU lock, more units than the synchronous limit, a SKU that is not the item's,
// an item not in the list → STATE_CONFLICT, nothing sent; everything named already deleted → NO_CHANGE_NEEDED), then ONE batch_delete_sku, never retried, then the list and the SKUs are
// read again: the item must be gone from the list (or say deleted) and the SKUs gone or deleted. A failure row in an ok answer is read back all the same (the platform's words are kept).
//
// What the page does NOT check — the freeze of the shop and of the item, whether the item is on sale, unfinished orders — is the platform's to answer, so it is reported as a
// warning and does not stop the request: the caller owns the business decision (no second confirmation exists here).
//
// Run on the real platform for a 渠道商品 as a whole item only (2026-10-19, four deletes: docs/VALIDATION.md F64 / F66, the write registry's `live`) — a hard delete: the item leaves the
// list and its render answers 60101. A 商品管理 item and the SKU form have NOT been run for real: a first real run of those needs a written agreement for ONE chosen object.

import { usageError } from '../errors.mjs';
import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { failureText } from '../ark/item-write.mjs';
import { DELETE_PATH, deleteBody, deleteSideEffects, judgeDelete, observedAfterDelete, readDeleteWant, requestedAfterDelete } from '../ark/item-delete.mjs';
import { MAINTAIN_APP, MAX_OBJECTS, readListAfter, readSkusAfter, taskIdOf } from '../ark/item-maintain.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req } from './named.mjs';
import { executeWould, readItemAndSkus, readShop, runReadCurrent } from './item-maintain-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'item.sku.delete';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'item-id': { type: 'string', once: true }, 'sku-id': { type: 'list' }, channel: { type: 'boolean' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs item-delete — DELETE one item or some SKUs of one item (preview unless --execute). IRREVERSIBLE.

  --item-id <id>        the item (required; "xhs items" lists them)
  --sku-id <id,id>      only these SKUs of the item (the 规格视图 form, at most ${MAX_OBJECTS}); without it the request names the item and so all its SKUs
  --channel             the item is a 渠道商品 (the list's other view: is_channel true; "xhs channel-items" lists them); deleted as a whole, --sku-id is not offered
  --read-current        preview only: read the item (read only) and say what --execute would do — the page's refusals, the warnings below, the units
  --execute             read the shop, the platform's limit, the item and its SKUs, send ONE batch_delete_sku, read the list and the SKUs again
${WRITE_PAGE_HELP}
IRREVERSIBLE and BUYER-VISIBLE: the platform has no way to bring a deleted item or SKU back and does not hand its ids out again; the only way back is to publish a new item. An item
that is on sale is gone from the shop at once. The page itself checks only 定金预售 and the DELETE_SKU lock before it sends (refused here too, in its words); it does not look at the
freeze of the shop or the item, at whether the item is on sale, or at unfinished orders — the platform answers (failData). Those are shown as warnings (--read-current, and in the
result); unfinished orders are not read by this tool. A selection of more units than the platform's synchronous limit is the page's asynchronous form and is refused.
A delete is not read back by id once it went through for a channel item (the platform deletes it outright: gone from the list, and its render answers 商品不存在), so the row keeps what it
was — the main item it was made from and its SKU prices — in its report. An item that is not in the list is a wrong id, a main item given with --channel, an item that is already deleted
(a deleted channel item leaves the list altogether) or one made less than about a minute ago (the list lags behind a write): the row cannot tell these apart and says so.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (a refusal found before sending is a STATE_CONFLICT row: read the row's outcome too), 2 usage (nothing was read), 77 login.
`;

const STATIC_WARNINGS = Object.freeze([
    'IRREVERSIBLE: the platform has no way to bring a deleted item or SKU back (no restore call in the page code); the ids are not used again. The only way back is to publish a new item.',
    'BUYER-VISIBLE: an item that is on sale is gone from the shop at once.',
    'The page checks only 定金预售 and the DELETE_SKU lock before it sends; it does not look at the shop or item freeze, at whether the item is on sale, or at unfinished orders — the platform answers (failData). This tool does not read unfinished orders.',
]);

export async function run(opts, ctx) {
    const want = readDeleteWant(opts, listOption(opts['sku-id']));
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the item first anyway');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const body = want.form === 'item' ? deleteBody({ itemIds: [want.itemId] }) : deleteBody({ skuIds: want.skuIds });
    const target = { kind: want.form === 'item' ? 'item-delete' : 'sku-delete', id: want.itemId, request: req(site, DELETE_PATH, { body }), requested: {}, unverifiable: [] };
    // what to read to see where a delete stands: a deleted channel item leaves the list altogether (its render answers 商品不存在), so the list is the evidence, not the render
    const recheckText = () => `${want.channel ? `xhs channel-items --keyword ${want.itemId}` : `xhs item --item-id ${want.itemId}`}   (a deleted item is gone from the list or says deleted; its SKUs say deleted. The list lags about a minute behind a write, so an item still listed soon after the send may not be updated yet) — read before sending anything again: a delete cannot be taken back, and a timeout or a gateway error does not say that nothing was deleted`;
    const missing = () => ({
        conflict: want.channel
            ? `item ${want.itemId} is not in the 渠道商品 list: a wrong id, a main item (another view), an item that is already deleted (a deleted channel item leaves the list altogether), or one made less than about a minute ago (the list lags behind a write) — the list cannot tell these apart`
            : `item ${want.itemId} is not in the 商品管理 list: a wrong id, an item that is already gone, a channel item (another view — --channel), or one made less than about a minute ago (the list lags behind a write)`,
    });

    // what is deleted, as the row keeps it: a channel item is made again from its main item (prices in 分; the title is the seller's own text and is not shown)
    const wasOf = (g) => ({
        ...(g.item.origItemId ? { mainItemId: g.item.origItemId } : {}),
        skus: (g.judged.affected ?? []).map((s) => ({ skuId: s.skuId, price: s.price, originalPrice: s.originalPrice })),
    });

    /** Everything read before the send, and the judgement of it: the same function serves --execute and --read-current. */
    const gather = async (read) => {
        const shop = await readShop(read);
        const { item, skus } = await readItemAndSkus(read, want.itemId, { itemOpts: { channel: want.channel } });
        if (!item) return { shop, item: null, skus: [], judged: missing() };
        // the view was asked for one kind: a row of the other kind means the platform did not apply the filter, and nothing is judged on it
        if (item.channel !== want.channel) {
            return { shop, item, skus, judged: { conflict: `item ${want.itemId} came back as ${item.channel ? 'a channel item' : 'a main item'} although the ${want.channel ? '渠道商品' : '商品管理'} view was asked for: the list filter was not applied; nothing is judged on it` } };
        }
        return { shop, item, skus, judged: judgeDelete({ sellerFreeze: shop.sellerFreeze, item, skus, want, threshold: shop.threshold }) };
    };

    const header = {
        object: want.form === 'item' ? 'item-delete' : 'sku-delete', itemId: want.itemId, ...(want.form === 'sku' ? { skuIds: want.skuIds } : {}), ...(want.channel ? { channel: true } : {}),
        irreversible: true, warnings: [...STATIC_WARNINGS],
    };
    let previewNote = 'nothing was read or sent; --read-current reads the item (read only) and says what --execute would do';
    if (!opts.execute && opts['read-current']) {
        const g = await runReadCurrent(opts, ctx, gather, 'the shop\'s freeze and limit, the item\'s list row and its SKUs');
        const j = g.judged;
        header.current = g.item
            ? { listed: true, buyable: g.item.buyable, skuCount: g.item.skuCount, onShelfSkuCount: g.item.onShelfSkuCount, itemFreeze: g.item.frozen, sellerFreeze: g.shop.sellerFreeze, syncThreshold: g.shop.threshold }
            : { listed: false };
        header.executeWould = executeWould(j, (x) => ({ skus: x.affected.map((s) => s.skuId), units: x.units, wholeItem: want.form === 'item', warnings: x.warnings }));
        previewNote = 'the item was read (read only); nothing was sent — this is what --execute would do if the item is still as it was read';
    }

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: MAINTAIN_APP, targets: [target], header, previewNote,
        announce: 'the shop freeze and the synchronous limit, the item list row and its SKU rows read, ONE batch_delete_sku, the item list row and the SKUs read again',
        recheck: recheckText,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                if (g.judged.affected?.length) tg.requested = requestedAfterDelete({ want, affectedIds: g.judged.affected.map((s) => s.skuId) });
                // what the item was, kept on the target: nothing can read a deleted item again, and a failure row (no read-back) needs it as much as a read-back row does
                if (g.item) tg.was = wasOf(g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureText(answer.data),
            // the platform's "no" (or a gateway error that says nothing about the item) is read the same way as an uncertain one: the delete cannot be taken back, so where it stands is read first
            failure: (tg, answer) => ({ ...promptFailure(answer), recheck: recheckText(), ...(tg.was ? { state: { was: tg.was } } : {}) }),
            readAfter: async (tg, answer, before) => {
                const list = readListAfter((await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: [want.itemId], pageSize: 1, channel: want.channel }) })).data, want.itemId);
                const notes = [];
                let skus = null;
                try {
                    skus = readSkusAfter((await read(ITEM_PATHS.skus, { body: { itemIds: [want.itemId] } })).data, want.itemId);
                } catch (err) {
                    // the platform's own refusal of the SKU read (a deleted item may not be readable) is a missing piece of evidence, not the end of the read-back: a login, a risk check or
                    // a changed answer still stops it
                    if (err?.code !== 'PLATFORM_ERROR') throw err;
                    notes.push(`the SKU read after the delete was refused by the platform (${err.message}): the SKUs are not read back`);
                }
                const task = taskIdOf(answer.data);
                if (task) notes.push(`the answer carries a task id (${task}) although the request was the synchronous form: the work may still be running — "xhs task-history --task-id ${task}" reads it`);
                const affectedIds = before.judged.affected.map((s) => s.skuId);
                return {
                    id: want.itemId, observed: observedAfterDelete({ list, skus, want, affectedIds }), list, skus, notes,
                    info: { listed: list.listed, listRowDeleted: list.deleted, skusRead: Boolean(skus), skusStillThere: skus ? skus.rows.filter((r) => !r.deleted).length : null,
                        note: 'the list is an index that lags behind a write (the page waits PRODUCT_LIST_REFRESH_DELAY ms before it re-reads); the SKUs are read from get_skus_by_item_ids' },
                };
            },
            sideEffects: (tg, before, after) => deleteSideEffects({ beforeSkus: before.skus, afterSkus: after.skus, affectedIds: before.judged.affected.map((s) => s.skuId), form: want.form }),
            report: (tg, before) => ({
                form: want.form, units: before.judged.units, skusNamed: before.judged.affected.length,
                before: { buyable: before.item.buyable, onShelfSkuCount: before.item.onShelfSkuCount, skuCount: before.item.skuCount },
                was: tg.was,
                warnings: before.judged.warnings,
            }),
        }),
    });
}
