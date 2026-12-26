// `stock`: the 库存管理 lists of /app-item/stock — 普通库存, 渠道库存 and 活动库存 — one SKU per row with its stock per warehouse. Read only:
// no stock is adjusted, cleared or exported, and nothing is written (the page's edit, batch-clear and export calls are not built).
//
//   the list        POST product/stock/search_sku     {searchOrder?, searchFilter, searchSkuDetailOption, pageNo, pageSize}
//   --warehouses    POST product/query_warehouse      {pageNo: 1, pageSize: 1000}     (the page's 仓库信息 drop-down)
//
// The settings the list is judged by and the records of one SKU are their own commands: `stock-settings` (the low-inventory alarm and the rollback
// strategy) and `stock-log` (the stock change log of a SKU). --low reads the alarm setting the way `stock-settings` does.
//
// This is inventory management. It is NOT product/search_sku, the item-centric SKU search behind the coupon detail (the SKUs of the
// items a coupon covers) — a different endpoint with a different job, not read here. See src/ark/stock.mjs for what the platform
// does that a caller must know: it drops a sort direction it does not know, sorted paging repeats and skips rows, the common tab's total
// is one more than its rows, and it refuses searches deeper than 10000 rows.

import { XhsError, usageError } from '../errors.mjs';
import { STOCK_APP, STOCK_PAGE_MAX, STOCK_PATHS, STOCK_UNITS, SEARCH_DEPTH_MAX, assertStockRows, checkStockRows, stockFilters, stockListBody, stockRow, warehouseBody, warehouseList } from '../ark/stock.mjs';
import { readPlatform } from '../platform.mjs';
import { readAlarmSetting } from './stock-settings.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, warehouses: { type: 'boolean' },
    tab: { type: 'string' }, low: { type: 'boolean' }, 'out-of-stock': { type: 'boolean' }, 'on-shelf': { type: 'string' }, 'union-type': { type: 'string' },
    warehouse: { type: 'string' }, 'stock-way': { type: 'string' }, 'stock-mode': { type: 'string' }, keyword: { type: 'string' }, code: { type: 'list' }, sort: { type: 'string' },
    'activity-status': { type: 'string' }, 'activity-type': { type: 'string' }, 'activity-keyword': { type: 'string' },
};

export const help = `xhs stock — the 库存管理 lists: one SKU per row, its stock per warehouse (read only, one request per page)

  --tab <t>              common (普通库存, default) | channel (渠道库存) | activity (活动库存)
  common and channel tabs:
  --low                  低库存 (stock at or below the account's low-inventory alarm threshold; the alarm setting is read first — "xhs stock-settings" —
                         and the page greys this filter out while the alarm is off)
  --out-of-stock         缺货 (stock 0); not with --low, as on the page
  --on-shelf <true|false>   商品状态: 在架上 / 已下架 (leave it out for all)
  --union-type <single|combo>  商品类型: 单品 / 组合品
  --warehouse <whcode>   仓库信息 ("xhs stock --warehouses" lists the codes)
  --stock-way <normal|multi|step>  库存类型: 普通库存 / 多仓区域库存 / 阶梯库存
  --stock-mode <shared|independent>  库存模式 (channel tab): 共享库存 / 独立库存
  --sort <stock:asc|stock:desc>  by 在仓库存, the one sortable column
  activity tab:
  --activity-status <not-started|running>   --activity-type <1-5>   --activity-keyword <text>
  every tab:
  --keyword <text>       商品名称/关键词
  --code <c,c,…>         条形码 / 商品ID / SKU ID / 货号 / 商家编号, up to 50, comma-separated or repeated
  --warehouses           also the warehouse list (query_warehouse)
${PAGING_HELP}  --raw                every field of each SKU (images, attributes, prices, the seller id …), as the platform sends it
${PAGE_HELP}
Stock is in 件. Rows are the SKUs of the account: a common-tab row is a SKU of the account's own items, a channel-tab row a SKU of a
channel item. result.filtersChecked says, per filter, how many rows it was checked on and what could not be checked (an empty answer,
the activity tab whose rows have never been seen, a low-stock rule that depends on the alarm setting).

Know before you rely on a read: on the common tab the platform's total is one more than the rows it returns (checked against the item
list: no SKU is missing; complete stays false and problems says so); a sorted read that spans pages repeats and skips rows, and rows that tie on stock (or on a keyword's relevance) come back in an order that
differs from client to client — read a sorted list as ONE page (--page-size up to ${STOCK_PAGE_MAX}) and compare rows by skuId; a search
is refused beyond ${SEARCH_DEPTH_MAX} rows (pages × page size) — narrow it with filters. Nothing is adjusted, cleared or exported.
`;

export async function run(opts, ctx) {
    const f = stockFilters(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 100, maxSize: STOCK_PAGE_MAX });
    if (pageSize * maxPages > SEARCH_DEPTH_MAX) {
        throw usageError(`the platform refuses a search deeper than ${SEARCH_DEPTH_MAX} rows and this read could reach ${pageSize * maxPages} (--page-size ${pageSize} × ${maxPages} pages)`,
            'Lower --page-size or --pages, or narrow the list with filters.');
    }
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: STOCK_APP });
        const result = { site: site.id, tab: f.tab };
        if (opts.warehouses) {
            const w = warehouseList((await read(STOCK_PATHS.warehouses, { body: warehouseBody() })).data);
            result.warehouses = w.warehouses;
            result.warehouseCount = w.count;
            if (!w.complete) throw new XhsError('SCHEMA_MISMATCH', `the warehouse list reports ${w.count} warehouses but returned ${w.warehouses.length}; nothing was returned`);
        }
        // --low is judged against the account's alarm setting, read the way the page reads it. A setting that cannot be read is said, not guessed:
        // the low-stock filter is then reported unverified. Only the platform's own words and a changed answer are caught; a login, risk-control or
        // send failure still ends the run.
        let alarm = null;
        if (f.low) {
            try {
                alarm = (await readAlarmSetting(read)).alarm;
            } catch (e) {
                if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
                alarm = { available: false, reason: `the setting could not be read (${e.message})` };
            }
            result.lowInventoryAlarm = alarm;
        }
        const r = await readPages({
            name: `stock (${f.tab})`, pageSize, maxPages, rowKey: (row) => row?.skuId,
            readPage: async (page) => {
                const data = (await read(STOCK_PATHS.list, { body: stockListBody(f, { page, pageSize }) })).data;
                return { list: assertStockRows(listField(data, 'skus', 'the stock list'), f.tab), total: data.total };
            },
        });
        noteIncomplete(ctx, 'stock', r);
        const filtersChecked = checkStockRows(r.rows, f, { alarm });
        Object.assign(result, {
            filters: {
                tab: f.tab, low: f.low, outOfStock: f.outOfStock, onShelf: f.onShelf, unionType: f.unionType, warehouse: f.warehouse, stockWay: f.stockWay, stockMode: f.stockMode,
                keyword: f.keyword || null, codes: f.codes, sort: f.sort ? `stock:${f.sort.order}` : null,
                activityStatus: f.activityStatus, activityType: f.activityType, activityKeyword: f.activityKeyword || null,
            },
            filtersChecked,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
            units: STOCK_UNITS,
            skus: opts.raw ? r.rows : r.rows.map(stockRow),
        });
        if (opts.raw) rawWarning(ctx, 'the seller id and every attribute of each SKU');
        return { result, sensitive: Boolean(opts.raw) };
    });
}
