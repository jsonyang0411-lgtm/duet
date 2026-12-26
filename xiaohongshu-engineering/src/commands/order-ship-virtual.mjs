// `order-ship-virtual`: ship ONE 虚拟充值 order (logistics_type 52) the way the 订单管理 row's 「发货」 does for it — the page asks 「请确认已完成充值再发货」 and then sends the order id with the
// fixed content 充值成功 (src/ark/order-ship-more.mjs).
//
// Write, buyer-contact: the buyer sees 「已发货」 and the content at once, and no page can revoke a shipment. This tool cannot know that the recharge was made (it is made outside the page):
// --execute needs --confirm-recharged, the page's own confirm dialog. Preview unless --execute: the exact request, nothing read, nothing sent. --check is a preview that reads (read only):
// the order as it is now, every gate applied, and whether --execute would send.
//
// With --execute the order is read first (order/detail with the page's own body) and the gates applied — 待发货 / 部分发货, logistics auto / bonded, logistics_type 52, not API_RECHARGE /
// VIRTUAL_COUPON, the SKUs to ship allowed by the server (can_ship, not 售后完成 / 平台介入) — and the order's pending 未发货仅退款 applications are read (shipping makes the platform reject
// them: --ack-unshipped-aftersale). Then ONE request, never retried, then the order is read again: every SKU sent must show shipped under selfdelivery with the content.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed order by order (buyer-visible, not revocable).

import { usageError } from '../errors.mjs';
import { ORDER_APP } from '../ark/orders.mjs';
import {
    MORE_PATHS, NO_LOGISTICS_CODE, VIRTUAL_CONTENT, WRAPPER_HEADERS, checkPackageId, describeStatus, detailBody, failureOfData, judgeVirtual, observedShipped, othersMoved, readOrder,
    readUnshipped, requestedVirtual, shellWord, unshippedBody, unshippedConflict, virtualBody, virtualUndoHint,
} from '../ark/order-ship-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { finishRows, withMoreReader } from './order-ship-more-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['order.ship.virtual_recharge']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'package-id': { type: 'string' }, 'confirm-recharged': { type: 'boolean' }, 'ack-unshipped-aftersale': { type: 'boolean' }, check: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-ship-virtual — ship one 虚拟充值 order (logistics_type 52): the fixed content ${VIRTUAL_CONTENT} (preview unless --execute)

  --package-id <id>             the order ("xhs orders --tab wait-delivery" shows packageId) (required)
  --confirm-recharged           the page's confirm dialog 「请确认已完成充值再发货」 → 「确认发货」: the recharge has been made (outside this tool). Needed by --execute
  --ack-unshipped-aftersale     the order has 未发货仅退款 applications pending: shipping makes the platform reject them. Say so to ship anyway (the page asks the same elsewhere)
  --check                       a preview that reads (read only): apply every gate to the order as it is now and show whether --execute would send, and exactly what
  --execute                     read the order and the pending applications, send ONE order_delivering_api, read the order back
${WRITE_PAGE_HELP}
The buyer sees the shipment at once and NO page can take it back: say what you mean. The request is the page's — {package_id, express_company_code: ${NO_LOGISTICS_CODE}, express_no: ${VIRTUAL_CONTENT}} with
the orders wrapper's \`bill-type: xhs\` — and nothing else: no delivery package, no delivery_group, no waybill. Only a 虚拟充值 order the page offers 发货 for is shipped (待发货 or 部分发货,
logistics auto / bonded, not API_RECHARGE / VIRTUAL_COUPON); an ordinary order is shipped with order-ship. The page's continue flags are never sent. The recharge account the page shows
is not read. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const packageId = checkPackageId(String(opts['package-id'] ?? '').trim());
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    if (opts.execute && opts['confirm-recharged'] !== true) {
        throw usageError('--execute needs --confirm-recharged: the page asks 「请确认已完成充值再发货」 before it ships a 虚拟充值 order, and this tool cannot know the recharge was made');
    }
    const ack = opts['ack-unshipped-aftersale'] === true;
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = WRITE_IDS[0];
    const wrapperHeaders = () => WRAPPER_HEADERS.map(([k, v]) => [k, v]);
    const request = () => req(site, MORE_PATHS.delivering, { body: virtualBody(packageId), headers: wrapperHeaders() });
    const target = { kind: 'order-ship-virtual', id: packageId, request: request(), requested: {}, unverifiable: [] };
    const header = { object: 'order-ship-virtual', packageId, content: VIRTUAL_CONTENT, ...(ack ? { ackUnshippedAftersale: true } : {}) };

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const pkg = (await read(MORE_PATHS.detail, { body: detailBody(packageId) })).data?.fulfillment_package ?? null;
        if (pkg === null) return { judged: { conflict: `package ${packageId} is not found ("xhs orders" lists the packages)` } };
        const order = readOrder(pkg, packageId);
        const judged = judgeVirtual({ order });
        if (!judged.ready) return { order, judged };
        const unshipped = readUnshipped((await read(MORE_PATHS.unshipped, { body: unshippedBody(packageId), headers: wrapperHeaders() })).data);
        const gate = unshippedConflict(unshipped, ack);
        return gate ? { order, unshipped, judged: { ...judged, ready: false, conflict: gate } } : { order, unshipped, judged };
    };
    const describeOrder = (g) => (g.order
        ? { status: describeStatus(g.order), logistics: g.order.logistics, logisticsType: g.order.logisticsType, unshippedSkus: g.judged.shipIds ?? null }
        : null);

    let previewNote = 'nothing was read or sent. With --execute the order is read first and the page\'s own gates applied; the SKUs shipped are the order\'s un-shipped ones. --check shows what --execute would do.';
    const checkedHeader = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the order and its pending 未发货仅退款 applications (read only); nothing is sent');
        const g = await withMoreReader(opts, ctx, gather);
        const j = g.judged;
        checkedHeader.check = {
            ...(describeOrder(g) ? { order: describeOrder(g) } : {}),
            ...(g.unshipped ? { pendingAftersaleApplications: { count: g.unshipped.count, returnsIds: g.unshipped.returnsIds, fieldNames: g.unshipped.fieldNames } } : {}),
            confirmRechargedNeeded: true,
            executeWould: j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict }
                : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: 'every SKU of the order already shows selfdelivery with this content' }
                    : { outcome: 'SEND', write: WRITE_IDS[0], skusSent: j.shipIds.length, deliveryPackageId: j.deliveryPackageId },
        };
        previewNote = 'the order was read (read only); nothing was sent — this is the request --execute would send if the order is still as it was read';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write, app: ORDER_APP, targets: [target], header: { ...header, ...checkedHeader }, previewNote,
        undo: () => virtualUndoHint(),
        announce: 'one order detail read, one pending-aftersale read, ONE order_delivering_api (the fixed 充值成功 content), one order detail read',
        recheck: () => `xhs order --package-id ${shellWord(packageId)}   (the order as the platform has it now: each SKU's shipped) — read before sending anything again; this command reads first and sends nothing `
            + 'when every SKU already shows selfdelivery with the content (NO_CHANGE_NEEDED)',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                if (g.judged.ready) tg.requested = requestedVirtual(g.judged.shipIds);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureOfData(answer.data),
            readAfter: async (tg, answer, before) => {
                const pkg = (await read(MORE_PATHS.detail, { body: detailBody(packageId) })).data?.fulfillment_package ?? null;
                if (pkg === null) return { id: packageId, observed: {}, deliveries: [], notes: ['the order was not found in the read-back'] };
                const order = readOrder(pkg, packageId);
                return {
                    id: packageId, observed: observedShipped(order.deliveries, before.judged.shipIds), deliveries: order.deliveries,
                    info: { orderStatus: order.status, orderStatusDesc: order.statusDesc },
                };
            },
            sideEffects: (tg, before, after) => (after.missing ? [] : othersMoved(before.order.deliveries, after.deliveries, before.judged.shipIds)),
            report: (tg, before, after) => ({ shipment: { skusSent: before.judged.shipIds.length, orderStatus: { before: before.order.status, after: after.info?.orderStatus ?? null } } }),
        }),
    });
    return finishRows(out, { codes: {} });
}
