// 运费险 / 运费宝 (退货包运费): whether the shop has the service, what it would cost, and the policy of one package. Pure — no browser, no network.
// Read only: switching the service (POST freight_insurance/switch — a write, page code orders 54871 `switchFreightInsurance`) is neither built nor registered.
//
// Requests and where they come from:
//   GET fulfillment-data/carraige_insurance ?package_id & need_seller_carriage_insurance_enabled=true     (the platform's spelling)
//        the 售后详情 page's 运费宝 module (fulfillmentaftersaleark, live capture 2026-09-29, domain `fetchFreightData`: getCarraigeInsurance({packageId,
//        needSellerCarriageInsuranceEnabled: true}) → insurance, sellerCarriageInsuranceEnabled) and the 订单详情 card (fulfillmentorderark chunk 3304: the same path with {packageId}).
//        → {seller_carriage_insurance_enabled, insurance?}
//   GET fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2 | get_activity_data | fulfillment-data/premium
//        the service methods getFreightInsuranceStatus / getSellerFreightData / getFreightPremium of the order and warehouse frontends (module 54871 / 33799, the API tables
//        GET_FREIGHT_INSURANCE / GET_FREIGHT_DATA / GET_FREIGHT_PREMIUM). The 运费宝 page that calls them (/app-order/freightService) is not in the downloaded bundles, so they have
//        no call site and no known parameters: they answered without any (premium: with the page's cache-buster `t`).
//   POST fulfillment/order/detail {package_id}   the package must exist before "it has no policy" can be said (see below)
//
// THE TRAP. carraige_insurance answers an unknown package id exactly like a package without a policy ({seller_carriage_insurance_enabled: false}, checked 2026-10-13 with a
// package id that does not exist), so the absence of `insurance` is not "this package has none" on its own: the command reads the package's order first and only then asks.

import { changed, isObject, boolOf, listOf, numberOf, objectOf, optional, stamp, stringOf, unknownKeys, updateStamp } from './fulfillment-common.mjs';

export const INSURANCE_APP = 'fulfillmentorderark';
export const LOOKUP_APP = 'fulfillmentaftersaleark';

export const INSURANCE_PATHS = Object.freeze({
    shop: 'edith:/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2',
    activity: 'edith:/fulfillment-data/freight_insurance/get_activity_data',
    premium: 'edith:/fulfillment-data/premium',
    lookup: 'edith:/fulfillment-data/carraige_insurance',
    orderDetail: 'edith:/fulfillment/order/detail',
});

/** The page's own query: packageId, then needSellerCarriageInsuranceEnabled: true (aftersale detail), in snake_case as the request layer sends them. */
export const lookupQuery = (packageId) => ({ package_id: packageId, need_seller_carriage_insurance_enabled: true });
/** The order detail body the `order` command sends. */
export const orderDetailBody = (packageId) => ({ package_id: packageId });

/** The platform's answer for a package it does not know: HTTP 200, code 1132001, success false, these words (seen 2026-10-13). */
export const ORDER_NOT_FOUND = Object.freeze({ message: '未找到订单信息。', code: 1132001, httpStatus: 200 });

/** Package ids as the order lists print them: P and digits. A shape check only — whether the package exists is the platform's answer. */
export const PACKAGE_ID = /^P\d{10,24}$/;

// ── the shop ──

const SHOP_KNOWN = ['carriage_insurance_enabled', 'finance_balance_fen', 'itemOpenCount', 'item_open_count', 'insurance_update_time'];

/** get_seller_carriage_insurance_v2: {seller_carriage_insurance: {carriage_insurance_enabled, finance_balance_fen, itemOpenCount, insurance_update_time}}. */
export function readShopInsurance(data, now) {
    const what = '运费险 get_seller_carriage_insurance_v2';
    const d = objectOf(data, what);
    const s = objectOf(d.seller_carriage_insurance, `${what}: seller_carriage_insurance`);
    const out = { enabled: boolOf(s, 'carriage_insurance_enabled', `${what}: seller_carriage_insurance`), financeBalanceFen: numberOf(s, 'finance_balance_fen', `${what}: seller_carriage_insurance`) };
    const count = optional(s, 'itemOpenCount', 'number', what) ?? optional(s, 'item_open_count', 'number', what);
    if (count !== undefined) out.openItemCount = count;
    const upd = optional(s, 'insurance_update_time', 'number', what);
    if (upd !== undefined) out.updateTime = updateStamp(upd, now);
    const others = unknownKeys(s, SHOP_KNOWN);
    const top = unknownKeys(d, ['seller_carriage_insurance']);
    return { ...out, ...(others.length ? { otherFields: others } : {}), ...(top.length ? { otherAnswerFields: top } : {}) };
}

const ACTIVITY_KNOWN = ['id', 'name', 'status', 'startTime', 'endTime', 'discountDay', 'discount', 'activityType', 'priority', 'privilegeKey', 'sellerPoolId', 'createTime', 'updateTime', 'carriageInsuranceExtraAttr'];
const PREMIUM_KNOWN = ['red_premium', 'red_origin_premium', 'economy_premium', 'economy_origin_premium', 'valid_types', 'enable_risk_rate_premium', 'applicableActivityList'];

/**
 * premium: the quote the platform gives the shop — four numbers named red_premium / red_origin_premium / economy_premium / economy_origin_premium, the types it is valid for and the
 * subsidy activities that apply. The unit of the four numbers is not stated anywhere the page code shows for this endpoint (a POLICY's redPremium is divided by 100 and printed as
 * 元, which would make a quote of 250 a ¥2.50 premium — not confirmed for this quote), so they are passed through as numbers.
 */
export function readPremium(data) {
    const what = '运费险 premium';
    const d = objectOf(data, what);
    const out = { redPremium: numberOf(d, 'red_premium', what) };
    for (const [key, name] of [['red_origin_premium', 'redOriginPremium'], ['economy_premium', 'economyPremium'], ['economy_origin_premium', 'economyOriginPremium']]) {
        const v = optional(d, key, 'number', what);
        if (v !== undefined) out[name] = v;
    }
    if (d.valid_types !== undefined && d.valid_types !== null) {
        if (!Array.isArray(d.valid_types) || !d.valid_types.every((t) => typeof t === 'string')) throw changed(`${what}: valid_types is not a list of strings`);
        out.validTypes = d.valid_types;
    }
    const risk = optional(d, 'enable_risk_rate_premium', 'boolean', what);
    if (risk !== undefined) out.riskRatePremiumEnabled = risk;
    out.activities = listOf(d, 'applicableActivityList', what).map((row, i) => {
        if (!isObject(row)) throw changed(`${what}: applicableActivityList[${i}] is not an object`);
        const a = objectOf(row.activity, `${what}: applicableActivityList[${i}].activity`);
        const where = `${what}: applicableActivityList[${i}].activity`;
        const o = { id: a.id ?? null, name: stringOf(a, 'name', where) };
        for (const key of ['status', 'discountDay', 'discount', 'activityType', 'priority']) {
            const v = optional(a, key, 'number', where);
            if (v !== undefined) o[key] = v;
        }
        for (const key of ['startTime', 'endTime']) {
            const v = optional(a, key, 'number', where);
            if (v !== undefined) o[key] = stamp(v);
        }
        for (const [key, name] of [['estimatedDiscountPremium', 'estimatedDiscountPremium'], ['economyEstimatedDiscountPremium', 'economyEstimatedDiscountPremium']]) {
            const v = optional(row, key, 'number', where);
            if (v !== undefined) o[name] = v;
        }
        const aOthers = unknownKeys(a, ACTIVITY_KNOWN);
        return aOthers.length ? { ...o, otherFields: aOthers } : o;
    });
    const others = unknownKeys(d, PREMIUM_KNOWN);
    return others.length ? { ...out, otherFields: others } : out;
}

/**
 * get_activity_data: answered ok with no `data` at all on the account (code 0, success true, msg ok) — nothing to read, and nothing that says "no activity". A data object, if the
 * platform ever sends one, is reported by its field names only (no page code reads it in the downloaded bundles).
 */
export function readActivityData(data) {
    if (data === undefined || data === null) return { answered: 'ok-without-data' };
    if (isObject(data)) return { answered: 'data', fieldNames: Object.keys(data).sort() };
    throw changed('运费险 get_activity_data: the answer\'s data is neither absent nor an object');
}

// ── one package ──

/** The package must be known: fulfillment_package.package_id is the asked id (a package the platform answers for must be that package). */
export function readPackageKnown(data, packageId) {
    const d = objectOf(data, '订单 order/detail');
    const p = d.fulfillment_package;
    if (p === undefined || p === null) throw changed('订单 order/detail answered ok with no fulfillment_package; a missing package is not "found"');
    if (!isObject(p) || p.package_id !== packageId) throw changed(`订单 order/detail answered a package other than ${packageId}`);
    const out = { found: true };
    if (typeof p.status === 'number') out.orderStatus = p.status;
    if (typeof p.status_desc === 'string' && p.status_desc !== '') out.orderStatusText = p.status_desc;
    return out;
}

// the policy's statuses and types as the 售后详情 domain writes them (fulfillmentaftersaleark chunk 970, module 91253)
export const POLICY_STATUS = Object.freeze({ 1: '待生效', 2: '生效中', 3: '已赔付', 4: '赔付异常', 5: '已取消', 6: '已终止', 7: '生效异常' });
export const POLICY_TYPE = Object.freeze({ 1: 'SELLER', 2: 'PLATFORM' });

const INSURANCE_KEYS = Object.freeze({
    policyNo: ['policy_no', 'policyNo'], status: ['status'], statusName: ['status_name', 'statusName'], insuranceType: ['insurance_type', 'insuranceType'],
    effectiveDate: ['effective_date', 'effectiveDate'], giveMoneyAt: ['give_money_at', 'giveMoneyAt'], redPremium: ['red_premium', 'redPremium'],
    userIndemnity: ['user_indemnity', 'userIndemnity'], userIndemnityText: ['user_indemnity_text', 'userIndemnityText'], userPlatformIndemnity: ['user_platform_indemnity', 'userPlatformIndemnity'],
});
const INSURANCE_KNOWN = Object.values(INSURANCE_KEYS).flat();

/**
 * The policy of a package — NEVER SEEN LIVE: the account has not enabled the service, so every lookup answered {seller_carriage_insurance_enabled: false} without `insurance`.
 * Read from the page code (the 订单详情 card and the 售后详情 domain): policyNo, status (+ statusName), insuranceType (1 卖家 | 2 平台赠送), effectiveDate and giveMoneyAt (ms),
 * redPremium / userIndemnity / userPlatformIndemnity (分: the page divides them by 100 and prints 元), userIndemnityText. A field is read under its snake_case name or the
 * camelCase one (the same answers mix both); a field the reader does not know is named, never dropped silently.
 */
export function readPolicy(insurance) {
    const what = '运费险 insurance';
    if (!isObject(insurance)) throw changed(`${what} is not an object`);
    const pick = (field) => {
        for (const key of INSURANCE_KEYS[field]) if (insurance[key] !== undefined && insurance[key] !== null) return { key, value: insurance[key] };
        return null;
    };
    const num = (field) => {
        const hit = pick(field);
        if (!hit) return undefined;
        if (typeof hit.value !== 'number' || !Number.isFinite(hit.value)) throw changed(`${what}: "${hit.key}" is not a number (${typeof hit.value})`);
        return hit.value;
    };
    const str = (field) => {
        const hit = pick(field);
        if (!hit) return undefined;
        if (typeof hit.value !== 'string') throw changed(`${what}: "${hit.key}" is not a string (${typeof hit.value})`);
        return hit.value;
    };
    const out = {};
    const policyNo = str('policyNo');
    if (policyNo !== undefined) out.policyNo = policyNo;
    const status = num('status');
    if (status !== undefined) { out.status = status; out.statusLabel = POLICY_STATUS[status] ?? null; }
    const statusName = str('statusName');
    if (statusName !== undefined) out.statusName = statusName;
    const type = num('insuranceType');
    if (type !== undefined) { out.insuranceType = type; out.insuranceTypeName = POLICY_TYPE[type] ?? null; }
    for (const field of ['effectiveDate', 'giveMoneyAt']) {
        const v = num(field);
        if (v !== undefined) out[field] = stamp(v);
    }
    for (const [field, name] of [['redPremium', 'redPremiumFen'], ['userIndemnity', 'userIndemnityFen'], ['userPlatformIndemnity', 'userPlatformIndemnityFen']]) {
        const v = num(field);
        if (v !== undefined) out[name] = v;
    }
    const text = str('userIndemnityText');
    if (text !== undefined) out.userIndemnityText = text;
    const others = unknownKeys(insurance, INSURANCE_KNOWN);
    return others.length ? { ...out, otherFields: others } : out;
}

/** carraige_insurance of one package: {seller_carriage_insurance_enabled, insurance?}. The flag was asked for (need_seller_carriage_insurance_enabled), so it must be there. */
export function readLookup(data) {
    const what = '运费险 carraige_insurance';
    const d = objectOf(data, what);
    const out = { shopEnabled: boolOf(d, 'seller_carriage_insurance_enabled', what), policy: d.insurance === undefined || d.insurance === null ? null : readPolicy(d.insurance) };
    const others = unknownKeys(d, ['seller_carriage_insurance_enabled', 'insurance']);
    return others.length ? { ...out, otherFields: others } : out;
}

export const INSURANCE_UNITS = Object.freeze({
    financeBalanceFen: 'the field is named finance_balance_fen — 分 by its name; the account\'s value is 0 so no second source could confirm it',
    premium: 'redPremium / redOriginPremium / economyPremium / economyOriginPremium: the unit is not stated for this endpoint (a policy\'s redPremium is 分: the page prints it ÷ 100 as 元); passed through as numbers',
    policy: 'redPremiumFen, userIndemnityFen, userPlatformIndemnityFen: 分 (the pages divide by 100 and print 元; source: page code only — no policy was ever seen); effectiveDate and giveMoneyAt are milliseconds, shown in Beijing time',
    times: 'milliseconds since the epoch, shown in Beijing time; an insurance_update_time that is within two minutes of the request is the request time (isRequestTime) — the service was never set',
    absence: 'a package without `insurance` is "no policy" only for a package the platform knows; the platform answers an unknown package id the same way, so every package is looked up through its order first',
});
