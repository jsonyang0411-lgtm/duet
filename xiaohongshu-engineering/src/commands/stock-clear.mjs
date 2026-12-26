// `stock-clear`: clear (set to 0) the stock of ONE multi-warehouse SKU in ONE of its warehouses, or in all of them, the way the 库存管理 list's 「清空在仓库存」 icon does
// (src/ark/stock-write-more.mjs). Only the page's single-row, synchronous form (async: false): the toolbar's batch clear of many SKUs (a task) is not built.
//
// Write, buyer-visible: a cleared warehouse is sold out at once, and the page's batch dialog says 清空后操作不可恢复. Preview unless --execute: the exact request, nothing read, nothing sent. With
// --execute: the shop's freeze and the SKU's row are read and held to the page's rule for the icon (a 多仓区域库存 SKU that is not a 组合品, a channel SKU, a 多包组, frozen — anything
// else → STATE_CONFLICT, nothing sent; every warehouse it would clear already at 0 → NO_CHANGE_NEEDED), then ONE batch_clear_sku_stock, never retried, then the row is read again and
// each cleared warehouse must show stock 0. A failure row in an ok answer is read back all the same. The stock change log's newest record of a cleared warehouse is read too and shown
// (not judged).
//
// What the request carries is the page's: a row with exactly one warehouse sends that warehouse's code (whcode); a row with several (or an expanded parent) sends none, and the platform
// then clears every warehouse of the SKU — so a SKU with several warehouses needs --warehouse (one of them, as a child row of the expanded list does) or --all-warehouses, on purpose.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). The account these were built on has no multi-warehouse SKU, so the icon exists for none
// of its SKUs; a first real run needs a written agreement for ONE chosen SKU.

import { usageError } from '../errors.mjs';
import { INVENTORY_PATHS, logBody, logRecords, logRow } from '../ark/inventory.mjs';
import { SHOP_PATHS, failureText, readSellerFreeze } from '../ark/item-write.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import {
    CLEAR_PATH, STOCK_MORE_APP, STOCK_MORE_UNITS, checkSkuId, checkWarehouse, clearBody, judgeClear, observedAfterClear, otherWarehousesMoved,
} from '../ark/stock-write-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readStockSubject } from './stock-unbind.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'item.stock.clear';

/** The log of at most this many cleared warehouses is read after a clear (one read each; the log is shown, not judged). */
const LOG_WAREHOUSES_MAX = 5;

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'sku-id': { type: 'string' }, warehouse: { type: 'string' }, 'all-warehouses': { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs stock-clear — clear the stock of one multi-warehouse SKU in one warehouse, or in all of them (库存管理 → 在仓库存 → 清空; preview unless --execute)

  --sku-id <id>        the SKU (required; "xhs stock --stock-way multi" lists the multi-warehouse ones)
  --warehouse <code>   clear only this warehouse's stock (the page's per-warehouse row; "xhs stock --code <sku id>" shows the SKU's warehouses)
  --all-warehouses     clear every warehouse of the SKU (the page's row of the SKU itself). Exactly one of --warehouse and --all-warehouses is required
  --execute            read the shop's freeze and the SKU's stock row, send ONE batch_clear_sku_stock, read the row again (and the change log of the cleared warehouse)
${WRITE_PAGE_HELP}
BUYER-VISIBLE: a cleared warehouse is sold out at once; the page's batch dialog says 清空后操作不可恢复 and this tool has no command that puts the numbers back (stock-adjust refuses multi-warehouse
SKUs; the stock change log, "xhs stock-log", keeps the earlier numbers). The page draws the icon only for a 多仓区域库存 SKU (enableMultiWarehouse) that is not a 组合品, not a
channel SKU, not a 多包组 (ipq > 1), and while neither the shop nor the item is frozen; refused here the same way (STATE_CONFLICT, nothing sent). A single-warehouse SKU's stock is
changed with "xhs stock-adjust --set 0". Only the single-SKU synchronous form is built (async: false): the toolbar's batch clear is a task and is not sent.
Not run on the real platform yet; the account it was built on has no multi-warehouse SKU. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less, 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const skuId = checkSkuId(opts['sku-id']);
    const all = opts['all-warehouses'] === true;
    if ((opts.warehouse !== undefined) === all) throw usageError('give exactly one of --warehouse <code> (one warehouse) and --all-warehouses (every warehouse of the SKU)');
    const whcode = opts.warehouse === undefined ? undefined : checkWarehouse(opts.warehouse);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'sku-stock-clear', id: skuId, request: req(site, CLEAR_PATH, { body: clearBody({ skuId, whcode }) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: STOCK_MORE_APP, targets: [target], settle: { attempts: 3, delayMs: 2000 },
        header: {
            object: 'sku-stock-clear', skuId, ...(all ? { warehouses: 'all' } : { warehouse: whcode }), units: STOCK_MORE_UNITS,
            reach: 'buyer-visible: the cleared warehouse is sold out at once; the page\'s batch dialog says 清空后操作不可恢复',
        },
        announce: 'the shop freeze and the SKU\'s stock row read, ONE batch_clear_sku_stock (async: false), the SKU\'s stock row read again, the stock change log of a cleared warehouse read',
        previewNote: all
            ? 'nothing was read or sent; --all-warehouses clears every warehouse of the SKU: with --execute the row is read first, and a SKU with exactly one warehouse is sent as the page sends it, with that warehouse\'s whcode'
            : 'nothing was read or sent; with --execute the shop\'s freeze and the SKU\'s row are read and held to the page\'s rule for the icon, ONE batch_clear_sku_stock is sent, the row is read again',
        undo: () => null,
        recheck: () => `xhs stock --code ${skuId}   (the SKU's warehouses and stock as the platform has them now; "xhs stock-log --sku ${skuId} --warehouse <code>" the change log) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const sellerFreeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
                const subject = await readStockSubject(read, skuId);
                const judged = judgeClear({ subject, sellerFreeze, whcode, all });
                if (judged.request) {
                    tg.request = req(site, CLEAR_PATH, { body: judged.request });      // the request as the page sends it for this row: the only warehouse's code, or none
                    tg.requested = judged.requested;
                }
                return { sellerFreeze, subject, judged };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureText(answer.data),
            failure: (tg, answer) => promptFailure(answer),
            readAfter: async (tg, answer, before) => {
                const subject = await readStockSubject(read, skuId);
                const observed = observedAfterClear(subject, before.judged.targets);
                const notes = [];
                if (typeof answer.data?.taskId === 'string' && answer.data.taskId !== '') {
                    notes.push(`the answer carries a task id (${answer.data.taskId}) although the request is the page's synchronous form: the work may still be running — "xhs task-history --task-id ${answer.data.taskId}" reads it`);
                }
                if (!subject.found) notes.push('the SKU is no longer on the common stock list after the clear: whether that is the clear or something else is not known');
                // the change log is the platform's own record of what happened to the stock: read only once the stock is where it was asked to be, shown and not judged
                const reached = JSON.stringify(observed) === JSON.stringify(tg.requested);
                let logs = null;
                if (reached) {
                    logs = [];
                    for (const w of before.judged.targets.slice(0, LOG_WAREHOUSES_MAX)) {
                        try {
                            const data = (await read(INVENTORY_PATHS.log, { method: 'POST', body: logBody({ warehouseCode: w.whcode, skuId, channelType: 'DEFAULT' }) })).data;
                            const { records } = logRecords(data, { skuId, warehouseCode: w.whcode });
                            logs.push({ warehouse: w.whcode, newestRecord: records.length ? logRow(records[0]) : null });
                        } catch (e) {
                            // only the platform's own words and a changed answer are the log's trouble; a login, risk control or send failure still ends the run
                            if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
                            logs.push({ warehouse: w.whcode, newestRecord: null, note: `the change log could not be read (${e.message})` });
                        }
                    }
                }
                return {
                    id: skuId, observed, subject, notes,
                    info: { changeLog: logs === null ? 'not read: the stock is not (yet) at the requested state' : logs, note: 'the change log is read and shown, not judged' },
                };
            },
            sideEffects: (tg, before, after) => otherWarehousesMoved({ others: before.judged.others, subject: after.subject, action: 'clear' }),
            report: (tg, before, after) => ({
                form: before.judged.form,
                stocks: {
                    before: Object.fromEntries(before.judged.targets.map((t) => [t.whcode, t.stock])),
                    after: after.observed.stocks ?? null,
                },
                warnings: before.judged.warnings,
            }),
        }),
    });
}
