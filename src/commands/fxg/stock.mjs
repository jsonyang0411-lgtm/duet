// `fxg stock`: the shop's 库存管理 list — products with their SKU stock.
//
// Same request the 库存管理 page (/ffa/morder/stock-manage/list) sends (captured 2026-09-28):
// POST /stock/manage/list?appid=1&_bid=ffa_order&aid=4272 with { page, pageSize, sort: 0, page_size, appid, _bid,
// aid }, pages counted from 1. The page also puts its __token in the body; the list answers without it. The
// page SDK adds the x-secsdk-csrf-token header to the page's own XMLHttpRequest, so a request sent from the page
// carries it too.
//
// Answer contract (seen live 2026-09-28): { code, msg, data: [product…], total: <number>, page, size, and the
// page's counters sold_out_cnt, stock_alarm_cnt, stock_subscribe_cnt, advised_increase_spot_cnt,
// activity_stock_occupy_cnt, channel_stock_occupy_cnt }; each product carries product_id and skus: [sku…].
// The list's total is its own scope: it matched no sum of the 商品管理 counters; on 2026-09-28 it held every on-sale
// product plus products in another status, and equalled the page's own 「共 N 条」.

import { readJson, readList, rowsField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

const COUNTERS = ['sold_out_cnt', 'stock_alarm_cnt', 'stock_subscribe_cnt', 'advised_increase_spot_cnt',
    'activity_stock_occupy_cnt', 'channel_stock_occupy_cnt'];

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg stock — the shop's 库存管理 list: products with their SKU stock (read only)

${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Stock numbers are the platform's own. counters are the page's summary numbers from the first answer.
`;

function skuRow(s) {
    return {
        skuId: s.sku_id ?? null,
        name: s.sku_name ?? null,
        status: s.status ?? null,
        totalStock: s.total_stock_num ?? null,
        spotStock: s.spot_stock_num ?? null,
        futureStock: s.future_stock_num ?? null,
        occupied: s.total_occupied_stock_num ?? null,
        unoccupied: s.total_unoccupied_stock_num ?? null,
        editable: typeof s.forbid_edit === 'boolean' ? !s.forbid_edit : null,
    };
}

export function stockRow(p) {
    return {
        productId: p.product_id,
        name: p.product_name ?? null,
        status: p.status ?? null,
        checkStatus: p.check_status ?? null,
        totalStock: p.total_stock_num ?? null,
        spotStock: p.spot_stock_num ?? null,
        futureStock: p.future_stock_num ?? null,
        occupied: p.total_occupied_stock_num ?? null,
        unoccupied: p.total_unoccupied_stock_num ?? null,
        alarming: typeof p.is_alarming === 'boolean' ? p.is_alarming : null,
        skus: Array.isArray(p.skus) ? p.skus.map(skuRow) : null,
    };
}

/** The rows and total of one 库存管理 answer, checked against the contract above. */
export function stockPage(json, what = '库存管理') {
    return { list: rowsField(json, 'data', what, { id: 'product_id' }), total: totalField(json, 'total', what) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    // Asked for 100 rows a page, the list answered 50 per page (2026-09-28); the page itself asks for 10.
    const paging = listOptions(opts, { defaultPageSize: 50, maxPageSize: 50 });
    const t = await makeTransport(site, opts, ctx);
    let counters = null;
    try {
        const list = await readList({
            name: '抖店库存管理', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/stock/manage/list', method: 'POST',
                    query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
                    body: { page, pageSize, sort: 0, page_size: pageSize, appid: 1, _bid: 'ffa_order', aid: 4272 },
                });
                const what = `库存管理 page ${page}`;
                const json = await readJson(t, site, request, { what });
                if (!counters) counters = Object.fromEntries(COUNTERS.filter((k) => k in json).map((k) => [k, json[k]]));
                return stockPage(json, what);
            },
            rowKey: (p) => p.product_id,
            project: opts.raw ? null : stockRow,
        });
        return { result: { site: site.id, command: 'stock', counters, ...list } };
    } finally {
        t.close();
    }
}
