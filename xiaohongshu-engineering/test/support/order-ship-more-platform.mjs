// A simulated platform for the "other ways to ship" commands (order-ship-virtual, order-ship-merge, order-ship-online, order-supplement, order-reship): the order detail, the pending
// 未发货仅退款 applications, the carrier list, the merge groups, the sender address list, the online services, the pickup list, the tracking read — and the seven writes, which change
// the state the way the page's code says they do (the real platform's answers to a write were never seen: the shapes of the READS are the real ones of 2026-10-13 where the account
// has them — the order detail, the pending-applications answer, the carrier list — and the page code's where it has not: merge groups, addresses, services, pickup rows).
// Every buyer / seller / shop value is a SECRET-* marker: nothing of them may reach a result.

import { ok } from './http-harness.mjs';

export const PKG = 'P100000000000000001';
export const PKG2 = 'P100000000000000002';
export const PKG3 = 'P100000000000000003';
export const [A1, A2, A3, A4] = ['SKU00000000000000000A1', 'SKU00000000000000000A2', 'SKU00000000000000000A3', 'SKU00000000000000000A4'];
export const B1 = 'SKU00000000000000000B1';
export const C1 = 'SKU00000000000000000C1';
export const NO1 = 'ZT000000000001';
export const NO2 = 'ZT000000000002';
export const NEW_NO = 'YT123456789012';
export const SELLER = 'SECRET-SELLER';
export const SECRETS = ['SECRET-BUYER', 'SECRET-PHONE', 'SECRET-ADDRESS', 'SECRET-NICK', 'SECRET-USER', SELLER, 'SECRET-TITLE', 'SECRET-SPEC', 'SECRET-P', 'SECRET-C', 'SECRET-D',
    'SECRET-CONTACT', 'SECRET-SENDER-PHONE', 'SECRET-FULL-ADDRESS', 'SECRET-STREET', 'SECRET-SENDER-PROVINCE', 'SECRET-SENDER-CITY', 'SECRET-SENDER-COUNTY', 'SECRET-COURIER'];
export const CARRIERS = [{ code: 'zto', name: '中通速递' }, { code: 'yuantong', name: '圆通速递' }, { code: '小飞侠速递', name: '小飞侠速递' }];

export const P = Object.freeze({
    detail: '/api/edith/fulfillment/order/detail',
    unshipped: '/api/edith/after-sales/get_unshipped_aftersale/v1',
    companies: '/api/edith/package/logistics/companies',
    mergePage: '/api/edith/fulfillment/merge/page',
    addresses: '/api/edith/fulfillment/delivery_address',
    services: '/api/edith/fulfillment/online_express_company',
    pickups: '/api/edith/pickup/order/list',
    delivering: '/api/edith/fulfillment/order_delivering_api',
    merge: '/api/edith/fulfillment/merge_delivery',
    single: '/api/edith/fulfillment/single_online_delivery',
    split: '/api/edith/fulfillment/split_online_delivery',
    mergeOnline: '/api/edith/fulfillment/merge_online_delivery',
    supplement: '/api/edith/supplement/package/add',
    reship: '/api/edith/fulfillment/order/resendallocatexpresselivery',
});
export const WRITE_PATHS = Object.freeze([P.delivering, P.merge, P.single, P.split, P.mergeOnline, P.supplement, P.reship]);

/** A SKU of an order. `shipped` SKUs carry the carrier and number they went with. */
export const sku = (id, o = {}) => ({ id, qty: 1, shipped: false, company: null, no: null, canShip: true, afterSale: 1, pick: 0, noLogistics: false, ...o });

/** An order as the simulated platform keeps it. */
export function order(id = PKG, o = {}) {
    return {
        id, status: 4, logistics: 'auto', logisticsType: 7, sendFrom: '001', planInfoId: 'PLAN-1', sellerId: SELLER, tags: ['TAG_ONE'], tagInfo: [], forbidOnline: false, supportSupplement: false,
        qic: false, privacy: false, skus: [sku(A1), sku(A2)], supplements: [], ...o,
    };
}

const skuWire = (s) => ({
    sku_id: s.id, sku_name: 'SECRET-TITLE', display_name: 'SECRET-TITLE', sku_specification: 'SECRET-SPEC', sku_quantity: s.qty, shipped: s.shipped, can_ship: s.canShip,
    electronic_pick_status: s.pick, support_no_logistics_delivery: s.noLogistics, after_sale_status: s.afterSale, after_sale_status_desc: '无售后',
    ...(s.shipped ? { express_company_code: s.company, express_no: s.no } : {}),
    ...(s.reason ? { cannot_ship_reason: s.reason } : {}),
});

/** The detail's fulfillment_package: the un-shipped SKUs in ONE un-shipped delivery package (its id is the order's, as seen live), the shipped ones one package per waybill. */
export function detailOf(o, over = {}) {
    const open = o.skus.filter((s) => !s.shipped);
    const groups = new Map();
    for (const s of o.skus.filter((x) => x.shipped)) groups.set(`${s.company}|${s.no}`, [...(groups.get(`${s.company}|${s.no}`) ?? []), s]);
    const dps = [];
    if (open.length) dps.push({ delivery_package_id: o.id, package_id: o.id, status: 4, status_desc: '待配货', skus: open.map(skuWire) });
    [...groups.values()].forEach((g, n) => dps.push({
        delivery_package_id: `D${n + 1}00000000000000001`, package_id: o.id, status: 6, status_desc: '已发货未签收', express_company_code: g[0].company, express_company_name: '中通速递',
        express_no: g[0].no, skus: g.map(skuWire),
    }));
    const statusDesc = { 4: '待配货', 5: '待配货', 55: '部分发货', 6: '已发货未签收', 65: '已签收', 7: '已完成', 998: '已取消' }[o.status] ?? '其他';
    return {
        package_id: o.id, status: o.status, status_desc: statusDesc, logistics: o.logistics, logistics_type: o.logisticsType, send_from: o.sendFrom, plan_info_id: o.planInfoId,
        order_tag_list: [...o.tags, ...(o.privacy ? ['PRIVACY_ENCRYPTED'] : [])], order_tag_info_list: o.tagInfo,
        forbid_online_pickup_delivery: o.forbidOnline, forbid_work_order_delivery: false, support_supplement: o.supportSupplement,
        ...(o.qic ? { qic_info: { check_result: 1 } } : {}),
        skus: o.skus.map(skuWire), delivery_packages: dps, supplement_packages: o.supplements.map((w) => ({ express_company_code: w.company, express_no: w.no })),
        user_info: { name: 'SECRET-BUYER', phone: 'SECRET-PHONE', address: 'SECRET-ADDRESS', nick_name: 'SECRET-NICK', province: 'SECRET-P', city: 'SECRET-C', district: 'SECRET-D' },
        user_id: 'SECRET-USER', seller_id: o.sellerId, ...over,
    };
}

export const address = (id = 7001, o = {}) => ({
    seller_address_record_id: id, delivery_default: 1, aftersale_default: 0, active: 1, contact_name: 'SECRET-CONTACT', phone: 'SECRET-SENDER-PHONE', province_name: 'SECRET-SENDER-PROVINCE',
    city_name: 'SECRET-SENDER-CITY', county_name: 'SECRET-SENDER-COUNTY', town_name: '', address: 'SECRET-STREET', full_address: 'SECRET-FULL-ADDRESS', ...o,
});

export const service = (company = 'zto', o = {}) => ({
    // the account's rows: activity_id 0, no discount_instance_code when there is none, service_available a boolean, and a discount_price only with a code (seen 2026-10-13)
    company_code: company, company_name: `${company}-name`, service_product_code: 'standard', service_product_name: '标准快递', activity_id: 0, service_available: true,
    max_weight: 5, price: 12.5, discount_price: null,
    available_time_map: { '2026-10-08': [{ hour_start: 16, hour_end: 18 }, { hour_start: 18, hour_end: 20 }], 明天: [{ hour_start: 9, hour_end: 11 }] },
    ...o,
});

export const pickup = (businessNo, orderNo, o = {}) => ({
    business_no: businessNo,
    order: {
        order_no: orderNo, status: 1, status_desc: '已创建', company_code: 'zto', company_name: '中通速递', express_no: NO1, extend_fields: { allow_resend: true },
        receiver: { name: 'SECRET-BUYER', phone: 'SECRET-PHONE', address: 'SECRET-ADDRESS' }, person_name: 'SECRET-COURIER', person_tel: 'SECRET-PHONE', ...(o.order ?? {}),
    },
    sku_list: (o.skuIds ?? [A1, A2]).map((id) => ({ biz_no: businessNo, sku_id: id, sku_name: 'SECRET-TITLE' })),
    fee: { pay_status: 0 },
});

/**
 * The platform. cfg: { orders: [order…], pending: { [pkg]: [rows] }, groups: [[ids]], carriers, addresses, services, pickups, ignore: true (a write is answered and not applied),
 * answer (the write's answer, replaces ok), data (the write's data), lag (reads after a write that still show the old state), vanish, mergePageAnswer, … }.
 */
export function platform(cfg = {}) {
    const st = {
        orders: new Map((cfg.orders ?? [order()]).map((o) => [o.id, o])),
        pending: { ...(cfg.pending ?? {}) }, groups: cfg.groups ?? [], carriers: cfg.carriers ?? CARRIERS, addresses: cfg.addresses ?? [address()], services: cfg.services ?? [service('zto')],
        pickups: [...(cfg.pickups ?? [])], writes: [], reads: [], detailBodies: [], queries: [], mergePageBodies: [], stale: 0, old: null, gone: false, seq: 0,
    };
    const snapshot = () => ({ orders: new Map([...st.orders].map(([k, v]) => [k, structuredClone(v)])), pickups: structuredClone(st.pickups) });
    const shipAll = (o, company, no) => { for (const s of o.skus) if (!s.shipped) { s.shipped = true; s.company = company; s.no = no; } };
    const statusAfter = (o) => (cfg.statusAfter ?? (o.skus.every((s) => s.shipped) ? 6 : 55));
    const begin = () => { st.old = snapshot(); st.stale = cfg.lag ?? 0; };
    const newPickup = (businessNo, o = {}) => { st.seq += 1; const row = pickup(businessNo, `NEWPK${st.seq}`, o); st.pickups.push(row); return row; };

    const handler = (r) => {
        st.reads.push(r.pathname);
        const showing = () => {
            if (st.stale > 0 && st.old) { st.stale -= 1; return st.old; }
            return { orders: st.orders, pickups: st.pickups };
        };
        if (r.pathname === P.detail) {
            st.detailBodies.push(r.body);
            if (cfg.detailAnswer && st.writes.length) return cfg.detailAnswer;
            const o = showing().orders.get(r.body.package_id);
            if (cfg.notFound === r.body.package_id || st.gone || !o) return ok({ fulfillment_package: null });
            return ok({ fulfillment_package: detailOf(o, cfg.detailOver?.[o.id] ?? {}) });
        }
        if (r.pathname === P.unshipped) { st.unshippedBodies = [...(st.unshippedBodies ?? []), r.body]; return cfg.unshippedAnswer ?? ok({ after_sales: st.pending[r.body.package_id] ?? [] }); }
        if (r.pathname === P.companies) { st.companiesBody = r.body; return cfg.companiesAnswer ?? ok(st.carriers); }
        if (r.pathname === P.mergePage) {
            st.mergePageBodies.push(r.body);
            if (cfg.mergePageAnswer) return cfg.mergePageAnswer;
            const mine = st.groups.filter((g) => g.includes(r.body.order_id));
            return ok({ merge_orders: mine.map((g) => ({ orders: g.map((id) => ({ order_id: id, skus: [{ sku_id: A1, sku_name: 'SECRET-TITLE' }], user_info: { name: 'SECRET-BUYER' } })), user_info: { name: 'SECRET-BUYER' } })), total: mine.length });
        }
        if (r.pathname === P.addresses) { st.addressQuery = r.query; return cfg.addressesAnswer ?? ok({ address_list: st.addresses, total: st.addresses.length }); }
        if (r.pathname === P.services) {
            st.servicesQuery = r.query;
            st.queries.push(r.query);
            return cfg.servicesAnswer ?? ok({ pickup_service_info_list: st.services });
        }
        if (r.pathname === P.pickups) {
            st.pickupBodies = [...(st.pickupBodies ?? []), r.body];
            if (cfg.pickupsAnswer) return cfg.pickupsAnswer;
            const rows = showing().pickups.filter((p) => !r.body.business_no || p.business_no === r.body.business_no || cfg.pickupIgnoresBusinessNo);
            if (!rows.length) return { code: 200, success: true, msg: 'ok', data: { count: 0, wait_pick_count: 0, picked_not_pay_count: 0, picked_and_paid_count: 0, cancel_count: 0, page_no: 1, page_size: 10, company_info: { zto: '中通速递' } } };
            return { code: 200, success: true, msg: 'ok', data: { count: rows.length, wait_pick_count: rows.length, picked_not_pay_count: 0, picked_and_paid_count: 0, cancel_count: 0, page_no: 1, page_size: 10, company_info: { zto: '中通速递' }, order_list: rows } };
        }
        if (WRITE_PATHS.includes(r.pathname)) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (cfg.answer) return cfg.answer;
            if (!cfg.ignore) {
                begin();
                const b = r.body;
                if (r.pathname === P.delivering) {
                    const o = st.orders.get(b.package_id);
                    shipAll(o, b.express_company_code, b.express_no);
                    o.status = statusAfter(o);
                } else if (r.pathname === P.merge) {
                    for (const id of b.order_ids) {
                        const o = st.orders.get(id);
                        shipAll(o, b.express_company_code, b.express_no);
                        o.status = statusAfter(o);
                    }
                } else if (r.pathname === P.single) {
                    const o = st.orders.get(b.order_id);
                    shipAll(o, b.allocate_express_info.reserve_express_company_code, cfg.autoNumber ?? 'AUTO-0001');
                    o.status = statusAfter(o);
                    newPickup(b.order_id, { order: { company_code: b.allocate_express_info.reserve_express_company_code }, skuIds: o.skus.map((s) => s.id) });
                } else if (r.pathname === P.split) {
                    const o = st.orders.get(b.order_id);
                    for (const part of b.split_infos) {
                        for (const id of part.sku_ids) { const s = o.skus.find((x) => x.id === id); if (s) { s.shipped = true; s.company = part.allocate_express_info.reserve_express_company_code; s.no = cfg.autoNumber ?? `AUTO-${part.sku_ids[0]}`; } }
                        newPickup(b.order_id, { order: { company_code: part.allocate_express_info.reserve_express_company_code }, skuIds: part.sku_ids });
                    }
                    o.status = statusAfter(o);
                } else if (r.pathname === P.mergeOnline) {
                    for (const id of b.order_ids) { const o = st.orders.get(id); shipAll(o, b.allocate_express_info.reserve_express_company_code, cfg.autoNumber ?? 'AUTO-MERGE'); o.status = statusAfter(o); }
                    const row = newPickup('MERGE-BIZ-1', { order: { company_code: b.allocate_express_info.reserve_express_company_code }, skuIds: [A1] });
                    row.sku_list = b.order_ids.map((id) => ({ biz_no: id, sku_id: A1, sku_name: 'SECRET-TITLE' }));
                } else if (r.pathname === P.supplement) {
                    const o = st.orders.get(b.orderId);
                    for (const w of b.supplementPackageList) o.supplements.push({ company: w.expressCompanyCode, no: w.expressNo });
                } else if (r.pathname === P.reship) {
                    const o = st.orders.get(b.order_id);
                    if (b.need_cancel_old_pick_up_order) {
                        for (const p of st.pickups) {
                            if (p.business_no === b.order_id && [1, 2].includes(p.order.status) && p.order.express_no === b.old_express_no) { p.order.status = 998; p.order.status_desc = '已取消'; }
                        }
                    }
                    if (b.resend_type === 'ONLINE_ORDER') {
                        newPickup(b.order_id, { order: { company_code: b.resend_info.allocate_express_info.reserve_express_company_code, express_no: 'AUTO-RESHIP' }, skuIds: b.resend_info.sku_ids });
                    } else {
                        for (const s of o.skus) { s.shipped = true; s.company = b.self_delivery_company_code; s.no = b.self_delivery_express_no; }
                    }
                }
                if (cfg.move) cfg.move(st);
                if (cfg.vanish) st.gone = true;
            }
            return ok(cfg.data === undefined ? {} : cfg.data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

/** The sequence of `METHOD path` a harness saw, with the /api/edith/ prefix cut. */
export const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
