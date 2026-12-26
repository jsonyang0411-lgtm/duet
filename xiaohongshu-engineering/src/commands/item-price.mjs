// `item-price`: change the 售卖价 and / or 市场价 of SKUs of ONE item, the way the 商品管理 list's 价格 pencil → 编辑价格 modal does (src/ark/price-write.mjs).
//
// Write, buyer-visible. Preview unless --execute: the exact request per SKU, nothing read, nothing sent. With --execute, for each SKU in turn: the shop's freeze state, the item's
// list row and the item's SKU rows are read (the page's own refusals — freezes, promotion, locks, a union item — a SKU that is not the item's, a price outside the page's bounds,
// a market price that breaks the page's rules, and the forms this command does not build → STATE_CONFLICT, nothing sent; the prices already there → NO_CHANGE_NEEDED), then ONE
// batch_update_stock_and_price with that SKU alone, never retried, then the SKU rows are read again and the SKU must have the prices asked for. A failure row in an ok answer is
// read back all the same (the platform's words are kept; the requested prices observed → OBSERVED_DESIRED_STATE, else FAILED); the other SKUs and the member price range must not have
// moved (else CHANGED_WITH_SIDE_EFFECT).
//
// Units: the options are 元 (two decimals at most), the wire and the read-back are 分. Run on the real platform and read back 2026-10-09 (the write registry's `live`, docs/VALIDATION.md §三十三): the
// 售卖价 and the 市场价 can be set; clearing the 市场价 (cancelOriginalPrice) is answered ok and does nothing, which the read-back reports as ACCEPTED_UNVERIFIED. The one other form,
// originalPrice 0 (--try-zero-market-price, authorized for one SKU on 2026-10-13), was answered ok and did nothing too (§三十四): the 市场价 is cleared in the page.

import { usageError } from '../errors.mjs';
import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { PRICE_SKU_OPTION, SHOP_PATHS, failureText, formatYuan, readItemRow, readSellerFreeze, readSkuRows } from '../ark/item-write.mjs';
import { ORIGINAL_MAX, PRICE_APP, PRICE_MAX, PRICE_MIN, PRICE_PATH, judgePrice, observedPrice, priceBody, priceSideEffects, readPriceWant } from '../ark/price-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, listOption, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): the page's price form, and the one experiment the page never makes (--try-zero-market-price). */
export const WRITE_ID = 'item.price.set';
export const ZERO_WRITE_ID = 'item.price.original_zero';
export const WRITE_IDS = Object.freeze([WRITE_ID, ZERO_WRITE_ID]);
const MAX_SKUS = 15;

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'item-id': { type: 'string' }, 'sku-id': { type: 'list' }, price: { type: 'string' }, 'original-price': { type: 'string' }, 'clear-original-price': { type: 'boolean' },
    'try-zero-market-price': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs item-price — change the price of SKUs of one item (preview unless --execute)

  --item-id <id>             the item (required; "xhs item --item-id <id>" shows its SKUs and prices)
  --sku-id <id,id>           the SKUs to change (required; at most ${MAX_SKUS}; each is sent as its own request)
  --price <元>               the 售卖价 to end at, up to 2 decimals (${formatYuan(PRICE_MIN)} to ${PRICE_MAX / 100} 元, the page's bounds)
  --original-price <元>      the 市场价 (划线价) to end at: from ${formatYuan(PRICE_MIN)} to ${ORIGINAL_MAX / 100} 元, not below the 售卖价 and not above 5 times it
  --clear-original-price     take the 市场价 away (NOT WORKING on the real platform as of 2026-10-09: it answers ok with an empty failData and does not clear it — the read-back says so, docs/VALIDATION.md §三十三)
  --try-zero-market-price    EXPERIMENT, one SKU, NOT WORKING (2026-10-13): send originalPrice 0 in place of cancelOriginalPrice (a request the page never sends). The platform
                             answered ok and the read-back still had the 市场价, like the clear above (docs/VALIDATION.md §三十四): no known request clears a 市场价, it is
                             cleared in the page. The SKU keeps its 售卖价; do not combine it with the other price options. Its own registered write, ${ZERO_WRITE_ID}
  --execute                  per SKU: read the shop, the item and its SKUs, send ONE batch_update_stock_and_price, read the SKUs back
${WRITE_PAGE_HELP}
Give --price, --original-price, --clear-original-price or a combination. Domestic SKUs only: a cross-border or tax-included SKU, a multi-pack SKU, an item with 预售 SKUs and a union
item are refused (the page prices them in forms this command does not reproduce); the category's own price range is not read (the platform answers for it). The page's own refusals
(frozen shop or item, 定金预售, 营销活动, the platform's price locks) are reproduced and refused before sending. A price change is seen by buyers as soon as the item can be bought.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const itemId = String(opts['item-id'] ?? '').trim();
    if (!/^[A-Za-z0-9_-]+$/.test(itemId)) throw usageError('--item-id is required (one item id)');
    const skuIds = listOption(opts['sku-id']);
    if (skuIds.length === 0) throw usageError('--sku-id is required (the SKUs to change; "xhs item --item-id <id>" lists them)');
    if (skuIds.length > MAX_SKUS) throw usageError(`at most ${MAX_SKUS} --sku-id per run`);
    if (skuIds.some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) throw usageError('--sku-id must be SKU ids');
    if (new Set(skuIds).size !== skuIds.length) throw usageError('the same SKU is given twice');
    const want = readPriceWant(opts);
    const site = getSite(opts.site ?? DEFAULT_SITE);

    // The request the page sends for a SKU whose prices are already known. With only the market price asked for, the price is the one the SKU has — read at --execute — so the
    // preview shows a placeholder that the write guard refuses (a price that is not a whole number).
    const originalPart = want.zeroOriginal ? { zero: true } : want.clearOriginal ? { clear: true } : want.originalPrice !== undefined ? { set: want.originalPrice } : undefined;
    const targets = skuIds.map((skuId) => ({
        kind: 'sku-price', id: skuId,
        request: req(site, PRICE_PATH, {
            body: want.price !== undefined
                ? priceBody({ skuId, price: want.price, original: originalPart })
                : { changeRequest: [{ skuId, price: '(the SKU\'s own price, read at --execute)', isMembershipPrice: false, priceType: 0, ...(originalPart?.clear ? { cancelOriginalPrice: true } : originalPart?.zero ? { originalPrice: 0 } : { originalPrice: originalPart.set }) }], isAsync: false },
        }),
        requested: {}, unverifiable: [],
    }));
    const undo = (tg, after, before) => {
        const c = before?.judged?.change;
        if (!c || !before.judged.before) return null;
        const old = before.judged.before;
        const put = `--price ${formatYuan(old.price)}`;
        const original = c.original ? (old.originalPrice > 0 ? ` --original-price ${formatYuan(old.originalPrice)}` : ' --clear-original-price') : '';
        return `xhs item-price --item-id ${itemId} --sku-id ${tg.id} ${put}${original} --execute`;
    };

    if (opts.execute && want.zeroOriginal) {
        // The experiment is over (retired in src/write-guard.mjs): refuse before a single read, not at the send.
        throw usageError('--try-zero-market-price is retired: originalPrice 0 was answered ok and did nothing on the real platform (2026-10-13, docs/VALIDATION.md §三十四), and the page\'s own clear did nothing either. '
            + 'Without --execute it still shows the request; nothing sends it');
    }
    if (opts.execute && want.clearOriginal) {
        ctx.note('[NOTE] clearing the 市场价 was answered ok and did nothing on the real platform (2026-10-09, docs/VALIDATION.md §三十三 G): the read-back will say whether it worked this time');
    }
    return runWriteCommand(opts, ctx, {
        site, write: want.zeroOriginal ? ZERO_WRITE_ID : WRITE_ID, app: PRICE_APP, targets,
        header: {
            object: 'sku-price', itemId, skuIds,
            ...(want.price !== undefined ? { price: formatYuan(want.price) } : {}),
            ...(want.originalPrice !== undefined ? { originalPrice: formatYuan(want.originalPrice) } : {}),
            ...(want.clearOriginal ? { clearOriginalPrice: true } : {}),
            ...(want.zeroOriginal ? { tryZeroMarketPrice: true } : {}),
            units: { options: '元 (up to 2 decimals)', wire: '分 (whole number)', readBack: 'basePriceInfo.price and .originalPrice, 分 (originalPrice 0 = no market price)' },
        },
        announce: `per SKU: the shop freeze, the item list row and the SKU rows read, one batch_update_stock_and_price, the SKU rows read again (${skuIds.length} SKU${skuIds.length === 1 ? '' : 's'})`,
        undo,
        recheck: () => `xhs item --item-id ${itemId}   (the SKUs' prices, in 分) — read before sending anything again`,
        hooks: ({ read }) => {
            let freeze = null;      // the shop's state does not change during a run: read once
            const readFreeze = async () => {
                if (freeze === null) freeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
                return freeze;
            };
            const readState = async () => {
                const rows = listField((await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: [itemId], pageSize: 1 }) })).data, 'items', 'items');
                const item = readItemRow(rows, itemId);
                if (!item) return { item: null, skus: [] };
                const skus = readSkuRows((await read(ITEM_PATHS.skus, { body: { itemIds: [itemId], searchSkuDetailOption: PRICE_SKU_OPTION } })).data, itemId, { withLocks: true });
                return { item, skus };
            };
            return {
                readBefore: async (tg) => {
                    const sellerFreeze = await readFreeze();
                    const { item, skus } = await readState();
                    if (!item) return { item: null, skus: [], judged: { conflict: `item ${itemId} is not in the 商品管理 list (a wrong id, or a channel item: those are another view)` } };
                    const judged = judgePrice({ sellerFreeze, item, skus, skuId: tg.id, want });
                    if (judged.change) {
                        // the request that is sent is the page's, with the prices the SKU ends at; the numbers it was judged on stay on the row
                        tg.request = req(site, PRICE_PATH, { body: priceBody({ skuId: tg.id, price: judged.change.price, original: judged.change.original }) });
                        tg.requested = { price: judged.change.price, originalPrice: judged.change.originalPrice, includeTax: false };
                    }
                    return { item, skus, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => failureText(answer.data),
                readAfter: async (tg) => {
                    const { item, skus } = await readState();
                    if (!item) throw new Error('the item is not in the list any more');
                    return {
                        id: tg.id, observed: observedPrice(skus, tg.id), item, skus,
                        info: { memberPriceRange: item.membership, note: 'prices in 分; the member price range is read to see that the ordinary price edit did not move it' },
                    };
                },
                sideEffects: (tg, before, after) => priceSideEffects({ beforeSkus: before.skus, afterSkus: after.skus, beforeItem: before.item, afterItem: after.item, skuId: tg.id }),
                report: (tg, before, after) => {
                    const old = before.judged.before;
                    return { price: { before: old?.price ?? null, after: after.observed.price ?? null }, originalPrice: { before: old?.originalPrice ?? null, after: after.observed.originalPrice ?? null }, units: '分' };
                },
            };
        },
    });
}
