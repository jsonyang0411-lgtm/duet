// `order-reship`: 重发 — replace the waybill of an order that was shipped by 在线寄件: 「取消并重发」 on a pickup order that is still open (the platform cancels the old waybill when the new one is
// made) or 「重新发货」 on one that was cancelled — with a NEW booking (--online) or with the seller's OWN waybill (--self-company-code / --self-express-no), the way the 在线发货
// list's row actions do (src/ark/order-ship-more.mjs).
//
// Write, buyer-contact: the buyer's waybill changes, the old waybill is cancelled for good (the page: 重新发货成功后系统将取消原发货运单), no page takes it back; --online books a REAL courier
// again (the fee is taken from the shop balance after the pickup; a parcel not taken within 24 hours of shipping is a 揽收超时 violation) and needs the agreement flag like the page's
// 「同意并发货」. Preview unless --execute: the exact request (the sender's place as "***", the waybill numbers by their last four characters), nothing read, nothing sent. --check is a
// preview that reads (read only): the pickup order being replaced, the booking offer, and whether --execute would send.
//
// With --execute the pickup orders of the business number are read first (the page's own request): the one to replace is the platform's `allow_resend` one in state 已创建 / 已分配 (the
// page's 取消并重发, needCancelOldPickUpOrder true) or 已取消 (重新发货, false), and no other pickup order may already hold its SKUs; the old waybill of the body is that pickup order's
// own. Then the order (the seller's, the sender's region …), the addresses and the services (--online) or the carrier list (--self…). ONE request, never retried, then the pickup list (and
// the order, for the seller's own waybill) is read again: the old pickup order must be 已取消 when this cancelled it, and a new pickup order must exist (--online). The page's continue flag
// (confirmDelivery) is never sent: when the platform answers 402 the row is FAILED with its words and nothing is retried.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed order by order. The account has no pickup order yet: the pickup row
// is the page code's shape (the address and the service rows were read on 2026-10-13, read only).

import { XhsError, usageError } from '../errors.mjs';
import { todayInShanghai } from '../dates.mjs';
import { ORDER_APP } from '../ark/orders.mjs';
import { pickupOthersMoved } from '../ark/express-write.mjs';
import { dispatchWindows } from '../ark/shipping.mjs';
import {
    AGREEMENT, FEE_NOTE, MORE_PATHS, ONLINE_PROMPTS, WRAPPER_HEADERS, addressView, addressesQuery, allocateInfo, carriersBody, checkCarrier, checkHours, checkIdList, checkNumber, checkPackageId,
    checkPickupDay, checkWeight, chooseAddress, detailBody, expressNoTail, failedOrderIds, failureOfData, isPrivacy, judgeReship, lateNote, newPickups, observedShipped, payableOf, pickupView, readAddresses,
    readCarriers, readOrder, readServices, requestedReship, reshipOnlineBody, reshipSelfBody, reshipUndoHint, resolveParcel, serviceView, servicesQuery, shellWord, unknownCarrier,
    senderSecrets, unavailableNote,
} from '../ark/order-ship-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { finishRows, readPickupList, withMoreReader } from './order-ship-more-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs): both forms are one write with its own check. */
export const WRITE_IDS = Object.freeze(['order.reship']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'package-id': { type: 'string' }, 'pickup-order-no': { type: 'string' }, online: { type: 'boolean' }, 'self-company-code': { type: 'string' }, 'self-express-no': { type: 'string' },
    skus: { type: 'list' }, 'sender-address-id': { type: 'string' }, service: { type: 'string' }, 'pickup-date': { type: 'string' }, 'pickup-hours': { type: 'string' }, weight: { type: 'string' },
    'agree-pickup-agreement': { type: 'boolean' }, check: { type: 'boolean' }, raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-reship — send an order shipped by 在线寄件 again: 取消并重发 / 重新发货 (preview unless --execute)

  --package-id <id>             the order = the business number of its pickup order(s) on the 在线寄件 page (required)
  --pickup-order-no <no>        which pickup order (the 寄件单号), when the order has several that can be sent again; not needed when exactly one can
one of the two forms:
  --online                      a NEW booking: a courier comes again. Needs the booking below
      --skus <id,id,…>          the SKUs to send (default: the SKUs of the pickup order)
      --sender-address-id <id>  the 发货地址 record (not needed when the shop has exactly one)
      --service <company[#product]>   the service as the platform's offer names it (e.g. zto)
      --pickup-date <day>       YYYY-MM-DD, or 今天 / 明天 / 后天
      --pickup-hours <a-b>      the slot as the offer lists it, e.g. 14-16
      --weight <kg>             estimated weight in kg, above 0, one decimal
      --agree-pickup-agreement  the page's 「请阅读并同意《RED在线寄件服务协议》」 → 「同意并发货」 (${AGREEMENT.url}). Needed by --execute
  --self-company-code <c>       the seller's OWN waybill instead: the carrier's code as the platform lists it for the order ...
  --self-express-no <no>        ... and the number (no spaces)
other:
  --check                       a preview that reads (read only): the pickup order to replace, the offer, and whether --execute would send
  --raw                         show the waybill numbers and the sender's place in full in the request (masked otherwise); the result is then marked sensitive
  --execute                     read the pickup orders (and the order, addresses, services or carriers), send ONE resendallocatexpresselivery, read it all back
${WRITE_PAGE_HELP}
NO page takes this back: the old waybill is cancelled when the new one is made, and with --online a REAL courier is booked again (the fee is taken from the shop balance after the pickup).
Only a pickup order the platform itself says can be sent again (allow_resend) and that is 已创建 / 已分配 (取消并重发: the old booking is cancelled) or 已取消 (重新发货) is replaced; one the courier
has taken is STATE_CONFLICT, and so is a pickup order whose SKUs another booking already holds (a second booking would book a second courier). The page's continue flag (confirmDelivery)
is never sent: when the platform asks to confirm (402) the row is FAILED with its words and nothing is applied. The sender's place and the buyer are never shown. Exit codes: 0 preview /
VERIFIED, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const SERVICE_TEXT = /^[\p{L}\p{N}_-]{1,40}(#[\p{L}\p{N}_.-]{0,40})?$/u;

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const packageId = checkPackageId(String(opts['package-id'] ?? '').trim());
    const pickupOrderNo = opts['pickup-order-no'] === undefined ? undefined : String(opts['pickup-order-no']).trim();
    if (pickupOrderNo !== undefined && !/^[A-Za-z0-9_-]+$/.test(pickupOrderNo)) throw usageError('--pickup-order-no must be a pickup order number (the 寄件单号 of the 在线寄件 page)');
    const online = opts.online === true;
    const self = opts['self-company-code'] !== undefined || opts['self-express-no'] !== undefined;
    if (online === self) throw usageError('give exactly one form: --online (a new booking) or --self-company-code with --self-express-no (the seller\'s own waybill)');
    const mode = online ? 'online' : 'self';
    const now = ctx.now ? ctx.now() : new Date();
    const today = todayInShanghai(now);
    let booking = null;
    let own = null;
    if (online) {
        const serviceWant = String(opts.service ?? '').trim();
        if (!SERVICE_TEXT.test(serviceWant)) throw usageError('--service is required with --online: the service as the platform\'s offer names it, <company> or <company>#<product> (--check lists the offer)');
        const addressId = opts['sender-address-id'] === undefined ? undefined : String(opts['sender-address-id']).trim();
        if (addressId !== undefined && !/^[A-Za-z0-9_-]+$/.test(addressId)) throw usageError('--sender-address-id must be a 发货地址 record id as the platform lists it');
        booking = {
            serviceWant, addressId, day: checkPickupDay(opts['pickup-date'], today), hours: checkHours(opts['pickup-hours']), weight: checkWeight(opts.weight),
            skus: opts.skus === undefined ? null : checkIdList(listOption(opts.skus), { flag: '--skus', min: 1, what: 'SKU id' }),
        };
        if (opts.execute && opts['agree-pickup-agreement'] !== true) {
            throw usageError(`--execute needs --agree-pickup-agreement: the page makes the seller read and agree 《RED在线寄件服务协议》 (${AGREEMENT.url}) before it books a courier`);
        }
    } else {
        if (opts['self-company-code'] === undefined || opts['self-express-no'] === undefined) throw usageError('--self-company-code and --self-express-no go together: the seller\'s own carrier and waybill number');
        for (const k of ['skus', 'sender-address-id', 'service', 'pickup-date', 'pickup-hours', 'weight']) {
            if (opts[k] !== undefined) throw usageError(`--${k} belongs to --online (a new booking); the seller's own waybill takes no booking`);
        }
        own = { companyCode: checkCarrier(opts['self-company-code'], '--self-company-code'), expressNo: checkNumber(opts['self-express-no'], '--self-express-no') };
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = WRITE_IDS[0];
    const windows = dispatchWindows(now);
    const wrapperHeaders = () => WRAPPER_HEADERS.map(([k, v]) => [k, v]);
    const [company, product] = online ? booking.serviceWant.split('#') : [];
    const allocateOf = ({ service, address }) => allocateInfo({ service, address, day: booking.day, hourStart: booking.hours.hourStart, hourEnd: booking.hours.hourEnd, weight: booking.weight });

    // ── the request: what the options say before anything is read (the preview), and what the reads then settle ──
    const requestFor = ({ service, address, skuIds, oldCode, oldNo, cancelOld, companyName }) => req(site, MORE_PATHS.reship, {
        headers: wrapperHeaders(),
        body: online
            ? reshipOnlineBody({ packageId, allocate: allocateOf({ service, address }), skuIds, oldCode, oldNo, cancelOld })
            : reshipSelfBody({ packageId, companyCode: own.companyCode, companyName, expressNo: own.expressNo, oldCode, oldNo, cancelOld }),
    });
    const previewService = online ? { companyCode: company, productCodeRaw: product, activityIdRaw: undefined, discountInstanceCodeRaw: undefined } : null;
    const previewSkus = online ? (booking.skus ?? ['(the SKUs of the pickup order)']) : null;
    const target = {
        kind: 'order-reship', id: packageId, requested: {}, unverifiable: [],
        request: requestFor({ service: previewService, address: null, skuIds: previewSkus, oldCode: null, oldNo: null, cancelOld: null, companyName: null }),
    };
    const header = {
        object: 'order-reship', packageId, mode, ...(pickupOrderNo === undefined ? {} : { pickupOrderNo }),
        ...(online
            ? {
                skuIds: booking.skus ?? 'the SKUs of the pickup order', service: booking.serviceWant, pickup: { day: booking.day, hours: `${booking.hours.hourStart}-${booking.hours.hourEnd}` },
                weightKg: booking.weight, ...(booking.addressId === undefined ? {} : { senderAddressId: booking.addressId }), agreement: { ...AGREEMENT, agreed: opts['agree-pickup-agreement'] === true }, fee: FEE_NOTE,
            }
            : { selfCompanyCode: own.companyCode, selfExpressNoTail: expressNoTail(own.expressNo) }),
    };
    if (opts.raw) ctx.note('[RAW] the request shows the waybill numbers and the sender\'s place in full: keep this output out of any repository or shared log.');

    let oldNoSeen = null;
    const incomplete = (r) => (r.complete ? '' : ` — only ${r.read} of the ${r.total} pickup orders could be read (${r.problems.length ? r.problems.join('; ') : r.stop})`);

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const list = await readPickupList(read, { businessNo: packageId, windows });
        const judged = judgeReship({ rows: list.rows, businessNo: packageId, pickupOrderNo });
        if (judged.conflict && !list.complete) judged.conflict += incomplete(list);
        // a list not read in full cannot say that THIS is the only pickup order that can be sent again, nor that no other booking holds its SKUs
        if (judged.ready && !list.complete) {
            return { list, judged: { ready: false, conflict: `the pickup list could not be read in full, so whether another booking already holds these SKUs is not certain${incomplete(list)}` } };
        }
        if (!judged.ready) return { list, judged };
        oldNoSeen = judged.target.expressNo;
        const pkg = (await read(MORE_PATHS.detail, { body: detailBody(packageId) })).data?.fulfillment_package ?? null;
        if (pkg === null) return { list, judged: { ready: false, conflict: `package ${packageId} is not found ("xhs orders" lists the packages)` } };
        const order = readOrder(pkg, packageId);
        if (!online) {
            // the carrier of the seller's own waybill must be one the platform lists for the order; the body carries its name from the list (the page: eA(code, expressList))
            const companies = readCarriers((await read(MORE_PATHS.companies, { body: carriersBody({ sendFrom: order.sendFrom ?? '', packageIds: [packageId], planInfoId: order.planInfoId }) })).data);
            const unknown = unknownCarrier(companies, own.companyCode);
            if (unknown) return { list, order, companies, judged: { ...judged, ready: false, conflict: unknown } };
            return { list, order, companies, judged: { ...judged, companyName: companies.find((c) => c.code === own.companyCode).name, skuIds: judged.target.skuIds } };
        }
        // the seller id belongs in the services read; a detail that does not state it is a changed answer
        if (order.sellerId === null) {
            throw new XhsError('SCHEMA_MISMATCH', '订单详情: seller_id is not stated; the services read carries the order\'s own seller', { hint: 'The response shape may have changed — capture the 订单 page and compare. Nothing was sent.' });
        }
        const allowed = judged.target.skuIds.length ? judged.target.skuIds : (order.skus ?? []).map((x) => x.skuId);
        if (allowed.length === 0) return { list, order, judged: { ready: false, conflict: `neither the pickup order ${judged.target.orderNo} nor the order states its SKUs: there is nothing to send` } };
        const skuIds = booking.skus ?? allowed;
        const outside = skuIds.filter((id) => !allowed.includes(id));
        if (outside.length) {
            return { list, order, judged: { ready: false, conflict: `${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not a SKU of the pickup order ${judged.target.orderNo} (its SKUs: ${allowed.join(', ')})` } };
        }
        const addresses = readAddresses((await read(MORE_PATHS.addresses, { query: addressesQuery(), headers: wrapperHeaders() })).data);
        const chosen = chooseAddress(addresses, booking.addressId);
        if (chosen.conflict) return { list, order, addresses, judged: { ready: false, conflict: chosen.conflict } };
        const services = readServices((await read(MORE_PATHS.services, {
            query: servicesQuery({ sellerId: order.sellerId, packageId, address: chosen.address, region: order.region, weight: booking.weight, appointDate: booking.day, privacy: isPrivacy(order) }),
            headers: wrapperHeaders(),
        })).data, today);
        const r = resolveParcel({ services, serviceWant: booking.serviceWant, day: booking.day, hours: booking.hours, weight: booking.weight });
        if (r.conflict) return { list, order, addresses, address: chosen.address, offers: [services], judged: { ready: false, conflict: r.conflict } };
        return { list, order, addresses, address: chosen.address, offers: [services], resolved: r, judged: { ...judged, skuIds } };
    };

    // the sender's contact and place: the platform's words may echo them, and they are "***" there too
    let placeSecrets = [];
    const settleTarget = (tg, g) => {
        const j = g.judged;
        if (g.address) placeSecrets = senderSecrets(g.address);
        if (!j.ready) return;
        tg.request = requestFor({
            service: g.resolved?.service, address: g.address ?? null, skuIds: j.skuIds, oldCode: j.target.companyCode, oldNo: j.target.expressNo, cancelOld: j.cancelOld, companyName: j.companyName,
        });
        tg.requested = requestedReship({ mode, cancelOld: j.cancelOld, skuIds: j.skuIds, companyCode: own?.companyCode, expressNo: own?.expressNo });
    };
    const describeTarget = (g) => (g.judged.target ? { ...pickupView(g.judged.target), willCancelOld: g.judged.cancelOld ?? null } : null);
    const warningsOf = (g) => (g.resolved ? [lateNote(g.resolved.slot, now), unavailableNote(g.resolved.service)].filter(Boolean) : []);

    let previewNote = 'nothing was read or sent. With --execute the pickup orders of the order are read first (the one to replace is the platform\'s allow_resend one, 已创建 / 已分配 → 取消并重发, 已取消 → 重新发货) '
        + 'and its own old waybill goes into the request; --online then reads the order, the addresses and the services (the service, the day, the slot and the weight must be in the offer), --self… the '
        + 'carrier list. --check shows what --execute would do. The waybill numbers are masked to their last four characters and the sender\'s place is "***" (--raw shows them).';
    const checkedHeader = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the pickup orders of the order, the order, and the addresses and services (--online) or the carrier list (read only); nothing is sent');
        const g = await withMoreReader(opts, ctx, gather);
        settleTarget(target, g);
        const j = g.judged;
        checkedHeader.check = {
            pickupOrders: { read: g.list.read, total: g.list.total, complete: g.list.complete, rows: g.list.rows.filter((r) => r.businessNo === packageId).map(pickupView) },
            ...(describeTarget(g) ? { replaces: describeTarget(g) } : {}),
            ...(g.addresses ? { senderAddresses: g.addresses.map(addressView), senderAddress: g.address ? addressView(g.address) : null } : {}),
            ...(g.offers ? { offers: g.offers.map((services) => services.map(serviceView)) } : {}),
            ...(g.resolved ? { quote: [{ service: g.resolved.service.key, weightKg: g.resolved.weight, price: g.resolved.service.price, discountPrice: g.resolved.service.discountPrice, ...payableOf(g.resolved.service) }], warnings: warningsOf(g) } : {}),
            executeWould: j.ready
                ? { outcome: 'SEND', write, mode, cancelOldPickupOrder: j.cancelOld, replaces: j.target.orderNo }
                : { outcome: 'STATE_CONFLICT', why: j.conflict },
        };
        previewNote = 'the pickup orders (and the booking offer) were read (read only); nothing was sent — this is the request --execute would send if everything is still as it was read';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write, app: ORDER_APP, targets: [target], header: { ...header, ...checkedHeader }, previewNote,
        undo: (tg, after) => reshipUndoHint({ pickups: after?.newPickups ?? null }),
        announce: `the pickup list of the order read, one order detail read, ${online ? 'the 发货地址 list, one services read' : 'one carrier list read'}, ONE resendallocatexpresselivery, the pickup list${online ? '' : ' and the order'} read again`,
        recheck: () => `xhs shipping --tab online-send   and   xhs order --package-id ${shellWord(packageId)}   (the pickup orders and the order as the platform has them now) — read before sending anything again: `
            + `${online ? 'a second send would book a second courier' : 'the seller\'s own waybill would be sent twice'}; this command refuses a pickup order whose SKUs another booking holds`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                // the page's own warnings (a pickup more than 24 hours away is a 揽收超时 risk; a service the platform marks unavailable) are said before the send, not only by --check
                for (const w of warningsOf(g)) ctx.note(`[WARN] ${w}`);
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
                const info = {};
                const notes = [];
                let created = [];
                let rows = [];
                try {
                    const list = await readPickupList(read, { businessNo: packageId, windows });
                    rows = list.rows;
                    const old = list.rows.find((r) => r.businessNo === packageId && r.orderNo === before.judged.target.orderNo);
                    info.oldPickupOrder = old ? pickupView(old) : null;
                    if (list.complete) {
                        if (before.judged.cancelOld && old) observed.oldPickupStatus = old.status;
                        if (online) {
                            created = newPickups({ before: before.list.rows, after: list.rows, businessNos: [packageId], orderIds: [packageId] });
                            observed.newPickupOrders = created.length;
                        }
                    } else {
                        notes.push(`the pickup list could not be read in full (${list.read} of ${list.total}): the old pickup order's state and the new booking are not confirmed`);
                    }
                    info.newPickupOrders = created.map(pickupView);
                } catch (e) {
                    if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
                    notes.push(`the pickup list could not be read (${e.message}): the old pickup order's state and the new booking are not confirmed`);
                }
                if (!online) {
                    const order = await (async () => {
                        const pkg = (await read(MORE_PATHS.detail, { body: detailBody(packageId) })).data?.fulfillment_package ?? null;
                        return pkg === null ? null : readOrder(pkg, packageId);
                    })();
                    if (order === null) notes.push('the order was not found in the read-back');
                    else {
                        Object.assign(observed, observedShipped(order.deliveries, before.judged.skuIds));
                        info.orderStatus = order.status;
                        info.orderStatusDesc = order.statusDesc;
                    }
                }
                return { id: packageId, observed, rows, newPickups: created, info, ...(notes.length ? { notes } : {}) };
            },
            sideEffects: (tg, before, after) => pickupOthersMoved(before.list.rows, after.rows ?? [], packageId, before.judged.target.orderNo),
            report: (tg, before, after) => ({
                reship: {
                    mode, cancelOldPickupOrder: before.judged.cancelOld, ...(warningsOf(before).length ? { warnings: warningsOf(before) } : {}),
                    oldPickupOrder: { orderNo: before.judged.target.orderNo, before: before.judged.target.status, after: after.info?.oldPickupOrder?.status ?? null },
                    newPickupOrders: (after.info?.newPickupOrders ?? []).map((p) => p.pickupOrderNo),
                },
            }),
        }),
    });
    return finishRows(out, { raw: opts.raw === true, numbers: [oldNoSeen, own?.expressNo].filter(Boolean), secrets: placeSecrets, codes: ONLINE_PROMPTS });
}
