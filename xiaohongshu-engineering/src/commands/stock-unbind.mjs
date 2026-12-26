// `stock-unbind`: take ONE warehouse off ONE multi-warehouse SKU, the way the 库存管理 list's 「解除」 icon does (src/ark/stock-write-more.mjs).
//
// Write, buyer-visible: the SKU is no longer sold from that warehouse. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute: the shop's freeze and the
// SKU's row are read first and held to the page's own rule for the icon (a 多仓区域库存 SKU that is not a 组合品, a channel SKU, a 多包组, frozen — anything else → STATE_CONFLICT,
// nothing sent), the warehouse must be one the SKU has, then ONE remove_sku_whcodes, never retried, then the row is read again and must no longer list the warehouse (and still list the
// others). A failure row in an ok answer is read back all the same.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). The account these were built on has no multi-warehouse SKU, so the icon exists for none
// of its SKUs: the request is the page code's, the answer's shape has never been seen, and a first real run needs a written agreement for ONE chosen SKU and warehouse.

import { assertStockRows, STOCK_PATHS, stockFilters, stockListBody } from '../ark/stock.mjs';
import { SHOP_PATHS, failureText, readSellerFreeze } from '../ark/item-write.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import {
    STOCK_MORE_APP, STOCK_MORE_UNITS, UNBIND_PATH, checkSkuId, checkWarehouse, judgeUnbind, observedAfterUnbind, otherWarehousesMoved, stockSubject, unbindBody,
} from '../ark/stock-write-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'item.stock.unbind';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'sku-id': { type: 'string' }, warehouse: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs stock-unbind — take one warehouse off one multi-warehouse SKU (库存管理 → 仓库信息 → 解除; preview unless --execute)

  --sku-id <id>        the SKU (required; "xhs stock --stock-way multi" lists the multi-warehouse ones)
  --warehouse <code>   the warehouse to take off it (required; "xhs stock --code <sku id>" shows the SKU's warehouses)
  --execute            read the shop's freeze and the SKU's stock row, send ONE remove_sku_whcodes, read the row again
${WRITE_PAGE_HELP}
BUYER-VISIBLE: the SKU is no longer sold from that warehouse at once. The page draws the icon only for a 多仓区域库存 SKU (enableMultiWarehouse) that is not a 组合品, not a channel SKU,
not a 多包组 (ipq > 1), and while neither the shop nor the item is frozen; refused here the same way (STATE_CONFLICT, nothing sent). The warehouse must be one the SKU has a stock
record in; the SKU's only warehouse can be taken off too (the page allows it) and then the SKU has none — said in the preview. No command of this tool binds a warehouse again.
Not run on the real platform yet; the account it was built on has no multi-warehouse SKU. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less, 2 usage or refused before sending, 77 login.
`;

/** The stock list row of one SKU, as the page reads it (the common tab, a search by the SKU's id). Shared with stock-clear. */
export async function readStockSubject(read, skuId) {
    const data = (await read(STOCK_PATHS.list, { body: stockListBody(stockFilters({ code: [skuId] }), { page: 1, pageSize: 20 }) })).data;
    return stockSubject(assertStockRows(listField(data, 'skus', 'the stock list'), 'common'), skuId);
}

export async function run(opts, ctx) {
    const skuId = checkSkuId(opts['sku-id']);
    const whcode = checkWarehouse(opts.warehouse);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'sku-warehouse-binding', id: skuId, request: req(site, UNBIND_PATH, { body: unbindBody({ skuId, whcode }) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: STOCK_MORE_APP, targets: [target], settle: { attempts: 3, delayMs: 2000 },
        header: {
            object: 'sku-warehouse-binding', skuId, warehouse: whcode, units: STOCK_MORE_UNITS,
            reach: 'buyer-visible: the SKU is no longer sold from this warehouse; no command of this tool binds it again',
        },
        announce: 'the shop freeze and the SKU\'s stock row read, ONE remove_sku_whcodes, the SKU\'s stock row read again',
        previewNote: 'nothing was read or sent; with --execute the shop\'s freeze and the SKU\'s row are read and held to the page\'s rule for the icon, ONE remove_sku_whcodes is sent, the row is read again',
        undo: () => null,
        recheck: () => `xhs stock --code ${skuId}   (the SKU's warehouses and stock as the platform has them now) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const sellerFreeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
                const subject = await readStockSubject(read, skuId);
                const judged = judgeUnbind({ subject, sellerFreeze, whcode });
                if (judged.requested) tg.requested = judged.requested;
                return { sellerFreeze, subject, judged };
            },
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureText(answer.data),
            failure: (tg, answer) => promptFailure(answer),
            readAfter: async (tg, answer, before) => {
                const subject = await readStockSubject(read, skuId);
                const notes = [];
                if (typeof answer.data?.taskId === 'string' && answer.data.taskId !== '') {
                    notes.push(`the answer carries a task id (${answer.data.taskId}) although the request is the page's synchronous form: the work may still be running — "xhs task-history --task-id ${answer.data.taskId}" reads it`);
                }
                if (!subject.found) notes.push('the SKU is no longer on the common stock list after the unbind: whether that is the unbind or something else is not known');
                return { id: skuId, observed: observedAfterUnbind(subject), subject, notes };
            },
            sideEffects: (tg, before, after) => otherWarehousesMoved({ others: before.judged.others, subject: after.subject, action: 'unbind' }),
            report: (tg, before, after) => ({
                warehouses: { before: before.subject.facts.warehouses.map((w) => w.whcode).sort(), after: after.observed.warehouses ?? null },
                warnings: before.judged.warnings,
            }),
        }),
    });
}
