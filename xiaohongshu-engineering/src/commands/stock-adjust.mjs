// `stock-adjust`: change the stock of ONE SKU in ONE warehouse, the way the 库存管理 page's 编辑库存 drawer does (src/ark/stock-write.mjs).
//
// Write. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute: the SKU is read from the stock list first (not found, a channel SKU,
// a multi-warehouse SKU, a result outside 0..100000 → STATE_CONFLICT, nothing sent; already at the stock asked with --set → NO_CHANGE_NEEDED), then ONE
// adjust_sku_stock, never retried, then the stock list is read again and the warehouse's stock must be what the change makes it. A sale or a return in between shows
// as a different stock: ACCEPTED_UNVERIFIED with both numbers, never a quiet success. The change log's newest record is read too and reported (not judged).
//
// The page's request is the CHANGE (stockChange), not the new stock; the platform applies it to the stock it has then, so --change is exact and race-free, and --set is a
// change computed from the read just before. Run on the real platform and read back 2026-10-09 (the write registry's `live`, docs/VALIDATION.md §三十三).

import { usageError } from '../errors.mjs';
import { STOCK_PATHS, assertStockRows, stockFilters, stockListBody } from '../ark/stock.mjs';
import { ADJUST_APP, ADJUST_PATH, STOCK_MAX, STOCK_MIN, adjustBody, adjustSubject, judgeAdjust, readAmount } from '../ark/stock-write.mjs';
import { INVENTORY_PATHS, logBody, logRecords, logRow } from '../ark/inventory.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'item.stock.adjust';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'sku-id': { type: 'string' }, warehouse: { type: 'string' }, change: { type: 'string' }, set: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs stock-adjust — change the stock of one SKU in one warehouse (preview unless --execute)

  --sku-id <id>        the SKU (required)
  --warehouse <code>   the warehouse code of the stock to change (required; "xhs stock --code <sku id>" shows it)
  --change <±n>        add or take away n pieces — the page's own operation (库存变动), applied to the stock the platform has when it gets the request
  --set <n>            end at n pieces (0..${STOCK_MAX}): a change computed from the stock read just before; a sale in between shows in the read-back
  --execute            read the SKU, send ONE adjust_sku_stock, read the SKU back
${WRITE_PAGE_HELP}
The page refuses a stock below ${STOCK_MIN} or above ${STOCK_MAX}; so does this. A channel SKU (its stock is the owner SKU's) and a multi-warehouse SKU are refused: the page
edits them in other forms. The change log's newest record is read after the write and shown (not judged). Verified on the real platform 2026-10-09 (docs/VALIDATION.md §三十三).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const skuId = String(opts['sku-id'] ?? '').trim();
    const whcode = String(opts.warehouse ?? '').trim();
    if (!skuId) throw usageError('--sku-id is required');
    if (!whcode) throw usageError('--warehouse is required (the warehouse code of the stock to change)');
    const amount = readAmount({ change: opts.change, set: opts.set });
    const want = { whcode, ...amount };
    const site = getSite(opts.site ?? DEFAULT_SITE);

    // --change sends exactly what the page sends. --set cannot know its change before the read, so the target holds a request that is only to be SHOWN until the read
    // has settled the change; the write guard refuses that placeholder body (a stockChange that is not a whole number), so it cannot be sent by mistake.
    const resolved = amount.change !== undefined;
    const target = {
        kind: 'sku-stock', id: skuId,
        request: req(site, ADJUST_PATH, { body: resolved
            ? adjustBody({ skuId, whcode, change: amount.change })
            : { adjustStockInfo: [{ skuId, whcode, stockChange: `(--set ${amount.set}: the change is --set minus the stock read at --execute)` }] } }),
        requested: { stock: undefined },
        unverifiable: [],
    };
    const undo = (tg, after, before) => {
        const sent = tg.sentChange ?? amount.change;
        return typeof sent === 'number' ? `xhs stock-adjust --sku-id ${skuId} --warehouse ${whcode} --change ${-sent > 0 ? '+' : ''}${-sent} --execute` : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ADJUST_APP, targets: [target], header: { object: 'sku-stock', skuId, warehouse: whcode, ...(resolved ? { change: amount.change } : { set: amount.set }) },
        announce: 'one stock list read, one adjust_sku_stock, one stock list read, one stock change log read',
        previewNote: resolved ? 'nothing was sent' : 'nothing was sent; with --set the change is computed at --execute from the stock read just before',
        undo,
        recheck: () => `xhs stock --code ${skuId}   (the stock of warehouse ${whcode}; and xhs stock-log --sku ${skuId} --warehouse ${whcode}) — read before sending anything again: a change sent twice is applied twice`,
        hooks: ({ read }) => {
            const readSku = async () => {
                const body = stockListBody(stockFilters({ code: [skuId] }), { page: 1, pageSize: 20 });
                const data = (await read(STOCK_PATHS.list, { method: 'POST', body })).data;
                const rows = assertStockRows(listField(data, 'skus', 'the stock list'), 'common');
                return adjustSubject(rows, skuId, whcode);
            };
            return {
                readBefore: async (tg) => {
                    const subject = await readSku();
                    const j = judgeAdjust(subject, want);
                    if (j.change !== undefined) {
                        // the change is settled: the request that is sent is the page's, with this change; the numbers it was judged on stay on the row
                        tg.request = req(site, ADJUST_PATH, { body: adjustBody({ skuId, whcode, change: j.change }) });
                        tg.sentChange = j.change;
                        tg.requested = { stock: j.after };
                    }
                    return { subject, judged: j };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg) => {
                    const subject = await readSku();
                    let info = null;
                    try {
                        const data = (await read(INVENTORY_PATHS.log, { method: 'POST', body: logBody({ warehouseCode: whcode, skuId, channelType: 'DEFAULT' }) })).data;
                        const { records } = logRecords(data, { skuId, warehouseCode: whcode });
                        info = { newestLogRecord: records.length ? logRow(records[0]) : null, note: 'the change log is read and shown, not judged' };
                    } catch (e) {
                        // only the platform's own words and a changed answer are the log's trouble; a login, risk control or send failure still ends the run
                        if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
                        info = { newestLogRecord: null, note: `the change log could not be read (${e.message})` };
                    }
                    return { id: skuId, observed: { stock: subject.stock ?? undefined }, info };
                },
                report: (tg, before, after) => ({ stock: { before: before.subject.stock, after: after.observed.stock ?? null }, sentChange: tg.sentChange ?? null }),
            };
        },
    });
}

