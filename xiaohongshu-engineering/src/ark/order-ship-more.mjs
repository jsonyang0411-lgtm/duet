// 订单 · 发货的其它路 (fulfillmentorderark): 虚拟充值发货、合并发货、在线寄件（整单 / 拆单 / 合并）、补发、重发 — the requests, the page's own rules for when each may be sent, and what the order must
// look like afterwards. Pure — no browser, no network (the reads are made by the command and handed in).
//
// The seller-facing page is the order frontend (bundle fulfillmentorderark; offsets are into the snapshot in ~/Desktop/xiaohongshu-engineering-evidence/bundles/fulfillmentorderark/all). Its
// request layer turns camelCase keys into snake_case on the way out unless a call says `transform:false` (docs/REVERSE-ENGINEERING.md); the orders wrapper (module 85620) puts
// `bill-type: xhs` on every request it sends, the launcher's own posts (LV.post / LV.get) carry none. Which is which is a fact of each call:
//
//   虚拟充值发货   POST fulfillment/order_delivering_api            page {packageId, expressCompanyCode: "selfdelivery", expressNo: "充值成功"}      wrapper (bill-type), snake_case   5471 module 16770 toDelivery
//   合并发货       POST fulfillment/merge_delivery                  page {orderIds, expressCompanyCode, expressNo}                                  launcher (no header), snake_case  7593 module 47730, submit @128435
//   在线寄件整单   POST fulfillment/single_online_delivery          page {orderId, allocateExpressInfo}                                             launcher, snake_case              5042 module 34678 (u), 7593 submit @126400
//   在线寄件拆单   POST fulfillment/split_online_delivery           page {orderId, splitInfos: [{allocateExpressInfo, skuIds}]}                     launcher, snake_case              5042 module 34678 (l)
//   在线寄件合并   POST fulfillment/merge_online_delivery           page {orderIds, allocateExpressInfo}                                            launcher, snake_case              5042 module 34678 (s)
//   补发           POST supplement/package/add                      page {orderId, sellerId, supplementPackageList: [{expressCompanyCode, expressNo, supplementSkuList: [{skuId, quantity}]}], requestFrom: 1}
//                                                                   wrapper, transform:false — camelCase ON THE WIRE                                1977 module 95089
//   重发           POST fulfillment/order/resendallocatexpresselivery   page {orderId, resendType, resendInfo | selfDelivery*, oldExpressCode, oldExpressNo, needCancelOldPickUpOrder}   wrapper, snake_case   7593 @131300, tz @104937
//
// allocateExpressInfo is built by the drawer's `nx` (7593 @53010) from the form: the chosen service of GET fulfillment/online_express_company (companyCode, serviceProductCode, activityId,
// discountInstanceCode, availableTimeMap, maxWeight, price, discountPrice), the chosen address of GET fulfillment/delivery_address (contactName, phone, provinceName, cityName, countyName,
// townName, address, fullAddress), the chosen slot {day, hourStart, hourEnd} and the weight:
//   {reserveExpressCompanyCode, reserveExpressCompanyProductCode, reserveDateStart: "<day> HH:00:00", reserveDateEnd, senderInfo: {name, phone, province, city, district, town, street, address},
//    activityId, discountInstanceCode, estimateWeight}        — `street` is the record's `address` (module 17275: originAddress = address) and `address` its `fullAddress`.
//
// The platform's own "ask the seller first" answers (402 / 403 / -22 …) are NEVER answered by this tool: the page sends confirmDelivery / bypassExpressNoVerification only after the platform
// prompted and the seller pressed 继续发货. The write guard refuses a body that has such a key (src/write-guard.mjs), and the command reports the platform's words and code with the row FAILED.
//
// What was seen on the real account (2026-10-13, read only) and what was not: the order detail (a 待发货 order, a 已发货 order) has every field this module reads — status, logistics,
// logistics_type, send_from, plan_info_id, seller_id, order_tag_list, order_tag_info_list, forbid_online_pickup_delivery, support_supplement, supplement_packages (a list, empty), user_info,
// skus[], delivery_packages[] (test/fixtures/order-ship-*.json, express-write-*.json); also (2026-10-13, read only) the 发货地址 list (a record: seller_address_record_id, delivery_default,
// contact_name, phone, province_name, city_name, county_name, town_name — "" on the account —, address, full_address) and the services of online_express_company (company_code,
// company_name, service_product_code — "" on most services —, service_product_name, activity_id 0, discount_instance_code on some, service_available, max_weight, price, discount_price,
// available_time_map with day or 今天 / 明天 keys and multi-hour slots). NOT seen: a merge group (merge/page answers a list that is empty), a pickup order (the list answers count 0),
// a supplement package, a 虚拟充值 order. Those row shapes are the page code's; a row that does not look like it is a SCHEMA_MISMATCH and nothing is sent.

import { createHash } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';
import { fromWire, toWire } from './wire-case.mjs';
import { NO_LOGISTICS_CODE, expressNoTail, numberDigest, shellWord } from './express-write.mjs';
import { checkPackageId } from './order-mark.mjs';
import { OUTCOME } from '../outcome.mjs';

export { NO_LOGISTICS_CODE, checkPackageId, expressNoTail, numberDigest, shellWord };

// ═══════════════════════════ paths, headers, constants ═══════════════════════════

export const MORE_PATHS = Object.freeze({
    detail: 'edith:/fulfillment/order/detail',
    delivering: 'edith:/fulfillment/order_delivering_api',
    merge: 'edith:/fulfillment/merge_delivery',
    singleOnline: 'edith:/fulfillment/single_online_delivery',
    splitOnline: 'edith:/fulfillment/split_online_delivery',
    mergeOnline: 'edith:/fulfillment/merge_online_delivery',
    supplement: 'edith:/supplement/package/add',
    reship: 'edith:/fulfillment/order/resendallocatexpresselivery',
    mergePage: 'edith:/fulfillment/merge/page',
    unshipped: 'edith:/after-sales/get_unshipped_aftersale/v1',
    companies: 'edith:/package/logistics/companies',
    addresses: 'edith:/fulfillment/delivery_address',
    services: 'edith:/fulfillment/online_express_company',
    pickupList: 'edith:/pickup/order/list',
});

/** The orders wrapper (module 85620) puts this on every request it sends, GETs included; the launcher's own posts (detail, carrier list, merge_delivery, the three online writes, tracking) carry none. */
export const WRAPPER_HEADERS = Object.freeze([['bill-type', 'xhs']]);

/** The fixed content of a 虚拟充值 shipment (5471 @4792): what the buyer sees as the logistics. */
export const VIRTUAL_CONTENT = '充值成功';
/** logistics_type values (module 55260): 51 delivered automatically, 52 虚拟充值; 44 / 45 are 出海 orders (the page's RDS types). */
export const LOGISTICS_TYPE = Object.freeze({ VIRTUAL_DOC_AUTO_DELIVERY: 51, VIRTUAL_RECHARGE: 52 });
export const OVERSEAS_TYPES = Object.freeze([44, 45]);
/** The order statuses the page offers a shipment for (list row `supportDelivery`: 待发货 4 / 5 and 部分发货 55), and what a shipment leaves. */
export const SHIPPABLE_STATUS = Object.freeze({ 4: '待发货', 5: '待发货', 55: '部分发货' });
export const PART_STATUS = 55;
export const SHIPPED_STATUS = 6;
export const UNSHIPPED_DELIVERY_STATUS = Object.freeze([4, 5]);
export const SHIPPABLE_LOGISTICS = Object.freeze(['auto', 'bonded']);
/** SKU after-sale statuses the drawer disables a SKU for (finish 3, arbitrate 6); electronic_pick_status 1 = already printed on an electronic waybill. */
export const AFTER_SALE_BLOCKS = Object.freeze({ 3: '售后完成', 6: '平台介入中' });
export const PICK_PRINTED = 1;
export const TAG_API_RECHARGE = 'API_RECHARGE';
export const TAG_VIRTUAL_COUPON = 'VIRTUAL_COUPON';
export const TAG_DRONE_ORDER = 'DRONE_ORDER';
export const TAG_COUNTRY_SUBSIDY = 'COUNTRY_SUBSIDY_SUPPLY_SALE';
/** Module 67825: an order of this tag has its buyer's information hidden; the services read carries it (privacyEncrypted) and a batch online send skips such orders. */
export const TAG_PRIVACY = 'PRIVACY_ENCRYPTED';
/** The pickup order's own status (chunk 2413 module 62529): the page offers 取消并重发 for 1 / 2 and 重新发货 for 998. */
export const PICKUP_ACTIVE = Object.freeze([1, 2]);
export const PICKUP_CANCELLED = 998;
/** Sanity bounds the page does not have (a drawer holds as many rows as there are SKUs): the tool's own. */
export const MERGE_MIN_ORDERS = 2;
export const MERGE_MAX_ORDERS = 10;
export const MAX_WAYBILLS = 10;           // the supplement drawer's own limit: 最多可添加10个运单
export const MAX_SKUS = 200;
export const NUMBER_MAX_CHARS = 64;
/** The online form's default maximum weight while no service says otherwise (7593 @55900: `L` starts at 2 and takes each service's maxWeight, 2 when it has none). */
export const DEFAULT_MAX_WEIGHT = 2;
/** The agreement the page makes the seller confirm before an online send (7593 @134252): the command's flag is the confirm dialog, not a bypass of the platform's checks. */
export const AGREEMENT = Object.freeze({
    page: '请阅读并同意《RED在线寄件服务协议》 → 同意并发货',
    title: '《RED在线寄件服务协议》',
    url: 'https://agree.xiaohongshu.com/h5/terms/ZXXY20230411001/-1',
});
/**
 * The codes the platform answers a shipment with that the page turns into a "continue?" dialog, per endpoint, and what the page would have asked. The tool never answers them.
 *   merge_delivery (7593 @128400): 401 and 402 → the confirm dialog (continue = confirmDelivery:true), 403 / 404 → openQueryModal (403 can go on, 404 cannot), else failed_orders / a toast;
 *   the online writes and the reship (ng, @50258): 402 → 「提示」confirm (continue = confirmDelivery:true), the rest a toast or the failed_orders list;
 *   补发 (1977 @16400): 402 → 「发货确认 / 继续发货」(confirmDelivery:true), the rest 「补发失败」; the 虚拟充值 flow has none (every error is a toast).
 */
export const MERGE_PROMPTS = Object.freeze({
    401: { page: '发货确认 / 继续发货（合并发货把 401 与 402 同一个确认框：confirmDelivery）', continuable: true },
    402: { page: '发货确认 / 继续发货（confirmDelivery：单号或快递公司可能有误）', continuable: true },
    403: { page: '发货确认 / 继续发货（confirmDelivery：收货地址与运单收货地址不一致）', continuable: true },
    404: { page: '发货失败 / 知道了（收货地址与运单收货地址不一致，不可继续）', continuable: false },
});
export const ONLINE_PROMPTS = Object.freeze({ 402: { page: '提示 / 确认（confirmDelivery：寄件前的确认）', continuable: true } });
export const SUPPLEMENT_PROMPTS = Object.freeze({ 402: { page: '发货确认 / 继续发货（confirmDelivery：单号或快递公司可能有误）', continuable: true } });
export const PROMPT_CODES = MERGE_PROMPTS;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 订单 / 发货管理 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]+$/;
const CARRIER = /^[\p{L}\p{N}_#-]{1,40}$/u;
const characters = (s) => [...s].length;
const nonEmptyText = (v) => typeof v === 'string' && v.trim() !== '';
/** The keys a continue / bypass flag is spelled with, snake or camel, with or without the `is` of isConfirmDelivery. */
const CONTINUE_KEY = /^(is[_]?)?(ignore|confirm|bypass|force|skip)/i;

// ═══════════════════════════ what the caller gives ═══════════════════════════

/** A list of package ids: each once, between `min` and `max`. */
export function checkIdList(list, { flag = '--package-ids', min = 1, max = MAX_SKUS, what = 'package id' } = {}) {
    if (!Array.isArray(list) || list.length < min) throw usageError(`${flag} needs at least ${min} ${what}${min === 1 ? '' : 's'} (comma-separated or repeated)`);
    if (list.length > max) throw usageError(`${flag} lists ${list.length} ${what}s; at most ${max}`);
    const seen = new Set();
    for (const id of list) {
        if (typeof id !== 'string' || !ID.test(id)) throw usageError(`${flag}: "${String(id).slice(0, 40)}" is not a ${what} (letters, digits, - and _)`);
        if (seen.has(id)) throw usageError(`${flag} lists ${id} twice`);
        seen.add(id);
    }
    return list;
}

/** A carrier code as the platform spells it (letters of any script, digits, _ - #); `selfdelivery` is the 无物流发货 form, which none of these commands builds. */
export function checkCarrier(code, flag = '--express-company-code') {
    if (typeof code !== 'string' || !CARRIER.test(code)) {
        throw usageError(`${flag} is required: the carrier's code as the platform lists it for the order, e.g. zto ("xhs logistics-abnormal --companies" prints the list)`);
    }
    if (code === NO_LOGISTICS_CODE) throw usageError(`${flag} ${NO_LOGISTICS_CODE} is the 无物流发货 form (a delivery content text, not a waybill): not built here`);
    return code;
}

/** A waybill number: no spaces (the page's 请输入正确的物流单号; its input trims). */
export function checkNumber(no, flag = '--express-no') {
    if (typeof no !== 'string' || no === '') throw usageError(`${flag} is required (the waybill number)`);
    if (/\s/u.test(no)) throw usageError(`${flag} must not contain spaces (the page asks for the number without them)`);
    if (characters(no) > NUMBER_MAX_CHARS) throw usageError(`${flag} is ${characters(no)} characters; at most ${NUMBER_MAX_CHARS} are accepted here`);
    return no;
}

/**
 * `--waybill <carrier>/<number>[:<sku>x<quantity>,…]` (repeatable, the supplement): one waybill and what it carries. The carrier is the text before the first "/", the SKUs the text after the LAST
 * ":" (a SKU id has none), the number what lies between — so a number with a ":" or a "/" still parses. A SKU without "x<n>" is one piece. Each SKU once per waybill (the drawer's own rule: its
 * select leaves out what the waybill already holds); the same SKU may be on another waybill (the drawer's excludedSkuIds is []).
 */
export function parseSupplementWaybills(values) {
    if (!Array.isArray(values) || values.length === 0) throw usageError('--waybill needs at least one <carrier>/<number>:<sku>x<quantity>,… (repeat it for each waybill)');
    if (values.length > MAX_WAYBILLS) throw usageError(`--waybill has ${values.length} waybills; the drawer takes ${MAX_WAYBILLS} at most`);
    const seen = new Set();
    return values.map((raw, i) => {
        const where = `--waybill #${i + 1}`;
        const text = String(raw);
        const slash = text.indexOf('/');
        const colon = text.lastIndexOf(':');
        if (slash < 1 || colon < slash + 2 || colon === text.length - 1) throw usageError(`${where} is not <carrier>/<number>:<sku>x<quantity>,<sku>… (the carrier code, "/", the waybill number, ":", the SKUs and their quantities separated by ",")`);
        const skus = text.slice(colon + 1).split(',').map((part) => {
            const m = /^(.+?)(?:x(\d+))?$/.exec(part.trim());
            const skuId = m?.[1];
            const quantity = m?.[2] === undefined ? 1 : Number(m[2]);
            if (!skuId || !ID.test(skuId)) throw usageError(`${where}: "${part.trim().slice(0, 40)}" is not <sku> or <sku>x<quantity>`);
            if (!Number.isSafeInteger(quantity) || quantity < 1) throw usageError(`${where}: the quantity of ${skuId} is a whole number of 1 or more (the page's 补发数量 takes whole pieces from 1)`);
            return { skuId, quantity };
        });
        if (new Set(skus.map((s) => s.skuId)).size !== skus.length) throw usageError(`${where} lists a SKU twice: a SKU goes once on a waybill`);
        const w = { companyCode: checkCarrier(text.slice(0, slash), `${where} carrier`), expressNo: checkNumber(text.slice(slash + 1, colon), `${where} number`), skus };
        const key = `${w.companyCode}/${w.expressNo}`;
        if (seen.has(key)) throw usageError('--waybill lists the same carrier and waybill number twice: list a waybill once, with all its SKUs');
        seen.add(key);
        return w;
    });
}

/** `--weight 1.5`: kg, above 0, one decimal (the page rounds to one decimal and resets a non-positive weight to 1). */
export function checkWeight(value, flag = '--weight') {
    const s = String(value ?? '').trim();
    if (!/^\d+(\.\d+)?$/.test(s)) throw usageError(`${flag} is required: the parcel's estimated weight in kg, above 0 (e.g. 1.5)`);
    const n = Number(s);
    if (!(n > 0)) throw usageError(`${flag} must be above 0 (the page: 请输入正确的预估重量)`);
    const rounded = Number(n.toFixed(1));
    if (rounded !== n) throw usageError(`${flag} ${s} has more than one decimal: the page rounds to one decimal (${rounded}); say ${rounded}`);
    if (n > 1000) throw usageError(`${flag} ${s} kg is not a parcel`);
    return n;
}

/** `--pickup-hours 14-16`: the slot's start and end hour as the service's availableTimeMap lists them. */
export function checkHours(value, flag = '--pickup-hours') {
    const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(String(value ?? '').trim());
    if (!m) throw usageError(`${flag} is required: the pickup slot as <start hour>-<end hour>, e.g. 14-16 (a slot of the chosen service's availableTimeMap; --check lists them)`);
    const [hourStart, hourEnd] = [Number(m[1]), Number(m[2])];
    if (hourStart > 23 || hourEnd > 24 || hourEnd <= hourStart) throw usageError(`${flag} ${value} is not a slot: the start hour is 0..23 and the end hour is after it (at most 24)`);
    return { hourStart, hourEnd };
}

const DAY_ALIAS = Object.freeze({ 今天: 0, 明天: 1, 后天: 2, today: 0, tomorrow: 1 });
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** The day a time-map key or an option names, as YYYY-MM-DD: the page's `ns.E` (今天 / 明天 / 后天 by the browser's date; here Beijing's), a real date as it is, nothing else. */
export function dayOf(label, today) {
    const s = String(label ?? '').trim();
    if (Object.hasOwn(DAY_ALIAS, s)) {
        const t = new Date(`${today}T00:00:00Z`);
        t.setUTCDate(t.getUTCDate() + DAY_ALIAS[s]);
        return t.toISOString().slice(0, 10);
    }
    return isDay(s) ? s : null;
}

export function checkPickupDay(value, today, flag = '--pickup-date') {
    const day = dayOf(value, today);
    if (day === null) throw usageError(`${flag} is required: the pickup day as YYYY-MM-DD, or 今天 / 明天 / 后天 (a day of the chosen service's availableTimeMap; --check lists them)`);
    return day;
}

/** The page's default appointDate for the service read: today, or tomorrow from 18:00 (Beijing). */
export function defaultAppointDate(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const today = `${get('year')}-${get('month')}-${get('day')}`;
    return Number(get('hour')) >= 18 ? dayOf('明天', today) : today;
}

// ═══════════════════════════ the requests (wire form, the page's key order) ═══════════════════════════

/** order/detail as the delivery drawers ask for it ({packageId, needSkuElectronicPickStatus: true}, 7593 @110914). */
export const detailBody = (packageId) => toWire({ packageId: checkPackageId(packageId), needSkuElectronicPickStatus: true });
/** order/detail as the supplement drawer asks for it ({packageId}, 1977 @16300): no flag. */
export const plainDetailBody = (packageId) => toWire({ packageId: checkPackageId(packageId) });
/** package/logistics/companies ({sendFrom, packageIdList, [planInfoId]}, 7593 @115410): a key the order does not state is left out, as JSON does. */
export function carriersBody({ sendFrom, packageIds, planInfoId }) {
    return toWire({
        ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
        packageIdList: packageIds.map(checkPackageId),
        ...(typeof planInfoId === 'string' && planInfoId !== '' ? { planInfoId } : {}),
    });
}
/** get_unshipped_aftersale/v1 ({packageId, afterSaleTypes: [4, 5], afterSaleStatusList: [0, 1]}, module 41316 `D`). */
export const unshippedBody = (packageId) => toWire({ packageId: checkPackageId(packageId), afterSaleTypes: [4, 5], afterSaleStatusList: [0, 1] });
/** merge/page for ONE order ({orderId}, module 41316 `V`, used by every 发货 button before it opens): the merge group this order belongs to. */
export const mergePageBody = (packageId) => toWire({ orderId: checkPackageId(packageId) });
/** The address list of the 发货地址 select ({pageIndex: 1, pageSize: 200}, 3632 module 77331), snake_case through the wrapper's transform. */
export const addressesQuery = () => toWire({ pageIndex: 1, pageSize: 200 });

/**
 * The service read of the online form (7593 @60800, `ek.lb`): the sender's place, the receiver's REGION, the weight, the appointment day, the privacy flag. The order id is left out for a
 * merge (the page passes `e.packageId`, which a merge drawer does not have). A part the order does not state is "", as the page sends it.
 */
export function servicesQuery({ sellerId, packageId, address, region, weight, appointDate, privacy }) {
    return toWire({
        sellerId,
        ...(packageId === undefined || packageId === null ? {} : { packageId }),
        senderProvince: address.provinceName ?? '', senderCity: address.cityName ?? '', senderCounty: address.countyName ?? '', senderAddressDetail: address.address ?? '',
        receiverProvince: region?.province ?? '', receiverCity: region?.city ?? '', receiverCounty: region?.district ?? '',
        weight, appointDate, privacyEncrypted: privacy === true,
    });
}

/** 虚拟充值发货 (wire): the order and the fixed content; no delivery package, no delivery_group (5471 @4792). */
export const virtualBody = (packageId) => toWire({ packageId: checkPackageId(packageId), expressCompanyCode: NO_LOGISTICS_CODE, expressNo: VIRTUAL_CONTENT });

/** 合并发货 (wire): {orderIds, expressCompanyCode, expressNo} — no confirm flag (7593 @128435). */
export const mergeBody = ({ packageIds, companyCode, expressNo }) => toWire({ orderIds: packageIds, expressCompanyCode: companyCode, expressNo });

/** A copy of a plain object tree without the keys whose value is undefined (JSON drops them on the wire; a result and a comparison should not see them either). The allocate form has no lists. */
const dropUndefined = (v) => (isObject(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, dropUndefined(x)])) : v);

/** `allocateExpressInfo` in the page's key order (7593 @53010 `nx`), snake_case. `senderInfo` is null in a preview (the address record is read at --execute; the guard refuses null). */
export function allocateInfo({ service, address, day, hourStart, hourEnd, weight }) {
    const hh = (h) => String(h).padStart(2, '0');
    return dropUndefined(toWire({
        reserveExpressCompanyCode: service.companyCode,
        reserveExpressCompanyProductCode: service.productCodeRaw,
        reserveDateStart: `${day} ${hh(hourStart)}:00:00`,
        reserveDateEnd: `${day} ${hh(hourEnd)}:00:00`,
        senderInfo: address === null ? null : {
            name: address.contactName, phone: address.phone, province: address.provinceName, city: address.cityName, district: address.countyName,
            town: address.townName ?? undefined, street: address.address, address: address.fullAddress,
        },
        activityId: service.activityIdRaw,
        discountInstanceCode: service.discountInstanceCodeRaw,
        estimateWeight: weight,
    }));
}
export const singleOnlineBody = ({ packageId, allocate }) => ({ order_id: packageId, allocate_express_info: allocate });
export const splitOnlineBody = ({ packageId, parts }) => ({ order_id: packageId, split_infos: parts.map((p) => ({ allocate_express_info: p.allocate, sku_ids: p.skuIds })) });
export const mergeOnlineBody = ({ packageIds, allocate }) => ({ order_ids: packageIds, allocate_express_info: allocate });

/** 补发 (CAMELCASE on the wire: the call says transform:false): the page's object literal order; sellerId from the order (the page takes it from the login). */
export function supplementBody({ packageId, sellerId, waybills }) {
    return {
        orderId: packageId, sellerId,
        supplementPackageList: waybills.map((w) => ({ expressCompanyCode: w.companyCode, expressNo: w.expressNo, supplementSkuList: w.skus.map((s) => ({ skuId: s.skuId, quantity: s.quantity })) })),
        requestFrom: 1,
    };
}

/**
 * 重发 (wire): the online form (a new pickup) or the seller's own waybill; the old waybill from the pickup order being replaced. `allocate` is already wire (allocateInfo), so the
 * page-form object is converted around it.
 */
export function reshipOnlineBody({ packageId, allocate, skuIds, oldCode, oldNo, cancelOld }) {
    return {
        order_id: packageId, resend_type: 'ONLINE_ORDER', resend_info: { allocate_express_info: allocate, sku_ids: skuIds },
        ...toWire({ oldExpressCode: oldCode, oldExpressNo: oldNo, needCancelOldPickUpOrder: cancelOld }),
    };
}
export function reshipSelfBody({ packageId, companyCode, companyName, expressNo, oldCode, oldNo, cancelOld }) {
    return toWire({
        orderId: packageId, resendType: 'SELF_DELIVERY', selfDeliveryExpressNo: expressNo, selfDeliveryCompanyCode: companyCode, selfDeliveryCompanyName: companyName,
        oldExpressCode: oldCode, oldExpressNo: oldNo, needCancelOldPickUpOrder: cancelOld,
    });
}

// ═══════════════════════════ what the order says ═══════════════════════════

const optText = (o, key, what) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw changed(`订单详情: ${what}${key} is not a text`);
    return v;
};
const optBool = (o, key, what) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw changed(`订单详情: ${what}${key} is not true or false`);
    return v;
};
const optInt = (o, key, what) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (!Number.isInteger(v)) throw changed(`订单详情: ${what}${key} is not a whole number`);
    return v;
};

/** "待配货 (4)" — the platform's word and its code. */
export const describeStatus = (o) => `${o.statusDesc ? `${o.statusDesc} ` : ''}(${o.status})`;

/**
 * The detail's delivery packages: [{ id, status, statusDesc, companyCode, expressNo, skus: [{ skuId, shipped, canShip, afterSaleStatus, electronicPickStatus, supportNoLogistics,
 * cannotShipReason, companyCode, expressNo }] }]. A delivery package needs an id, a whole-number status and a list of SKUs each with an id and a true / false `shipped`; the flags a judgement
 * stands on are optional here (null when absent) and demanded where they are used. The buyer's fields are not read.
 */
export function readDeliveries(pkg) {
    const list = pkg?.delivery_packages;
    if (!Array.isArray(list)) throw changed('订单详情: delivery_packages is not a list; a missing list is not "nothing to ship"');
    const seen = new Set();
    return list.map((d, i) => {
        if (!isObject(d)) throw changed(`订单详情: delivery package ${i + 1} is not an object`);
        if (typeof d.delivery_package_id !== 'string' || d.delivery_package_id === '') throw changed(`订单详情: delivery package ${i + 1} has no delivery_package_id`);
        const id = d.delivery_package_id;
        if (seen.has(id)) throw changed(`订单详情: the delivery package ${id} is listed twice`);
        seen.add(id);
        if (!Number.isInteger(d.status)) throw changed(`订单详情: the delivery package ${id} has no whole-number status`);
        if (!Array.isArray(d.skus)) throw changed(`订单详情: the delivery package ${id} has no list of SKUs`);
        const what = `the delivery package ${id}: `;
        return {
            id, status: d.status, companyCode: optText(d, 'express_company_code', what), expressNo: optText(d, 'express_no', what),
            skus: d.skus.map((s, j) => {
                if (!isObject(s)) throw changed(`订单详情: ${what}SKU ${j + 1} is not an object`);
                if (typeof s.sku_id !== 'string' || s.sku_id === '') throw changed(`订单详情: ${what}SKU ${j + 1} has no sku_id`);
                if (typeof s.shipped !== 'boolean') throw changed(`订单详情: ${what}SKU ${s.sku_id} has no true / false "shipped"`);
                const w = `${what}SKU ${s.sku_id}: `;
                return {
                    skuId: s.sku_id, shipped: s.shipped, canShip: optBool(s, 'can_ship', w), afterSaleStatus: optInt(s, 'after_sale_status', w),
                    electronicPickStatus: optInt(s, 'electronic_pick_status', w), supportNoLogistics: optBool(s, 'support_no_logistics_delivery', w),
                    cannotShipReason: optText(s, 'cannot_ship_reason', w), companyCode: optText(s, 'express_company_code', w), expressNo: optText(s, 'express_no', w),
                };
            }),
        };
    });
}

/**
 * The order as the judgements need it. Strict about shape (a field that is there but of another type is SCHEMA_MISMATCH); the fields a gate stands on are demanded where the gate is applied
 * (null here when the answer does not state them). The buyer is not read: of `user_info` only the three REGION names are taken, for the service read's query, and they are never output.
 */
export function readOrder(pkg, packageId) {
    if (!isObject(pkg)) throw changed('订单详情: the answer has no fulfillment_package object');
    if (pkg.package_id !== packageId) throw changed(`订单详情: the answer is about package ${JSON.stringify(pkg.package_id)}, not the one asked for; nothing is judged on it`);
    if (!Number.isInteger(pkg.status)) throw changed('订单详情: status is not a whole number');
    const tagList = pkg.order_tag_list;
    if (tagList !== undefined && tagList !== null && (!Array.isArray(tagList) || tagList.some((t) => typeof t !== 'string'))) throw changed('订单详情: order_tag_list is not a list of texts');
    const tagInfo = pkg.order_tag_info_list;
    if (tagInfo !== undefined && tagInfo !== null && (!Array.isArray(tagInfo) || tagInfo.some((t) => !isObject(t) || (t.code !== undefined && typeof t.code !== 'string')))) {
        throw changed('订单详情: order_tag_info_list is not a list of objects with a text code');
    }
    const qic = pkg.qic_info;
    if (qic !== undefined && qic !== null && !isObject(qic)) throw changed('订单详情: qic_info is not an object');
    const skus = pkg.skus;
    if (skus !== undefined && skus !== null && (!Array.isArray(skus) || skus.some((s) => !isObject(s) || typeof s.sku_id !== 'string' || s.sku_id === ''))) {
        throw changed('订单详情: skus is not a list of objects with a sku_id');
    }
    const supplementRows = pkg.supplement_packages;
    if (supplementRows !== undefined && supplementRows !== null && !Array.isArray(supplementRows)) throw changed('订单详情: supplement_packages is not a list');
    // a supplement package's row has never been seen (the account has none): of a row only the carrier and the number are taken, when it states them (itself, or in a delivery_package object)
    const supplements = Array.isArray(supplementRows) ? supplementRows.map((row, i) => {
        if (!isObject(row)) throw changed(`订单详情: supplement_packages[${i}] is not an object`);
        const src = isObject(row.delivery_package) ? row.delivery_package : row;
        return { companyCode: nonEmptyText(src.express_company_code) ? src.express_company_code : null, expressNo: nonEmptyText(src.express_no) ? src.express_no : null };
    }) : null;
    const user = pkg.user_info;
    if (user !== undefined && user !== null && !isObject(user)) throw changed('订单详情: user_info is not an object');
    const region = isObject(user)
        ? { province: typeof user.province === 'string' ? user.province : '', city: typeof user.city === 'string' ? user.city : '', district: typeof user.district === 'string' ? user.district : '' }
        : null;
    return {
        packageId, status: pkg.status, statusDesc: typeof pkg.status_desc === 'string' && pkg.status_desc !== '' ? pkg.status_desc : null,
        logistics: optText(pkg, 'logistics', ''), logisticsType: optInt(pkg, 'logistics_type', ''), sendFrom: optText(pkg, 'send_from', ''), planInfoId: optText(pkg, 'plan_info_id', ''),
        sellerId: optText(pkg, 'seller_id', ''),
        tags: Array.isArray(tagList) ? tagList : null,
        tagInfoCodes: Array.isArray(tagInfo) ? tagInfo.map((t) => t.code).filter((c) => typeof c === 'string') : null,
        qic: isObject(qic),
        forbidOnlinePickup: optBool(pkg, 'forbid_online_pickup_delivery', ''), supportSupplement: optBool(pkg, 'support_supplement', ''),
        showCodes: Array.isArray(skus) && skus.length > 0 ? optBool(skus[0], 'show_sku_identify_code_info_upload', 'the first SKU: ') : null,
        skus: Array.isArray(skus) ? skus.map((s) => ({ skuId: s.sku_id, quantity: Number.isInteger(s.sku_quantity) ? s.sku_quantity : null })) : null,
        deliveries: readDeliveries(pkg),
        supplements, supplementCount: supplements === null ? null : supplements.length,
        region,
    };
}

/** Is this tag on the order, in either of the detail's two lists (the row of the order page keeps API_RECHARGE in one and VIRTUAL_COUPON in the other)? */
export const hasTag = (order, tag) => (order.tags ?? []).includes(tag) || (order.tagInfoCodes ?? []).includes(tag);
export const isPrivacy = (order) => hasTag(order, TAG_PRIVACY);

const stated = (v) => (typeof v === 'string' && v !== '' ? v : null);

/**
 * What each SKU of the order shows: Map skuId → { shipped, companyCode, expressNo, deliveryPackageId, ambiguous }. The carrier and the number are the SKU's own or its delivery package's; a SKU
 * that shows in two delivery packages with different waybills is `ambiguous` (never matched as shipped as asked).
 */
export function skuFacts(deliveries) {
    const map = new Map();
    for (const d of deliveries) {
        for (const s of d.skus) {
            const f = {
                shipped: s.shipped, companyCode: s.shipped ? (stated(s.companyCode) ?? stated(d.companyCode)) : null, expressNo: s.shipped ? (stated(s.expressNo) ?? stated(d.expressNo)) : null,
                deliveryPackageId: d.id, ambiguous: false,
            };
            const prev = map.get(s.skuId);
            if (prev === undefined || (!prev.shipped && f.shipped)) map.set(s.skuId, f);
            else if (prev.shipped && f.shipped && (prev.companyCode !== f.companyCode || prev.expressNo !== f.expressNo)) map.set(s.skuId, { ...prev, ambiguous: true });
        }
    }
    return map;
}

/** The SKUs of the order that are not shipped yet, in the un-shipped delivery packages (status 4 / 5): [{ skuId, canShip, … }] and the packages. */
export function unshippedOf(order) {
    const open = order.deliveries.filter((d) => UNSHIPPED_DELIVERY_STATUS.includes(d.status));
    return { packages: open, skus: open.flatMap((d) => d.skus.filter((s) => !s.shipped)) };
}

const reasonOf = (s) => {
    const why = [];
    if (s.canShip === false) why.push(s.cannotShipReason ? `can_ship is false: ${s.cannotShipReason}` : 'can_ship is false');
    if (s.afterSaleStatus !== null && Object.hasOwn(AFTER_SALE_BLOCKS, s.afterSaleStatus)) why.push(`${AFTER_SALE_BLOCKS[s.afterSaleStatus]} (after_sale_status ${s.afterSaleStatus})`);
    if (s.electronicPickStatus === PICK_PRINTED) why.push('already printed on an electronic waybill (该商品已进行电子面单打单，请至电子面单发货)');
    return why;
};

/**
 * The gates every shipment of this family stands on, in the page's words — applied to one order. `form` names what is being done ('virtual' wants logistics_type 52, every other form
 * refuses it). Returns a conflict text, or null when the order passes; throws SCHEMA_MISMATCH for a field a gate stands on that the answer does not state.
 */
export function commonConflict(order, { form, label = null }) {
    const who = label ? `${label}: ` : '';
    if (!Object.hasOwn(SHIPPABLE_STATUS, order.status)) {
        return `${who}the page offers 发货 for ${Object.entries(SHIPPABLE_STATUS).map(([k, v]) => `${v} (${k})`).join(', ')} only; this order is ${describeStatus(order)}`;
    }
    if (order.logistics === null) throw changed(`订单详情: ${who}logistics is not stated; whether the page offers 发货 (auto / bonded) is not known`);
    if (order.logisticsType === null) throw changed(`订单详情: ${who}logistics_type is not stated; a virtual order cannot be told from an ordinary one`);
    if (!SHIPPABLE_LOGISTICS.includes(order.logistics)) return `${who}the page offers 发货 for logistics ${SHIPPABLE_LOGISTICS.join(' / ')} only; this order is "${order.logistics}"`;
    if (hasTag(order, TAG_API_RECHARGE)) return `${who}the order is tagged ${TAG_API_RECHARGE}: the page disables 发货 for it (只能通过三方系统发货)`;
    if (hasTag(order, TAG_VIRTUAL_COUPON)) return `${who}卡券订单仅支持三方系统发货: the order is tagged VIRTUAL_COUPON and the page disables 发货 for it`;
    if (form === 'virtual') {
        if (order.logisticsType !== LOGISTICS_TYPE.VIRTUAL_RECHARGE) {
            return `${who}this is not a 虚拟充值 order (logistics_type ${order.logisticsType}, the page's virtual flow is for 52): an ordinary order is shipped with order-ship`;
        }
    } else {
        if (order.logisticsType === LOGISTICS_TYPE.VIRTUAL_RECHARGE) return `${who}虚拟充值订单 (logistics_type 52) is shipped by its own flow (order-ship-virtual), not this one`;
        if (order.logisticsType === LOGISTICS_TYPE.VIRTUAL_DOC_AUTO_DELIVERY) return `${who}a virtual-document order (logistics_type 51) is delivered automatically by the platform: not built here`;
        if (OVERSEAS_TYPES.includes(order.logisticsType)) return `${who}a 出海 order (logistics_type ${order.logisticsType}) has forms of its own: not built here`;
        if (order.qic) return `${who}this is a QIC order (qic_info): the page's pre-check answers 300 and sends the seller to the QIC page; its form is not built`;
        const needs = [];
        if (order.showCodes === true) needs.push('the first SKU says show_sku_identify_code_info_upload');
        if (hasTag(order, TAG_DRONE_ORDER)) needs.push(`the order is tagged ${TAG_DRONE_ORDER} (the page then also asks for the SN码)`);
        if (hasTag(order, TAG_COUNTRY_SUBSIDY)) needs.push(`the order is tagged ${TAG_COUNTRY_SUBSIDY} (国补: the page asks for 69码 / SN码 / IMEI)`);
        if (needs.length) return `${who}this order needs 商品识别码 (69码 / SN码 / IMEI): ${needs.join('; ')}. The command does not support that form`;
    }
    return null;
}

/** What the server says each named SKU may do (can_ship, 售后完成 / 平台介入, already printed): the page's drawer disables such a SKU. Returns a conflict text or null; throws when a flag is not stated. */
export function skuConflict(skus, { label = '', hint = '' } = {}) {
    for (const s of skus) {
        if (s.canShip === null) throw changed(`订单详情: the SKU ${s.skuId} has no true / false can_ship; whether the platform lets it be shipped is not known`);
        if (s.afterSaleStatus === null) throw changed(`订单详情: the SKU ${s.skuId} has no whole-number after_sale_status`);
        if (s.electronicPickStatus === null) throw changed(`订单详情: the SKU ${s.skuId} has no whole-number electronic_pick_status (it comes with need_sku_electronic_pick_status)`);
    }
    const blocked = skus.map((s) => [s.skuId, reasonOf(s)]).filter(([, why]) => why.length > 0);
    if (!blocked.length) return null;
    return `${label ? `${label}: ` : ''}the page would not let ${blocked.map(([id]) => id).join(', ')} be shipped: ${blocked.map(([id, why]) => `${id}: ${why.join('; ')}`).join('; ')}${hint}`;
}

// ── the pending 未发货仅退款 applications ──

/**
 * get_unshipped_aftersale/v1's answer: { count, returnsIds, fieldNames }. `after_sales` is a list the platform always sends (an empty one is `[]`, seen 2026-10-13: the page reads an
 * absent one as "none" — a display default this tool does not copy). A row's shape has never been seen: only a text `returns_id` is taken, and the names of the fields are reported, never values.
 */
export function readUnshipped(data) {
    if (!isObject(data)) throw changed('get_unshipped_aftersale: the answer has no data object');
    const rows = data.after_sales;
    if (!Array.isArray(rows)) throw changed('get_unshipped_aftersale: after_sales is not a list; a missing list is not "no pending application"');
    const fields = new Set();
    const ids = [];
    rows.forEach((r, i) => {
        if (!isObject(r)) throw changed(`get_unshipped_aftersale: after_sales[${i}] is not an object`);
        for (const k of Object.keys(r)) fields.add(k);
        if (typeof r.returns_id === 'string' && r.returns_id !== '') ids.push(r.returns_id);
    });
    return { count: rows.length, returnsIds: ids, fieldNames: [...fields].sort() };
}

/** The gate text for pending applications, or null. The page asks the seller (「发货成功将拒绝退款申请」) before a 发货; the flag is that dialog's 继续发货. */
export function unshippedConflict(unshipped, ack, label = '') {
    if (unshipped.count === 0 || ack) return null;
    return `${label ? `${label}: ` : ''}the order has ${unshipped.count} pending 未发货仅退款 application(s)${unshipped.returnsIds.length ? ` (${unshipped.returnsIds.join(', ')})` : ''}: shipping makes the platform reject them `
        + '(the page asks 「订单中包含未发货售后申请中商品，发货成功将拒绝退款申请，请确认是否继续发货？」 and advises talking to the buyer first; shipping without the buyer\'s agreement can be punished). '
        + 'Say --ack-unshipped-aftersale to ship anyway';
}

// ── the carriers ──

/** package/logistics/companies: a plain list of {code, name}; a code once. */
export function readCarriers(data, name = 'the logistics-company list') {
    if (!Array.isArray(data)) throw changed(`${name} answer is not a list; nothing was sent`);
    const seen = new Set();
    for (const [i, c] of data.entries()) {
        if (!isObject(c) || typeof c.code !== 'string' || c.code === '' || typeof c.name !== 'string') throw changed(`${name}: entry ${i + 1} has no code and name`);
        if (seen.has(c.code)) throw changed(`${name}: the code ${c.code} is listed twice`);
        seen.add(c.code);
    }
    return data.map((c) => ({ code: c.code, name: c.name }));
}

/** The carrier must be one the platform lists for this order (the drawer's select offers nothing else). Returns a reason, or null. */
export function unknownCarrier(companies, code) {
    if (companies.some((c) => c.code === code)) return null;
    const lower = code.toLowerCase();
    const near = companies.filter((c) => c.code.toLowerCase() === lower || c.name.includes(code) || c.code.toLowerCase().startsWith(lower)).slice(0, 3).map((c) => `${c.code} (${c.name})`);
    return `the carrier code "${code}" is not in the platform's list for this order (${companies.length} carriers; codes are case-sensitive)${near.length ? `; did you mean ${near.join(', ')}` : ''}`;
}

// ═══════════════════════════ merge groups ═══════════════════════════

/**
 * merge/page's answer for one order (page code: `mergeOrders[]`, each `{orders: [{orderId, skus: […]}], userInfo}` — wire `merge_orders[].orders[].order_id`). A group row of a shape
 * nobody has seen (the account has none) is SCHEMA_MISMATCH. Returns [{ orderIds: [...] }]; the buyers and the SKUs are not read.
 */
export function readMergeGroups(data) {
    if (!isObject(data)) throw changed('merge/page: the answer has no data object');
    if (!Array.isArray(data.merge_orders)) throw changed('merge/page: the answer has no merge_orders list; a missing list is not "nothing to merge"');
    return data.merge_orders.map((g, i) => {
        if (!isObject(g)) throw changed(`merge/page: merge_orders[${i}] is not an object`);
        if (!Array.isArray(g.orders)) throw changed(`merge/page: merge_orders[${i}] has no orders list`);
        const ids = g.orders.map((o, j) => {
            if (!isObject(o) || typeof o.order_id !== 'string' || o.order_id === '') throw changed(`merge/page: merge_orders[${i}].orders[${j}] has no order_id`);
            return o.order_id;
        });
        if (new Set(ids).size !== ids.length) throw changed(`merge/page: merge_orders[${i}] lists an order twice`);
        return { orderIds: ids };
    });
}

/**
 * Which group the named orders are. The page merges a group AS A WHOLE (the drawer is opened with every order id of the group, 7783 @31500) and a group of one is shipped as an ordinary order
 * (module 90740: `ids.length === 1`). The platform decides who merges with whom (same receiver); this tool never builds a group.
 *   { group: [...ids] }   the named orders are exactly one group of the platform's
 *   { conflict }          not a group, a part of one, or from different groups
 */
export function judgeMergeGroup({ groups, packageIds }) {
    const named = new Set(packageIds);
    const holding = groups.filter((g) => g.orderIds.some((id) => named.has(id)));
    if (holding.length === 0) return { conflict: `the platform lists no merge group that holds ${packageIds[0]}: ${groups.length === 0 ? 'it has no order that can be merged with it' : 'it is in none of the groups read'} (the page's 合并订单 is the platform's list; a group is not built here)` };
    if (holding.length > 1) return { conflict: `the named orders are in ${holding.length} different groups of the platform's: a merge is one group` };
    const [g] = holding;
    const outside = packageIds.filter((id) => !g.orderIds.includes(id));
    if (outside.length) return { conflict: `${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not in the platform's merge group of ${packageIds.find((id) => g.orderIds.includes(id))} (the group: ${g.orderIds.join(', ')})` };
    if (g.orderIds.length !== packageIds.length) {
        return { conflict: `the platform's merge group has ${g.orderIds.length} orders (${g.orderIds.join(', ')}) and ${packageIds.length} were named: the page merges a group as a whole, so name all of them` };
    }
    if (g.orderIds.length < MERGE_MIN_ORDERS) return { conflict: `the group is one order: the page ships that as an ordinary order (order-ship), not a merge` };
    if (g.orderIds.length > MERGE_MAX_ORDERS) return { conflict: `the group has ${g.orderIds.length} orders; this tool merges at most ${MERGE_MAX_ORDERS} at once (the page has no limit; a bigger group is not built)` };
    return { group: g.orderIds };
}

// ═══════════════════════════ the online form: addresses, services, slots ═══════════════════════════

/**
 * GET delivery_address: {addressList[], total} (page code, `FG`; the rows are the seller's 发货地址 records). A row needs the id and the texts that make `senderInfo`; the contact and the
 * place stay inside (they go into the request body, never into a result). Returns [{ recordId, deliveryDefault, … }] with the sender fields under `_sender` (not enumerable in a result).
 */
export function readAddresses(data) {
    const d = fromWire(data);
    if (!isObject(d)) throw changed('delivery_address: the answer has no data object');
    if (!Array.isArray(d.addressList)) throw changed('delivery_address: the answer has no address_list; a missing list is not "no address"');
    const seen = new Set();
    return d.addressList.map((a, i) => {
        const row = `delivery_address: address_list[${i}]`;
        if (!isObject(a)) throw changed(`${row} is not an object`);
        const id = a.sellerAddressRecordId;
        if (!(Number.isSafeInteger(id) || nonEmptyText(id))) throw changed(`${row} has no seller_address_record_id`);
        const key = String(id);
        if (seen.has(key)) throw changed(`delivery_address: the address record ${key} is listed twice`);
        seen.add(key);
        const text = (k) => {
            if (!nonEmptyText(a[k])) throw changed(`${row} (${key}) has no ${k}: the 发货地址 form needs it`);
            return a[k];
        };
        return {
            recordId: key,
            deliveryDefault: a.deliveryDefault === 1 || a.deliveryDefault === true,
            contactName: text('contactName'), phone: text('phone'), provinceName: text('provinceName'), cityName: text('cityName'), countyName: text('countyName'),
            address: text('address'), fullAddress: text('fullAddress'),
            // the page copies townName as it is: an empty town is sent as "" (seen: the account's record has "")
            townName: typeof a.townName === 'string' ? a.townName : undefined,
        };
    });
}

/** What an address shows in a result: its id and whether it is the default; never the contact or the place. */
export const addressView = (a) => ({ recordId: a.recordId, deliveryDefault: a.deliveryDefault });

/** The sender's contact and place as texts a platform's words might echo back (a refusal that quotes the phone or the address): they are "***" in the words too. */
export const senderSecrets = (a) => (a ? [a.contactName, a.phone, a.address, a.fullAddress].filter((x) => typeof x === 'string' && x.trim() !== '') : []);

/**
 * The slots of a service's availableTimeMap: [{ day: 'YYYY-MM-DD', label, slots: [{ hourStart, hourEnd }] }] sorted by day. A key is a day or 今天 / 明天 / 后天 (7593's `ns.E`), the value one
 * slot or a list of {hourStart, hourEnd}. A key that is neither, or a slot that is not two whole hours, is SCHEMA_MISMATCH.
 */
export function readTimeMap(map, today, what) {
    if (map === undefined || map === null) return [];
    if (!isObject(map)) throw changed(`${what}: available_time_map is not an object`);
    const days = Object.keys(map).map((label) => {
        const day = dayOf(label, today);
        if (day === null) throw changed(`${what}: available_time_map has a key that is neither a day nor 今天 / 明天 / 后天 ("${label.slice(0, 20)}")`);
        const raw = Array.isArray(map[label]) ? map[label] : [map[label]];
        const slots = raw.map((s, i) => {
            if (!isObject(s) || !Number.isInteger(s.hourStart) || !Number.isInteger(s.hourEnd) || s.hourEnd <= s.hourStart) throw changed(`${what}: available_time_map["${label}"][${i}] is not {hour_start, hour_end}`);
            return { hourStart: s.hourStart, hourEnd: s.hourEnd };
        });
        return { day, label, slots };
    });
    return days.sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * GET online_express_company: {pickupServiceInfoList[]} (page code `P`). A service needs a company code; the rest is typed when it is there. `maxWeight` is kg (the page: 2 when absent), `price`
 * and `discountPrice` are what the page prints with a ¥ and two decimals (元, the page's reading; not reconciled with a charge).
 */
export function readServices(data, today) {
    const d = fromWire(data);
    if (!isObject(d)) throw changed('online_express_company: the answer has no data object');
    if (!Array.isArray(d.pickupServiceInfoList)) throw changed('online_express_company: the answer has no pickup_service_info_list; a missing list is not "no service"');
    return d.pickupServiceInfoList.map((s, i) => {
        const what = `online_express_company: pickup_service_info_list[${i}]`;
        if (!isObject(s)) throw changed(`${what} is not an object`);
        if (!nonEmptyText(s.companyCode)) throw changed(`${what} has no company_code`);
        const text = (k) => {
            const v = s[k];
            if (v === undefined || v === null || v === '') return null;
            if (typeof v !== 'string') throw changed(`${what}: ${k} is not a text`);
            return v;
        };
        const num = (k) => {
            const v = s[k];
            if (v === undefined || v === null) return null;
            if (typeof v !== 'number' || !Number.isFinite(v)) throw changed(`${what}: ${k} is not a number`);
            return v;
        };
        const activity = s.activityId;
        if (activity !== undefined && activity !== null && typeof activity !== 'string' && !Number.isSafeInteger(activity)) throw changed(`${what}: activity_id is not a text or a whole number`);
        if (s.serviceAvailable !== undefined && s.serviceAvailable !== null && typeof s.serviceAvailable !== 'boolean') throw changed(`${what}: service_available is not true or false`);
        return {
            companyCode: s.companyCode, companyName: text('companyName'), serviceProductCode: text('serviceProductCode'), serviceProductName: text('serviceProductName'),
            activityId: activity === undefined || activity === null || activity === '' ? null : activity, discountInstanceCode: text('discountInstanceCode'),
            // what the page copies into the booking is the service's value AS IT IS: an absent key is not sent, null is sent as null and "" as "" (seen on the account: service_product_code "" and activity_id 0)
            productCodeRaw: s.serviceProductCode, activityIdRaw: s.activityId, discountInstanceCodeRaw: s.discountInstanceCode,
            serviceAvailable: typeof s.serviceAvailable === 'boolean' ? s.serviceAvailable : null,
            maxWeight: num('maxWeight'), price: num('price'), discountPrice: num('discountPrice'),
            days: readTimeMap(s.availableTimeMap, today, what),
            key: `${s.companyCode}#${text('serviceProductCode') ?? ''}`,
        };
    });
}

/**
 * What the page shows as a service's price (7593 @66000): the discount price when it is a number below the price, not negative, with a discount code; else the price. 元, as the page
 * prints it with two decimals (the page code's reading — not reconciled with a charge).
 */
export function payableOf(s) {
    const applies = typeof s.price === 'number' && typeof s.discountPrice === 'number' && s.discountPrice < s.price && s.discountPrice >= 0 && typeof s.discountInstanceCode === 'string' && s.discountInstanceCode.length > 0;
    return { payable: applies ? s.discountPrice : (s.price ?? 0), original: applies ? s.price : null, discounted: applies };
}

/** What a service shows in a result: its key, names, limits, price and slots — no account value in it. */
export const serviceView = (s) => ({
    key: s.key, company: { code: s.companyCode, name: s.companyName }, product: { code: s.serviceProductCode, name: s.serviceProductName },
    available: s.serviceAvailable, maxWeightKg: s.maxWeight ?? DEFAULT_MAX_WEIGHT, price: s.price, discountPrice: s.discountPrice, ...payableOf(s),
    // activity_id 0 / "" / null is "no activity" (every service of the account answers 0); a discount instance code is a text when there is one
    hasActivity: !(s.activityId === null || s.activityId === 0 || s.activityId === '0') || s.discountInstanceCode !== null,
    slots: s.days.map((d) => ({ day: d.day, hours: d.slots.map((x) => `${x.hourStart}-${x.hourEnd}`) })),
});

/** `--service zto` or `--service shunfeng#standard`: the services it names. */
export function chooseService(services, want) {
    const [company, product] = String(want).split('#');
    const hits = services.filter((s) => s.companyCode === company && (product === undefined || (s.serviceProductCode ?? '') === product));
    if (hits.length === 1) return { service: hits[0] };
    if (hits.length === 0) {
        const known = services.map((s) => s.key);
        return { conflict: `the platform lists no service "${want}" for this parcel and address (it lists: ${known.length ? known.join(', ') : 'none'})` };
    }
    return { conflict: `"${want}" names ${hits.length} services (${hits.map((s) => s.key).join(', ')}): say company#product` };
}

/**
 * `service_available` is a field of the platform's answer that the order frontend never reads (no hit in its bundle), so it is not a gate here — the page offers the service all the same
 * and the platform answers a booking it cannot take with its reason (nothing is booked then). It is shown, because the platform said it.
 */
export const unavailableNote = (service) => (service.serviceAvailable === false
    ? `the platform marks the service ${service.key} service_available: false; the order page does not read that field and offers it as usual — the platform answers a booking it cannot take with its reason`
    : null);

/** The slot asked for must be one the chosen service lists (the page offers nothing else). */
export function chooseSlot(service, day, { hourStart, hourEnd }) {
    const d = service.days.find((x) => x.day === day);
    if (!d) return { conflict: `the service ${service.key} has no pickup on ${day} (it lists: ${service.days.length ? service.days.map((x) => x.day).join(', ') : 'no day'})` };
    if (!d.slots.some((s) => s.hourStart === hourStart && s.hourEnd === hourEnd)) {
        return { conflict: `the service ${service.key} has no ${hourStart}-${hourEnd} slot on ${day} (its slots that day: ${d.slots.map((s) => `${s.hourStart}-${s.hourEnd}`).join(', ')})` };
    }
    return { slot: { day, hourStart, hourEnd } };
}

/** The weight must be within the service's own limit (the page: 包裹重量超过最大限制; 2 kg while none is stated). */
export function weightConflict(service, weight) {
    const max = service.maxWeight ?? DEFAULT_MAX_WEIGHT;
    return weight > max ? `${weight} kg is over the maximum weight of ${service.key} (${max} kg): 包裹重量超过最大限制` : null;
}

/** The pickup is booked for a time after now, and a pickup that ends more than a day away is flagged by the page (发货后24h未揽收会构成揽收超时违规). */
export function lateNote(slot, now = new Date()) {
    const end = Date.parse(`${slot.day}T${String(slot.hourEnd).padStart(2, '0')}:00:00+08:00`);
    return Number.isFinite(end) && end > now.getTime() + 24 * 3600 * 1000
        ? '发货后24h未揽收会构成揽收超时违规，早寄早揽收 (the page\'s warning: the slot ends more than 24 hours from now)' : null;
}

// ═══════════════════════════ pickup orders (the 在线寄件 list) ═══════════════════════════

/**
 * pickup/order/list's rows (page code, chunk 2413 module 552 @27495): [{ businessNo, order: {orderNo, status, companyCode | companyPlatform, expressNo, extendFields: {allowResend}, …},
 * skuList: [{bizNo, skuId, …}], fee }]. Keys are camelCase in the page and snake_case on the wire. Strict about what a judgement needs — a business number, an order number and a
 * whole-number status; the rest is typed when it is there. The receiver, the courier and the buyer are not read. ROW SHAPE: the page code's (the account has no pickup order).
 * Returns rows whose full waybill number is `expressNo` (for the request body; masked in every result) — callers never print it.
 */
export function readPickupRows(data, what = 'the pickup-order list') {
    if (!isObject(data)) throw changed(`${what} answered without a data object`);
    const list = data.order_list;
    if (list === undefined || list === null) {
        if (data.count === 0) return [];
        throw changed(`${what} answer has no order_list although its count is ${JSON.stringify(data.count)}; a missing list is only empty next to a count of 0`);
    }
    if (!Array.isArray(list)) throw changed(`${what}: order_list is not a list`);
    return list.map((r, i) => {
        const row = `${what}: row ${i + 1}`;
        if (!isObject(r)) throw changed(`${row} is not an object`);
        if (typeof r.business_no !== 'string' || r.business_no === '') throw changed(`${row} has no business_no`);
        const o = r.order;
        if (!isObject(o)) throw changed(`${row} (${r.business_no}) has no order object`);
        if (typeof o.order_no !== 'string' || o.order_no === '') throw changed(`${row} (${r.business_no}) has no order.order_no`);
        if (!Number.isInteger(o.status)) throw changed(`${what}: ${o.order_no} has no whole-number order.status`);
        const optional = (k) => {
            const v = o[k];
            if (v === undefined || v === null || v === '') return null;
            if (typeof v !== 'string') throw changed(`${what}: ${o.order_no}: ${k} is not a text`);
            return v;
        };
        const ext = o.extend_fields;
        if (ext !== undefined && ext !== null && !isObject(ext)) throw changed(`${what}: ${o.order_no}: extend_fields is not an object`);
        if (isObject(ext) && ext.allow_resend !== undefined && ext.allow_resend !== null && typeof ext.allow_resend !== 'boolean') throw changed(`${what}: ${o.order_no}: allow_resend is not true or false`);
        const skus = r.sku_list;
        if (skus !== undefined && skus !== null && (!Array.isArray(skus) || skus.some((s) => !isObject(s)))) throw changed(`${what}: ${o.order_no}: sku_list is not a list of objects`);
        return {
            businessNo: r.business_no, orderNo: o.order_no, status: o.status, statusDesc: optional('status_desc'),
            companyCode: optional('company_code') ?? optional('company_platform'), companyName: optional('company_name') ?? optional('company_platform_desc'), expressNo: optional('express_no'),
            allowResend: isObject(ext) && typeof ext.allow_resend === 'boolean' ? ext.allow_resend : null,
            skuIds: Array.isArray(skus) ? skus.map((s) => (typeof s.sku_id === 'string' ? s.sku_id : null)).filter((x) => x !== null) : [],
            bizNos: Array.isArray(skus) ? [...new Set(skus.map((s) => (typeof s.biz_no === 'string' ? s.biz_no : null)).filter((x) => x !== null))] : [],
        };
    });
}

/** What a pickup row shows in a result: no receiver, no courier, no buyer; the waybill by its last four characters. */
export const pickupView = (r) => ({
    businessNo: r.businessNo, pickupOrderNo: r.orderNo, status: r.status, statusDesc: r.statusDesc,
    company: r.companyCode ? { code: r.companyCode, name: r.companyName } : null, expressNoTail: r.expressNo === null ? null : expressNoTail(r.expressNo), allowResend: r.allowResend,
});

// ═══════════════════════════ read-back helpers ═══════════════════════════

/** What a read-back must show for a SKU that was sent with a waybill (compared by digest — the number is never printed). */
export const shippedWith = (companyCode, expressNo) => ({ shipped: true, companyCode, expressNoDigest: numberDigest(expressNo) });

/** What the order shows for the given SKUs now; a SKU the answer does not list reads as nothing (unverified). */
export function observedShipped(deliveries, skuIds) {
    const facts = skuFacts(deliveries);
    const out = {};
    for (const id of skuIds) {
        const f = facts.get(id);
        if (f === undefined || f.ambiguous) continue;
        out[id] = f.shipped ? { shipped: true, companyCode: f.companyCode, expressNoDigest: f.expressNo === null ? null : numberDigest(f.expressNo) } : { shipped: false };
    }
    return out;
}

/** Is every wanted SKU already shipped under the wanted waybill? `wanted` is [{ skuId, companyCode, expressNo }]. */
export function allShippedAs(deliveries, wanted) {
    if (wanted.length === 0) return false;
    const facts = skuFacts(deliveries);
    return wanted.every((w) => {
        const f = facts.get(w.skuId);
        return f !== undefined && f.shipped && !f.ambiguous && f.companyCode === w.companyCode && f.expressNo === w.expressNo;
    });
}

/** The SKUs that were not sent and moved anyway between the read before and the read after (shipped state or waybill), or are gone. */
export function othersMoved(beforeDeliveries, afterDeliveries, sentIds, prefix = '') {
    const before = skuFacts(beforeDeliveries);
    const after = skuFacts(afterDeliveries);
    const out = [];
    for (const [id, b] of before) {
        if (sentIds.includes(id)) continue;
        const a = after.get(id);
        if (a === undefined) out.push(`${prefix}SKU ${id}: no longer in the order's delivery packages`);
        else if (a.shipped !== b.shipped) out.push(`${prefix}SKU ${id}: ${b.shipped ? 'no longer shipped' : 'shipped'}`);
        else if (b.shipped && (a.companyCode !== b.companyCode || a.expressNo !== b.expressNo)) out.push(`${prefix}SKU ${id}: carrier or waybill number changed`);
    }
    return out;
}

/** The status a shipment of this size leaves the order: 已发货待签收 (6) when nothing stays behind, 部分发货 (55) when something does. */
export const expectedOrderStatus = (leftCount) => (leftCount === 0 ? SHIPPED_STATUS : PART_STATUS);

/** The delivery packages that now hold the SKUs that were sent (the ids a waybill correction needs). */
export function shippedPackageIds(deliveries, skuIds) {
    const facts = skuFacts(deliveries);
    return [...new Set(skuIds.map((id) => facts.get(id)).filter((f) => f !== undefined && f.shipped).map((f) => f.deliveryPackageId))];
}

/** The answer's failure row: `data.success === false` with the platform's words (an ok answer that still names a failure for this object). */
export function failureOfData(data) {
    if (!isObject(data)) return null;
    if (data.success === false) {
        const words = [data.message, data.msg].find((w) => typeof w === 'string' && w.trim() !== '');
        return words === undefined ? '(no message)' : words.trim();
    }
    // the merge writes answer a count of the orders they could not ship (7593 @123900: successCount / failedCount / failedOrders; the page reads both spellings)
    const d = fromWire(data);
    const failed = Array.isArray(d.failedOrders) ? d.failedOrders : [];
    const failedCount = Number.isInteger(d.failedCount) ? d.failedCount : 0;
    if (failed.length > 0 || failedCount > 0) {
        const ids = failed.map((f) => (isObject(f) && typeof f.orderId === 'string' ? f.orderId : null)).filter(Boolean);
        return `the platform could not ship ${failedCount || failed.length} order(s)${ids.length ? ` (${ids.join(', ')})` : ''}`;
    }
    return null;
}

/** The failed orders an error answer names (`data.data.failed_orders[].order_id`, 7593 @127000), by id only. */
export function failedOrderIds(json) {
    const list = json?.data?.failed_orders ?? json?.data?.failedOrders;
    if (!Array.isArray(list)) return [];
    return list.map((f) => (isObject(f) ? f.order_id ?? f.orderId : null)).filter((x) => typeof x === 'string' && x !== '');
}

// ═══════════════════════════ platform prompts and masks ═══════════════════════════

/**
 * A request the platform answered with `success: false` and a code the page turns into a "continue?" dialog was sent once and applied nothing. The tool never sends the page's continue
 * flags: the row stays FAILED (the plan's "the platform said no") and gains the platform's words and code and what the page would have asked — the decision is the caller's, in the page.
 * `codes` is the endpoint's table (the supplement and the online writes only prompt on 402). Mutates and returns `items`.
 */
export function explainPrompt(items, codes = PROMPT_CODES) {
    for (const it of items) {
        const a = it.answer;
        if (it.outcome !== OUTCOME.FAILED || it.notSent === true || !a || a.ok !== false || a.success !== false || !Object.hasOwn(codes, String(a.code))) continue;
        const p = codes[String(a.code)];
        it.platformPrompt = { code: a.code, message: a.message || null, page: p.page, continuable: p.continuable };
        it.detail = `the platform answered code ${a.code}: ${a.message || 'no message'} — the page would show 「${p.page}」; the request was sent once and nothing was applied. `
            + `This tool never sends the page's continue flags (confirm_delivery, bypass_express_no_verification) and does not retry: ${p.continuable ? 'decide on the platform\'s warning yourself, in the page' : 'the page offers no way on either'}`;
    }
    return items;
}

/** Waybill numbers the caller typed (six characters or more) are shown by their last four in the platform's words too; shorter ones are left (they would also change other words). */
export function maskNumbers(text, numbers) {
    if (typeof text !== 'string') return text;
    let out = text;
    for (const n of [...new Set(numbers)].filter((x) => typeof x === 'string' && characters(x) >= 6).sort((a, b) => b.length - a.length)) out = out.split(n).join(expressNoTail(n));
    return out;
}

/** The sender's contact and place are not shown: each value is "***" (the keys stay, so what was sent is visible). */
const maskSender = (s) => (isObject(s) ? Object.fromEntries(Object.keys(s).map((k) => [k, '***'])) : s);
const maskAllocate = (a) => (isObject(a) ? { ...a, ...(Object.hasOwn(a, 'sender_info') ? { sender_info: maskSender(a.sender_info) } : {}) } : a);

/**
 * The request as a result shows it: waybill numbers by their last four characters, the sender's contact and place as "***", the seller id as "***". Returns a copy. The 虚拟充值 content
 * (a fixed public text) is not masked.
 */
export function maskMoreRequest(request) {
    const b = request?.body;
    if (!isObject(b)) return request;
    const body = { ...b };
    const tail = (no) => (typeof no === 'string' ? expressNoTail(no) : no);
    for (const k of ['express_no', 'old_express_no', 'self_delivery_express_no']) if (Object.hasOwn(b, k) && b.express_company_code !== NO_LOGISTICS_CODE) body[k] = tail(b[k]);
    if (Object.hasOwn(b, 'allocate_express_info')) body.allocate_express_info = maskAllocate(b.allocate_express_info);
    if (isObject(b.resend_info)) body.resend_info = { ...b.resend_info, ...(Object.hasOwn(b.resend_info, 'allocate_express_info') ? { allocate_express_info: maskAllocate(b.resend_info.allocate_express_info) } : {}) };
    if (Array.isArray(b.split_infos)) body.split_infos = b.split_infos.map((p) => (isObject(p) ? { ...p, ...(Object.hasOwn(p, 'allocate_express_info') ? { allocate_express_info: maskAllocate(p.allocate_express_info) } : {}) } : p));
    if (Object.hasOwn(b, 'sellerId')) body.sellerId = '***';
    if (Array.isArray(b.supplementPackageList)) {
        body.supplementPackageList = b.supplementPackageList.map((w) => (isObject(w) ? { ...w, ...(typeof w.expressNo === 'string' ? { expressNo: tail(w.expressNo) } : {}) } : w));
    }
    return { ...request, body };
}

/** A fixed-length fingerprint of the wanted pickup, so two runs of the same options can be told apart in a result without printing the place (for the preview header only). */
export const optionsDigest = (...parts) => createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex').slice(0, 10);

// ═══════════════════════════ the write guard's checks (src/write-guard.mjs imports these) ═══════════════════════════

function flagProblem(b) {
    const k = Object.keys(b).find((key) => CONTINUE_KEY.test(key));
    return k === undefined ? null : `${k} is a continue / bypass flag: the page sends it only after the platform asked (402 / 403 / -22 …) and the seller pressed 继续发货; this tool never carries it`;
}

function waybillProblem(code, no, where, names = ['express_company_code', 'express_no']) {
    const [codeKey, noKey] = names;
    if (typeof code !== 'string' || !CARRIER.test(code)) return `${where}${codeKey} must be a carrier code`;
    if (code === NO_LOGISTICS_CODE) return `${where}${codeKey} selfdelivery is the 无物流发货 form (a delivery content text): not built here`;
    if (typeof no !== 'string' || no === '') return `${where}${noKey} must be a non-empty text`;
    if (/\s/u.test(no)) return `${where}${noKey} must not contain spaces`;
    return characters(no) > NUMBER_MAX_CHARS ? `${where}${noKey} is ${characters(no)} characters; this write takes at most ${NUMBER_MAX_CHARS}` : null;
}

function idListProblem(list, name, { min, max }) {
    if (!Array.isArray(list) || list.length < min || list.length > max) return `${name} must be a list of ${min} to ${max} ids`;
    if (list.some((x) => typeof x !== 'string' || !ID.test(x))) return `${name} must hold ids (letters, digits, - and _)`;
    return new Set(list).size === list.length ? null : `${name} lists an id twice`;
}

/** 虚拟充值发货: the order, `selfdelivery`, `充值成功` and nothing else (the page sends no delivery package, no delivery_group). */
export function virtualRechargeProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    if (typeof b.package_id !== 'string' || !ID.test(b.package_id)) return 'package_id must be the order\'s package id';
    if (b.express_company_code !== NO_LOGISTICS_CODE) return `express_company_code must be "${NO_LOGISTICS_CODE}": the 虚拟充值 form sends the fixed content, not a carrier`;
    if (b.express_no !== VIRTUAL_CONTENT) return `express_no must be "${VIRTUAL_CONTENT}", the page's fixed content for a 虚拟充值 order`;
    return null;
}

/** 合并发货: 2 to 10 orders of one group, one carrier, one number. */
export function mergeDeliveryProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    const ids = idListProblem(b.order_ids, 'order_ids', { min: MERGE_MIN_ORDERS, max: MERGE_MAX_ORDERS });
    if (ids) return ids;
    return waybillProblem(b.express_company_code, b.express_no, '');
}

const SENDER_KEYS = ['name', 'phone', 'province', 'city', 'district', 'town', 'street', 'address'];
const SENDER_REQUIRED = ['name', 'phone', 'province', 'city', 'district', 'street', 'address'];
const ALLOCATE_KEYS = ['reserve_express_company_code', 'reserve_express_company_product_code', 'reserve_date_start', 'reserve_date_end', 'sender_info', 'activity_id', 'discount_instance_code', 'estimate_weight'];
const SLOT_TIME = /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-4]):00:00$/;

/** The page's `allocateExpressInfo` (`nx`): the keys it has, a carrier, a slot of whole hours on one day, the sender's place, a weight above 0 of one decimal. */
function allocateProblem(a, where) {
    if (!isObject(a)) return `${where}allocate_express_info must be an object`;
    const flag = flagProblem(a);
    if (flag) return `${where}${flag}`;
    const extra = Object.keys(a).filter((k) => !ALLOCATE_KEYS.includes(k));
    if (extra.length) return `${where}allocate_express_info carries ${extra.join(', ')}, which the page's form does not build`;
    if (typeof a.reserve_express_company_code !== 'string' || !CARRIER.test(a.reserve_express_company_code)) return `${where}reserve_express_company_code must be a carrier code`;
    // the page copies these three from the service as they are: "" and null come through (seen: service_product_code "" and activity_id 0)
    if ('reserve_express_company_product_code' in a && a.reserve_express_company_product_code !== null && typeof a.reserve_express_company_product_code !== 'string') return `${where}reserve_express_company_product_code must be a text, or absent`;
    for (const k of ['reserve_date_start', 'reserve_date_end']) {
        if (typeof a[k] !== 'string' || !SLOT_TIME.test(a[k])) return `${where}${k} must be "YYYY-MM-DD HH:00:00" (a whole hour)`;
    }
    if (a.reserve_date_start.slice(0, 10) !== a.reserve_date_end.slice(0, 10)) return `${where}the pickup slot must be on one day`;
    if (a.reserve_date_end <= a.reserve_date_start) return `${where}reserve_date_end must be after reserve_date_start`;
    const s = a.sender_info;
    if (!isObject(s)) return `${where}sender_info must be the sender's place (an object; null is the preview's, which is not a request)`;
    const stray = Object.keys(s).filter((k) => !SENDER_KEYS.includes(k));
    if (stray.length) return `${where}sender_info carries ${stray.join(', ')}, which the page's form does not build`;
    for (const k of SENDER_REQUIRED) if (!nonEmptyText(s[k])) return `${where}sender_info.${k} must be a non-empty text`;
    if ('town' in s && typeof s.town !== 'string') return `${where}sender_info.town must be a text`;
    if ('activity_id' in a && a.activity_id !== null && typeof a.activity_id !== 'string' && !Number.isSafeInteger(a.activity_id)) return `${where}activity_id must be a text or a whole number, or absent`;
    if ('discount_instance_code' in a && a.discount_instance_code !== null && typeof a.discount_instance_code !== 'string') return `${where}discount_instance_code must be a text, or absent`;
    const w = a.estimate_weight;
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0 || w > 1000) return `${where}estimate_weight must be a number above 0 (kg)`;
    if (Number(w.toFixed(1)) !== w) return `${where}estimate_weight must have at most one decimal, as the page rounds it`;
    return null;
}

/** 在线寄件整单: {order_id, allocate_express_info} — never the 商品识别码 form, never a continue flag. */
export function onlineSingleProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    if ('sku_identify_code_info' in b) return 'sku_identify_code_info is the 商品识别码 form (69码 / SN码 / IMEI): not built';
    if (typeof b.order_id !== 'string' || !ID.test(b.order_id)) return 'order_id must be the order\'s package id';
    return allocateProblem(b.allocate_express_info, '');
}

/** 在线寄件拆单: {order_id, split_infos: [{allocate_express_info, sku_ids}]}, every SKU in one part. */
export function onlineSplitProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    if (typeof b.order_id !== 'string' || !ID.test(b.order_id)) return 'order_id must be the order\'s package id';
    const list = b.split_infos;
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_WAYBILLS) return `split_infos must be a list of 1 to ${MAX_WAYBILLS} parts`;
    const skus = new Set();
    for (const [i, p] of list.entries()) {
        const where = `split_infos[${i}]: `;
        if (!isObject(p)) return `${where}a part must be an object`;
        const f = flagProblem(p);
        if (f) return `${where}${f}`;
        const extra = Object.keys(p).filter((k) => !['allocate_express_info', 'sku_ids'].includes(k));
        if (extra.length) return `${where}the part carries ${extra.join(', ')}: the page's part is allocate_express_info and sku_ids`;
        const problem = allocateProblem(p.allocate_express_info, where);
        if (problem) return problem;
        if (!Array.isArray(p.sku_ids) || p.sku_ids.length < 1 || p.sku_ids.length > MAX_SKUS || p.sku_ids.some((x) => typeof x !== 'string' || !ID.test(x))) return `${where}sku_ids must be a list of 1 to ${MAX_SKUS} SKU ids`;
        for (const id of p.sku_ids) {
            if (skus.has(id)) return `SKU ${id} is in two parts (or twice in one): a SKU goes in one part`;
            skus.add(id);
        }
    }
    return null;
}

/** 在线寄件合并: {order_ids (2 to 10), allocate_express_info}. */
export function onlineMergeProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    const ids = idListProblem(b.order_ids, 'order_ids', { min: MERGE_MIN_ORDERS, max: MERGE_MAX_ORDERS });
    if (ids) return ids;
    return allocateProblem(b.allocate_express_info, '');
}

/** 补发 (camelCase on the wire): the order, the seller, 1 to 10 waybills each with 1 or more SKUs of a whole quantity, requestFrom 1; no confirmDelivery. */
export function supplementProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    if (typeof b.orderId !== 'string' || !ID.test(b.orderId)) return 'orderId must be the order\'s package id';
    if (!nonEmptyText(b.sellerId)) return 'sellerId must be the seller\'s id (a text; the order\'s own seller)';
    if (b.requestFrom !== 1) return 'requestFrom must be 1, as the page sends it';
    const list = b.supplementPackageList;
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_WAYBILLS) return `supplementPackageList must be a list of 1 to ${MAX_WAYBILLS} waybills`;
    const numbers = new Set();
    for (const [i, w] of list.entries()) {
        const where = `supplementPackageList[${i}]: `;
        if (!isObject(w)) return `${where}a waybill must be an object`;
        const f = flagProblem(w);
        if (f) return `${where}${f}`;
        const extra = Object.keys(w).filter((k) => !['expressCompanyCode', 'expressNo', 'supplementSkuList'].includes(k));
        if (extra.length) return `${where}the waybill carries ${extra.join(', ')}: the page's waybill is expressCompanyCode, expressNo and supplementSkuList`;
        const problem = waybillProblem(w.expressCompanyCode, w.expressNo, where, ['expressCompanyCode', 'expressNo']);
        if (problem) return problem;
        const key = JSON.stringify([w.expressCompanyCode, w.expressNo]);
        if (numbers.has(key)) return `${where}the same carrier and waybill number as another entry: list a waybill once, with all its SKUs`;
        numbers.add(key);
        const skus = w.supplementSkuList;
        if (!Array.isArray(skus) || skus.length < 1 || skus.length > MAX_SKUS) return `${where}supplementSkuList must be a list of 1 to ${MAX_SKUS} SKUs`;
        const ids = new Set();
        for (const s of skus) {
            if (!isObject(s)) return `${where}a SKU entry must be an object`;
            const extraSku = Object.keys(s).filter((k) => !['skuId', 'quantity'].includes(k));
            if (extraSku.length) return `${where}a SKU entry carries ${extraSku.join(', ')}: the page's entry is skuId and quantity`;
            if (typeof s.skuId !== 'string' || !ID.test(s.skuId)) return `${where}skuId must be a SKU id`;
            if (!Number.isSafeInteger(s.quantity) || s.quantity < 1) return `${where}quantity of ${s.skuId} must be a whole number of 1 or more`;
            if (ids.has(s.skuId)) return `${where}the SKU ${s.skuId} is on this waybill twice`;
            ids.add(s.skuId);
        }
    }
    return null;
}

/** 重发: the order, one of the two forms with exactly its own keys, the old waybill when stated, and whether the old pickup order is cancelled — never a continue flag. */
export function reshipProblem(b) {
    const flag = flagProblem(b);
    if (flag) return flag;
    if (typeof b.order_id !== 'string' || !ID.test(b.order_id)) return 'order_id must be the order\'s package id';
    if (typeof b.need_cancel_old_pick_up_order !== 'boolean') return 'need_cancel_old_pick_up_order must be true or false';
    if ('old_express_code' in b && (typeof b.old_express_code !== 'string' || !CARRIER.test(b.old_express_code))) return 'old_express_code must be a carrier code, or absent';
    if ('old_express_no' in b && (typeof b.old_express_no !== 'string' || b.old_express_no === '' || /\s/u.test(b.old_express_no) || characters(b.old_express_no) > NUMBER_MAX_CHARS)) {
        return 'old_express_no must be a waybill number (no spaces), or absent';
    }
    if (b.resend_type === 'ONLINE_ORDER') {
        const own = ['self_delivery_express_no', 'self_delivery_company_code', 'self_delivery_company_name'].filter((k) => k in b);
        if (own.length) return `${own.join(', ')} belong to the SELF_DELIVERY form; ONLINE_ORDER carries resend_info`;
        const r = b.resend_info;
        if (!isObject(r)) return 'resend_info must be {allocate_express_info, sku_ids}';
        const extra = Object.keys(r).filter((k) => !['allocate_express_info', 'sku_ids'].includes(k));
        if (extra.length) return `resend_info carries ${extra.join(', ')}: the page's is allocate_express_info and sku_ids`;
        const problem = allocateProblem(r.allocate_express_info, 'resend_info: ');
        if (problem) return problem;
        const ids = idListProblem(r.sku_ids, 'resend_info.sku_ids', { min: 1, max: MAX_SKUS });
        return ids;
    }
    if (b.resend_type === 'SELF_DELIVERY') {
        if ('resend_info' in b) return 'resend_info belongs to the ONLINE_ORDER form; SELF_DELIVERY carries the seller\'s own waybill';
        const problem = waybillProblem(b.self_delivery_company_code, b.self_delivery_express_no, '', ['self_delivery_company_code', 'self_delivery_express_no']);
        if (problem) return problem;
        if (typeof b.self_delivery_company_name !== 'string') return 'self_delivery_company_name must be a text (the carrier\'s name from the platform\'s list)';
        return null;
    }
    return 'resend_type must be ONLINE_ORDER or SELF_DELIVERY';
}

// ═══════════════════════════ judgements (one per form) ═══════════════════════════

/**
 * 虚拟充值发货: the page's `toDelivery` branch (5471 @4137) for an order whose logistics_type is 52. It sends the order id and the fixed content after a confirm dialog («请确认已完成充值再发货»);
 * it asks nothing else. This tool adds the gates every shipment of the family has (status, logistics, tags, the server's can_ship …) and reads the order's pending 未发货仅退款 applications
 * (the page does not for this form; the platform rejects them all the same when the order ships).
 * Returns { conflict, order } | { atDesired: true, order } | { ready: true, order, shipIds, deliveryPackageId }.
 */
export function judgeVirtual({ order }) {
    const all = order.deliveries.flatMap((d) => d.skus.map((s) => ({ skuId: s.skuId, companyCode: NO_LOGISTICS_CODE, expressNo: VIRTUAL_CONTENT })));
    // the order may already be as wanted (a repeated run, a lost answer): decided before the status gate, which an order shipped by now would fail
    if (allShippedAs(order.deliveries, all)) return { atDesired: true, order };
    const conflict = commonConflict(order, { form: 'virtual' });
    if (conflict) return { conflict, order };
    const { packages, skus } = unshippedOf(order);
    if (packages.length === 0 || skus.length === 0) {
        return { conflict: `no delivery package of this order has an un-shipped SKU (status ${UNSHIPPED_DELIVERY_STATUS.join(' / ')}); the order is ${describeStatus(order)} and the page has nothing to offer`, order };
    }
    if (packages.length > 1) {
        return { conflict: `${packages.length} delivery packages of this order are un-shipped (${packages.map((d) => d.id).join(', ')}): the virtual flow sends the order's id only, so which one ships is not known — not built`, order };
    }
    const blocked = skuConflict(skus);
    if (blocked) return { conflict: blocked, order };
    return { ready: true, order, shipIds: skus.map((s) => s.skuId), deliveryPackageId: packages[0].id };
}

/** What a read-back must show after a 虚拟充值 shipment: every SKU sent, shipped under selfdelivery with the fixed content (by digest). */
export const requestedVirtual = (shipIds) => Object.fromEntries(shipIds.map((id) => [id, shippedWith(NO_LOGISTICS_CODE, VIRTUAL_CONTENT)]));

/** The way back, as a hint: none — no page revokes a shipment, and the content of a 虚拟充值 shipment is changed only in the page's 修改运单 (order-express-set does not build selfdelivery). */
export const virtualUndoHint = () => 'a shipment cannot be revoked (no page has such a call): the buyer already sees 充值成功; only the 修改运单 of the page changes a 无物流发货 content '
    + '(order-express-set does not build the selfdelivery form), and the recharge itself was made outside this tool';

/**
 * 合并发货, stage 1 — the named orders as they are read: already shipped as asked, or each one the page would ship, or the first reason it would not. The group (stage 2,
 * judgeMergeGroup) is the platform's; the pending applications (stage 3) and the carrier list (stage 4) are read after this passes.
 * `want` is { companyCode, expressNo }. Returns { atDesired: true } | { conflict } | { ready: true, perOrder: [{ packageId, shipIds, leftover }] }.
 */
export function judgeMergeOrders({ orders, want }) {
    const wantedOf = (o) => o.deliveries.flatMap((d) => d.skus.map((s) => ({ skuId: s.skuId, companyCode: want.companyCode, expressNo: want.expressNo })));
    // every SKU of every order already shows this waybill (a repeated run, a lost answer): decided before the gates, which an order shipped by now would fail
    if (orders.every((o) => allShippedAs(o.deliveries, wantedOf(o)))) return { atDesired: true };
    const perOrder = [];
    for (const o of orders) {
        const conflict = commonConflict(o, { form: 'merge', label: o.packageId });
        if (conflict) return { conflict };
        const { packages, skus } = unshippedOf(o);
        if (packages.length === 0 || skus.length === 0) {
            return { conflict: `${o.packageId}: no delivery package of this order has an un-shipped SKU (status ${UNSHIPPED_DELIVERY_STATUS.join(' / ')}); the order is ${describeStatus(o)}` };
        }
        const blocked = skuConflict(skus, { label: o.packageId });
        if (blocked) return { conflict: blocked };
        perOrder.push({ packageId: o.packageId, shipIds: skus.map((s) => s.skuId), status: o.status });
    }
    return { ready: true, perOrder };
}

/** What a read-back must show after a merge shipment: each order 已发货待签收 (6: whole orders are shipped) and each SKU sent under the waybill (by digest). Keys are `<order>/…`. */
export function requestedMerge(perOrder, want) {
    const out = {};
    for (const p of perOrder) {
        out[`${p.packageId}/orderStatus`] = SHIPPED_STATUS;
        for (const id of p.shipIds) out[`${p.packageId}/${id}`] = shippedWith(want.companyCode, want.expressNo);
    }
    return out;
}

/** The way back: no page revokes a shipment; a wrong waybill is corrected order by order with order-express-set (named once the delivery packages are known). */
export function mergeUndoHint({ packageIds, deliveryPackages }) {
    const head = 'a shipment cannot be revoked (no page has such a call): the buyer already sees it';
    const lines = packageIds.map((id) => {
        const dps = deliveryPackages?.[id] ?? [];
        return dps.length
            ? dps.map((dp) => `xhs order-express-set --package-id ${shellWord(id)} --delivery-package-id ${shellWord(dp)} --express-company-code <carrier> --express-no <number> --execute`).join('   or   ')
            : `xhs order-express-set --package-id ${shellWord(id)} --delivery-package-id <"xhs order --package-id ${shellWord(id)}" shows it> --express-company-code <carrier> --express-no <number> --execute`;
    });
    return `${head}; a wrong waybill is corrected order by order: ${lines.join(' ; ')}`;
}

/**
 * 补发: the page's own rules, from the detail the drawer reads. The button is the server's `support_supplement` (a field the platform states: absent is a changed answer, not a "no"); a card
 * order that is shipped or partly shipped hides it (7944 `ey`); each waybill names SKUs of the order and a whole quantity from 1 up to what was bought (the drawer clamps to skuQuantity).
 * `waybills` are parseSupplementWaybills'. Returns { conflict } | { atDesired: true } | { ready: true, sellerId, before }.
 */
export function judgeSupplement({ order, waybills }) {
    // every waybill already shows as a supplement package of this order (a repeated run, a lost answer): nothing is sent a second time — a part of them is a conflict, never "send the rest"
    const present = waybills.map((w) => (order.supplements ?? []).some((r) => r.companyCode === w.companyCode && r.expressNo === w.expressNo));
    if (present.every(Boolean)) return { atDesired: true };
    if (present.some(Boolean)) {
        return { conflict: `${present.filter(Boolean).length} of the ${waybills.length} waybills already show as supplement packages of this order: sending the whole request again would supplement them twice` };
    }
    if (order.supportSupplement === null) throw changed('订单详情: support_supplement is not stated; whether the platform offers 补发 for this order is not known');
    if (order.supportSupplement !== true) return { conflict: 'the platform does not offer 补发 for this order (support_supplement is false: the page shows no 补发 button)' };
    if (hasTag(order, TAG_VIRTUAL_COUPON) && [PART_STATUS, SHIPPED_STATUS].includes(order.status)) {
        return { conflict: '卡券订单仅支持三方系统发货: a card order that is shipped or partly shipped has no 补发 on the page' };
    }
    if (order.sellerId === null) throw changed('订单详情: seller_id is not stated; the request\'s sellerId is the order\'s own seller');
    if (order.skus === null || order.skus.length === 0) throw changed('订单详情: skus is not stated; the SKUs the 补发 may name (and how many were bought) are not known');
    for (const w of waybills) {
        for (const s of w.skus) {
            const own = order.skus.find((x) => x.skuId === s.skuId);
            if (!own) return { conflict: `${s.skuId} is not a SKU of this order (its SKUs: ${order.skus.map((x) => x.skuId).join(', ')})` };
            if (own.quantity === null) throw changed(`订单详情: the SKU ${s.skuId} has no sku_quantity; the 补发数量 limit is not known`);
            if (s.quantity > own.quantity) return { conflict: `${s.skuId}: ${s.quantity} pieces asked, the order bought ${own.quantity}: the page's 补发数量 takes at most what was bought (件)` };
        }
    }
    return { ready: true, sellerId: order.sellerId, before: order.supplementCount ?? 0 };
}

/**
 * What a read-back must show after a supplement: the order lists one more supplement package per waybill, and — when its rows state the carrier and number — each waybill among them (by
 * digest). Whether a waybill is one package is the page code's reading ("追加新运单发货"), not seen on the platform: a different count is reported as read back differently, not as failed.
 */
export function requestedSupplement({ before, waybills }) {
    const out = { supplementPackages: before + waybills.length };
    waybills.forEach((w, i) => { out[`waybill${i + 1}`] = { companyCode: w.companyCode, expressNoDigest: numberDigest(w.expressNo) }; });
    return out;
}
export function observedSupplement({ order, waybills }) {
    const out = {};
    if (order.supplementCount !== null) out.supplementPackages = order.supplementCount;
    waybills.forEach((w, i) => {
        const row = (order.supplements ?? []).find((r) => r.companyCode === w.companyCode && r.expressNo !== null && numberDigest(r.expressNo) === numberDigest(w.expressNo));
        if (row) out[`waybill${i + 1}`] = { companyCode: row.companyCode, expressNoDigest: numberDigest(row.expressNo) };
        else if ((order.supplements ?? []).some((r) => r.expressNo !== null)) out[`waybill${i + 1}`] = { companyCode: null, expressNoDigest: null };
    });
    return out;
}

/** The way back: none — the buyer is notified and no page has a call that takes a supplement back; a wrong waybill can only be fixed in the page's 修改运单 if it offers it for a supplement. */
export const supplementUndoHint = () => 'a supplement cannot be taken back (no page has such a call): the platform has already told the buyer; nothing here undoes it';

// ═══════════════════════════ 在线寄件: what is asked, what the order allows ═══════════════════════════

/**
 * The parcels asked for. `skus` is one parcel of those SKUs; `parts` (repeatable `<sku,sku>[:<weight>]`) is one parcel each; neither is one parcel of every SKU not shipped yet.
 * `weight` is the default weight (kg). Each SKU goes in one parcel. Returns [{ skuIds: string[] | null, weight }].
 */
export function parseOnlineParts({ skus, parts, weight }) {
    // a default weight that is given is checked either way; it is NEEDED by a parcel that does not carry its own (so --part a:1 --part b:1.5 needs no --weight)
    const stated = weight === undefined ? undefined : checkWeight(weight);
    const w = () => stated ?? checkWeight(undefined);
    const hasSkus = Array.isArray(skus) && skus.length > 0;
    const hasParts = Array.isArray(parts) && parts.length > 0;
    if (hasSkus && hasParts) throw usageError('--skus is ONE parcel of those SKUs; --part is one parcel each: give one of them');
    if (hasSkus) return [{ skuIds: checkIdList(skus, { flag: '--skus', min: 1, max: MAX_SKUS, what: 'SKU id' }), weight: w() }];
    if (!hasParts) return [{ skuIds: null, weight: w() }];
    if (parts.length > MAX_WAYBILLS) throw usageError(`--part has ${parts.length} parcels; at most ${MAX_WAYBILLS}`);
    const seen = new Set();
    return parts.map((raw, i) => {
        const where = `--part #${i + 1}`;
        const text = String(raw).trim();
        const colon = text.lastIndexOf(':');
        const ids = (colon < 0 ? text : text.slice(0, colon)).split(',').map((s) => s.trim());
        const own = colon < 0 ? w() : checkWeight(text.slice(colon + 1), `${where} weight`);
        const skuIds = checkIdList(ids, { flag: `${where} SKUs`, min: 1, max: MAX_SKUS, what: 'SKU id' });
        for (const id of skuIds) {
            if (seen.has(id)) throw usageError(`the SKU ${id} is in two parcels of --part: a SKU goes in one parcel`);
            seen.add(id);
        }
        return { skuIds, weight: own };
    });
}

/** The form the options name: one parcel of every SKU left is 整单; a SKU list or several parcels is 拆单 (and so is a merge of orders, which is its own write). */
export const onlineFormOf = (parts) => (parts.length === 1 && parts[0].skuIds === null ? 'single' : 'split');

/** The online form's own gate on top of the common ones: the platform's forbid_online_pickup_delivery (a field it states) and the seller id the services read carries. */
function onlineConflict(order, label = null) {
    const who = label ? `${label}: ` : '';
    if (order.forbidOnlinePickup === null) throw changed(`订单详情: ${who}forbid_online_pickup_delivery is not stated; whether the platform lets this order be picked up (在线寄件) is not known`);
    if (order.forbidOnlinePickup === true) return `${who}the platform forbids 在线寄件 for this order (forbid_online_pickup_delivery is true: the page shows no 在线寄件 button)`;
    if (order.sellerId === null) throw changed(`订单详情: ${who}seller_id is not stated; the services read carries the order's own seller`);
    return null;
}

/**
 * 在线寄件整单 / 拆单, stage 1: the order and the parcels asked for. Returns
 *   { conflict }                                  the page's own gate or a fact read — nothing is sent
 *   { ready: true, form, deliveryPackageId, goodsIds, parts: [{ skuIds, weight }], shipIds, leftIds }
 * `form` is what the options name (single → single_online_delivery, split → split_online_delivery); an order that would make the page choose the other is refused with what to say instead.
 */
export function judgeOnlineOrder({ order, parts }) {
    const conflict = commonConflict(order, { form: 'online' }) ?? onlineConflict(order);
    if (conflict) return { conflict };
    const { packages } = unshippedOf(order);
    if (packages.length === 0) return { conflict: `no delivery package of this order is un-shipped (status ${UNSHIPPED_DELIVERY_STATUS.join(' / ')}); the order is ${describeStatus(order)} and the page has nothing to offer` };
    if (packages.length > 1) return { conflict: `${packages.length} delivery packages of this order are un-shipped (${packages.map((d) => d.id).join(', ')}): the page ships only the first; an order like that is not built here` };
    const [open] = packages;
    if (open.skus.length === 0) return { conflict: `the un-shipped delivery package ${open.id} lists no SKUs: there is nothing to ship` };
    const goodsIds = open.skus.map((s) => s.skuId);
    const bySku = new Map(open.skus.map((s) => [s.skuId, s]));
    const wanted = parts.flatMap((p) => p.skuIds ?? goodsIds);
    const outside = wanted.filter((id) => !bySku.has(id));
    if (outside.length) {
        return { conflict: `${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not in the un-shipped delivery package (its SKUs: ${goodsIds.join(', ')}); a SKU already shipped, or not of this order, cannot be sent again` };
    }
    const blocked = skuConflict([...new Set(wanted)].map((id) => bySku.get(id)), { hint: parts.some((p) => p.skuIds === null) ? ' — name the SKUs that can be shipped (--skus or --part) to ship those only' : '' });
    if (blocked) return { conflict: blocked };
    const resolved = parts.map((p) => ({ ...p, skuIds: p.skuIds ?? goodsIds }));
    const shipIds = resolved.flatMap((p) => p.skuIds);
    // the page's choice (7593 @125500): one parcel that carries every SKU left and the order is not 部分发货 is 整单, anything else 拆单 — the options name the form, and the registered write follows it
    const pageForm = resolved.length === 1 && shipIds.length === goodsIds.length && order.status !== PART_STATUS ? 'single' : 'split';
    const form = onlineFormOf(parts);
    if (pageForm !== form) {
        if (form === 'single') return { conflict: `this order is ${describeStatus(order)}: the page ships what is left of it with the 拆单 form — name the SKUs that are left with --skus (${goodsIds.join(', ')})` };
        return { conflict: `${shipIds.length === 1 ? 'that SKU is' : 'those SKUs are'} all the order has not shipped yet, in one parcel: the page sends that as 整单 — say it without --skus` };
    }
    return { ready: true, form, deliveryPackageId: open.id, goodsIds, parts: resolved, shipIds, leftIds: goodsIds.filter((id) => !shipIds.includes(id)) };
}

/**
 * 在线寄件合并, stage 1: every named order the page would pick up. Privacy orders (PRIVACY_ENCRYPTED) are skipped by the platform's batch (the page: 暂不支持批量在线寄件) — refused here.
 * Returns { conflict } | { ready: true, perOrder: [{ packageId, shipIds, status }] }.
 */
export function judgeOnlineMerge({ orders }) {
    const perOrder = [];
    for (const o of orders) {
        const conflict = commonConflict(o, { form: 'online', label: o.packageId }) ?? onlineConflict(o, o.packageId);
        if (conflict) return { conflict };
        if (isPrivacy(o)) return { conflict: `${o.packageId}: a 隐私订单 (${TAG_PRIVACY}) is skipped by the platform's merged pickup (the page: 暂不支持批量在线寄件，请单独发货): ship it on its own` };
        const { packages, skus } = unshippedOf(o);
        if (packages.length === 0 || skus.length === 0) return { conflict: `${o.packageId}: no delivery package of this order has an un-shipped SKU; the order is ${describeStatus(o)}` };
        const blocked = skuConflict(skus, { label: o.packageId });
        if (blocked) return { conflict: blocked };
        perOrder.push({ packageId: o.packageId, shipIds: skus.map((s) => s.skuId), status: o.status });
    }
    return { ready: true, perOrder };
}

/** The sender address of the form: the record named by --sender-address-id, or the only one. The page picks the first of the list (default-checked-first); this tool does not guess between several. */
export function chooseAddress(rows, wantedId) {
    if (rows.length === 0) return { conflict: 'the platform lists no 发货地址 for the shop (the page asks for one: 请选择发货地址)' };
    if (wantedId !== undefined) {
        const a = rows.find((r) => r.recordId === String(wantedId));
        return a ? { address: a } : { conflict: `--sender-address-id ${wantedId} is not one of the shop's 发货地址 records (they are: ${rows.map((r) => r.recordId).join(', ')})` };
    }
    if (rows.length === 1) return { address: rows[0] };
    const defaults = rows.filter((r) => r.deliveryDefault).map((r) => r.recordId);
    return { conflict: `the shop has ${rows.length} 发货地址 records (${rows.map((r) => r.recordId).join(', ')}; 发货默认: ${defaults.length ? defaults.join(', ') : 'none'}): the page takes the first, this tool does not guess — name one with --sender-address-id` };
}

/** Service, slot and weight for one parcel: the service the option names, within its own weight limit, at a slot it lists. */
export function resolveParcel({ services, serviceWant, day, hours, weight }) {
    const chosen = chooseService(services, serviceWant);
    if (chosen.conflict) return chosen;
    const heavy = weightConflict(chosen.service, weight);
    if (heavy) return { conflict: heavy };
    const slot = chooseSlot(chosen.service, day, hours);
    if (slot.conflict) return slot;
    return { service: chosen.service, slot: slot.slot, weight };
}

/** The pickup orders that a send created: rows of the business number(s) (or of the named orders, for a merged pickup) whose order number was not there before, and are not cancelled. */
export function newPickups({ before, after, businessNos, orderIds }) {
    const was = new Set(before.map((r) => `${r.businessNo}/${r.orderNo}`));
    const mine = (r) => businessNos.includes(r.businessNo) || r.bizNos.some((id) => orderIds.includes(id));
    return after.filter((r) => mine(r) && !was.has(`${r.businessNo}/${r.orderNo}`) && r.status !== PICKUP_CANCELLED);
}

/** The way back: cancel the pickup order(s) before the courier takes the parcel (pickup-cancel, named once the pickup order is known); the order stays 已发货. */
export function onlineUndoHint({ pickups }) {
    const head = 'the order is already 已发货 (a pickup order was created) and no page revokes that; before the courier takes the parcel the pickup order can be cancelled — the order then keeps its status and a waybill that is not the carrier\'s';
    if (!Array.isArray(pickups) || pickups.length === 0) {
        return `${head}: xhs pickup-cancel --business-no <the order's number> --pickup-order-no <the 寄件单号 of "xhs shipping --tab online-send"> --execute`;
    }
    return `${head}: ${pickups.map((p) => `xhs pickup-cancel --business-no ${shellWord(p.businessNo)} --pickup-order-no ${shellWord(p.orderNo)} --execute`).join('   or   ')}`;
}

/** What the page's money note says, as the result carries it: the fee is the carrier's, quoted in 元 as the page prints it, taken from the shop balance after the pickup. */
export const FEE_NOTE = '运费在包裹被揽收后从店铺余额自动扣（页面：请保证店铺余额充足）；发货后 24h 未揽收构成揽收超时违规。The quote is what the page prints with ¥ and two decimals (元, the page code\'s reading, not reconciled with a charge).';

// ═══════════════════════════ 重发 ═══════════════════════════

/**
 * 重发 / 取消并重发, the pickup order being replaced. The page offers 取消并重发 on a pickup order that is 已创建 / 已分配 (1 / 2: `needCancelOldPickUpOrder` true) and 重新发货 on one that is
 * 已取消 (998: false), and only when the platform says `allow_resend` (the flag is the server's: absent is a changed answer, never "allowed"). A parcel the courier has taken (3 / 4) has
 * neither. The old waybill the body carries is the pickup order's own (carrier and number), and a pickup order that already holds the SKUs (another booking of the same SKUs) is a
 * conflict — a second 重新发货 would book a second courier. Returns { conflict } | { ready: true, target, cancelOld, others }.
 */
export function judgeReship({ rows, businessNo, pickupOrderNo }) {
    const mine = rows.filter((r) => r.businessNo === businessNo);
    const says = (r) => `${r.orderNo}: ${r.statusDesc ?? 'status'} (${r.status})`;
    if (mine.length === 0) {
        return { conflict: `no pickup order of business number ${businessNo} was found in the 在线寄件 list (the page's window: the last 6 months; ${rows.length} pickup order(s) read): 重发 is a row action of that list` };
    }
    const offered = (r) => PICKUP_ACTIVE.includes(r.status) || r.status === PICKUP_CANCELLED;
    let target;
    if (pickupOrderNo !== undefined) {
        target = mine.find((r) => r.orderNo === pickupOrderNo);
        if (!target) return { conflict: `${pickupOrderNo} is not a pickup order of business number ${businessNo} (they are: ${mine.map(says).join('; ')})` };
    } else {
        const ok = mine.filter((r) => offered(r) && r.allowResend === true);
        // the button is the server's `allow_resend`: a pickup order that is in a state the page offers but does not state it is a changed answer, never "not allowed"
        const unstated = mine.find((r) => offered(r) && r.allowResend === null);
        if (ok.length === 0 && unstated) throw changed(`the pickup order ${unstated.orderNo}: extend_fields.allow_resend is not stated; whether the platform lets it be sent again is not known`);
        if (ok.length === 0) {
            return { conflict: `none of the ${mine.length} pickup order(s) of ${businessNo} can be sent again (${mine.map(says).join('; ')}): the page offers 取消并重发 for 1 / 2 and 重新发货 for 998, and only when the platform says allow_resend` };
        }
        if (ok.length > 1) return { conflict: `${ok.length} pickup orders of ${businessNo} can be sent again (${ok.map(says).join('; ')}): name one with --pickup-order-no` };
        [target] = ok;
    }
    if (!offered(target)) {
        return { conflict: `the pickup order ${target.orderNo} is ${target.statusDesc ?? 'in a state'} (${target.status}): the page offers 取消并重发 only before the courier takes the parcel (1 / 2) and 重新发货 after it was cancelled (998)` };
    }
    if (target.allowResend === null) throw changed(`the pickup order ${target.orderNo}: extend_fields.allow_resend is not stated; whether the platform lets it be sent again is not known`);
    if (target.allowResend !== true) return { conflict: `the platform does not allow 重发 for the pickup order ${target.orderNo} (allow_resend is false: the page shows neither button)` };
    if (target.companyCode === null || target.expressNo === null) {
        throw changed(`the pickup order ${target.orderNo} states no carrier or waybill number: the page's body carries the old ones from the pickup order, and there is none to carry`);
    }
    const others = mine.filter((r) => r.orderNo !== target.orderNo && r.status !== PICKUP_CANCELLED && r.skuIds.some((id) => target.skuIds.includes(id)));
    if (others.length) {
        return { conflict: `the pickup order ${others[0].orderNo} (${others[0].statusDesc ?? 'status'} ${others[0].status}) already holds ${target.skuIds.filter((id) => others[0].skuIds.includes(id)).join(', ')} of the SKUs of ${target.orderNo}: a 重发 would book a second courier for them` };
    }
    return { ready: true, target, cancelOld: PICKUP_ACTIVE.includes(target.status), others: mine.filter((r) => r.orderNo !== target.orderNo) };
}

/**
 * What a read-back must show after a 重发: the old pickup order 已取消 when it was cancelled by it, and — ONLINE_ORDER — one new pickup order; — SELF_DELIVERY — each SKU shipped with the
 * seller's own waybill (by digest; whether the platform writes it onto the SKUs is the page code's reading, not seen).
 */
export function requestedReship({ mode, cancelOld, skuIds, companyCode, expressNo }) {
    const out = {};
    if (cancelOld) out.oldPickupStatus = PICKUP_CANCELLED;
    if (mode === 'online') out.newPickupOrders = 1;
    else for (const id of skuIds) out[id] = shippedWith(companyCode, expressNo);
    return out;
}

/** The way back: none — the old waybill is cancelled by the platform on success. A new booking can be cancelled before the courier takes the parcel (pickup-cancel). */
export function reshipUndoHint({ pickups }) {
    const head = 'a 重发 cannot be taken back: the platform cancels the old waybill when it succeeds (the page: 重新发货成功后系统将取消原发货运单)';
    if (!Array.isArray(pickups) || pickups.length === 0) return head;
    return `${head}; the NEW booking can be cancelled before the courier takes the parcel: ${pickups.map((p) => `xhs pickup-cancel --business-no ${shellWord(p.businessNo)} --pickup-order-no ${shellWord(p.orderNo)} --execute`).join('   or   ')}`;
}
