// `stock-log`: the 库存变更记录 of one SKU — every stock change the platform kept for it (创单预扣库存, 取消订单回滚库存, ERP同步库存, 初始化库存 …), newest
// first, per warehouse. Read only: nothing is adjusted, cleared, exported or set.
//
//   the SKU         POST product/stock/search_sku   the row the page opens the drawer from (its warehouses, its stock now)
//   the log         POST query_inventory_log        {warehouse_code, sku_id, channel_type}   once per warehouse (snake_case on the wire)
//   channel SKUs    a channel SKU's log is the log of the common-tab SKU that holds its stock (its records carry that SKU's id), so that SKU is looked up
//                   too and the relation is checked (same barcode and ERP code)
//
// The page's drawer sends the SKU and ONE warehouse (the row's first, changeable in a drop-down). A wrong or empty warehouse is answered `ok` with an
// empty log — the same as "no changes" — so the SKU is looked up first, only warehouses it has a stock record in are asked, and a SKU with several
// warehouses gets one request per warehouse (the page would show only the first). The answer is checked, not trusted: newest first, a running total
// (each record's quantity is the change since the one before), and the newest record against the SKU's stock now (see src/ark/inventory.mjs).

import { XhsError, usageError } from '../errors.mjs';
import { INVENTORY_APP, INVENTORY_PATHS, LOG_CHANNELS, LOG_UNITS, assertSkuId, checkLog, logBody, logRecords, logRow } from '../ark/inventory.mjs';
import { STOCK_PATHS, STOCK_TABS, assertStockRows, stockFilters, stockListBody, stockRow } from '../ark/stock.mjs';
import { requireOption } from '../args.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, sku: { type: 'string' }, tab: { type: 'string' }, warehouse: { type: 'string' } };

export const help = `xhs stock-log — the stock change log of one SKU, newest first (read only)

  --sku <id>           the SKU (required); "xhs stock --code <barcode|item id|sku id>" finds it
  --tab <t>            common (default) | channel | activity — the tab the SKU is on (the page opens the log from that row)
  --warehouse <code>   one of the SKU's warehouses (default: every warehouse the SKU has a stock record in, one request each)
${PAGE_HELP}
The platform answers an unknown or empty warehouse with an empty log — the same as "no changes" — so the SKU is looked up first and only its own
warehouses are asked; a warehouse the SKU does not have is refused (exit 2) before any log is asked for.
records: create_time, op_type, quantity (signed 件), quantity_after_change (the stock right after), the warehouse, details (the order number behind
an order change). The platform keeps the last 6 months and answers at most 1000 records: a log that long is said to be possibly cut.
result.warehouses[]  per warehouse: the stock now, how many records, whether they are newest first, whether each record's quantity is the change
                     since the one before (a running total), whether the newest record equals the stock now. result.problems lists what did not hold.
A channel SKU's log is the log of the common-tab SKU that holds its stock: its records carry that SKU's id (warehouses[].logSkuId), and the command
looks that SKU up and checks it has the same barcode and ERP code (ownerVerified) instead of assuming it.
`;

export async function run(opts, ctx) {
    const skuId = assertSkuId(requireOption(opts, 'sku'));
    const tab = String(opts.tab ?? 'common');
    if (!STOCK_TABS.includes(tab)) throw usageError(`--tab must be one of ${STOCK_TABS.join(', ')} (got "${tab}")`);
    let only = null;
    if (opts.warehouse !== undefined) {
        only = String(opts.warehouse).trim();
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(only)) throw usageError(`--warehouse takes a warehouse code such as CPartner (got "${only.slice(0, 40)}")`);
    }
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: INVENTORY_APP });
        // A SKU on a tab: the row the page opens the drawer from. A code search also matches barcodes and item ids, so the row is picked by its own id.
        const findSku = async (onTab, id) => {
            const list = await read(STOCK_PATHS.list, { body: stockListBody(stockFilters({ tab: onTab, code: id }), { page: 1, pageSize: 50 }) });
            return assertStockRows(listField(list.data, 'skus', 'the stock list'), onTab).find((r) => r.skuId === id) ?? null;
        };
        const row = await findSku(tab, skuId);
        if (!row) {
            throw new XhsError('NOT_FOUND', `no SKU ${skuId} on the ${tab} tab of 库存管理; nothing else was asked`,
                { hint: 'Check the id with "xhs stock --code <id>" and the tab (--tab common | channel | activity). The change log is asked for a warehouse of a SKU that exists.' });
        }
        if (!Array.isArray(row.baseStockInfos)) {
            throw new XhsError('SCHEMA_MISMATCH', `SKU ${skuId} on the ${tab} tab has no baseStockInfos, so there is no warehouse to ask the change log for; nothing was returned`,
                { hint: 'The response shape may have changed — capture the page and compare.' });
        }
        const have = row.baseStockInfos;
        if (only !== null && !have.some((w) => w.whcode === only)) {
            throw usageError(`SKU ${skuId} has no stock record in warehouse ${only} (its warehouses: ${have.map((w) => w.whcode).join(', ') || 'none'}); the platform would answer an empty log, which looks like "no changes"`,
                'Leave --warehouse out to read every warehouse the SKU has.');
        }
        const chosen = only === null ? have : have.filter((w) => w.whcode === only);
        const problems = [];
        if (chosen.length === 0) problems.push('the SKU has no per-warehouse stock records, so there is no warehouse to ask for a change log');
        const channelType = LOG_CHANNELS[tab];
        const warehouses = [];
        const records = [];
        for (const w of chosen) {
            const body = logBody({ warehouseCode: w.whcode, skuId, channelType });
            const { records: recs, logSkuId } = logRecords((await read(INVENTORY_PATHS.log, { method: 'POST', body })).data, { skuId, warehouseCode: w.whcode, allowOwner: tab === 'channel' });
            const check = checkLog(recs, { currentStock: typeof w.stock === 'number' && Number.isFinite(w.stock) ? w.stock : null });
            const { problems: own, ...summary } = check;
            const entry = { whcode: w.whcode, whcodeCN: w.whcodeCN ?? null, ...summary };
            // A channel SKU's log is the log of the SKU that holds its stock: the records carry THAT SKU's id. The relation is checked here, not assumed —
            // the id must be a common-tab SKU with this SKU's barcode and ERP code — and said when it does not hold.
            if (logSkuId !== null && logSkuId !== skuId) {
                const owner = await findSku('common', logSkuId);
                const same = (k) => typeof row[k] === 'string' && row[k] !== '' && owner?.[k] === row[k];
                const verified = owner !== null && same('barcode') && same('erpCode');
                entry.logSkuId = logSkuId;
                entry.ownerVerified = verified;
                if (!verified) own.push(`the records carry SKU ${logSkuId}, not the one asked, and it is not a common-tab SKU with this SKU's barcode and ERP code: whose log this is cannot be told`);
            }
            warehouses.push({ ...entry, complete: own.length === 0 });
            for (const p of own) problems.push(chosen.length > 1 ? `${w.whcode}: ${p}` : p);
            for (const x of recs) records.push(logRow(x));
        }
        if (problems.length) ctx.note(`[INCOMPLETE] stock-log: ${problems.join('; ')}`);
        return {
            result: {
                site: site.id, tab, channelType, sku: stockRow(row),
                warehouses, total: records.length, complete: problems.length === 0, problems,
                records, units: LOG_UNITS,
            },
        };
    });
}
