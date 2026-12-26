// `order-ship`: ship ONE order by the seller's own logistics — one waybill, several waybills (拆包) or 无物流发货 — the way the 订单管理 row's 「发货」 drawer does (src/ark/order-ship.mjs).
//
// Write, buyer-contact: the buyer sees 「已发货」 and the waybill (or the delivery content) at once, no page can revoke a shipment (the only way back is to correct the waybill,
// order-express-set), a false shipment is punished by the platform (the page says so), and shipping makes the platform reject the order's pending 未发货仅退款 applications.
//
// Preview unless --execute: the exact request, nothing read, nothing sent. --check is a preview that reads (read only): it applies every gate to the order as it is now and shows whether
// --execute would send, and exactly what.
//
// The options name the form, as the page's drawer does: one waybill with no --skus is 整单 (order_delivering_api: every SKU the order has not shipped yet); --skus or --split is 拆包
// (order_unpack_delivering_api). An order that would make the page choose the other form is refused with what to say instead.
//
// With --execute the order is read first (order/detail with the page's own body) and the page's gates are applied to it — status 待发货 / 部分发货, logistics auto / bonded, not a card /
// recharge / QIC / 商品识别码 order, the SKUs sent are in the un-shipped delivery package and the server lets them ship (can_ship), the carrier is one the platform lists for this order,
// 无物流发货 only where every SKU supports it. The order's pending 未发货仅退款 applications are read (the page asks the seller before shipping over them): found → STATE_CONFLICT unless
// --ack-unshipped-aftersale. Then ONE request, never retried, then the order is read again: every SKU sent must show shipped under that carrier and number, and the SKUs not sent must
// not have moved.
//
// The page's "continue" flags (confirm_delivery, bypass_express_no_verification) are never sent. When the platform answers 402 / 403 / -22 (the page's 继续发货 dialogs) or 401 / 404 /
// 204 the row is FAILED with the platform's words and code and nothing is retried: whether to ship over that warning is decided in the page, not by this tool.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed order by order (buyer-visible, not revocable).

import { usageError } from '../errors.mjs';
import { ORDER_APP, ORDER_PATHS } from '../ark/orders.mjs';
import { companyList } from '../ark/logistics-abnormal.mjs';
import {
    SHIP_PATHS, WRAPPER_HEADERS, carriersBody, checkPackageId, describeStatus, detailBody, expectedOrderStatus, expressNoTail, explainPrompt, failureOfData, judgeShip, maskNumbers, maskShipRequest, observedShipped, othersMoved,
    readDefaultTab, readDeliveries, readHitGray, readOrderHead, readShipWant, readUnshipped, requestedShipped, routeBody, shellWord, shippedPackageIds, undoHint,
    unknownCarrier, unshippedBody, wantedForm, wireUnpackBody, wireWholeBody,
} from '../ark/order-ship.mjs';
import { summarize } from '../outcome.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { withOrderReader } from './order-ship-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): 整单 and 拆包 — the options name which. */
export const WRITE_IDS = Object.freeze(['order.ship.whole', 'order.ship.unpack']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'package-id': { type: 'string' }, 'express-company-code': { type: 'string' }, 'express-no': { type: 'string' }, 'no-logistics': { type: 'boolean' }, content: { type: 'string' },
    skus: { type: 'list' }, split: { type: 'list' }, 'ack-unshipped-aftersale': { type: 'boolean' }, check: { type: 'boolean' }, raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-ship — ship one order by your own logistics (preview unless --execute)

  --package-id <id>             the order ("xhs orders --tab wait-delivery" shows packageId) (required)
one way to say what is shipped (give exactly one):
  --express-company-code <c>    ONE waybill: the carrier's code as the platform lists it for the order, e.g. zto ("xhs logistics-abnormal --companies" prints the list)
  --express-no <no>               … its number, no spaces
  --no-logistics                the 无物流发货 (自主发货) form: nothing travels by a carrier, the buyer is told the delivery content
  --content <text>                … the content the buyer sees (a redeem code, a pickup code, a link, your own delivery number), at most 200 characters
  --skus <id,id,…>              with a waybill or --no-logistics: ship these SKUs only (a part shipment, 拆包). Without it every SKU the order has not shipped yet goes on the one
                                waybill (整单)
  --split <carrier>/<number>:<sku>,<sku>…   a 拆包 of several waybills: one waybill and the SKUs it carries; repeat for each waybill. Every SKU on one waybill only
other:
  --ack-unshipped-aftersale     the order has 未发货仅退款 applications pending: shipping makes the platform reject them. Say so to ship anyway (the page asks the same)
  --check                       a preview that reads (read only): apply every gate to the order as it is now and show whether --execute would send, and exactly what
  --raw                         show the waybill numbers in full in the request (masked to their last four characters otherwise); the result is then marked sensitive
  --execute                     read the order, the pending applications and the carrier list, send ONE request, read the order back
${WRITE_PAGE_HELP}
The buyer sees the shipment at once and NO page can take it back (a wrong waybill can be corrected afterwards with order-express-set; a wrong 无物流发货 content only in the page): say what
you mean. The form follows the page: one waybill for every SKU not yet shipped is 整单; --skus or --split is 拆包 — and so is shipping what is left of a 部分发货 order, which needs --skus
naming the SKUs left (the order says so when you leave it out), while --skus that names every SKU of an order not yet 部分发货 is refused: leave it out, the page sends that as 整单.
Only an order the page offers 发货 for is shipped (待发货 or 部分发货, logistics auto / bonded; not API_RECHARGE / VIRTUAL_COUPON, not a virtual recharge, not QIC); an order that asks for
商品识别码 (69码 / SN码 / IMEI: 国补, drone) is refused — that form is not built. The page's continue flags (confirm_delivery, bypass_express_no_verification) are never sent: when the platform
asks to confirm (402 / 403 / -22) the row is FAILED with its words and code and nothing is applied. The shipped waybill is read back and compared by digest; the numbers are shown by their
last four characters.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const characters = (s) => [...s].length;

export async function run(opts, ctx) {
    const packageId = checkPackageId(String(opts['package-id'] ?? '').trim());
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const want = readShipWant({
        companyCode: opts['express-company-code'], expressNo: opts['express-no'], noLogistics: opts['no-logistics'] === true, content: opts.content,
        skus: opts.skus === undefined ? undefined : listOption(opts.skus), split: opts.split,
    });
    const ack = opts['ack-unshipped-aftersale'] === true;
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const form = wantedForm(want);
    const write = WRITE_IDS[form === 'whole' ? 0 : 1];
    const wrapperHeaders = () => WRAPPER_HEADERS.map(([k, v]) => [k, v]);

    // ── the request: what the options say before the order is read (the preview), and what the order then settles ──
    const requestFor = ({ deliveryPackageId, planInfoId, waybills }) => (form === 'whole'
        ? req(site, SHIP_PATHS.whole, { body: wireWholeBody({ deliveryPackageId, packageId, companyCode: waybills[0].companyCode, expressNo: waybills[0].expressNo, planInfoId }), headers: wrapperHeaders() })
        : req(site, SHIP_PATHS.unpack, { body: wireUnpackBody({ deliveryPackageId, packageId, waybills, planInfoId }), headers: wrapperHeaders() }));
    const target = { kind: 'order-ship', id: packageId, request: requestFor({ deliveryPackageId: null, planInfoId: null, waybills: want.waybills }), requested: {}, unverifiable: [] };

    const header = {
        object: 'order-ship', packageId, delivery: want.form, mode: want.mode, form,
        waybills: want.waybills.map((w) => ({
            expressCompanyCode: w.companyCode,
            ...(w.noLogistics ? { contentLength: characters(w.expressNo) } : { expressNoTail: expressNoTail(w.expressNo) }),
            skuIds: w.skuIds === null ? 'every SKU the order has not shipped yet' : w.skuIds,
        })),
        ...(ack ? { ackUnshippedAftersale: true } : {}),
    };
    if (opts.raw) ctx.note('[RAW] the request shows the waybill numbers in full: keep this output out of any repository or shared log.');

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const data = (await read(ORDER_PATHS.detail, { body: detailBody(packageId) })).data;
        const pkg = data?.fulfillment_package ?? null;
        if (pkg === null) return { judged: { conflict: `package ${packageId} is not found ("xhs orders" lists the packages)` } };
        const judged = judgeShip({ pkg, packageId, want });
        if (!judged.ready) return { pkg, judged };
        // the page asks the seller before it ships over pending 未发货仅退款 applications (checkAfterSale): here that is a gate with its own flag
        const unshipped = readUnshipped((await read(SHIP_PATHS.unshipped, { body: unshippedBody(packageId), headers: wrapperHeaders() })).data);
        if (unshipped.count > 0 && !ack) {
            return {
                pkg, unshipped,
                judged: {
                    ...judged, ready: false,
                    conflict: `the order has ${unshipped.count} pending 未发货仅退款 application(s)${unshipped.returnsIds.length ? ` (${unshipped.returnsIds.join(', ')})` : ''}: shipping makes the platform reject them `
                        + '(the page asks 「订单中包含未发货售后申请中商品，发货成功将拒绝退款申请，请确认是否继续发货？」 and advises talking to the buyer first; shipping without the buyer\'s agreement can be punished). '
                        + 'Say --ack-unshipped-aftersale to ship anyway',
                },
            };
        }
        let companies = null;
        if (want.form === 'logistics') {
            // the drawer's carrier select offers the platform's list for this order and nothing else
            companies = companyList((await read(SHIP_PATHS.companies, { body: carriersBody({ sendFrom: judged.order.sendFrom, packageId, planInfoId: judged.order.planInfoId }) })).data);
            const unknown = unknownCarrier(companies, judged.waybills);
            if (unknown) return { pkg, unshipped, companies, judged: { ...judged, ready: false, conflict: unknown } };
        }
        return { pkg, judged, unshipped, companies, route: await readRoute(read) };
    };
    // the platform's route advice: which page the 发货 button would open. Only reported; a read that fails here never stops a shipment, and a login or risk stop still does.
    const readRoute = async (read) => {
        const route = {};
        try {
            route.hitGray = readHitGray((await read(SHIP_PATHS.revampGray, { method: 'POST', headers: wrapperHeaders() })).data);
            if (route.hitGray) route.defaultTab = readDefaultTab((await read(SHIP_PATHS.tabRoute, { body: routeBody(packageId), headers: wrapperHeaders() })).data);
        } catch (e) {
            if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
            route.error = e.message;
        }
        return route;
    };
    const routeNote = (route) => (route && route.hitGray === true
        ? { ...route, note: `the page would open the 发货中心 in a new tab (default tab ${route.defaultTab ?? 'unknown'}); this command sends the 自己联系物流 request itself, with the same body` }
        : route);

    /** Settle the target from what was read: the request that goes out and the fields a read-back must show. */
    const settleTarget = (tg, g) => {
        const j = g.judged;
        if (!j.ready) return;
        tg.request = requestFor({ deliveryPackageId: j.deliveryPackageId, planInfoId: j.planInfoId, waybills: j.waybills });
        // every SKU sent shows shipped under its waybill, and the order's own status is what a shipment of this size leaves it (6, or 55 when some stay behind)
        tg.requested = { orderStatus: expectedOrderStatus(j.leftIds.length), ...requestedShipped(j.waybills) };
    };
    /** What the order is, for --check: the platform's words and codes and the SKUs; the buyer is not read. */
    const describeOrder = (g) => {
        const { head, order } = g.judged;
        if (head === undefined) return null;
        return order === undefined
            ? { status: describeStatus(head) }
            : {
                status: describeStatus(head), logistics: order.logistics, logisticsType: order.logisticsType, deliveryPackageId: g.judged.deliveryPackageId ?? null,
                unshippedSkus: g.judged.goodsIds ?? null, tags: order.tags, planInfoStated: order.planInfoId !== null,
            };
    };

    const undo = (tg, after, before) => undoHint({
        packageId, noLogistics: want.form === 'no-logistics',
        packageIds: after?.deliveries && before?.judged?.shipIds ? shippedPackageIds(after.deliveries, before.judged.shipIds) : null,
    });
    const finish = (out, last) => {
        const { result } = out;
        // the platform's "ask the seller first" is the caller's decision, in the page: FAILED with its words and code. The summary is the rows' again.
        explainPrompt(result.items);
        // a way back is offered where something may have changed: not for a row where nothing was sent or the platform said no
        for (const it of result.items) if (['STATE_CONFLICT', 'NO_CHANGE_NEEDED', 'FAILED'].includes(it.outcome)) delete it.undo;
        result.summary = summarize(result.items);
        if (!opts.raw) {
            // the numbers the caller typed are shown by their last four characters in the request AND in the platform's words that may echo them
            const numbers = want.waybills.filter((w) => !w.noLogistics).map((w) => w.expressNo);
            const say = (text) => maskNumbers(text, numbers);
            result.items = result.items.map((it) => ({
                ...it,
                ...(it.request ? { request: maskShipRequest(it.request) } : {}),
                detail: say(it.detail),
                ...(it.answer ? { answer: { ...it.answer, message: say(it.answer.message) } } : {}),
                ...(it.platformPrompt ? { platformPrompt: { ...it.platformPrompt, message: say(it.platformPrompt.message) } } : {}),
            }));
        }
        if (last?.route) result.pageRoute = routeNote(last.route);
        if (last?.unshipped && opts.execute) result.pendingAftersaleApplications = { count: last.unshipped.count, returnsIds: last.unshipped.returnsIds };
        if (opts.raw) out.sensitive = true;
        return out;
    };

    // ── --check: a preview that reads — the order as it is now, every gate applied, nothing sent ──
    let previewNote = 'nothing was read or sent. With --execute the order is read first and the page\'s own gates applied; delivery_package_id (and plan_info_id) come from the order. '
        + '--check shows the request now. The waybill numbers are masked to their last four characters (--raw shows them).';
    const checkedHeader = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the order, its pending 未发货仅退款 applications, the carrier list and the page\'s route advice (read only); nothing is sent');
        const g = await withOrderReader(opts, ctx, gather);
        settleTarget(target, g);
        const j = g.judged;
        checkedHeader.check = {
            ...(describeOrder(g) ? { order: describeOrder(g) } : {}),
            ...(g.unshipped ? { pendingAftersaleApplications: { count: g.unshipped.count, returnsIds: g.unshipped.returnsIds, fieldNames: g.unshipped.fieldNames } } : {}),
            ...(g.route ? { pageRoute: routeNote(g.route) } : {}),
            executeWould: j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict }
                : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: 'every SKU asked for already shows this carrier and waybill' }
                    : { outcome: 'SEND', write, form: j.form, skusSent: j.shipIds.length, skusLeft: j.leftIds.length, deliveryPackageId: j.deliveryPackageId },
        };
        previewNote = 'the order was read (read only); nothing was sent — this is the request --execute would send if the order is still as it was read';
    }

    let last = null;
    const out = await runWriteCommand(opts, ctx, {
        site, write, app: ORDER_APP, targets: [target], header: { ...header, ...checkedHeader }, previewNote, undo,
        announce: `one order detail read, one pending-aftersale read${want.form === 'logistics' ? ', one carrier list read' : ''}, the page's route advice, ONE ${form === 'whole' ? 'order_delivering_api' : 'order_unpack_delivering_api'}, `
            + 'one order detail read',
        recheck: () => `xhs order --package-id ${shellWord(packageId)}   (the order as the platform has it now: its status and each SKU's shipped) — read before sending anything again; this command reads first `
            + 'and sends nothing when the order already shows exactly these waybills (NO_CHANGE_NEEDED)',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                last = g;
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureOfData(answer.data),
            readAfter: async (tg, answer, before) => {
                const pkg = (await read(ORDER_PATHS.detail, { body: detailBody(packageId) })).data?.fulfillment_package ?? null;
                if (pkg === null) return { id: packageId, observed: {}, deliveries: [], missing: true, notes: ['the order was not found in the read-back'] };
                const head = readOrderHead(pkg, packageId);
                const deliveries = readDeliveries(pkg);
                const info = { orderStatus: head.status, orderStatusDesc: head.statusDesc };
                if (before.unshipped?.count > 0) {
                    // the applications the shipment was to reject: reported, never judged (the read-back is the shipment)
                    try {
                        const left = readUnshipped((await read(SHIP_PATHS.unshipped, { body: unshippedBody(packageId), headers: wrapperHeaders() })).data);
                        info.pendingAftersaleApplications = { before: before.unshipped.count, after: left.count };
                    } catch (e) {
                        info.pendingAftersaleApplications = { before: before.unshipped.count, afterNotRead: e.message };
                    }
                }
                return { id: packageId, observed: { orderStatus: head.status, ...observedShipped(deliveries, before.judged.shipIds) }, deliveries, info };
            },
            sideEffects: (tg, before, after) => (after.missing ? [] : othersMoved(before.judged.order.deliveries, after.deliveries, before.judged.shipIds)),
            report: (tg, before, after) => ({
                shipment: {
                    form: before.judged.form, skusSent: before.judged.shipIds.length, skusLeft: before.judged.leftIds.length,
                    orderStatus: { before: before.judged.order.status, after: after.info?.orderStatus ?? null },
                },
            }),
        }),
    });
    return finish(out, last);
}
