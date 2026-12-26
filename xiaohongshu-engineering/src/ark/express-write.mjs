// 订单 · 修改运单 and 取消取件 (fulfillmentorderark): the two writes that reach the buyer through a shipment — the requests and the judgements around them. Pure — no browser, no network.
//
// Both are calls of the order frontend (bundle fulfillmentorderark; offsets are into the snapshot in ~/Desktop/xiaohongshu-engineering-evidence/bundles/fulfillmentorderark/all). What the
// buyer sees: the waybill of a shipped order is on the buyer's order page the moment it is written, and a pickup (在线寄件) is a courier coming to a door.
//
//   修改运单   POST fulfillment/order/update_multi_express   {uid, packageId, updateExpressInfoList: [{expressNo, expressCompanyCode, deliveryPackageId}], confirmDelivery}
//              transform:true (snake_case on the wire); the launcher's own post (module 41316 `bC`, index.26559ab3.js@252191), so NO `bill-type` header.
//              The modal EditExpressOrderModal (index.26559ab3.js@107200–116600, its submit @110445) is opened by `handleEditExpress` (@124021) from the 订单管理 row or the detail page. It offers
//              the order's delivery packages whose SKUs are ALL shipped — one form row each, a carrier select (the platform's list, below) and a number — and sends EVERY such row, the ones
//              the seller did not touch as they are. `confirmDelivery` is false on the first call; the page sets true only after the platform answered 402 (the number or carrier "may be
//              wrong": a weak check) and the seller pressed 继续发货. The answer's `data.result[]` is one `{success, message}` per row: any false one is a danger toast, none is 修改成功.
//   取消取件   POST pickup/order/cancel   {businessNo, pickupOrderNo, requestPlatform: 2, version: 1}   (the launcher's own post, chunk 2413.3ce6a389.js@53986: no `bill-type`)
//              The new 在线寄件 page (route /app-fulfillment-order/order/shipping/online-send = module 552 of that chunk; the old 发货中心 page, module 31370 of chunk 8932, sends the same body
//              without `version`) shows 「取消运单」 only on a pickup order whose `order.status` is 1 CREATED or 2 ALLOCATED (the row predicate @9400–13700); a parcel the courier has taken (3, 4)
//              gets 查看物流 only, and the confirm text warns not to cancel a parcel the carrier has taken. The cancel does NOT revoke the order's 已发货 state: the waybill stays on the order.
//
// Reads these two lean on (all registered in src/read-guard.mjs):
//   POST fulfillment/order/detail {package_id}                     → data.fulfillment_package        (no bill-type: launcher post)
//   POST package/logistics/companies {plan_info_id?, send_from?, package_id_list: [id]}   → data [{code, name}]   (the carrier select's options; page: `getLogisticsCompanies` @117712)
//   POST pickup/order/list {page_no, page_size, delivery_start_time, delivery_end_time, business_no}   (through the orders wrapper: `bill-type: xhs`, module 85620 / 56772)
//
// Checked on the real account (2026-10-13, read only): the detail of a 已发货未签收 order has fulfillment_package.status (6), forbid_modify_express (a boolean), logistics_type (a number),
// send_from and plan_info_id (texts), no qic_info, and delivery_packages[] with delivery_package_id, express_company_code, express_company_name, express_no and skus[].shipped (booleans);
// the carrier list is a plain list of {code, name} (101 entries, lower-case codes, no `selfdelivery`); the pickup list of the account is EMPTY (count 0, and no order_list key at all), so the
// ROW shape of a pickup order is the page code's and has never been returned to this tool.
//
// Personal data. Neither a buyer's name, phone nor address is read or returned (the detail's user_info and a pickup row's receiver are not parsed); a courier's name and phone are not carried.
// Waybill numbers are the carrier's, not personal, but they are masked to their last four characters in every result (the undo hint, which has to be runnable, carries the old number).

import { createHash, randomUUID } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';
import { checkPackageId } from './order-mark.mjs';
import { listOrEmptyAtZero } from './promotion-tools.mjs';
import { SHIPPING_PATHS } from './shipping.mjs';
import { LOGISTICS_ABNORMAL_PATHS } from './logistics-abnormal.mjs';
import { OUTCOME, summarize } from '../outcome.mjs';

export { checkPackageId };

export const EXPRESS_UPDATE_PATH = 'edith:/fulfillment/order/update_multi_express';
export const PICKUP_CANCEL_PATH = 'edith:/pickup/order/cancel';
export const PICKUP_LIST_PATH = SHIPPING_PATHS.pickup;
export const COMPANIES_PATH = LOGISTICS_ABNORMAL_PATHS.companies;
/** The orders wrapper (module 85620) puts this on every request it sends — the pickup list goes through it; the two launcher posts above do not. */
export const PICKUP_LIST_HEADERS = Object.freeze([['bill-type', 'xhs']]);

/** `supportEditExpress`: 修改运单 is offered for 部分发货 and 已发货待签收 only (index.26559ab3.js@119552, `[55, 6]`). */
export const EDITABLE_STATUS = Object.freeze({ 55: '部分发货', 6: '已发货待签收' });
/** logisticsType 51: a virtual document delivered automatically — its form has a link (expressUrlProofList) this tool does not build (module 55260 `E`). */
export const VIRTUAL_DOC_LOGISTICS_TYPE = 51;
/** The page's own code for 无物流发货 (a delivery CONTENT, not a waybill; module 89980). Not built. */
export const NO_LOGISTICS_CODE = 'selfdelivery';
/** No page limit was seen; this is only a sanity bound (the page associates a carrier for numbers of 6 to 22 characters). */
export const EXPRESS_NO_MAX_CHARS = 64;
/** The answers of the platform the page treats as "ask the seller first" (402 for update_multi_express; 403 is the same family for deliveries). Never answered with the continue flag. */
export const CONFIRM_CODES = Object.freeze([402, 403]);

/** The pickup order's own status (chunk 2413 module 62529 `ub`). */
export const PICKUP_STATUS = Object.freeze({ 1: 'CREATED', 2: 'ALLOCATED', 3: 'PICKED', 4: 'PICKED_PENDING_PAY', 998: 'CANCEL' });
/** The page offers 取消运单 only before the courier took the parcel. */
export const PICKUP_CANCELLABLE = Object.freeze([1, 2]);
export const PICKUP_CANCELLED = 998;
/** The page's own page size (perPage 10); the pickup list is read in full when the platform does not apply business_no. */
export const PICKUP_PAGE_SIZE = 10;
export const PICKUP_MAX_PAGES = 20;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 订单 / 发货管理 page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;
const uuidText = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ── what the caller gives ──

export function checkCompanyCode(code) {
    if (typeof code !== 'string' || !/^[\p{L}\p{N}_-]{1,40}$/u.test(code)) {
        throw usageError('--express-company-code is required (the carrier\'s code as the platform lists it, e.g. zto; "xhs logistics-abnormal --companies" prints the list)');
    }
    if (code === NO_LOGISTICS_CODE) throw usageError(`--express-company-code ${NO_LOGISTICS_CODE} is the 无物流发货 form (a delivery content text, not a waybill): not built`);
    return code;
}

export function checkExpressNo(no) {
    if (typeof no !== 'string' || no === '') throw usageError('--express-no is required (the waybill number)');
    if (/\s/u.test(no)) throw usageError('--express-no must not contain spaces (the page asks for the number without them)');
    if ([...no].length > EXPRESS_NO_MAX_CHARS) throw usageError(`--express-no is ${[...no].length} characters; at most ${EXPRESS_NO_MAX_CHARS} are accepted here`);
    return no;
}

export function checkDeliveryPackageId(id) {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError('--delivery-package-id must be a delivery package id as "xhs order" shows it (delivery_packages[].delivery_package_id)');
    return id;
}

export function checkBusinessNo(id) {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError('--business-no is required (the order number shown on the 在线寄件 page, P…; for a merged pickup the merge\'s business number)');
    return id;
}

export function checkPickupOrderNo(id) {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError('--pickup-order-no must be a pickup order number (the 寄件单号 of the 在线寄件 page)');
    return id;
}

// ── masking ──

/** A waybill number as results show it: its last four characters. */
export const expressNoTail = (no) => (typeof no === 'string' && no.length > 4 ? `***${no.slice(-4)}` : '***');

/** A short digest, so a read-back can be compared and a mismatch reported without printing either number. */
export const numberDigest = (no) => createHash('sha256').update(String(no), 'utf8').digest('hex').slice(0, 12);

// ── 修改运单: the request ──

/** The body as the page builds it (camelCase, its key order). `confirmDelivery` is the first call's false; the tool never raises it. */
export function expressUpdateBody({ packageId, entries, uid = randomUUID() }) {
    return {
        uid, packageId: checkPackageId(packageId),
        updateExpressInfoList: entries.map((e) => ({ expressNo: e.expressNo, expressCompanyCode: e.expressCompanyCode, deliveryPackageId: e.deliveryPackageId })),
        confirmDelivery: false,
    };
}

/** The wire form of the body (snake_case, as the launcher's `transform:true` makes it). */
export function wireExpressUpdateBody({ packageId, entries, uid }) {
    const b = expressUpdateBody({ packageId, entries, uid });
    return {
        uid: b.uid, package_id: b.packageId,
        update_express_info_list: b.updateExpressInfoList.map((e) => ({ express_no: e.expressNo, express_company_code: e.expressCompanyCode, delivery_package_id: e.deliveryPackageId })),
        confirm_delivery: b.confirmDelivery,
    };
}

export const isUuid = (v) => typeof v === 'string' && uuidText.test(v);

/** The carrier select's request, as `getLogisticsCompanies` builds it: the plan and the send-from of the order, and the order. Keys the order does not have are left out, as JSON does. */
export function companiesBody({ planInfoId, sendFrom, packageId }) {
    return {
        ...(planInfoId !== null && planInfoId !== undefined ? { plan_info_id: planInfoId } : {}),
        ...(sendFrom !== null && sendFrom !== undefined ? { send_from: sendFrom } : {}),
        package_id_list: [checkPackageId(packageId)],
    };
}

// ── 修改运单: what the order says ──

/**
 * The top of the order detail the page's own gates use: `supportEditExpress` (status 55 / 6 and !forbidModifyExpress; a QIC order only when its check is WAIT — not built),
 * `logisticsType` (51 → the link form — not built), and the two texts the carrier request carries. Strict about what a gate needs: when the status is one the page edits, a
 * missing forbid_modify_express or logistics_type is a changed answer (the page would read an absent flag as "allowed"; that is a display default, not the platform saying yes).
 */
export function readExpressHeader(pkg, packageId) {
    if (!isObject(pkg)) throw changed('订单详情: the answer has no fulfillment_package object');
    if (pkg.package_id !== packageId) throw changed(`订单详情: the answer is about package ${JSON.stringify(pkg.package_id)}, not the one asked for; nothing is judged on it`);
    if (!Number.isInteger(pkg.status)) throw changed('订单详情: status is not a whole number');
    const statusDesc = typeof pkg.status_desc === 'string' ? pkg.status_desc : null;
    const editable = Object.hasOwn(EDITABLE_STATUS, pkg.status);
    // a status the page does not edit is refused on the status alone: nothing else of the order is read into the judgement
    if (!editable) return { packageId, status: pkg.status, statusDesc, editable, forbidModifyExpress: null, qic: false, logisticsType: null, sendFrom: null, planInfoId: null };
    const text = (k) => {
        const v = pkg[k];
        if (v === undefined || v === null) return null;
        if (typeof v !== 'string') throw changed(`订单详情: ${k} is not a text`);
        return v;
    };
    const qic = pkg.qic_info;
    if (qic !== undefined && qic !== null && !isObject(qic)) throw changed('订单详情: qic_info is not an object');
    if (typeof pkg.forbid_modify_express !== 'boolean') throw changed('订单详情: forbid_modify_express is not true or false; whether the platform lets this waybill be changed is not known');
    if (!Number.isInteger(pkg.logistics_type)) throw changed('订单详情: logistics_type is not a whole number');
    return {
        packageId, status: pkg.status, statusDesc, editable, forbidModifyExpress: pkg.forbid_modify_express, qic: isObject(qic), logisticsType: pkg.logistics_type,
        sendFrom: text('send_from'), planInfoId: text('plan_info_id'),
    };
}

/**
 * The order's delivery packages: [{ id, shipped, skuCount, companyCode, companyName, expressNo, noLogistics }]. A package is `shipped` when ALL its SKUs are (the page's rowData filter);
 * only those carry their carrier and number, strictly. A delivery package without SKUs, or a SKU without a boolean `shipped`, is a shape nobody has seen.
 */
export function readDeliveries(pkg) {
    const list = pkg?.delivery_packages;
    if (!Array.isArray(list)) throw changed('订单详情: delivery_packages is not a list; a missing list is not "nothing shipped"');
    const seen = new Set();
    return list.map((d, i) => {
        if (!isObject(d)) throw changed(`订单详情: delivery package ${i + 1} is not an object`);
        if (typeof d.delivery_package_id !== 'string' || d.delivery_package_id === '') throw changed(`订单详情: delivery package ${i + 1} has no delivery_package_id`);
        const id = d.delivery_package_id;
        if (seen.has(id)) throw changed(`订单详情: the delivery package ${id} is listed twice`);
        seen.add(id);
        if (!Array.isArray(d.skus) || d.skus.length === 0 || d.skus.some((s) => !isObject(s) || typeof s.shipped !== 'boolean')) {
            throw changed(`订单详情: the delivery package ${id} has no list of SKUs with a true / false shipped each`);
        }
        const shipped = d.skus.every((s) => s.shipped === true);
        if (!shipped) return { id, shipped: false, skuCount: d.skus.length, companyCode: null, companyName: null, expressNo: null, noLogistics: false };
        for (const k of ['express_company_code', 'express_no']) {
            if (typeof d[k] !== 'string' || d[k] === '') throw changed(`订单详情: the shipped delivery package ${id} has no ${k}`);
        }
        return {
            id, shipped: true, skuCount: d.skus.length, companyCode: d.express_company_code, companyName: typeof d.express_company_name === 'string' ? d.express_company_name : null,
            expressNo: d.express_no, noLogistics: d.express_company_code === NO_LOGISTICS_CODE,
        };
    });
}

/**
 * Before anything is sent. Returns one of
 *   { conflict }           the platform's own rule (the page's gate) or a fact read — nothing is sent
 *   { atDesired, row }     the delivery package already has this carrier and number
 *   { ready, header, rows, target, entries }   the request's list: EVERY shipped delivery package, the target changed, the others as they are (the page's form sends all its rows)
 * `want` is { deliveryPackageId?, companyCode, expressNo }. The carrier list is checked by the caller afterwards (it needs one more read).
 */
export function judgeExpressUpdate({ pkg, packageId, want }) {
    const header = readExpressHeader(pkg, packageId);
    const shown = `${header.statusDesc ? `${header.statusDesc} ` : ''}(${header.status})`;
    if (!header.editable) {
        return { conflict: `the page offers 修改运单 for ${Object.entries(EDITABLE_STATUS).map(([k, v]) => `${v} (${k})`).join(' and ')} only; this order is ${shown}` };
    }
    if (header.forbidModifyExpress) return { conflict: 'the platform forbids changing this order\'s waybill (forbid_modify_express is true)' };
    if (header.qic) return { conflict: 'this is a QIC order (qic_info): its form edits the 送检段 express and is not built' };
    if (header.logisticsType === VIRTUAL_DOC_LOGISTICS_TYPE) return { conflict: 'this is a virtual-document order delivered automatically (logistics_type 51): its form needs a delivery link and is not built' };

    const all = readDeliveries(pkg);
    const rows = all.filter((d) => d.shipped);
    if (rows.length === 0) return { conflict: 'no delivery package of this order has all its SKUs shipped: the page lists only those' };
    if (rows.some((d) => d.noLogistics)) {
        return { conflict: `a delivery package of this order is a 无物流发货 one (company ${NO_LOGISTICS_CODE}: a content text, not a waybill): that form is not built, so this order is not changed here` };
    }
    let target;
    if (want.deliveryPackageId !== undefined) {
        const named = all.find((d) => d.id === want.deliveryPackageId);
        if (!named) return { conflict: `${want.deliveryPackageId} is not a delivery package of this order (they are: ${all.map((d) => d.id).join(', ')})` };
        if (!named.shipped) return { conflict: `the delivery package ${named.id} does not have all its SKUs shipped: the page offers only the delivery packages that do` };
        target = named;
    } else if (rows.length === 1) {
        [target] = rows;
    } else {
        return { conflict: `the order has ${rows.length} shipped delivery packages (${rows.map((d) => d.id).join(', ')}): name one with --delivery-package-id` };
    }
    if (target.companyCode === want.companyCode && target.expressNo === want.expressNo) return { atDesired: true, row: target, header, rows };
    const entries = rows.map((r) => (r.id === target.id
        ? { expressNo: want.expressNo, expressCompanyCode: want.companyCode, deliveryPackageId: r.id }
        : { expressNo: r.expressNo, expressCompanyCode: r.companyCode, deliveryPackageId: r.id }));
    return { ready: true, header, rows, target, entries };
}

/** The carrier must be one the platform lists for this order (the page's select offers nothing else). Returns a reason, or null. */
export function unknownCompany(companies, code) {
    if (companies.some((c) => c.code === code)) return null;
    const lower = code.toLowerCase();
    const near = companies.filter((c) => c.code.toLowerCase() === lower || c.name.includes(code) || c.code.toLowerCase().startsWith(lower)).slice(0, 3).map((c) => `${c.code} (${c.name})`);
    return `the carrier code "${code}" is not in the platform's list for this order (${companies.length} carriers; codes are case-sensitive)${near.length ? `; did you mean ${near.join(', ')}` : ''}`;
}

/** The read-back: the target delivery package's carrier and the number by digest. A package not in the detail reads as nothing (unverified). */
export function observedExpress(rows, id) {
    const r = rows.find((d) => d.id === id && d.shipped);
    return r ? { companyCode: r.companyCode, expressNoDigest: numberDigest(r.expressNo) } : {};
}
export const requestedExpress = (want) => ({ companyCode: want.companyCode, expressNoDigest: numberDigest(want.expressNo) });

/** The delivery packages other than the target that changed carrier or number between the read before and the read after (or are gone): the write moved them unasked. */
export function othersMoved(before, after, id) {
    const out = [];
    for (const b of before) {
        if (b.id === id || !b.shipped) continue;
        const a = after.find((d) => d.id === b.id);
        if (!a || !a.shipped) out.push(`delivery package ${b.id}: no longer a shipped delivery package`);
        else if (a.companyCode !== b.companyCode || a.expressNo !== b.expressNo) out.push(`delivery package ${b.id}: carrier or waybill number changed`);
    }
    return out;
}

/**
 * The answer's `data.result[]`: the first row that is not `success: true`, as the platform's words — the page treats any falsy `success` as a failure. Nothing there leaves it to the
 * read-back (the page reads `result` unconditionally, so a successful answer has one; this tool does not insist on it).
 */
export function failureOfResult(data) {
    const rows = data?.result;
    if (rows === undefined || rows === null) return null;
    if (!Array.isArray(rows)) return 'result has a shape nobody has seen';
    const bad = rows.find((r) => !isObject(r) || r.success !== true);
    if (bad === undefined) return null;
    return isObject(bad) && typeof bad.message === 'string' && bad.message.trim() ? bad.message.trim() : '(no message)';
}

// ── 取消取件 ──

/** The list request as the 在线寄件 page builds it for a business number (its key order; the default window is 6 months back to the end of today, Beijing). */
export function pickupListBody({ businessNo, page, pageSize, windows }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    return { page_no: page, page_size: pageSize, delivery_start_time: windows.pickupStart, delivery_end_time: windows.pickupEnd, business_no: checkBusinessNo(businessNo) };
}

/**
 * The pickup orders of an answer: [{ businessNo, orderNo, status, statusName, statusDesc, companyCode, companyName, expressNoTail, allowResend }]. The list is absent next to `count` 0
 * (seen live) and nowhere else. Strict about what the judgement needs — a business number, an order number and a whole-number status per row; the rest are carried when they are texts.
 * The receiver, the courier and the buyer's id are not read. ROW SHAPE: the page code's (the account has no pickup order); a row that does not look like it is a changed answer.
 */
export function pickupRows(data) {
    const list = listOrEmptyAtZero(data, 'order_list', 'the pickup-order list', 'count');
    return list.map((r, i) => {
        if (!isObject(r)) throw changed(`the pickup-order list: row ${i + 1} is not an object`);
        if (typeof r.business_no !== 'string' || r.business_no === '') throw changed(`the pickup-order list: row ${i + 1} has no business_no`);
        const o = r.order;
        if (!isObject(o)) throw changed(`the pickup-order list: row ${i + 1} (${r.business_no}) has no order object`);
        if (typeof o.order_no !== 'string' || o.order_no === '') throw changed(`the pickup-order list: row ${i + 1} (${r.business_no}) has no order.order_no`);
        if (!Number.isInteger(o.status)) throw changed(`the pickup-order list: ${o.order_no} has no whole-number order.status`);
        const optional = (k) => (typeof o[k] === 'string' ? o[k] : null);
        const ext = isObject(o.extend_fields) ? o.extend_fields : null;
        return {
            businessNo: r.business_no, orderNo: o.order_no, status: o.status, statusName: PICKUP_STATUS[o.status] ?? null, statusDesc: optional('status_desc'),
            companyCode: optional('company_code'), companyName: optional('company_name'), expressNoTail: typeof o.express_no === 'string' && o.express_no !== '' ? expressNoTail(o.express_no) : null,
            allowResend: ext && typeof ext.allow_resend === 'boolean' ? ext.allow_resend : null,
        };
    });
}

/**
 * Which pickup order is cancelled, and whether it can be. `rows` are every pickup order read; only those of `businessNo` count (the platform may not apply the filter).
 *   { conflict }          nothing to cancel, or not one to choose, or the courier has the parcel
 *   { atDesired, target } already 取消 (998)
 *   { ready, target, mine }
 */
export function judgePickupCancel({ rows, businessNo, pickupOrderNo }) {
    const mine = rows.filter((r) => r.businessNo === businessNo);
    const states = (list) => list.map((r) => `${r.orderNo}: ${r.statusDesc ?? r.statusName ?? 'status'} (${r.status})`).join('; ');
    if (mine.length === 0) {
        return { conflict: `no pickup order of business number ${businessNo} was found in the 在线寄件 list (the page's window: the last 6 months; ${rows.length} pickup order(s) read)` };
    }
    let target;
    if (pickupOrderNo !== undefined) {
        target = mine.find((r) => r.orderNo === pickupOrderNo);
        if (!target) return { conflict: `${pickupOrderNo} is not a pickup order of business number ${businessNo} (they are: ${states(mine)})` };
    } else if (mine.length === 1) {
        [target] = mine;
    } else {
        const open = mine.filter((r) => PICKUP_CANCELLABLE.includes(r.status));
        if (open.length === 0) return { conflict: `business number ${businessNo} has ${mine.length} pickup orders and none of them can be cancelled (${states(mine)})` };
        if (open.length > 1) return { conflict: `business number ${businessNo} has ${open.length} pickup orders that can be cancelled (${states(open)}): name one with --pickup-order-no` };
        [target] = open;
    }
    if (target.status === PICKUP_CANCELLED) return { atDesired: true, target, mine };
    if (!PICKUP_CANCELLABLE.includes(target.status)) {
        return { conflict: `the pickup order ${target.orderNo} is ${target.statusDesc ?? target.statusName ?? 'in a state'} (${target.status}): the page offers 取消运单 only before the courier takes the parcel (status 1 or 2), and warns not to cancel a parcel the carrier has taken` };
    }
    return { ready: true, target, mine };
}

/** The body as the 在线寄件 page builds it (camelCase). */
export function pickupCancelPageBody({ businessNo, pickupOrderNo }) {
    return { businessNo: checkBusinessNo(businessNo), pickupOrderNo: checkPickupOrderNo(pickupOrderNo), requestPlatform: 2, version: 1 };
}
/** The wire form (snake_case). */
export function wirePickupCancelBody({ businessNo, pickupOrderNo }) {
    const b = pickupCancelPageBody({ businessNo, pickupOrderNo });
    return { business_no: b.businessNo, pickup_order_no: b.pickupOrderNo, request_platform: b.requestPlatform, version: b.version };
}

export const requestedCancel = () => ({ status: PICKUP_CANCELLED });
export function observedCancel(rows, businessNo, orderNo) {
    const r = rows.find((x) => x.businessNo === businessNo && x.orderNo === orderNo);
    return r ? { status: r.status } : {};
}
/** The other pickup orders of the business number whose status moved between the two reads. */
export function pickupOthersMoved(before, after, businessNo, orderNo) {
    const out = [];
    for (const b of before.filter((r) => r.businessNo === businessNo && r.orderNo !== orderNo)) {
        const a = after.find((r) => r.businessNo === businessNo && r.orderNo === b.orderNo);
        if (!a) out.push(`pickup order ${b.orderNo}: no longer in the list`);
        else if (a.status !== b.status) out.push(`pickup order ${b.orderNo}: status ${b.status} → ${a.status}`);
    }
    return out;
}

/** What a pickup row shows in a result: no receiver, no courier, no buyer; the waybill by its last four characters. */
export const pickupRowView = (r) => ({
    businessNo: r.businessNo, pickupOrderNo: r.orderNo, status: r.status, statusName: r.statusName, statusDesc: r.statusDesc,
    company: r.companyCode ? { code: r.companyCode, name: r.companyName } : null, expressNoTail: r.expressNoTail, allowResend: r.allowResend,
});

// ── after the run: the platform's "ask the seller first", and the masks ──

/**
 * A write the platform answered with a confirmation prompt (402 / 403: the page's 继续发货 dialog) was sent once and applied nothing. The tool never sends the continue flag, so the
 * row says STATE_CONFLICT with the platform's own words — the caller decides on the warning, not the tool. Mutates and returns `items`; the plan's FAILED ("the platform said no") is
 * what this refines, only for an answered request whose code is one of CONFIRM_CODES.
 */
export function promptToConflict(items) {
    for (const it of items) {
        const a = it.answer;
        // the page's own condition: its request layer throws (and the 402 dialog opens) only for an answer whose `success` is false
        if (it.outcome !== OUTCOME.FAILED || it.notSent === true || !a || a.ok !== false || a.success !== false || !CONFIRM_CODES.includes(a.code)) continue;
        it.outcome = OUTCOME.STATE_CONFLICT;
        it.platformPrompt = { code: a.code, message: a.message || null };
        it.detail = `the platform asked for a confirmation before it applies this (code ${a.code}: ${a.message || 'no message'}); the request was sent once and nothing was applied. `
            + 'This tool never sends the page\'s continue flag (confirm_delivery): decide on the platform\'s warning yourself, in the page';
    }
    return items;
}
export const summaryOf = (items) => summarize(items);

/** The request as a result shows it: every waybill number by its last four characters (the caller's own included — --raw shows them). Returns a copy. */
export function maskExpressRequest(request) {
    const list = request?.body?.update_express_info_list;
    if (!Array.isArray(list)) return request;
    return { ...request, body: { ...request.body, update_express_info_list: list.map((e) => (isObject(e) && typeof e.express_no === 'string' ? { ...e, express_no: expressNoTail(e.express_no) } : e)) } };
}

/** A shell-safe word for a command hint. */
export const shellWord = (s) => (/^[A-Za-z0-9_.:@%+=,/-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);
