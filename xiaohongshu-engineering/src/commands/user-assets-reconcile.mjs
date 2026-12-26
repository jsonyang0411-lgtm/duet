// The reads behind `user-assets --reconcile`: the shop's orders (the 订单管理 list, fulfillment/order/page) and after-sales (the 售后工作台 list, after-sales/returns/v3) over the year
// the 新客 definition looks at. Read only, in memory only: a row is cut down to the few fields the derivation counts (a buyer id stays in the process and is never returned), nothing
// is written to disk, and the pure rules are in src/ark/user-assets-reconcile.mjs.

import { addDays } from '../dates.mjs';
import { ORDER_APP, ORDER_PATHS, orderPageBody } from '../ark/orders.mjs';
import { AFTERSALE_APP, AFTERSALE_PAGE_MAX, afterSaleFilters, afterSaleListPath, assertAfterSaleRows } from '../ark/aftersales.mjs';
import { readPlatform } from '../platform.mjs';
import { listField, readPages, req } from './named.mjs';

/** How far back the orders are asked for: the 365 days of the definition, the 30 days of the trend, and a margin for an order placed well before it was paid (a presale). */
export const LOOKBACK_DAYS = 365 + 30 + 14;
/** The orders are asked in windows of this many days (the order page's own default window is six months). */
export const WINDOW_DAYS = 180;
/** An order request's page size, and how many pages one window (and the after-sales list) may take: more rows than that is reported as not read to its end, never cut silently. */
export const ORDER_PAGE_SIZE = 100;
export const MAX_PAGES = 100;

/** The windows [start, end] (YYYY-MM-DD, whole Beijing days) that cover `from`..`to`, oldest first. Pure. */
export function windows(from, to, span = WINDOW_DAYS) {
    const out = [];
    for (let start = from; start <= to; start = addDays(start, span)) out.push({ start, end: addDays(start, span - 1) < to ? addDays(start, span - 1) : to });
    return out;
}

/**
 * Read the orders placed from LOOKBACK_DAYS before the statistics day to its end, and every after-sales order.
 * @returns {Promise<{ orders: object[], afterSales: object[], problems: string[], complete: boolean, windows: object[], read: {orders: number, afterSales: number} }>}
 */
export async function readReconcileInputs({ t, site, timeoutMs, day }) {
    const wins = windows(addDays(day, -LOOKBACK_DAYS), day);
    const orders = [];
    const problems = [];
    let complete = true;
    for (const w of wins) {
        const r = await readPages({
            name: `orders ${w.start}..${w.end}`, pageSize: ORDER_PAGE_SIZE, maxPages: MAX_PAGES, rowKey: (row) => row.packageId,
            readPage: async (pageNo) => {
                const data = (await readPlatform(t, req(site, ORDER_PATHS.page, { body: orderPageBody({ timeType: 'ordered', start: w.start, end: w.end, pageNo, pageSize: ORDER_PAGE_SIZE }) }), { timeoutMs, app: ORDER_APP })).data;
                return { list: listField(data, 'packages', 'orders'), total: data.total };
            },
        });
        if (!r.complete) { complete = false; problems.push(`orders ${w.start}..${w.end}: read ${r.read} of ${r.total ?? '?'}${r.problems.length ? ` (${r.problems.join('; ')})` : ''}`); }
        for (const o of r.rows) {
            orders.push({
                packageId: o.packageId, userId: o.userId, paidAt: o.paidAt, actualPaid: o.actualPaid, actualSellerReceiveAmount: o.actualSellerReceiveAmount,
                shippingFee: o.shippingFee, presaleType: o.presaleType, totalDepositAmount: o.totalDepositAmount,
            });
        }
    }
    // a package can appear in two windows' edges only if the order time is on the shared day: the windows do not overlap, but the rows are made distinct all the same
    const seen = new Set();
    const distinct = orders.filter((o) => (seen.has(o.packageId) ? false : (seen.add(o.packageId), true)));
    const filters = afterSaleFilters({});
    const asked = await readPages({
        name: 'after-sales', pageSize: AFTERSALE_PAGE_MAX, maxPages: MAX_PAGES, rowKey: (row) => row?.returns_id,
        readPage: async (page) => {
            const data = (await readPlatform(t, req(site, afterSaleListPath(filters, { page, pageSize: AFTERSALE_PAGE_MAX })), { timeoutMs, app: AFTERSALE_APP })).data;
            return { list: assertAfterSaleRows(listField(data, 'after_sales', 'the after-sales list')), total: data.total_count };
        },
    });
    if (!asked.complete) { complete = false; problems.push(`after-sales: read ${asked.read} of ${asked.total ?? '?'}${asked.problems.length ? ` (${asked.problems.join('; ')})` : ''}`); }
    const afterSales = asked.rows.map((a) => ({ package_id: a.package_id, refund_ok_time: a.refund_ok_time, refund_fee: a.refund_fee }));
    return { orders: distinct, afterSales, problems, complete, windows: wins, read: { orders: distinct.length, afterSales: afterSales.length } };
}
