// `item-skus`: the 商品管理 list in its 规格视图 — one SKU per row (POST product/search_sku, the request the page sends when the radio is on 规格视图). Read only.
//
//   the list        POST product/search_sku            {pageNo, pageSize, searchOrder, searchFilter, searchSkuDetailOption}   (camelCase, as the page sends it)
//   --reconcile     POST product/get_skus_by_item_ids  {itemIds, searchSkuDetailOption}  — the same SKUs read the way the page's modals read them, compared field by field
//
// It is the SKU list of the 商品管理 page, not the inventory-management list (`stock`, product/stock/search_sku) and not the item view (`items`). The item view's rows are items;
// here every row is a SKU with its price (分), stock per warehouse (件), state, category path, logistics plan and sale counts. See src/ark/item-skus.mjs for the request the page
// builds and for what each filter is judged on.

import { XhsError, usageError } from '../errors.mjs';
import {
    RECONCILE_CHUNK, SEARCH_DEPTH_MAX, SKU_APP, SKU_PAGE_DEFAULT, SKU_PAGE_MAX, SKU_PATHS, SKU_TABS, SKU_UNITS, SORT_FIELDS, WITHHELD,
    assertSkuRows, checkSkuRows, compareWithDetail, readSkuPage, readSkusMap, reconcileBody, skuFilters, skuListBody, skuRow,
} from '../ark/item-skus.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, reconcile: { type: 'boolean' },
    tab: { type: 'string' }, 'item-id': { type: 'list' }, keyword: { type: 'string' }, 'price-min': { type: 'string' }, 'price-max': { type: 'string' },
    'stock-min': { type: 'string' }, 'stock-max': { type: 'string' }, category: { type: 'string' }, 'logistics-plan': { type: 'list' },
    'created-from': { type: 'string' }, 'created-to': { type: 'string' }, gift: { type: 'string' }, 'union-type': { type: 'string' }, 'stock-way': { type: 'string' },
    sort: { type: 'string' },
};

export const help = `xhs item-skus — the 商品管理 list in its 规格视图: one SKU per row (read only, one request per page)

  --tab <t>              ${Object.entries(SKU_TABS).map(([k, v]) => `${k} (${v.label})`).join(' | ')}; default all — the tabs that have a 规格视图
  --item-id <id,id,…>    only the SKUs of these items (up to 100; the filter the coupon drawer sends)
  --keyword <text>       商品名称 / ID / 货号 / 编码, as the page's search box (commas separate several)
  --price-min <元> --price-max <元>   售卖价 range (元, at most two decimals; sent in 分)
  --stock-min <件> --stock-max <件>   库存 range (件)
  --category <level>:<id>  商品类目 — the level of the category in the tree (a leaf of a two-level tree is 2), e.g. 2:abc123
  --logistics-plan <id,…>  物流模板 ("xhs item-config" lists the shop's plans)
  --created-from <day> --created-to <day>   创建时间 (Beijing days YYYY-MM-DD, both inclusive)
  --gift <true|false>    是否赠品 (--tab all only, as the page)
  --union-type <single|combo|pkg>   商品类型: 单品 / 组合品 / 多包组商品
  --stock-way <normal|multi>        库存类型: 普通库存 / 多仓区域库存
  --sort <column>:<asc|desc>        ${Object.keys(SORT_FIELDS).join(' | ')}; default created:desc (the page's default)
  --reconcile            also read the same items with get_skus_by_item_ids (${RECONCILE_CHUNK} items per request) and compare price, market price, stock per warehouse, available,
                         buyable, freeze and deleted SKU by SKU
${PAGING_HELP}  --raw                every field of each SKU (images, attributes, the seller id, the xsec_token …), as the platform sends it; marks the result sensitive
${PAGE_HELP}
Prices are 分 (integers, as the platform sends them), stock is 件 per warehouse (stockTotal is their sum; a SKU with no stock record has none known, not 0), times are
epoch milliseconds with the Beijing time alongside. result.filtersChecked says, per filter, how many rows it was checked on and what could not be checked: the platform
silently drops a filter it does not understand, so a filter is only reported verified when rows were held to it. The search is refused beyond ${SEARCH_DEPTH_MAX} rows
(pageNo × pageSize): narrow it with filters. The page asks 20 rows at a time; --page-size takes up to ${SKU_PAGE_MAX}.
Know before you rely on a read: a SORTED read that spans pages repeats rows (and so skips others) — the platform's paging is not stable under a sort with ties (seen 2026-10-13:
three pages of 50 under price:asc repeated 6 rows); the result then says incomplete with the repeats in \`problems\`. Read a sorted list as ONE page (--page-size up to ${SKU_PAGE_MAX}).
Nothing is changed: the page's price, stock and shelf edits are other commands (item-price, stock-adjust, item-shelf).
`;

export async function run(opts, ctx) {
    const f = skuFilters(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: SKU_PAGE_DEFAULT, maxSize: SKU_PAGE_MAX });
    if (pageSize * maxPages > SEARCH_DEPTH_MAX) {
        throw usageError(`the platform refuses a search deeper than ${SEARCH_DEPTH_MAX} rows and this read could reach ${pageSize * maxPages} (--page-size ${pageSize} × ${maxPages} pages)`,
            'Lower --page-size or --pages, or narrow the list with filters.');
    }
    skuListBody(f, { page: 1, pageSize });   // validate before touching the browser
    ctx.note(`reading up to ${maxPages} page(s) of the 规格视图 (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs, transport }) => {
        const read = async (path, extra) => {
            try {
                return await readPlatform(t, req(site, path, extra), { timeoutMs, app: SKU_APP });
            } catch (err) {
                // POST search_sku answered code -1 with no words to an UNSIGNED request over HTTP (2026-10-13), as the endpoints that enforce the XYS signature do
                if (transport === 'http' && err instanceof XhsError && err.code === 'PLATFORM_ERROR' && /answered code -1/.test(err.message) && !err.hint) {
                    err.hint = 'code -1 with no message is the platform refusing an UNSIGNED request to an endpoint that enforces the XYS signature (search_sku did so over --transport http on 2026-10-13): read the 规格视图 with the page transport.';
                }
                throw err;
            }
        };
        const r = await readPages({
            name: `item-skus (${f.tab})`, pageSize, maxPages, rowKey: (row) => row?.skuId,
            readPage: async (page) => {
                const data = (await read(SKU_PATHS.list, { body: skuListBody(f, { page, pageSize }) })).data;
                const p = readSkuPage(data);
                return { list: assertSkuRows(p.skus), total: p.total };
            },
        });
        noteIncomplete(ctx, 'item-skus', r);
        const filtersChecked = checkSkuRows(r.rows, f);
        const itemIds = [...new Set(r.rows.map((s) => s.itemId))];
        const result = {
            site: site.id, view: 'sku', tab: f.tab,
            filters: {
                tab: f.tab, itemIds: f.itemIds, keyword: f.keyword, priceFrom: f.priceFrom, priceTo: f.priceTo, stockFrom: f.stockFrom, stockTo: f.stockTo,
                category: f.category, logisticsPlanIds: f.logisticsPlanIds, createdFrom: f.createdFrom, createdTo: f.createdTo, isGift: f.isGift, unionType: f.unionType,
                stockWay: f.stockWay, sort: f.sort ? `${f.sort.column}:${f.sort.order}` : null,
            },
            filtersChecked,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
            items: itemIds.length,
            units: SKU_UNITS,
            withheld: opts.raw ? [] : WITHHELD,
            skus: opts.raw ? r.rows : r.rows.map(skuRow),
        };
        if (f.itemIds.length && r.complete) result.itemsNotReturned = f.itemIds.filter((id) => !itemIds.includes(id));
        if (opts.reconcile) {
            if (itemIds.length === 0) {
                result.reconcile = { requests: 0, note: 'no rows were read, so there is nothing to compare' };
            } else {
                const map = {};
                let requests = 0;
                for (let i = 0; i < itemIds.length; i += RECONCILE_CHUNK) {
                    const chunk = itemIds.slice(i, i + RECONCILE_CHUNK);
                    const part = readSkusMap((await read(SKU_PATHS.byItems, { body: reconcileBody(chunk) })).data);
                    requests += 1;
                    for (const id of chunk) {
                        if (!Object.hasOwn(part, id)) throw new XhsError('SCHEMA_MISMATCH', `get_skus_by_item_ids did not answer item ${id}; nothing is compared on a guess`, { hint: 'The detail read has no entry for an item the list returned.' });
                        map[id] = part[id];
                    }
                }
                result.reconcile = { requests, ...compareWithDetail(r.rows, map) };
            }
        }
        if (opts.raw) rawWarning(ctx, 'the seller id, the xsec_token, image links and every attribute of each SKU');
        return { result, sensitive: Boolean(opts.raw) };
    });
}
