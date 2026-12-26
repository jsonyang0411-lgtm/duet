// `orders`: the 订单管理 list (fulfillment/order/page). Read only; buyer data is never output unless --raw.

import { ORDER_APP, ORDER_PATHS, ORDER_STATUS_NAMES, ORDER_TABS, ORDER_UNITS, TIME_TYPE, orderPageBody, orderRow, statusCodes } from '../ark/orders.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, listOption, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS,
    status: { type: 'list' }, tab: { type: 'string' }, 'time-type': { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, raw: { type: 'boolean' },
};

export const help = `xhs orders — the 订单管理 list (read only, one request per page)

  --tab <t>            the page's status tabs: ${Object.entries(ORDER_TABS).map(([k, v]) => `${k} (${v.label})`).join(', ')}
  --status <n>         package status code (integer), repeatable; added to --tab (rows carry statusDesc). The page's codes: ${Object.entries(ORDER_STATUS_NAMES).map(([k, v]) => `${k} ${v}`).join(' · ')}
                       (31 and 997 are in its 全部 list without a name)
  --time-type <t>      ${Object.keys(TIME_TYPE).join(' | ')} (default ordered)
  --start / --end      YYYY-MM-DD, whole days in Beijing time. Default: six months back from today, like the page
                       (month-end days clamp: 08-31 → 02-28). Only --end: six months back from it
${PAGING_HELP}  --raw                the rows as the platform sends them — INCLUDING the buyer's name, phone, address
                       and ID fields and waybill numbers
${PAGE_HELP}
By default each row carries order, amount (元), SKU and carrier fields only. Amounts are 元 (a line whose SKU is priced 12900 分 on the item list shows 129 here).
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts);
    const base = { status: listOption(opts.status), tab: opts.tab, timeType: opts['time-type'] ?? 'ordered', start: opts.start, end: opts.end };
    const probe = orderPageBody({ ...base, pageSize });
    const { unknown } = statusCodes(base);
    if (unknown.length) ctx.note(`status code(s) ${unknown.join(', ')} are not in the order page's own lists; sent as given`);
    const window = probe.time_range_list[0];
    ctx.note(`reading up to ${maxPages} page(s) of 订单 (read only)`);
    if (opts.raw) rawWarning(ctx, "the buyers' names, phones, addresses and ID fields");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: 'orders', pageSize, maxPages, rowKey: (row) => row.packageId,
            readPage: async (pageNo) => {
                const data = (await readPlatform(t, req(site, ORDER_PATHS.page, { body: orderPageBody({ ...base, pageNo, pageSize }) }), { timeoutMs, app: ORDER_APP })).data;
                return { list: listField(data, 'packages', 'orders'), total: data.total };
            },
        });
        return {
            sensitive: Boolean(opts.raw),
            result: {
                site: site.id, timeType: base.timeType, window: { startTime: window.start_time, endTime: window.end_time }, status: probe.status,
                total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, units: ORDER_UNITS,
                orders: opts.raw ? r.rows : r.rows.map(orderRow),
            },
        };
    });
}
