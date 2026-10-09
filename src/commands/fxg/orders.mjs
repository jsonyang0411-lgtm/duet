// `fxg orders`: the shop's orders (订单管理), newest first.
//
// Same request the 订单管理 page sends (captured 2026-09-28): GET /api/order/searchlist with aid=4272, pages
// counted from 0, newest first.
//
// Answer contract (seen live 2026-09-28): { st, code, msg, data: [row…], total: <number>, page, size, … }; each
// row carries its id in shop_order_id (order_id is ''). An empty page answers data: [] with the total (seen for
// a page past the end). Anything but a list in `data`, or no total, is SCHEMA_MISMATCH.
//
// Buyer details (receiver name, phone, address, nickname, buyer message, user id) are left out of the
// projected rows; they are masked by the platform anyway. --raw keeps the platform's whole row.

import { readJson, readList, rowsField, totalField, LIST_HELP, LIST_OPTIONS, listOptions, beijingTime } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const options = { ...LIST_OPTIONS, tab: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg orders — orders of the shop, newest first (read only)

  --tab <t>            the page's tab (default all; other tab names are the page's own)
${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Buyer details are not in the projected rows. Amounts are the platform's own values (抖店 counts in 分).
Times are Beijing time.
`;

export function orderRow(o) {
    return {
        // The list answers order_id as '' and carries the id in shop_order_id (seen live 2026-09-28).
        orderId: o.shop_order_id || o.order_id || null,
        status: o.order_status,
        statusText: o.order_status_info?.order_status_text ?? null,
        createTime: beijingTime(o.create_time),
        payTime: beijingTime(o.pay_time),
        payAmount: o.pay_amount ?? null,
        totalPayAmount: o.total_pay_amount ?? null,
        postAmount: o.post_amount ?? null,
        productCount: o.product_count ?? null,
        // null, not [], when the order carries no item list: "no items" is not something the answer said.
        items: !Array.isArray(o.product_item) ? null : o.product_item.map((i) => ({
            itemOrderId: i.item_order_id ?? null,
            productId: i.product_id ?? null,
            productName: i.product_name ?? null,
            skuId: i.sku_id_str ?? i.sku_id ?? null,
            skuSpec: i.sku_spec ?? null,
            payAmount: i.pay_amount ?? null,
            status: i.item_order_status_desc ?? null,
        })),
    };
}

/** The rows and total of one 订单列表 answer, checked against the contract above. */
export function orderPage(json, what = '订单') {
    return { list: rowsField(json, 'data', what, { id: ['shop_order_id', 'order_id'] }), total: totalField(json, 'total', what) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const tab = opts.tab ?? 'all';
    if (!/^[a-z_]+$/i.test(tab)) throw usageError('--tab must be a tab name such as all');
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店订单', ...paging, firstPage: 0,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/api/order/searchlist',
                    query: { page: String(page), pageSize: String(pageSize), order_by: 'create_time', order: 'desc', tab, aid: '4272' },
                });
                const what = `订单 page ${page}`;
                return orderPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: (o) => o.shop_order_id || o.order_id,
            project: opts.raw ? null : orderRow,
        });
        return { result: { site: site.id, command: 'orders', tab, ...list } };
    } finally {
        t.close();
    }
}
