// `buyin sample-audit-list`: the creators' sample applications of the 样品管理 page (/dashboard/sample/manager, the first tab: 免费申样, all statuses; function BY-12), one row per order, WITHOUT the
// creator or the receiver — the order ids and states that `sample-audit-approve` and `sample-audit-reject` take (read only).
//
// The request is the page's own (captured 2026-09-28, the answers EMPTY; the wave-2 read `sample-orders` copies it): GET /apply_sample_pc_api/order/list?page&pageSize&user_level=-1&status=0&order_type=3
// (pages counted from 1, 10 rows a page; status 0 is the 「全部」 tab and order_type 3 the tab the page opened on; nothing else is offered: the page's other tabs and filters were never seen in a
// request). Each row is read the way the audit commands read it (sample-audit-common.mjs `orderRow`, from the page's own code): order_info { order_id, order_type, biz_type, status_info { status },
// jsls_expected_receipt_time } and free_reason — and NOTHING ELSE: a row also carries the creator (user_info) and possibly the receiver's name, phone and address, none of which is read or kept.
//
// Answer contract (the envelope is the captured one): { st, code, msg, data: { orders: [row…], total } }; a missing or non-list orders, a row that is not an object, a row without the parts above, a
// total that is not a count or a page that holds more rows than its total is SCHEMA_MISMATCH (an answer without its list is not "no orders"). Every row field is from the page's code: no non-empty
// list was ever captured.

import { readJson, readList, LIST_OPTIONS } from '../../read.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { pagingOptions } from './authors-common.mjs';
import { auditBlocks, orderRow } from './sample-audit-common.mjs';
import { samplePage } from './sample-orders.mjs';

export const options = { limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], ...LIST_OUTPUT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin sample-audit-list — the sample applications of the sample page, one row per order, without the creator or the receiver (read only)

  --limit <n>          stop after this many orders
  --max-pages <n>      pages to read (10 orders a page; default 5)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The orders of the sample page's first tab (免费申样, all statuses), in the platform's order, reduced to: orderId (what sample-audit-approve / -reject take), status (the platform's code: 1 待审核,
2 待发货, 3 已发货, 4 待交付, 5 已完成, 6 已取消, 7 未完成, 20 待支付, 21 待达人下单), state (pending-audit | pending-shipment | shipped | pending-delivery | completed | cancelled | not-completed |
pending-payment | pending-creator-order; any other code keeps its number as status-<n>), orderType (0 普通, 1 买样, 2 线下, 3 免费申样), bizType, freeReason (1 is a 视频商家订单: the page offers no audit
for it), expectedReceipt (Unix seconds, the delivery time the creator booked) and auditable (true when the page offers 通过 / 拒绝: pending audit and not a 视频商家订单). No creator and no receiver
detail is read or shown (--raw of the wave-2 read sample-orders shows the rows whole, receiver details included if the platform sends them). An empty result means "this tab answered no
orders" — not that the shop has none in another tab. Not verified: EVERY field of a row — no non-empty list was ever captured, the page's own reading is used and a row that differs from it is
SCHEMA_MISMATCH — the other tabs and filters, paging past the first page, and the HTTP form (百应 refuses most requests without the page signature).
`;

/** One order as the list shows it: the fields the audit commands read, and whether the page offers the audit for it. */
export function project(o) {
    return {
        orderId: o.orderId, status: o.status, state: o.word, orderType: o.orderType, bizType: o.bizType, freeReason: o.freeReason, expectedReceipt: o.expectedReceipt,
        auditable: auditBlocks(o).length === 0,
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --page-size is not an option here (the page's is 10): pagingOptions reads it from opts, where it is unset
    const paging = pagingOptions(opts, { pageSize: 10, maxPages: 5 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '百应样品申请', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/apply_sample_pc_api/order/list',
                    query: { page: String(page), pageSize: String(pageSize), user_level: '-1', status: '0', order_type: '3' },
                });
                const what = `样品申请 page ${page}`;
                const answer = samplePage(await readJson(t, site, request, { what }), what);
                return { list: answer.list.map((row, i) => orderRow(row, i, what)), total: answer.total };
            },
            rowKey: (o) => o.orderId,
            project,
        });
        return {
            result: {
                site: site.id, command: 'sample-audit-list', scope: { orderType: 3, status: 0, userLevel: -1 },
                rowsAre: 'one row per order: the fields the audit commands read (from the page\'s code: no non-empty list was ever captured); no creator and no receiver is read or shown', ...list,
            },
        };
    } finally {
        t.close();
    }
}
