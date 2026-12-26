// `shipping-abnormal`: the 发货异常 page of /app-order/abnormal/order/package — orders about to time out or already timed out shipping (发货即将超时, 超时未发货-
// 未缺货, 超时未发货-缺货), with the platform's own five cards, the 总罚款金额 card (in 分) among them, and --compensated for the orders behind it. Read only:
// nothing is shipped, marked, declared or exported. The rows are order rows (the orders whitelist): no buyer name, phone, address or ID. See
// src/ark/shipping.mjs for what the platform does that a caller must know (an unknown abnormal type is ignored and answers EVERY order).
//
//   POST fulfillment/order_stats {conditions}, POST fulfillment/order/page {…, requst_from: 15}   (fulfillmentorderark)

import { ORDER_APP, ORDER_PATHS } from '../ark/orders.mjs';
import {
    ABNORMAL_ORDER_PAGE_MAX, ABNORMAL_ORDER_UNITS, ORDER_ABNORMAL_STATUS, ORDER_ABNORMAL_TYPES, SHIPPING_PATHS,
    abnormalOrderRow, checkAbnormalOrders, orderAbnormalBody, orderAbnormalFilters, orderAbnormalStats, orderAbnormalStatsBody, penaltyOfRows,
} from '../ark/shipping.mjs';
import { listOrEmptyAtZero } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, status: { type: 'string' }, type: { type: 'list' }, compensated: { type: 'boolean' } };

export const help = `xhs shipping-abnormal — the 发货异常 page: orders about to time out or timed out shipping (read only)

  --type <n,…>         ${Object.entries(ORDER_ABNORMAL_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')}   (default: all three)
  --status <s>         in-progress (${ORDER_ABNORMAL_STATUS[1]}, the page's own view; default) | finished (${ORDER_ABNORMAL_STATUS[2]})
  --compensated        the 总罚款金额 view instead: every order that was compensated (penalised), whatever its abnormal state; takes no --type and no --status
${PAGING_HELP}  --raw                the orders as the platform sends them — INCLUDING the buyer's name, phone, address and ID fields
${PAGE_HELP}
result.cards are the platform's own five cards for the in-progress state (待处理异常, 发货即将超时, 已超时未发货-未缺货, 已超时未发货-缺货, 总罚款金额); the
penalty card is in 分 while an order row's own money is 元. result.countsCheck says whether the list read agrees with the platform's count for exactly the
asked filter; in the --compensated view result.penaltyCheck says whether the compensation of the rows (×100) is the penalty card. result.filtersChecked
says, per filter, how many rows it was checked on. The window is the page's: 90 days back, by the order's placed time. An abnormal type the platform does
not know is IGNORED by it and answers every order, so only 1, 2, 3 are sent. Nothing is shipped, marked, declared or exported.
`;

export async function run(opts, ctx) {
    const f = orderAbnormalFilters(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: ABNORMAL_ORDER_PAGE_MAX });
    if (opts.raw) rawWarning(ctx, "the buyers' names, phones, addresses and ID fields");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, body) => readPlatform(t, req(site, path, { method: 'POST', body }), { timeoutMs, app: ORDER_APP });
        const { conditions, askedIndex, cardsStatus } = orderAbnormalStatsBody(f);
        const stats = orderAbnormalStats((await read(SHIPPING_PATHS.stats, { conditions })).data, conditions.length);
        const r = await readPages({
            name: 'abnormal orders', pageSize, maxPages, rowKey: (row) => row?.packageId,
            readPage: async (page) => {
                const data = (await read(ORDER_PATHS.page, orderAbnormalBody(f, { page, pageSize }))).data;
                return { list: listOrEmptyAtZero(data, 'packages', 'abnormal orders'), total: data?.total };
            },
        });
        noteIncomplete(ctx, 'abnormal orders', r);
        const filtersChecked = checkAbnormalOrders(r.rows, f);
        const problems = [...r.problems];
        const expected = askedIndex === null ? null : stats.values[askedIndex];
        const countsCheck = expected === null
            ? { comparable: false, reason: 'the platform has no order count for the penalty view (its penalty card is an amount in 分, checked against the rows in result.penaltyCheck)' }
            : { comparable: true, expected, listed: r.total, agrees: expected === r.total };
        if (countsCheck.comparable && !countsCheck.agrees) {
            problems.push(`the platform's count says ${expected} for this filter and window but the list reports ${r.total}: orders change while they are read (read again)`);
            ctx.note(`[INCOMPLETE] abnormal orders: ${problems[problems.length - 1]}`);
        }
        const result = {
            site: site.id,
            filters: {
                view: f.mode, types: f.types, status: f.statusName,
                window: { startTime: f.window.startMs, endTime: f.window.endMs, days: 90 },
            },
            cards: stats.cards, cardsStatus, countsCheck, filtersChecked,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete && problems.length === r.problems.length, stop: r.stop, problems, units: ABNORMAL_ORDER_UNITS,
            abnormalOrders: opts.raw ? r.rows : r.rows.map(abnormalOrderRow),
        };
        if (f.mode === 'compensated') {
            const rows = penaltyOfRows(r.rows);
            result.penaltyCheck = r.complete
                ? { comparable: true, cardFen: stats.cards.totalPenaltyFen, rowsFen: rows.fen, agrees: rows.fen === stats.cards.totalPenaltyFen }
                : { comparable: false, reason: 'the list was not read completely, so its compensation is not the whole penalty' };
            if (result.penaltyCheck.comparable && !result.penaltyCheck.agrees) {
                result.complete = false;
                problems.push(`the penalty card says ${stats.cards.totalPenaltyFen} 分 but the compensation of the rows is ${rows.fen} 分: a compensation record of another type, or an order that changed while it was read`);
                ctx.note(`[INCOMPLETE] abnormal orders: ${problems[problems.length - 1]}`);
            }
        }
        return { result, sensitive: Boolean(opts.raw) };
    });
}
