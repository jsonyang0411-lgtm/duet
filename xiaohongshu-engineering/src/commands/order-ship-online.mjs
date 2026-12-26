// `order-ship-online`: ship by 在线寄件 — book a courier to come and take the parcel — the way the 发货中心 「在线发货」 drawer does: ONE order in one parcel (整单), ONE order in several
// parcels (拆单), or a merge group of orders in one parcel (合并) (src/ark/order-ship-more.mjs).
//
// Write, buyer-contact, and it MOVES MONEY LATER: it creates a real pickup order — a courier comes — the order is 已发货 at once, the carrier's fee is taken from the shop balance
// automatically after the pickup (the page: 请保证店铺余额充足) and a parcel not taken within 24 hours of shipping is a 揽收超时 violation. Preview unless --execute: the exact request (the
// sender's place as "***"), nothing read, nothing sent. --check is a preview that reads (read only): the order(s), the 发货地址 list, the services and slots the platform offers, the quoted
// fee, and whether --execute would send.
//
// Nothing is guessed: the sender address (--sender-address-id), the service (--service company[#product]), the day and slot (--pickup-date, --pickup-hours) and the weight (--weight) are
// named, and each must be what the platform lists NOW for this parcel (the services read is the page's own: the weight and the day change the offer). The page asks the seller to read and
// agree 《RED在线寄件服务协议》 before it sends: --execute needs --agree-pickup-agreement, that dialog's 「同意并发货」 — it bypasses no platform check.
//
// With --execute the order(s) are read (the page's gates: 待发货 / 部分发货, logistics auto / bonded, the platform's forbid_online_pickup_delivery false, not a card / recharge / virtual /
// QIC / 商品识别码 / 隐私 order for a merge, the SKUs allowed by the server), the pending 未发货仅退款 applications are read (--ack-unshipped-aftersale), then the sender addresses, the
// services; ONE request, never retried; then the order(s) and the pickup list are read again: every SKU sent must show shipped, the order(s) 已发货待签收 / 部分发货, and a new pickup
// order must exist. The page's "continue" flag (confirmDelivery) is never sent: when the platform answers 402 the row is FAILED with its words and nothing is retried.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed order by order (a real courier, money, not revocable). The account has
// no pickup order yet: the pickup rows are the page code's shape (the sender address records and the service rows were read on 2026-10-13, read only).

import { usageError } from '../errors.mjs';
import { todayInShanghai } from '../dates.mjs';
import { ORDER_APP } from '../ark/orders.mjs';
import { dispatchWindows } from '../ark/shipping.mjs';
import {
    AGREEMENT, FEE_NOTE, MERGE_MAX_ORDERS, MERGE_MIN_ORDERS, MORE_PATHS, ONLINE_PROMPTS, WRAPPER_HEADERS, addressView, addressesQuery, allocateInfo, checkHours, checkIdList, checkPackageId,
    checkPickupDay, checkWeight, chooseAddress, defaultAppointDate, describeStatus, detailBody, expectedOrderStatus, failedOrderIds, failureOfData, isPrivacy, judgeMergeGroup,
    judgeOnlineMerge, judgeOnlineOrder, lateNote, mergeOnlineBody, mergePageBody, newPickups, onlineFormOf, onlineUndoHint, parseOnlineParts, payableOf, pickupView, readAddresses, readMergeGroups,
    readOrder, readServices, readUnshipped, resolveParcel, serviceView, shellWord, singleOnlineBody, skuFacts, splitOnlineBody, servicesQuery, unshippedBody, unshippedConflict,
    senderSecrets, unavailableNote,
} from '../ark/order-ship-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { finishRows, readPickupList, withMoreReader } from './order-ship-more-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): 整单, 拆单 and 合并 — the options name which. */
export const WRITE_IDS = Object.freeze(['order.ship.online.single', 'order.ship.online.split', 'order.ship.online.merge']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'package-id': { type: 'string' }, 'package-ids': { type: 'list' }, skus: { type: 'list' }, part: { type: 'list' }, 'sender-address-id': { type: 'string' }, service: { type: 'string' },
    'pickup-date': { type: 'string' }, 'pickup-hours': { type: 'string' }, weight: { type: 'string' }, 'agree-pickup-agreement': { type: 'boolean' }, 'ack-unshipped-aftersale': { type: 'boolean' },
    check: { type: 'boolean' }, raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-ship-online — ship by 在线寄件: book a courier to pick the parcel up (preview unless --execute)

which orders (give one of the two):
  --package-id <id>             ONE order ("xhs orders --tab wait-delivery" shows packageId): one parcel of every SKU it has not shipped yet (整单), or the parcels below (拆单)
  --skus <id,id,…>              with --package-id: ONE parcel of these SKUs only (a part shipment)
  --part <id,id,…>[:<kg>]       with --package-id: one parcel of these SKUs, with its own weight (default --weight); repeat for each parcel. A SKU goes in one parcel
  --package-ids <id,id,…>       a merge group of the platform's 合并订单 (all its orders, ${MERGE_MIN_ORDERS} to ${MERGE_MAX_ORDERS}): ONE parcel for them all (合并)
the booking (all required, each must be what the platform lists now for the parcel; --check lists the offer):
  --sender-address-id <id>      the 发货地址 record (its id; not needed when the shop has exactly one)
  --service <company[#product]> the service, as the platform's offer names it (e.g. zto, or shunfeng#standard)
  --pickup-date <day>           the pickup day: YYYY-MM-DD, or 今天 / 明天 / 后天
  --pickup-hours <a-b>          the slot as the offer lists it, e.g. 14-16 (hour of day, start-end)
  --weight <kg>                 the parcel's estimated weight in kg, above 0, one decimal (not above the service's own limit); the default of every parcel, not needed when each --part gives its own
  --agree-pickup-agreement      the page's 「请阅读并同意《RED在线寄件服务协议》」 → 「同意并发货」: you have read it (${AGREEMENT.url}). Needed by --execute
other:
  --ack-unshipped-aftersale     an order has 未发货仅退款 applications pending: shipping makes the platform reject them. Say so to ship anyway (the page asks the same)
  --check                       a preview that reads (read only): apply every gate and show the offer (services, slots, fee) and whether --execute would send, and exactly what
  --raw                         show the sender's place in full in the request (it is "***" otherwise); the result is then marked sensitive
  --execute                     read the order(s), the pending applications, the addresses and the services, send ONE request, read the order(s) and the pickup list back
${WRITE_PAGE_HELP}
This books a REAL courier: the order is 已发货 at once and NO page revokes that; the fee (the carrier's, quoted in 元 as the page prints it) is taken from the shop balance after the pickup, a
parcel not picked up within 24 hours of shipping is a 揽收超时 violation, and before the courier takes it the pickup order can be cancelled ("xhs pickup-cancel"). The sender's place and
contact go into the request and are never shown ("***"; --raw). A 商品识别码 order (国补, drone), a QIC order, a virtual order and — for a merge — a 隐私订单 are refused; the
page's continue flag (confirmDelivery) is never sent: when the platform asks to confirm (402) the row is FAILED with its words and nothing is applied. Exit codes: 0 preview / VERIFIED /
NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const SERVICE_TEXT = /^[\p{L}\p{N}_-]{1,40}(#[\p{L}\p{N}_.-]{0,40})?$/u;

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const merge = opts['package-ids'] !== undefined;
    if (merge && opts['package-id'] !== undefined) throw usageError('give --package-id (one order) or --package-ids (a merge group), not both');
    if (!merge && opts['package-id'] === undefined) throw usageError('--package-id <order> (or --package-ids <a merge group>) is required');
    if (merge && (opts.skus !== undefined || opts.part !== undefined)) throw usageError('a merged pickup takes whole orders: --skus / --part name the SKUs of ONE order (--package-id)');
    const packageIds = merge ? checkIdList(listOption(opts['package-ids']), { flag: '--package-ids', min: MERGE_MIN_ORDERS, max: MERGE_MAX_ORDERS }) : null;
    const packageId = merge ? null : checkPackageId(String(opts['package-id']).trim());
    const parts = merge ? [{ skuIds: null, weight: checkWeight(opts.weight) }] : parseOnlineParts({ skus: opts.skus === undefined ? undefined : listOption(opts.skus), parts: opts.part, weight: opts.weight });
    const form = merge ? 'merge' : onlineFormOf(parts);
    const write = WRITE_IDS[{ single: 0, split: 1, merge: 2 }[form]];
    const path = { single: MORE_PATHS.singleOnline, split: MORE_PATHS.splitOnline, merge: MORE_PATHS.mergeOnline }[form];
    const serviceWant = String(opts.service ?? '').trim();
    if (!SERVICE_TEXT.test(serviceWant)) throw usageError('--service is required: the service as the platform\'s offer names it, <company> or <company>#<product> (e.g. zto; --check lists the offer)');
    const now = ctx.now ? ctx.now() : new Date();
    const today = todayInShanghai(now);
    const day = checkPickupDay(opts['pickup-date'], today);
    const hours = checkHours(opts['pickup-hours']);
    const addressId = opts['sender-address-id'] === undefined ? undefined : String(opts['sender-address-id']).trim();
    if (addressId !== undefined && !/^[A-Za-z0-9_-]+$/.test(addressId)) throw usageError('--sender-address-id must be a 发货地址 record id as the platform lists it');
    const agree = opts['agree-pickup-agreement'] === true;
    if (opts.execute && !agree) throw usageError(`--execute needs --agree-pickup-agreement: the page makes the seller read and agree 《RED在线寄件服务协议》 (${AGREEMENT.url}) before it books a courier`);
    const ack = opts['ack-unshipped-aftersale'] === true;
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const windows = dispatchWindows(now);
    const wrapperHeaders = () => WRAPPER_HEADERS.map(([k, v]) => [k, v]);
    const [company, product] = serviceWant.split('#');
    const orderIdsAsked = merge ? packageIds : [packageId];

    // ── the request: what the options say before anything is read (the preview), and what the reads then settle ──
    const allocateOf = ({ service, address, weight }) => allocateInfo({ service, address, day, hourStart: hours.hourStart, hourEnd: hours.hourEnd, weight });
    const previewService = { companyCode: company, productCodeRaw: product, activityIdRaw: undefined, discountInstanceCodeRaw: undefined };
    const bodyFor = ({ order, group, resolved, address }) => {
        const alloc = (r) => allocateOf({ service: r.service, address, weight: r.weight });
        if (form === 'merge') return mergeOnlineBody({ packageIds: group, allocate: alloc(resolved[0]) });
        if (form === 'single') return singleOnlineBody({ packageId: order, allocate: alloc(resolved[0]) });
        return splitOnlineBody({ packageId: order, parts: resolved.map((r) => ({ allocate: alloc(r), skuIds: r.skuIds })) });
    };
    const requestFor = (spec) => req(site, path, { body: bodyFor(spec) });
    const previewResolved = parts.map((p) => ({ service: previewService, weight: p.weight, skuIds: p.skuIds ?? ['(every SKU the order has not shipped yet)'] }));
    const target = { kind: 'order-ship-online', id: merge ? packageIds.join(',') : packageId, request: requestFor({ order: packageId, group: packageIds, resolved: previewResolved, address: null }), requested: {}, unverifiable: [] };
    const header = {
        object: 'order-ship-online', form, ...(merge ? { packageIds } : { packageId }),
        parcels: parts.map((p) => ({ skuIds: p.skuIds === null ? 'every SKU the order has not shipped yet' : p.skuIds, weightKg: p.weight })),
        service: serviceWant, pickup: { day, hours: `${hours.hourStart}-${hours.hourEnd}` }, ...(addressId === undefined ? {} : { senderAddressId: addressId }),
        agreement: { ...AGREEMENT, agreed: agree }, fee: FEE_NOTE, ...(ack ? { ackUnshippedAftersale: true } : {}),
    };
    if (opts.raw) ctx.note('[RAW] the request shows the sender\'s place in full: keep this output out of any repository or shared log.');

    const readOne = async (read, id) => {
        const pkg = (await read(MORE_PATHS.detail, { body: detailBody(id) })).data?.fulfillment_package ?? null;
        return pkg === null ? null : readOrder(pkg, id);
    };
    const readServicesFor = async (read, { sellerId, packageIdForQuery, address, region, weight, privacy }) => readServices((await read(MORE_PATHS.services, {
        query: servicesQuery({ sellerId, packageId: packageIdForQuery, address, region, weight, appointDate: day, privacy }), headers: wrapperHeaders(),
    })).data, today);

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const orders = [];
        for (const id of orderIdsAsked) {
            const o = await readOne(read, id);
            if (o === null) return { orders, judged: { conflict: `package ${id} is not found ("xhs orders" lists the packages)` } };
            orders.push(o);
        }
        let stage1;
        let group = null;
        if (merge) {
            stage1 = judgeOnlineMerge({ orders });
            if (!stage1.ready) return { orders, judged: stage1 };
            const groups = readMergeGroups((await read(MORE_PATHS.mergePage, { body: mergePageBody(packageIds[0]), headers: wrapperHeaders() })).data);
            const grouped = judgeMergeGroup({ groups, packageIds });
            if (grouped.conflict) return { orders, groups, judged: { ready: false, conflict: grouped.conflict } };
            group = grouped.group;
            const byGroup = (a, b) => group.indexOf(a.packageId) - group.indexOf(b.packageId);
            orders.sort(byGroup);
            stage1.perOrder.sort(byGroup);
        } else {
            stage1 = judgeOnlineOrder({ order: orders[0], parts });
            if (!stage1.ready) return { orders, judged: stage1 };
        }
        // shipping makes the platform reject each order's pending 未发货仅退款 applications: a gate with its own flag
        const unshipped = {};
        const pending = [];
        for (const o of orders) {
            unshipped[o.packageId] = readUnshipped((await read(MORE_PATHS.unshipped, { body: unshippedBody(o.packageId), headers: wrapperHeaders() })).data);
            const gate = unshippedConflict(unshipped[o.packageId], ack, merge ? o.packageId : '');
            if (gate) pending.push(gate);
        }
        if (pending.length) return { orders, group, unshipped, judged: { ...stage1, ready: false, conflict: pending[0] } };
        // the sender address, the offer for each parcel (the weight and the day change it), the slot
        const addresses = readAddresses((await read(MORE_PATHS.addresses, { query: addressesQuery(), headers: wrapperHeaders() })).data);
        const chosen = chooseAddress(addresses, addressId);
        if (chosen.conflict) return { orders, group, unshipped, addresses, judged: { ...stage1, ready: false, conflict: chosen.conflict } };
        const first = orders[0];
        const resolved = [];
        const offers = [];
        for (const part of (merge ? parts : stage1.parts)) {
            const services = await readServicesFor(read, {
                sellerId: first.sellerId, packageIdForQuery: merge ? undefined : first.packageId, address: chosen.address, region: first.region, weight: part.weight, privacy: merge ? false : isPrivacy(first),
            });
            offers.push(services);
            const r = resolveParcel({ services, serviceWant, day, hours, weight: part.weight });
            if (r.conflict) return { orders, group, unshipped, addresses, address: chosen.address, offers, judged: { ...stage1, ready: false, conflict: r.conflict } };
            resolved.push({ ...r, skuIds: part.skuIds });
        }
        // the pickup orders before the send: the read-back counts what the send created
        const before = await readPickupList(read, { businessNo: merge ? null : first.packageId, windows });
        return { orders, group, unshipped, addresses, address: chosen.address, offers, resolved, pickupsBefore: before, judged: { ...stage1, group } };
    };
    // the sender's contact and place: the platform's words may echo them, and they are "***" there too
    let placeSecrets = [];
    const settleTarget = (tg, g) => {
        const j = g.judged;
        if (g.address) placeSecrets = senderSecrets(g.address);
        if (!j.ready) return;
        tg.request = requestFor({ order: merge ? null : g.orders[0].packageId, group: g.group, resolved: g.resolved, address: g.address });
        if (merge) {
            tg.requested = { pickupOrders: 1 };
            for (const p of j.perOrder) {
                tg.requested[`${p.packageId}/orderStatus`] = expectedOrderStatus(0);
                for (const id of p.shipIds) tg.requested[`${p.packageId}/${id}`] = { shipped: true };
            }
        } else {
            tg.requested = { orderStatus: expectedOrderStatus(j.leftIds.length), pickupOrders: j.parts.length };
            for (const id of j.shipIds) tg.requested[id] = { shipped: true };
        }
    };
    const describeOrders = (g) => g.orders.map((o) => ({
        packageId: o.packageId, status: describeStatus(o), logistics: o.logistics, logisticsType: o.logisticsType, forbidOnlinePickup: o.forbidOnlinePickup, privacyOrder: isPrivacy(o),
        unshippedSkus: merge ? (g.judged.perOrder?.find((p) => p.packageId === o.packageId)?.shipIds ?? null) : (g.judged.goodsIds ?? null),
    }));
    const quoteOf = (g) => (g.resolved ?? []).map((r) => ({ service: r.service.key, weightKg: r.weight, price: r.service.price, discountPrice: r.service.discountPrice, ...payableOf(r.service), maxWeightKg: r.service.maxWeight ?? 2 }));
    const slotWarnings = (g) => [...new Set((g.resolved ?? []).flatMap((r) => [lateNote(r.slot, now), unavailableNote(r.service)]).filter(Boolean))];

    let previewNote = 'nothing was read or sent. With --execute the order(s) are read and the page\'s gates applied, then the sender addresses and the services the platform offers for this parcel now '
        + '(the service, the day, the slot and the weight must be in the offer); the request\'s sender_info comes from the address record. --check shows the offer and what --execute would do.';
    const checkedHeader = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the order(s), the pending 未发货仅退款 applications, the 发货地址 list, the services and the pickup list (read only); nothing is sent');
        const g = await withMoreReader(opts, ctx, gather);
        settleTarget(target, g);
        const j = g.judged;
        checkedHeader.check = {
            ...(g.orders.length ? { orders: describeOrders(g) } : {}),
            ...(g.unshipped ? { pendingAftersaleApplications: Object.fromEntries(Object.entries(g.unshipped).map(([id, u]) => [id, { count: u.count, returnsIds: u.returnsIds, fieldNames: u.fieldNames }])) } : {}),
            ...(g.addresses ? { senderAddresses: g.addresses.map(addressView), senderAddress: g.address ? addressView(g.address) : null } : {}),
            ...(g.offers ? { offers: g.offers.map((services) => services.map(serviceView)) } : {}),
            ...(g.resolved ? { quote: quoteOf(g), warnings: slotWarnings(g) } : {}),
            ...(g.pickupsBefore ? { pickupOrdersBefore: { read: g.pickupsBefore.read, total: g.pickupsBefore.total, complete: g.pickupsBefore.complete } } : {}),
            executeWould: j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict }
                : { outcome: 'SEND', write, form, parcels: g.resolved.length, skusSent: merge ? j.perOrder.reduce((n, p) => n + p.shipIds.length, 0) : j.shipIds.length },
        };
        previewNote = 'the order(s) and the offer were read (read only); nothing was sent — this is the request --execute would send if everything is still as it was read';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write, app: ORDER_APP, targets: [target], header: { ...header, ...checkedHeader }, previewNote,
        undo: (tg, after) => onlineUndoHint({ pickups: after?.newPickups ?? null }),
        announce: `one order detail read per order, ${merge ? 'the merge group, ' : ''}one pending-aftersale read per order, the 发货地址 list, one services read per parcel, the pickup list, ONE ${path.split('/').pop()}, the order(s) and the pickup list again`,
        recheck: () => `xhs order --package-id ${orderIdsAsked.map(shellWord).join(' / ')}   and   xhs shipping --tab online-send   (each order's status and shipped SKUs; the pickup orders) — read before sending anything `
            + 'again: a second send would book a second courier',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                // the page's own warnings (a pickup more than 24 hours away is a 揽收超时 risk; a service the platform marks unavailable) are said before the send, not only by --check
                for (const w of slotWarnings(g)) ctx.note(`[WARN] ${w}`);
                return g;
            },
            atDesired: () => false,
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureOfData(answer.data),
            failure: (tg, answer) => {
                const more = {};
                const ids = failedOrderIds(answer.env?.json);
                if (ids.length) more.failedOrders = ids;
                if (/店铺余额不足/.test(String(answer.env?.message ?? ''))) {
                    more.detail = 'the shop balance is not enough for the pickup (the page: 请至【资金-账户管理-货款资金】进行充值); this tool does not move money';
                }
                return Object.keys(more).length ? more : null;
            },
            readAfter: async (tg, answer, before) => {
                const observed = {};
                const info = { orders: {} };
                const notes = [];
                const deliveries = {};
                for (const o of before.orders) {
                    const now1 = await readOne(read, o.packageId);
                    if (now1 === null) { notes.push(`the order ${o.packageId} was not found in the read-back`); continue; }
                    deliveries[o.packageId] = now1.deliveries;
                    info.orders[o.packageId] = { orderStatus: now1.status, orderStatusDesc: now1.statusDesc };
                    const facts = skuFacts(now1.deliveries);
                    const sent = merge ? before.judged.perOrder.find((p) => p.packageId === o.packageId).shipIds : before.judged.shipIds;
                    const prefix = merge ? `${o.packageId}/` : '';
                    observed[`${prefix}orderStatus`] = now1.status;
                    for (const id of sent) {
                        const f = facts.get(id);
                        if (f !== undefined && !f.ambiguous) observed[`${prefix}${id}`] = { shipped: f.shipped };
                    }
                }
                let created = [];
                try {
                    const list = await readPickupList(read, { businessNo: merge ? null : before.orders[0].packageId, windows });
                    if (list.complete && before.pickupsBefore.complete) {
                        created = newPickups({ before: before.pickupsBefore.rows, after: list.rows, businessNos: merge ? [] : [before.orders[0].packageId], orderIds: orderIdsAsked });
                        observed.pickupOrders = created.length;
                    } else {
                        notes.push(`the pickup list could not be read in full (${list.read} of ${list.total}${list.problems.length ? `; ${list.problems.join('; ')}` : ''}): whether the pickup order exists is not confirmed`);
                    }
                    info.pickupOrders = created.map(pickupView);
                } catch (e) {
                    if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
                    notes.push(`the pickup list could not be read (${e.message}): whether the pickup order exists is not confirmed`);
                }
                return { id: tg.id, observed, deliveries, newPickups: created, info, ...(notes.length ? { notes } : {}) };
            },
            report: (tg, before, after) => ({
                pickup: {
                    form, parcels: before.resolved.length, service: before.resolved.map((r) => r.service.key), orders: Object.fromEntries(before.orders.map((o) => [o.packageId, { before: o.status, after: after.info?.orders?.[o.packageId]?.orderStatus ?? null }])),
                    ...(before.resolved.some((r) => r.service.serviceAvailable === false) ? { serviceMarkedUnavailable: before.resolved.filter((r) => r.service.serviceAvailable === false).map((r) => r.service.key) } : {}),
                    ...(slotWarnings(before).length ? { warnings: slotWarnings(before) } : {}),
                },
            }),
        }),
    });
    return finishRows(out, { raw: opts.raw === true, secrets: placeSecrets, codes: ONLINE_PROMPTS });
}
