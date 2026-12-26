// `order-ship-merge`: ship ONE merge group of orders — orders of the same receiver that the platform lists together in 发货中心's 「合并订单」 — with ONE carrier and ONE waybill number, the
// way that page's 「合并发货」 does (src/ark/order-ship-more.mjs).
//
// Write, buyer-contact: every order of the group shows 「已发货」 with the waybill at once, no page can revoke a shipment, a false shipment is punished by the platform (the page says so), and
// shipping makes the platform reject each order's pending 未发货仅退款 applications. Preview unless --execute: the exact request, nothing read, nothing sent. --check is a preview that
// reads (read only): every order, the platform's group, the carrier list and the pending applications, and whether --execute would send.
//
// The group is the PLATFORM's: this tool never builds one. The named orders must be exactly one group of merge/page (the page merges a group as a whole; a group of one is an ordinary
// order, shipped with order-ship; at most 10 orders are merged at once here — the page has no limit). With --execute every order is read (status 待发货 / 部分发货, logistics auto /
// bonded, not a card / recharge / virtual / QIC / 商品识别码 order, the SKUs allowed by the server), the group is read from merge/page for the first order, the pending 未发货仅退款
// applications of each order are read (--ack-unshipped-aftersale) and the carrier must be in the platform's list for the group. Then ONE merge_delivery, never retried, then every order is
// read again: each SKU sent must show shipped under that carrier and number, each order 已发货待签收.
//
// The page's "continue" flag (confirm_delivery) is never sent: when the platform answers 401 / 402 / 403 (the page's 继续发货 dialogs) or 404 the row is FAILED with the platform's words and
// code and nothing is retried: whether to ship over that warning is decided in the page, not by this tool.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed group by group (buyer-visible, not revocable). The account has no merge
// group yet: the group's row shape is the page code's.

import { usageError } from '../errors.mjs';
import { ORDER_APP } from '../ark/orders.mjs';
import {
    MERGE_MAX_ORDERS, MERGE_MIN_ORDERS, MERGE_PROMPTS, MORE_PATHS, WRAPPER_HEADERS, carriersBody, checkCarrier, checkIdList, checkNumber, describeStatus, detailBody, expressNoTail, failedOrderIds,
    failureOfData, judgeMergeGroup, judgeMergeOrders, mergeBody, mergePageBody, mergeUndoHint, observedShipped, othersMoved, readCarriers, readMergeGroups, readOrder, readUnshipped,
    requestedMerge, shellWord, shippedPackageIds, unknownCarrier, unshippedBody, unshippedConflict,
} from '../ark/order-ship-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { finishRows, withMoreReader } from './order-ship-more-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['order.ship.merge']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'package-ids': { type: 'list' }, 'express-company-code': { type: 'string' }, 'express-no': { type: 'string' }, 'ack-unshipped-aftersale': { type: 'boolean' }, check: { type: 'boolean' },
    raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-ship-merge — ship one merge group of orders with one carrier and one waybill number (preview unless --execute)

  --package-ids <id,id,…>       the orders of ONE group of the platform's 合并订单 (all of them: the page merges a group as a whole), ${MERGE_MIN_ORDERS} to ${MERGE_MAX_ORDERS} (required)
  --express-company-code <c>    the carrier's code as the platform lists it for the orders, e.g. zto ("xhs logistics-abnormal --companies" prints the list) (required)
  --express-no <no>             the waybill number, no spaces (required)
  --ack-unshipped-aftersale     an order has 未发货仅退款 applications pending: shipping makes the platform reject them. Say so to ship anyway (the page asks the same)
  --check                       a preview that reads (read only): apply every gate and say whether --execute would send, and exactly what
  --raw                         show the waybill number in full in the request (masked to its last four characters otherwise); the result is then marked sensitive
  --execute                     read the orders, the group, the pending applications and the carrier list, send ONE merge_delivery, read the orders back
${WRITE_PAGE_HELP}
The buyers see the shipment at once and NO page can take it back (a wrong waybill can be corrected afterwards, order by order, with order-express-set): say what you mean. The group is the
platform's, never built here: the named orders must be exactly one group the platform lists (merge/page) — naming a part of it, orders of two groups or one that is in none is a
STATE_CONFLICT; a group of one is an ordinary order (order-ship). Only orders the page offers 发货 for are shipped (待发货 or 部分发货, logistics auto / bonded; not API_RECHARGE /
VIRTUAL_COUPON, not a virtual recharge, not QIC); an order that asks for 商品识别码 is refused. The page's continue flag (confirm_delivery) is never sent: when the platform asks to
confirm (401 / 402 / 403) the row is FAILED with its words and code and nothing is applied. Every shipped waybill is read back and compared by digest; the number is shown by its last
four characters. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const packageIds = checkIdList(listOption(opts['package-ids']), { flag: '--package-ids', min: MERGE_MIN_ORDERS, max: MERGE_MAX_ORDERS });
    const companyCode = checkCarrier(opts['express-company-code']);
    const expressNo = checkNumber(opts['express-no']);
    const want = { companyCode, expressNo };
    const ack = opts['ack-unshipped-aftersale'] === true;
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = WRITE_IDS[0];
    const wrapperHeaders = () => WRAPPER_HEADERS.map(([k, v]) => [k, v]);
    // the launcher's own post: no bill-type
    const request = (ids) => req(site, MORE_PATHS.merge, { body: mergeBody({ packageIds: ids, companyCode, expressNo }) });
    const target = { kind: 'order-ship-merge', id: packageIds.join(','), request: request(packageIds), requested: {}, unverifiable: [] };
    const header = {
        object: 'order-ship-merge', packageIds, expressCompanyCode: companyCode, expressNoTail: expressNoTail(expressNo), ...(ack ? { ackUnshippedAftersale: true } : {}),
    };
    if (opts.raw) ctx.note('[RAW] the request shows the waybill number in full: keep this output out of any repository or shared log.');

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const orders = [];
        for (const id of packageIds) {
            const pkg = (await read(MORE_PATHS.detail, { body: detailBody(id) })).data?.fulfillment_package ?? null;
            if (pkg === null) return { orders, judged: { conflict: `package ${id} is not found ("xhs orders" lists the packages)` } };
            orders.push(readOrder(pkg, id));
        }
        const stage1 = judgeMergeOrders({ orders, want });
        if (!stage1.ready) return { orders, judged: stage1 };
        // the group is the platform's: the page asks merge/page with the order's id before it opens a 发货 drawer, and merges the group it is given
        const groups = readMergeGroups((await read(MORE_PATHS.mergePage, { body: mergePageBody(packageIds[0]), headers: wrapperHeaders() })).data);
        const grouped = judgeMergeGroup({ groups, packageIds });
        if (grouped.conflict) return { orders, groups, judged: { ready: false, conflict: grouped.conflict } };
        const group = grouped.group;
        // the rows follow the platform's group (the page's order), whatever order the caller named them in
        const byGroup = (a, b) => group.indexOf(a.packageId) - group.indexOf(b.packageId);
        orders.sort(byGroup);
        stage1.perOrder.sort(byGroup);
        // shipping makes the platform reject each order's pending 未发货仅退款 applications: a gate with its own flag
        const unshipped = {};
        const pending = [];
        for (const id of group) {
            unshipped[id] = readUnshipped((await read(MORE_PATHS.unshipped, { body: unshippedBody(id), headers: wrapperHeaders() })).data);
            const gate = unshippedConflict(unshipped[id], ack, id);
            if (gate) pending.push(gate);
        }
        if (pending.length) return { orders, groups, group, unshipped, judged: { ...stage1, ready: false, conflict: pending[0] } };
        const [first] = orders;      // the rows follow the platform's group: the first row is the group's first order
        const companies = readCarriers((await read(MORE_PATHS.companies, { body: carriersBody({ sendFrom: first.sendFrom, packageIds: group, planInfoId: first.planInfoId }) })).data);
        const unknown = unknownCarrier(companies, companyCode);
        if (unknown) return { orders, groups, group, unshipped, companies, judged: { ...stage1, ready: false, conflict: unknown } };
        return { orders, groups, group, unshipped, companies, judged: { ...stage1, group } };
    };
    const settleTarget = (tg, g) => {
        if (!g.judged.ready) return;
        tg.request = request(g.group);
        tg.requested = requestedMerge(g.judged.perOrder, want);
    };
    const describeOrders = (g) => (g.orders.length
        ? g.orders.map((o) => ({ packageId: o.packageId, status: describeStatus(o), logistics: o.logistics, logisticsType: o.logisticsType, unshippedSkus: g.judged.perOrder?.find((p) => p.packageId === o.packageId)?.shipIds ?? null }))
        : null);

    let previewNote = 'nothing was read or sent. With --execute every order is read and the page\'s gates applied, the platform\'s merge group is read (the named orders must be exactly one group) and '
        + 'the carrier checked against the platform\'s list; the order of order_ids is the group\'s. --check shows what --execute would do. The waybill number is masked to its last four characters (--raw shows it).';
    const checkedHeader = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the orders, the platform\'s merge group, the pending 未发货仅退款 applications and the carrier list (read only); nothing is sent');
        const g = await withMoreReader(opts, ctx, gather);
        settleTarget(target, g);
        const j = g.judged;
        checkedHeader.check = {
            ...(describeOrders(g) ? { orders: describeOrders(g) } : {}),
            ...(g.groups ? { mergeGroupsOfTheFirstOrder: g.groups.length } : {}),
            ...(g.unshipped ? { pendingAftersaleApplications: Object.fromEntries(Object.entries(g.unshipped).map(([id, u]) => [id, { count: u.count, returnsIds: u.returnsIds, fieldNames: u.fieldNames }])) } : {}),
            executeWould: j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict }
                : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: 'every SKU of every order already shows this carrier and waybill' }
                    : { outcome: 'SEND', write, orders: g.group.length, orderIds: g.group, skusSent: j.perOrder.reduce((n, p) => n + p.shipIds.length, 0) },
        };
        previewNote = 'the orders and the group were read (read only); nothing was sent — this is the request --execute would send if they are still as they were read';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write, app: ORDER_APP, targets: [target], header: { ...header, ...checkedHeader }, previewNote,
        undo: (tg, after, before) => mergeUndoHint({
            packageIds: before?.group ?? packageIds,
            deliveryPackages: after?.deliveries && before?.judged?.perOrder
                ? Object.fromEntries(before.judged.perOrder.map((p) => [p.packageId, shippedPackageIds(after.deliveries[p.packageId] ?? [], p.shipIds)])) : null,
        }),
        announce: `one order detail read per order (${packageIds.length}), the merge group, one pending-aftersale read per order, one carrier list read, ONE merge_delivery, one order detail read per order`,
        recheck: () => `xhs order --package-id <each of ${packageIds.map(shellWord).join(', ')}>   (each order as the platform has it now: its status and each SKU's shipped) — read before sending anything again; `
            + 'this command reads first and sends nothing when every order already shows exactly this waybill (NO_CHANGE_NEEDED)',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureOfData(answer.data),
            failure: (tg, answer) => {
                const ids = failedOrderIds(answer.env?.json);
                return ids.length ? { failedOrders: ids } : null;
            },
            readAfter: async (tg, answer, before) => {
                const deliveries = {};
                const observed = {};
                const info = { orders: {} };
                const notes = [];
                for (const p of before.judged.perOrder) {
                    const pkg = (await read(MORE_PATHS.detail, { body: detailBody(p.packageId) })).data?.fulfillment_package ?? null;
                    if (pkg === null) { notes.push(`the order ${p.packageId} was not found in the read-back`); continue; }
                    const o = readOrder(pkg, p.packageId);
                    deliveries[p.packageId] = o.deliveries;
                    observed[`${p.packageId}/orderStatus`] = o.status;
                    for (const [skuId, v] of Object.entries(observedShipped(o.deliveries, p.shipIds))) observed[`${p.packageId}/${skuId}`] = v;
                    info.orders[p.packageId] = { orderStatus: o.status, orderStatusDesc: o.statusDesc };
                }
                return { id: tg.id, observed, deliveries, info, ...(notes.length ? { notes } : {}) };
            },
            sideEffects: (tg, before, after) => before.orders.flatMap((o) => {
                const per = before.judged.perOrder.find((p) => p.packageId === o.packageId);
                return per && after.deliveries[o.packageId] ? othersMoved(o.deliveries, after.deliveries[o.packageId], per.shipIds, `${o.packageId}: `) : [];
            }),
            report: (tg, before, after) => ({
                merge: {
                    orders: before.group.length, skusSent: before.judged.perOrder.reduce((n, p) => n + p.shipIds.length, 0),
                    orderStatus: Object.fromEntries(before.orders.map((o) => [o.packageId, { before: o.status, after: after.info?.orders?.[o.packageId]?.orderStatus ?? null }])),
                },
            }),
        }),
    });
    // the number the caller typed is shown by its last four characters in the request AND in the platform's words that may echo it
    return finishRows(out, { raw: opts.raw === true, numbers: [expressNo], codes: MERGE_PROMPTS });
}
