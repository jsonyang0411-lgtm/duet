// `pickup-cancel`: cancel ONE online pickup order (在线寄件) of an order before the courier has taken the parcel, the way the 在线寄件 page's row action 「取消运单」 does
// (src/ark/express-write.mjs).
//
// Write, buyer-contact, and it cannot be undone: the pickup order is cancelled for good (the page's 「重新发货」 books a new one — not built here). The order itself stays 已发货 with its
// waybill number on it: to ship on, the number has to be corrected (xhs order-express-set) or the parcel sent again. Preview unless --execute: the exact request, nothing read, nothing
// sent. With --execute the pickup list is read first (the page's own request for the business number, as the page sends it, `bill-type: xhs` included): a pickup order the page offers
// no 取消运单 for (the courier has the parcel: status 3 / 4) → STATE_CONFLICT; already 取消 (998) → NO_CHANGE_NEEDED; nothing sent for either. Then ONE pickup/order/cancel, never
// retried, then the list is read again and must show the pickup order 取消 (998) with the others of the business number unmoved.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); the account has no pickup order at all, so a real run needs one the operator names.

import { ORDER_APP } from '../ark/orders.mjs';
import { dispatchWindows } from '../ark/shipping.mjs';
import {
    PICKUP_CANCEL_PATH, PICKUP_LIST_HEADERS, PICKUP_LIST_PATH, PICKUP_MAX_PAGES, PICKUP_PAGE_SIZE, checkBusinessNo, checkPickupOrderNo, judgePickupCancel, observedCancel, pickupListBody,
    pickupOthersMoved, pickupRowView, pickupRows, promptToConflict, requestedCancel, shellWord, summaryOf, wirePickupCancelBody,
} from '../ark/express-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'pickup.order.cancel';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'business-no': { type: 'string' }, 'pickup-order-no': { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs pickup-cancel — cancel one online pickup order before the courier takes the parcel (preview unless --execute)

  --business-no <id>        the order number of the 在线寄件 page (P…; for a merged pickup the merge's business number) (required)
  --pickup-order-no <no>    which pickup order (the 寄件单号), when the business number has several; not needed when exactly one can be cancelled
  --execute                 read the pickup orders of the business number, send ONE pickup/order/cancel, read them back
${WRITE_PAGE_HELP}
CANNOT BE UNDONE. The order stays 已发货 and its waybill number stays on it: to ship on, correct the number ("xhs order-express-set") or send the parcel again on the page (重新发货,
not built). The page offers the cancel only before the courier takes the parcel (status 1 已创建 / 2 已分配); a parcel the carrier has taken (3 / 4) is STATE_CONFLICT, one already
cancelled (998) is NO_CHANGE_NEEDED. The list is read with the page's window (the last 6 months): an older pickup order is not found. The receiver, the courier and the buyer are not
read; waybill numbers are shown by their last four characters. The account has no pickup order yet: the row shape is the page code's.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const businessNo = checkBusinessNo(String(opts['business-no'] ?? '').trim());
    const named = opts['pickup-order-no'] === undefined ? undefined : checkPickupOrderNo(String(opts['pickup-order-no']).trim());
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const windows = dispatchWindows(ctx.now ? ctx.now() : new Date());
    // the preview can only show what is given; the pickup order left to the list is null until --execute has read it (null is not a number: the write guard refuses it)
    const request = (orderNo) => req(site, PICKUP_CANCEL_PATH, {
        body: orderNo === undefined ? { business_no: businessNo, pickup_order_no: null, request_platform: 2, version: 1 } : wirePickupCancelBody({ businessNo, pickupOrderNo: orderNo }),
    });
    const target = { kind: 'pickup-cancel', id: businessNo, pickupOrderNo: named ?? null, request: request(named), requested: {}, unverifiable: [] };

    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ORDER_APP, targets: [target],
        header: { object: 'pickup-order', businessNo, ...(named !== undefined ? { pickupOrderNo: named } : {}) },
        announce: 'the pickup list of the business number read, one pickup/order/cancel, the pickup list read again',
        previewNote: 'nothing was sent. With --execute the pickup orders of the business number are read first; only one the page offers 取消运单 for is cancelled, and it is read back. A cancelled pickup cannot be undone.',
        undo: () => null,
        recheck: (tg) => `xhs shipping --tab online-send   (the pickup counts: 已取消 should include ${tg.pickupOrderNo ?? 'the order'}; the 在线寄件 page's 已取消 tab lists it) — read before sending anything again; `
            + `xhs pickup-cancel --business-no ${shellWord(businessNo)}${tg.pickupOrderNo ? ` --pickup-order-no ${shellWord(tg.pickupOrderNo)}` : ''} --execute reads the list first and sends nothing when it is already cancelled`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            // the page's own request for a business number; the platform may not apply business_no, so every page is read until the list is complete (rows of other numbers are ignored)
            const readList = () => readPages({
                name: 'the 在线寄件 pickup orders', pageSize: PICKUP_PAGE_SIZE, maxPages: PICKUP_MAX_PAGES, rowKey: (row) => `${row.businessNo}/${row.orderNo}`,
                readPage: async (page) => {
                    const data = (await read(PICKUP_LIST_PATH, { body: pickupListBody({ businessNo, page, pageSize: PICKUP_PAGE_SIZE, windows }), headers: PICKUP_LIST_HEADERS.map(([k, v]) => [k, v]) })).data;
                    return { list: pickupRows(data), total: data.count };
                },
            });
            const incomplete = (r) => (r.complete ? '' : ` — only ${r.read} of the ${r.total} pickup orders could be read (${r.problems.length ? r.problems.join('; ') : r.stop})`);
            // whether the platform applied business_no is read off the rows: every row of the business number, or others came back too
            const filterOf = (r) => {
                const strays = r.rows.filter((x) => x.businessNo !== businessNo).length;
                return r.rows.length === 0 ? 'not checked (no rows)' : strays === 0 ? 'applied' : `not applied (${strays} pickup orders of other business numbers came back)`;
            };
            return {
                readBefore: async (tg) => {
                    const r = await readList();
                    const judged = judgePickupCancel({ rows: r.rows, businessNo, pickupOrderNo: named });
                    // a list not read in full cannot say that THIS is the only pickup order of the number: without a name the choice is not made on a part of it
                    if (judged.ready && !r.complete && named === undefined) {
                        return { judged: { conflict: `the list could not be read in full, so which pickup order of ${businessNo} to cancel is not certain: name it with --pickup-order-no${incomplete(r)}` }, rows: r.rows, target: null };
                    }
                    if (judged.conflict && !r.complete) judged.conflict += incomplete(r);
                    if (judged.target) tg.pickupOrderNo = judged.target.orderNo;
                    if (judged.ready) {
                        tg.request = request(judged.target.orderNo);
                        tg.requested = requestedCancel();
                    }
                    return { judged, rows: r.rows, target: judged.target ?? null };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => {
                    const r = await readList();
                    const mine = r.rows.find((x) => x.businessNo === businessNo && x.orderNo === before.target.orderNo);
                    return {
                        id: businessNo, observed: observedCancel(r.rows, businessNo, before.target.orderNo), rows: r.rows,
                        info: { pickupOrderNo: before.target.orderNo, now: mine ? pickupRowView(mine) : null, read: r.read, total: r.total, complete: r.complete, businessNoFilter: filterOf(r) },
                    };
                },
                sideEffects: (tg, before, after) => pickupOthersMoved(before.rows, after.rows, businessNo, before.target.orderNo),
                report: (tg, before, after) => {
                    const now = after.rows.find((x) => x.businessNo === businessNo && x.orderNo === before.target.orderNo);
                    return {
                        pickup: {
                            pickupOrderNo: before.target.orderNo,
                            before: { status: before.target.status, statusDesc: before.target.statusDesc },
                            after: now ? { status: now.status, statusDesc: now.statusDesc } : null,
                        },
                    };
                },
            };
        },
    });
    // the platform's "ask the seller first" (402 / 403) is the caller's decision: STATE_CONFLICT with its words, nothing applied
    promptToConflict(out.result.items);
    out.result.summary = summaryOf(out.result.items);
    return out;
}
