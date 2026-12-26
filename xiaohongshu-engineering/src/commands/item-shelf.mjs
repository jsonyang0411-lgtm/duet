// `item-shelf`: 上架 or 下架 one item (all its SKUs) or some of its SKUs, the way the 商品管理 list's 批量操作 and row link do (src/ark/shelf-write.mjs).
//
// Write, buyer-visible. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute: the shop's freeze state, the platform's synchronous limit, the item's
// list row and its SKU rows are read (the page's own refusals — frozen shop or item, an audit rejection or punishment for 上架, 定金预售 for 下架, the platform's ON_SHELF / OFF_SHELF
// locks, more units than the synchronous limit, a SKU that is not the item's → STATE_CONFLICT, nothing sent; every SKU already having that switch → NO_CHANGE_NEEDED), then ONE
// batch_update_availability_v3, never retried, then the SKU rows are read again and every SKU the request names must have the switch (`available`). `buyable` — whether a buyer can
// buy it, which audit, freeze, stock and a scheduled sale also decide — is reported before and after, not judged: 上架 does not make an item buyable that something else holds back.
// SKUs the request did not name must not have moved (else CHANGED_WITH_SIDE_EFFECT).
//
// Run on the real platform and read back 2026-10-09 (the write registry's `live`, docs/VALIDATION.md §三十三). A failure row in an ok answer is not proof that nothing changed (上架 refused for
// 类目设置不合规 [309] still moved the switch), so the SKUs are read back after one too: the requested switch observed → OBSERVED_DESIRED_STATE, else FAILED.

import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { SHOP_PATHS, CONFIG_BODY, failureText, readItemRow, readSellerFreeze, readSkuRows, readSyncThreshold } from '../ark/item-write.mjs';
import { SHELF_APP, SHELF_PATH, judgeShelf, readShelfWant, shelfBody, shelfSideEffects, skusWithSwitch } from '../ark/shelf-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, listOption, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'item.shelf.set';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'item-id': { type: 'string' }, 'sku-id': { type: 'list' }, shelf: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs item-shelf — 上架 or 下架 one item or some of its SKUs (preview unless --execute)

  --item-id <id>        the item (required; "xhs items" lists them)
  --shelf on|off        on = 上架 (available true), off = 下架 (available false)
  --sku-id <id,id>      only these SKUs of the item (the 规格视图 form); without it the request names the item and so all its SKUs
  --execute             read the shop, the platform's limit, the item and its SKUs, send ONE batch_update_availability_v3, read the SKUs back
${WRITE_PAGE_HELP}
What is judged is the seller's switch (a SKU's \`available\`). Whether a buyer can buy the item (\`buyable\`) also depends on audit, freeze, stock and a scheduled sale, so it is shown
before and after and not judged: 上架 can leave an item unbuyable. The page's own refusals are reproduced and refused before sending (frozen shop or item; 上架 of an item with a
rejected audit or a punishment; 下架 during 定金预售; the platform's locks). A selection bigger than the platform's synchronous limit is the page's asynchronous form and is refused.
There is no 放入仓库: the warehouse is the 已下架 tab, entered by 下架. 下架 is not always undone by 上架 (audit, violation, locks).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const want = readShelfWant(opts, listOption(opts['sku-id']));
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const form = want.skuIds.length ? 'sku' : 'item';
    const field = want.available ? 'skusAvailable' : 'skusUnavailable';
    const bodyOf = () => shelfBody({ available: want.available, itemIds: form === 'item' ? [want.itemId] : [], skuIds: want.skuIds });
    const target = { kind: form === 'item' ? 'item-shelf' : 'sku-shelf', id: want.itemId, request: req(site, SHELF_PATH, { body: bodyOf() }), requested: {}, unverifiable: [] };

    const undo = (tg, after, before) => {
        const changed = before?.judged?.affected?.filter((s) => s.available !== want.available).map((s) => s.skuId);
        if (!changed?.length) return null;
        const all = before.skus.filter((s) => !s.deleted).map((s) => s.skuId);
        const wholeItem = form === 'item' && changed.length === all.length;
        return `xhs item-shelf --item-id ${want.itemId} --shelf ${want.available ? 'off' : 'on'}${wholeItem ? '' : ` --sku-id ${changed.join(',')}`} --execute`;
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: SHELF_APP, targets: [target],
        header: { object: form === 'item' ? 'item-shelf' : 'sku-shelf', itemId: want.itemId, shelf: want.available ? 'on' : 'off', ...(form === 'sku' ? { skuIds: want.skuIds } : {}) },
        announce: 'the shop freeze, the synchronous limit, the item list row and the SKU rows read, one batch_update_availability_v3, the item and its SKUs read again',
        undo,
        recheck: () => `xhs item --item-id ${want.itemId}   (each SKU's available and buyable) — read before sending anything again`,
        hooks: ({ read }) => {
            const readState = async () => {
                const rows = listField((await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: [want.itemId], pageSize: 1 }) })).data, 'items', 'items');
                const item = readItemRow(rows, want.itemId);
                if (!item) return { item: null, skus: [] };
                return { item, skus: readSkuRows((await read(ITEM_PATHS.skus, { body: { itemIds: [want.itemId] } })).data, want.itemId) };
            };
            return {
                readBefore: async (tg) => {
                    const sellerFreeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
                    const threshold = readSyncThreshold((await read(SHOP_PATHS.config, { body: CONFIG_BODY })).data);
                    const { item, skus } = await readState();
                    if (!item) return { item: null, skus: [], judged: { conflict: `item ${want.itemId} is not in the 商品管理 list (a wrong id, or a channel item: those are another view)` } };
                    const judged = judgeShelf({ sellerFreeze, item, skus, want, threshold });
                    if (judged.affected) tg.requested = { [field]: judged.affected.map((s) => s.skuId).sort() };
                    return { item, skus, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => failureText(answer.data),
                readAfter: async (tg, answer, before) => {
                    const { item, skus } = await readState();
                    if (!item) throw new Error('the item is not in the list any more');
                    const ids = before.judged.affected.map((s) => s.skuId);
                    return {
                        id: want.itemId, observed: { [field]: skusWithSwitch(skus, ids, want.available) }, item, skus,
                        info: {
                            itemBuyable: item.buyable, onShelfSkuCount: item.onShelfSkuCount,
                            note: 'read from the list row, an index that lags behind a write (the page waits PRODUCT_LIST_REFRESH_DELAY ms before it re-reads); buyable is derived (audit, freeze, stock, a scheduled sale) and is not judged',
                        },
                    };
                },
                sideEffects: (tg, before, after) => shelfSideEffects({ beforeSkus: before.skus, afterSkus: after.skus, affectedIds: before.judged.affected.map((s) => s.skuId) }),
                report: (tg, before, after) => ({
                    skus: { named: before.judged.affected.length, availableBefore: before.judged.affected.filter((s) => s.available).length, availableAfter: after.skus.filter((s) => before.judged.affected.some((a) => a.skuId === s.skuId) && s.available).length },
                    itemBuyable: { before: before.item.buyable, after: after.item.buyable },
                }),
            };
        },
    });
}
