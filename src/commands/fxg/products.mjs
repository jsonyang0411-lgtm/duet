// `fxg products`: the shop's on-sale products (商品管理 › 在售中).
//
// Same request the 商品管理 page sends (captured 2026-09-28): GET /product/tproduct/list, pages counted from 0,
// with the on-sale filter set the page uses. The answer carries `total`. Other tabs use other filter
// combinations that have not been captured, so only the on-sale list is offered here; `api` covers the rest.
//
// Answer contract (seen live 2026-09-28): { st, code, msg, data: [row…], total: <number>, page, size }, each row
// carrying product_id. An empty listing has not been seen (a page past the end answers code 500 「商品查询失败」,
// which is a platform error, not an empty list); anything but a list in `data` is SCHEMA_MISMATCH.
//
// Page size (measured live 2026-10-09, read only, through `fxg products-tab --tab all`, which sends this same list request with another tab's filter: docs/VALIDATION.md sections 36 and 41): pageSize 100
// answers 100 rows; it was not asked of this command's own tab (售卖中). This command allows at most 100 (its own ceiling) and more was not asked. --concurrency (page requests in flight at once) is
// offered up to 4 and was NOT measured on this endpoint.

import { haltOn, readJson, readList, rowsField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

const ON_SALE = {
    draft_status: '0', tab: 'onSale', business_type: '4', is_online: '1', not_for_sale_search_type: '1',
    from_mng: '1', check_status: '3', status: '0', order_field: 'audit_time', sort: 'desc',
};

/** The most requests in flight with --concurrency: not measured on this endpoint, so a small number. */
const MAX_CONCURRENCY = 4;

export const options = { ...LIST_OPTIONS, concurrency: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg products — on-sale products of the shop (read only)

${LIST_HELP}  --concurrency <n>    page requests in flight at once, 1 to ${MAX_CONCURRENCY} (default 1: one page after another). NOT measured on this endpoint: more than one request in flight is
                       offered and untried. With more than one, page 0 is read alone (it gives the total), then at most <n> of the other pages are in flight; the pages are put
                       together in page order, whatever order they answer in, and complete, the duplicate ids and the total mean what they mean one page after another. A read
                       that ends early may have asked up to 2 x <n> - 1 pages more, and those are dropped. A request that fails (a wall, a login answer, a platform error, a changed
                       answer) stops new requests from starting (over --transport http the requests still waiting for their turn in the transport's pause between requests are not sent
                       either); the ones in flight are waited for, nothing is retried, and the error is the most urgent of the pages that failed — a wall, then a login that is gone, then
                       the rest, and of equal urgency the lowest page's
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Prices and amounts are the platform's own values, unconverted.
--page-size: at most 100 (this command's own ceiling). 100 answered 100 rows when tried live (2026-10-09, with \`fxg products-tab --tab all\`: the same list request with another tab's filter;
docs/VALIDATION.md sections 36 and 41). It was not asked of the 售卖中 tab itself. More than 100 was not asked: whether the platform would answer it is not known.
`;

export function productRow(p) {
    return {
        productId: p.product_id,
        name: p.name,
        status: p.status,
        checkStatus: p.check_status,
        priceLower: p.price_lower ?? null,
        priceHigher: p.price_higher ?? null,
        discountPrice: p.discount_price ?? null,
        marketPrice: p.market_price ?? null,
        stockNum: p.stock_num ?? null,
        sellNum: p.sell_num ?? null,
        sellNum30d: p.sell_num_30d ?? null,
        categoryName: p.category_name ?? null,
        createTime: p.create_time ?? null,
        updateTime: p.update_time ?? null,
        // The main picture and the product's pictures, as the list sends them (seen live 2026-10-28: https URLs on the shop's image CDN, 1440 x 1440 JPEG, downloadable without
        // the session; VALIDATION section 76). A row without them shows null.
        img: p.img ?? null,
        pics: Array.isArray(p.pics) ? p.pics : null,
    };
}

/** The rows and total of one 商品列表 answer, checked against the contract above. */
export function productPage(json, what = '在售商品') {
    return { list: rowsField(json, 'data', what, { id: 'product_id' }), total: totalField(json, 'total', what) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100, concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店在售商品', ...paging, firstPage: 0, onHalt: haltOn(t),
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/product/tproduct/list',
                    query: { page: String(page), pageSize: String(pageSize), ...ON_SALE },
                });
                const what = `在售商品 page ${page}`;
                return productPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: (p) => p.product_id,
            project: opts.raw ? null : productRow,
        });
        return { result: { site: site.id, command: 'products', tab: 'onSale', ...list } };
    } finally {
        t.close();
    }
}
