// `shipping`: the 发货管理 workbench of /app-order/partner/dispatching (→ /app-fulfillment-order/order/shipping/*): the platform's badges (待发货 / 临期 / 已超时),
// the priority-shipping stats, 合并订单, the pickup (上门取件) summary and its discounts, and with --list the orders of the tab. Read only: nothing is shipped,
// merged, printed, picked up or exported (the page's own write calls are not built). The rows are order rows (the orders whitelist): no buyer name, phone,
// address, ID or waybill number. See src/ark/shipping.mjs for the tabs and what the platform does that a caller must know.
//
//   POST fulfillment/order/count | order/page | merge/page, GET fulfillment/priority/stats, POST pickup/order/list, GET pickup/effect_discount/list   (fulfillmentorderark)

import { ORDER_APP, orderRow } from '../ark/orders.mjs';
import {
    SHIPPING_PATHS, SHIPPING_TABS, SHIPPING_UNITS, checkShippingRows, discountPath, dispatchWindows, mergeBody, mergeOrders, pickupBody, pickupDiscounts, pickupSummary,
    priorityPath, priorityStats, shippingCountBody, shippingCounts, shippingListBody, shippingTab, tabCountBody,
} from '../ark/shipping.mjs';
import { listOrEmptyAtZero } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, tab: { type: 'string' }, list: { type: 'boolean' } };

export const help = `xhs shipping — the 发货管理 workbench: badges, priority shipping, merge orders, pickup (read only)

  --tab <t>            ${Object.entries(SHIPPING_TABS).map(([k, v]) => `${k} (${v.label})`).join(' | ')}   (default online-send). The page's other tabs (面单发货, 手动发货) list
                       work orders; the account has none, so their row shape is unknown and they are not read
  --list               also the orders of the tab (paged, newest first), as rows of the orders whitelist
${PAGING_HELP}  --raw                the tab's orders and merge orders as the platform sends them — INCLUDING the buyer's name, phone, address and ID fields
${PAGE_HELP}
result.counts are the platform's badges of the page (count scene 2, asked on every tab); result.tabCounts are the self-contact tab's own (scene 3), null on
the others. Money: estimated_refund_amount_fen and actual_loss_amount_fen are 分 (named so); an order row's own amounts are 元. The window is the page's: the
list and the priority stats look back 3 months, the pickup list 6 months, to the end of today (Beijing). The badges and the list are not cross-checked: how
the counts of a scene relate to the rows of its list is not established (the account has nothing to ship). result.ordersFiltersChecked says, per filter,
how many rows it was checked on: the window is checked on every row, the scene cannot be. Nothing is shipped, merged, printed or picked up.
`;

export async function run(opts, ctx) {
    const tab = shippingTab(opts.tab);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 100 });
    const windows = dispatchWindows();
    if (opts.raw) rawWarning(ctx, "the buyers' names, phones, addresses and ID fields");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: ORDER_APP });
        const post = (path, body) => read(path, { method: 'POST', body });
        const counts = shippingCounts((await post(SHIPPING_PATHS.count, shippingCountBody())).data);
        const tabCounts = tab.tabCount ? shippingCounts((await post(SHIPPING_PATHS.count, tabCountBody(windows))).data) : null;
        const priority = priorityStats((await read(priorityPath(windows))).data);
        const merge = mergeOrders((await post(SHIPPING_PATHS.merge, mergeBody(tab))).data);
        const pickup = tab.pickup ? pickupSummary((await post(SHIPPING_PATHS.pickup, pickupBody(windows))).data) : null;
        const discounts = tab.pickup ? pickupDiscounts((await read(discountPath())).data) : null;
        const result = {
            site: site.id, tab: { name: tab.name, label: tab.label, scene: tab.scene },
            window: { today: windows.today, listStartTime: windows.listStart, listEndTime: windows.listEnd },
            counts: { waiting: counts.waiting_count, nearExpire: counts.near_expire_count, overdue: counts.overdue_count },
            tabCounts: tabCounts && { waiting: tabCounts.waiting_count, nearExpire: tabCounts.near_expire_count, overdue: tabCounts.overdue_count },
            priorityShipping: { count: priority.priority_shipping_count, estimatedRefundFen: priority.estimated_refund_amount_fen, actualLossFen: priority.actual_loss_amount_fen },
            mergeOrders: { total: merge.total, read: merge.rows.length, ...(opts.raw ? { rows: merge.rows } : {}) },
            pickup: pickup && { window: { startTime: windows.pickupStart, endTime: windows.pickupEnd }, ...pickup },
            pickupDiscounts: discounts,
            units: SHIPPING_UNITS,
        };
        if (merge.rows.length && !opts.raw) result.mergeOrders.note = 'the merge orders\' rows are not shown: their shape is not established (none on the account) and they may carry buyer data; --raw returns them';
        if (opts.list) {
            const r = await readPages({
                name: `${tab.label} orders`, pageSize, maxPages, rowKey: (row) => row?.packageId,
                readPage: async (page) => {
                    const data = (await post(SHIPPING_PATHS.list, shippingListBody({ page, pageSize, windows, tab }))).data;
                    return { list: listOrEmptyAtZero(data, 'packages', `${tab.label} orders`), total: data?.total };
                },
            });
            noteIncomplete(ctx, `${tab.label} orders`, r);
            result.ordersFiltersChecked = checkShippingRows(r.rows, windows, tab);
            Object.assign(result, { total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems });
            result.orders = opts.raw ? r.rows : r.rows.map(orderRow);
        }
        return { result, sensitive: Boolean(opts.raw) };
    });
}
