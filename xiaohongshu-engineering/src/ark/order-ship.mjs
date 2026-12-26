// 订单 · 发货（自己联系物流：整单 / 拆包，含「无物流发货」）(fulfillmentorderark): the request of the 「发货」 drawer, the page's rules for when it may be sent, and what the order must
// look like afterwards. Pure — no browser, no network.
//
// The seller-facing button is one drawer with two requests (bundle fulfillmentorderark; offsets are into the snapshot in ~/Desktop/xiaohongshu-engineering-evidence/bundles/
// fulfillmentorderark/all). The drawer exists three times — the old order-list drawer (chunk 1361 module 24500), the standalone page order/delivery (chunk 8198 module 48068) and the
// 发货中心 drawer (chunk 7593 module 72007, `submit` @127459, scene self-logistics) — and all three build the same body:
//
//   整单  POST fulfillment/order_delivering_api         page {deliveryPackageId, packageId, deliveryGroup, expressCompanyCode, expressNo, [skuIdentifyCodeInfo], [planInfoId]}
//   拆包  POST fulfillment/order_unpack_delivering_api  page {deliveryPackageId, packageId, unpackInfos: [{expressCompanyCode, expressNo, skuIdList}], deliveryGroup, [planInfoId]}
//
// Both go through the orders wrapper (module 85620: `bill-type: xhs` on every request it sends) with no `transform:false`, so the wire is snake_case:
//   整单  {delivery_package_id, package_id, delivery_group, express_company_code, express_no, [plan_info_id]}
//   拆包  {delivery_package_id, package_id, unpack_infos: [{express_company_code, express_no, sku_id_list}], delivery_group, [plan_info_id]}
// The drawer's choice (7593 @125436 / @129263): one waybill that carries every SKU of the order's un-shipped delivery package, and the order is not 部分发货 (55) → 整单; any other
// form (several waybills, a subset of the SKUs, or an order already 部分发货) → 拆包. `deliveryPackageId` is the un-shipped delivery package's id (整单 falls back to the order's
// package id when it has none — this tool does not: a delivery package without an id is a shape nobody has seen); `deliveryGroup` is false in the 发货中心 drawer (the old drawer
// reads GET seller/deliverygroup; the tool sends the new drawer's constant); `planInfoId` is the order's plan id, sent only when it has one.
// This tool's OPTIONS name the form (wantedForm: one waybill with no SKU list is 整单, a SKU list or several waybills 拆包) and so the registered write; judgeShip refuses the order
// that would make the page choose the other form, with what to say instead — a run never changes the endpoint under the caller.
//
// The platform's own "ask the seller first" answers (the page's `nC`, @51913) are NEVER answered by this tool: -22 → bypassExpressNoVerification, 402 / 403 → confirmDelivery, and
// the page sends those flags only after the platform prompted and the seller pressed 继续发货. The write guard refuses a body that has them (src/write-guard.mjs), and the command
// reports the platform's words and code with the row FAILED.
//
// What the order detail must say before anything is sent (the page's gates, reproduced; a field it does not state is SCHEMA_MISMATCH, never a default):
//   status 4 / 5 / 55 and logistics auto / bonded                                       (list row `supportDelivery`, 5471 @6749 and the row predicate in chunk 5562 / index)
//   not API_RECHARGE / VIRTUAL_COUPON (卡券订单仅支持三方系统发货, 7944 module 26688)         and logistics_type not 52 (虚拟充值: its own flow) or 51 (delivered automatically)
//   the SKUs sent are in the delivery package that is un-shipped (status 4 / 5; the drawer takes the first), each `can_ship` (the standalone page's gate, 8198 @31863) and not
//   售后完成 / 平台介入 (after_sale_status 3 / 6) nor already printed on an electronic waybill (electronic_pick_status 1) — the drawer's own disabled-option rule (7593 @113815)
//   no 商品识别码 is asked for (skus[0].show_sku_identify_code_info_upload, DRONE_ORDER, COUNTRY_SUBSIDY_SUPPLY_SALE): the 69码 / SN码 / IMEI form is not built
//   not a QIC order (qic_info: its pre-check answers 300 and the page sends the seller to the QIC page)
//   the carrier is one the platform lists for this order (POST package/logistics/companies — the drawer's select offers nothing else)
//   无物流发货 (selfdelivery, the content text in express_no): every SKU says support_no_logistics_delivery and the order is not 出海 (logistics_type 44 / 45)
// Before the send the page also reads the order's pending 未发货仅退款 applications and asks the seller (「发货成功将拒绝退款申请」): the command makes that its own gate
// (--ack-unshipped-aftersale), and reports the platform's route advice (delivery/revamp/gray, delivery/tab/route), which the page only uses to open another page.
//
// No "undo shipment" exists on any page (the spec §A1, section J2): the only way back is to correct the waybill (order-express-set), and the buyer sees the shipment at once.

import { XhsError, usageError } from '../errors.mjs';
import { checkPackageId } from './order-mark.mjs';
import { EXPRESS_NO_MAX_CHARS, NO_LOGISTICS_CODE, expressNoTail, numberDigest, shellWord } from './express-write.mjs';
import { OUTCOME } from '../outcome.mjs';

export { EXPRESS_NO_MAX_CHARS, NO_LOGISTICS_CODE, checkPackageId, expressNoTail, numberDigest, shellWord };

export const SHIP_PATHS = Object.freeze({
    whole: 'edith:/fulfillment/order_delivering_api',
    unpack: 'edith:/fulfillment/order_unpack_delivering_api',
    unshipped: 'edith:/after-sales/get_unshipped_aftersale/v1',
    revampGray: 'edith:/fulfillment/delivery/revamp/gray',
    tabRoute: 'edith:/fulfillment/delivery/tab/route',
    companies: 'edith:/package/logistics/companies',
});
/** The orders wrapper (module 85620) puts this on every request it sends: the two writes, the un-shipped after-sale read and the two route reads. The detail and the carrier list are the launcher's own posts: none. */
export const WRAPPER_HEADERS = Object.freeze([['bill-type', 'xhs']]);

/** The order statuses the 发货 button is offered for, by the platform's code (list row `supportDelivery`: waitDeliver [4, 5] and partialDeliver 55). */
export const SHIPPABLE_STATUS = Object.freeze({ 4: '待发货', 5: '待发货', 55: '部分发货' });
export const PART_STATUS = 55;
/** 已发货待签收: where an order stands once every SKU is shipped. */
export const SHIPPED_STATUS = 6;
/** The delivery package statuses the drawer treats as "not shipped yet" (`deliveryPackages.find(d => [4, 5].includes(d.status))`). */
export const UNSHIPPED_DELIVERY_STATUS = Object.freeze([4, 5]);
/** `logistics` values the button is offered for. */
export const SHIPPABLE_LOGISTICS = Object.freeze(['auto', 'bonded']);
/** SKU after-sale statuses the drawer disables the SKU for (`tq.nh`: finish 3, arbitrate 6). */
export const AFTER_SALE_BLOCKS = Object.freeze({ 3: '售后完成', 6: '平台介入中' });
/** `electronic_pick_status` of a SKU already printed on an electronic waybill (`tR.xK.PRINTED`): "请至电子面单发货". */
export const PICK_PRINTED = 1;
/** logistics_type values (module 55260 `ln`): 51 delivered automatically, 52 虚拟充值 (the page's own flow), 44 / 45 出海 (no 无物流发货 there: `C.value` of the drawer). */
export const LOGISTICS_TYPE = Object.freeze({ VIRTUAL_DOC_AUTO_DELIVERY: 51, VIRTUAL_RECHARGE: 52, RDS_TYPE_1: 44, RDS_TYPE_2: 45 });
export const OVERSEAS_TYPES = Object.freeze([LOGISTICS_TYPE.RDS_TYPE_1, LOGISTICS_TYPE.RDS_TYPE_2]);
/** Order tags that stop the button (list row: API_RECHARGE in orderTagList, VIRTUAL_COUPON as a code in orderTagInfoList) or that make the drawer ask for 商品识别码. */
export const TAG_API_RECHARGE = 'API_RECHARGE';
export const TAG_VIRTUAL_COUPON = 'VIRTUAL_COUPON';
export const TAG_DRONE_ORDER = 'DRONE_ORDER';
export const TAG_COUNTRY_SUBSIDY = 'COUNTRY_SUBSIDY_SUPPLY_SALE';
/** The delivery content's text box (module 37938 ExpressContent: TextArea max-length 200). */
export const CONTENT_MAX_CHARS = 200;
/** Sanity bounds of the request (the page has none: a drawer holds as many waybills as there are SKUs). */
export const MAX_WAYBILLS = 50;
export const MAX_SKUS = 200;
/** Codes the platform answered a shipment with that the page turns into a dialog (nC, 7593 @51913), and what the page would have asked. */
export const PROMPT_CODES = Object.freeze({
    '-22': { page: '绕过单号校验（bypassExpressNoVerification）', continuable: true },
    401: { page: '发货失败 / 知道了（红框，不可继续）', continuable: false },
    402: { page: '发货确认 / 继续发货（confirmDelivery：单号或快递公司可能有误）', continuable: true },
    403: { page: '发货确认 / 继续发货（confirmDelivery：收货地址与运单收货地址不一致）', continuable: true },
    404: { page: '发货失败 / 知道了（收货地址与运单收货地址不一致，不可继续）', continuable: false },
    204: { page: '订单状态已变（如已发货）：红 toast 并刷新订单', continuable: false },
});

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 订单 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;
const carrierText = /^[\p{L}\p{N}_-]{1,40}$/u;
const characters = (s) => [...s].length;

// ── what the caller gives ──

/** A carrier code as the platform spells it (the real list has codes with Chinese characters: 小飞侠速递 — so letters of any script). `selfdelivery` is the 无物流发货 form. */
export function checkShipCompany(code, flag = '--express-company-code') {
    if (typeof code !== 'string' || !carrierText.test(code)) {
        throw usageError(`${flag} is required: the carrier's code as the platform lists it for the order, e.g. zto ("xhs logistics-abnormal --companies" prints the list)`);
    }
    if (code === NO_LOGISTICS_CODE) throw usageError(`${flag} ${NO_LOGISTICS_CODE} is the 无物流发货 form (a delivery content text, not a waybill): use --no-logistics --content "<the delivery content>"`);
    return code;
}

/** A waybill number: no spaces (the page's 请输入正确的物流单号; its input trims). */
export function checkShipNumber(no, flag = '--express-no') {
    if (typeof no !== 'string' || no === '') throw usageError(`${flag} is required (the waybill number)`);
    if (/\s/u.test(no)) throw usageError(`${flag} must not contain spaces (the page asks for the number without them)`);
    if (characters(no) > EXPRESS_NO_MAX_CHARS) throw usageError(`${flag} is ${characters(no)} characters; at most ${EXPRESS_NO_MAX_CHARS} are accepted here`);
    return no;
}

/** The 无物流发货 content, as the buyer will see it (a redeem code, a pickup code, a link, the number of the seller's own delivery): not changed, not trimmed. */
export function checkShipContent(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        throw usageError('--content is required with --no-logistics: the delivery content the buyer sees (a redeem code, a pickup code, a link, the number of your own delivery …)');
    }
    if (characters(text) > CONTENT_MAX_CHARS) throw usageError(`--content is ${characters(text)} characters; the page's text box takes ${CONTENT_MAX_CHARS}`);
    return text;
}

/** A list of SKU ids, each once. */
export function checkSkuIdList(list, flag = '--skus') {
    if (!Array.isArray(list) || list.length === 0) throw usageError(`${flag} needs at least one SKU id ("xhs order --package-id <id>" shows the order's SKUs)`);
    if (list.length > MAX_SKUS) throw usageError(`${flag} lists ${list.length} SKUs; at most ${MAX_SKUS}`);
    const seen = new Set();
    for (const id of list) {
        if (typeof id !== 'string' || !idText.test(id)) throw usageError(`${flag}: "${String(id).slice(0, 40)}" is not a SKU id (letters, digits, - and _)`);
        if (seen.has(id)) throw usageError(`${flag} lists the SKU ${id} twice: a SKU goes on one waybill`);
        seen.add(id);
    }
    return list;
}

/**
 * `--split <carrier>/<number>:<sku>,<sku>…` (repeatable): one waybill and the SKUs it carries. The carrier is the text before the first "/", the SKUs the text after the LAST ":"
 * (a SKU id has neither), the number what lies between — so a number with a ":" or a "/" in it still parses. Each SKU once across the whole list, each waybill once.
 */
export function parseSplit(values) {
    if (!Array.isArray(values) || values.length === 0) throw usageError('--split needs at least one <carrier>/<number>:<sku>,<sku>…');
    if (values.length > MAX_WAYBILLS) throw usageError(`--split has ${values.length} waybills; at most ${MAX_WAYBILLS}`);
    const waybills = values.map((raw, i) => {
        const where = `--split #${i + 1}`;
        const text = String(raw);
        const slash = text.indexOf('/');
        const colon = text.lastIndexOf(':');
        if (slash < 1 || colon < slash + 2 || colon === text.length - 1) throw usageError(`${where} is not <carrier>/<number>:<sku>,<sku>… (the carrier code, "/", the waybill number, ":", the SKU ids separated by ",")`);
        const skuIds = text.slice(colon + 1).split(',').map((s) => s.trim());
        return {
            companyCode: checkShipCompany(text.slice(0, slash), `${where} carrier`),
            expressNo: checkShipNumber(text.slice(slash + 1, colon), `${where} number`),
            noLogistics: false,
            skuIds: checkSkuIdList(skuIds, `${where} SKUs`),
        };
    });
    const onWaybill = new Set();
    for (const w of waybills) {
        for (const id of w.skuIds) {
            if (onWaybill.has(id)) throw usageError(`the SKU ${id} is on two waybills of --split: a SKU goes on one waybill`);
            onWaybill.add(id);
        }
    }
    const keys = new Set();
    for (const w of waybills) {
        const key = `${w.companyCode}/${w.expressNo}`;
        if (keys.has(key)) throw usageError('--split lists the same carrier and waybill number twice: list a waybill once, with all its SKUs');
        keys.add(key);
    }
    return waybills;
}

/**
 * The options → what is wanted: { form: 'logistics' | 'no-logistics', mode: 'single' | 'split', waybills: [{ companyCode, expressNo, noLogistics, skuIds: [...] | null }] }.
 * `skuIds: null` is "every SKU the order has not shipped yet". Exactly one of the three ways to say it.
 */
export function readShipWant({ companyCode, expressNo, noLogistics = false, content, skus, split } = {}) {
    const single = companyCode !== undefined || expressNo !== undefined;
    const none = noLogistics === true || content !== undefined;
    const several = Array.isArray(split) && split.length > 0;
    if ([single, none, several].filter(Boolean).length !== 1) {
        throw usageError('give exactly one way to ship: --express-company-code with --express-no (one waybill), --no-logistics with --content (the 无物流发货 form), or --split <carrier>/<number>:<sku>,<sku> (several waybills)');
    }
    if (several) {
        if (skus !== undefined) throw usageError('--skus goes with one waybill (--express-company-code, --express-no); --split names the SKUs of each waybill itself');
        return { form: 'logistics', mode: 'split', waybills: parseSplit(split) };
    }
    const skuIds = skus === undefined ? null : checkSkuIdList(skus, '--skus');
    if (none) {
        if (single) throw usageError('--no-logistics and a carrier or number exclude each other');
        if (noLogistics !== true) throw usageError('--content is the delivery content of --no-logistics: give both');
        return { form: 'no-logistics', mode: 'single', waybills: [{ companyCode: NO_LOGISTICS_CODE, expressNo: checkShipContent(content), noLogistics: true, skuIds }] };
    }
    return {
        form: 'logistics', mode: 'single',
        waybills: [{ companyCode: checkShipCompany(companyCode), expressNo: checkShipNumber(expressNo), noLogistics: false, skuIds }],
    };
}

/** The form the options name: one waybill with no SKU list is 整单 (every SKU not yet shipped); a SKU list or several waybills is 拆包. Both the registered write and the request follow it. */
export const wantedForm = (want) => (want.mode === 'single' && want.waybills[0].skuIds === null ? 'whole' : 'unpack');

// ── the requests ──

/** order/detail as the delivery drawers ask for it ({packageId, needSkuElectronicPickStatus: true}, 7593 @110914): the SKU's electronic_pick_status comes with the flag. */
export const detailBody = (packageId) => ({ package_id: checkPackageId(packageId), need_sku_electronic_pick_status: true });

/** package/logistics/companies as the drawer builds it ({sendFrom, packageIdList, [planInfoId]}, 7593 @114850): a key the order does not state is left out, as JSON does. */
export function carriersBody({ sendFrom, packageId, planInfoId }) {
    return {
        ...(sendFrom !== undefined && sendFrom !== null ? { send_from: sendFrom } : {}),
        package_id_list: [checkPackageId(packageId)],
        ...(typeof planInfoId === 'string' && planInfoId !== '' ? { plan_info_id: planInfoId } : {}),
    };
}

/** get_unshipped_aftersale/v1 ({packageId, afterSaleTypes: [REFUND 4, UNDELIVER_REFUND 5], afterSaleStatusList: [0, CHECK_PENDING 1]}, module 41316 `D`). */
export const unshippedBody = (packageId) => ({ package_id: checkPackageId(packageId), after_sale_types: [4, 5], after_sale_status_list: [0, 1] });

/** delivery/tab/route ({orderId}, 5471 module 33673). */
export const routeBody = (packageId) => ({ order_id: checkPackageId(packageId) });

/** 整单, wire form, the page's key order. `deliveryPackageId` is null in a preview (read from the order at --execute; the guard refuses null). */
export function wireWholeBody({ deliveryPackageId, packageId, companyCode, expressNo, planInfoId }) {
    return {
        delivery_package_id: deliveryPackageId,
        package_id: checkPackageId(packageId),
        delivery_group: false,
        express_company_code: companyCode,
        express_no: expressNo,
        ...(typeof planInfoId === 'string' && planInfoId !== '' ? { plan_info_id: planInfoId } : {}),
    };
}

/** 拆包, wire form, the page's key order. */
export function wireUnpackBody({ deliveryPackageId, packageId, waybills, planInfoId }) {
    return {
        delivery_package_id: deliveryPackageId,
        package_id: checkPackageId(packageId),
        unpack_infos: waybills.map((w) => ({ express_company_code: w.companyCode, express_no: w.expressNo, sku_id_list: w.skuIds })),
        delivery_group: false,
        ...(typeof planInfoId === 'string' && planInfoId !== '' ? { plan_info_id: planInfoId } : {}),
    };
}

// ── what the order says ──

const optionalText = (o, key, what) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw changed(`订单详情: ${what}${key} is not a text`);
    return v;
};
const optionalBool = (o, key, what) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw changed(`订单详情: ${what}${key} is not true or false`);
    return v;
};
const optionalInt = (o, key, what) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (!Number.isInteger(v)) throw changed(`订单详情: ${what}${key} is not a whole number`);
    return v;
};

/** The head of the detail: the package, a whole-number status and the platform's word for it. Strict: an answer about another package is never judged on. */
export function readOrderHead(pkg, packageId) {
    if (!isObject(pkg)) throw changed('订单详情: the answer has no fulfillment_package object');
    if (pkg.package_id !== packageId) throw changed(`订单详情: the answer is about package ${JSON.stringify(pkg.package_id)}, not the one asked for; nothing is judged on it`);
    if (!Number.isInteger(pkg.status)) throw changed('订单详情: status is not a whole number');
    return { packageId, status: pkg.status, statusDesc: typeof pkg.status_desc === 'string' && pkg.status_desc !== '' ? pkg.status_desc : null };
}

/**
 * The detail's delivery packages: [{ id, status, statusDesc, companyCode, expressNo, skus: [{ skuId, shipped, canShip, afterSaleStatus, electronicPickStatus, supportNoLogistics,
 * cannotShipReason, companyCode, expressNo }] }]. A delivery package needs an id, a whole-number status and a list of SKUs each with an id and a true / false `shipped`; the
 * flags a judgement stands on are optional here (null when absent) and demanded where they are used. The buyer's fields are not read.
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
            id, status: d.status, statusDesc: typeof d.status_desc === 'string' && d.status_desc !== '' ? d.status_desc : null,
            companyCode: optionalText(d, 'express_company_code', what), expressNo: optionalText(d, 'express_no', what),
            skus: d.skus.map((s, j) => {
                if (!isObject(s)) throw changed(`订单详情: ${what}SKU ${j + 1} is not an object`);
                if (typeof s.sku_id !== 'string' || s.sku_id === '') throw changed(`订单详情: ${what}SKU ${j + 1} has no sku_id`);
                if (typeof s.shipped !== 'boolean') throw changed(`订单详情: ${what}SKU ${s.sku_id} has no true / false "shipped"`);
                const w = `${what}SKU ${s.sku_id}: `;
                return {
                    skuId: s.sku_id, shipped: s.shipped, canShip: optionalBool(s, 'can_ship', w), afterSaleStatus: optionalInt(s, 'after_sale_status', w),
                    electronicPickStatus: optionalInt(s, 'electronic_pick_status', w), supportNoLogistics: optionalBool(s, 'support_no_logistics_delivery', w),
                    cannotShipReason: optionalText(s, 'cannot_ship_reason', w), companyCode: optionalText(s, 'express_company_code', w), expressNo: optionalText(s, 'express_no', w),
                };
            }),
        };
    });
}

/**
 * The order as the judgement needs it: the head, the carrier, the plan, the tags, the QIC marker, the 商品识别码 flag, the order's own SKUs and its delivery packages. Strict
 * about the fields the gates stand on (logistics, logistics_type, the SKU list) — they are demanded by judgeShip once the status is one the page ships.
 */
export function readOrderFacts(pkg, packageId) {
    const head = readOrderHead(pkg, packageId);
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
    const showCodes = Array.isArray(skus) && skus.length > 0 ? optionalBool(skus[0], 'show_sku_identify_code_info_upload', 'the first SKU: ') : null;
    return {
        ...head,
        logistics: optionalText(pkg, 'logistics', ''), logisticsType: optionalInt(pkg, 'logistics_type', ''),
        sendFrom: optionalText(pkg, 'send_from', ''), planInfoId: optionalText(pkg, 'plan_info_id', ''),
        tags: Array.isArray(tagList) ? tagList : null,
        tagInfoCodes: Array.isArray(tagInfo) ? tagInfo.map((t) => t.code).filter((c) => typeof c === 'string') : null,
        qic: isObject(qic),
        showCodes,
        skuIds: Array.isArray(skus) ? skus.map((s) => s.sku_id) : null,
        deliveries: readDeliveries(pkg),
    };
}

/** "待配货 (4)" — the platform's word and its code. */
export const describeStatus = (o) => `${o.statusDesc ? `${o.statusDesc} ` : ''}(${o.status})`;

/**
 * What each SKU of the order shows: Map skuId → { shipped, companyCode, expressNo, deliveryPackageId, ambiguous }. The carrier and the number are the SKU's own (a shipped SKU
 * carries them, 2026-10-13) or its delivery package's; a SKU that shows in two delivery packages with different waybills is `ambiguous` (never matched as shipped as asked).
 */
const stated = (v) => (typeof v === 'string' && v !== '' ? v : null);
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

/** Is every SKU of every wanted waybill already shipped under that carrier and number? (`skuIds: null` is every SKU of the order, which must then all show it.) */
function shippedAsWanted(deliveries, orderSkuIds, want) {
    const facts = skuFacts(deliveries);
    return want.waybills.every((w) => {
        const ids = w.skuIds ?? orderSkuIds;
        if (!Array.isArray(ids) || ids.length === 0) return false;
        return ids.every((id) => {
            const f = facts.get(id);
            return f !== undefined && f.shipped && !f.ambiguous && f.companyCode === w.companyCode && f.expressNo === w.expressNo;
        });
    });
}

const reasonOf = (s) => {
    const why = [];
    if (s.canShip === false) why.push(s.cannotShipReason ? `can_ship is false: ${s.cannotShipReason}` : 'can_ship is false');
    if (s.afterSaleStatus !== null && Object.hasOwn(AFTER_SALE_BLOCKS, s.afterSaleStatus)) why.push(`${AFTER_SALE_BLOCKS[s.afterSaleStatus]} (after_sale_status ${s.afterSaleStatus})`);
    if (s.electronicPickStatus === PICK_PRINTED) why.push('already printed on an electronic waybill (该商品已进行电子面单打单，请至电子面单发货)');
    return why;
};

/**
 * Before anything is sent. Returns one of
 *   { conflict }                     the page's own gate or a fact read — nothing is sent
 *   { atDesired: true }              the wanted SKUs already show these waybills
 *   { ready: true, form, … }         `form` 'whole' | 'unpack' (what the options name, which the order must agree with); deliveryPackageId, planInfoId, goodsIds (the un-shipped
 *                                    package's SKUs), shipIds (the SKUs sent), waybills (skuIds filled in), leftIds (the SKUs that stay un-shipped)
 * `want` is readShipWant's. Throws SCHEMA_MISMATCH for a field the gates stand on that the answer does not state.
 */
export function judgeShip({ pkg, packageId, want }) {
    const head = readOrderHead(pkg, packageId);
    // The order may already be as wanted (a repeated run, a lost answer): that is decided before the status gate, which an order shipped by now would fail.
    let early = null;
    try { early = { deliveries: readDeliveries(pkg), skuIds: Array.isArray(pkg.skus) ? pkg.skus.map((s) => s?.sku_id).filter((id) => typeof id === 'string') : null }; } catch (e) {
        if (e.code !== 'SCHEMA_MISMATCH') throw e;       // a shape the strict read below names, for a status the page ships
    }
    if (early !== null && shippedAsWanted(early.deliveries, early.skuIds, want)) return { atDesired: true, head };
    if (!Object.hasOwn(SHIPPABLE_STATUS, head.status)) {
        return { conflict: `the page offers 发货 for ${Object.entries(SHIPPABLE_STATUS).map(([k, v]) => `${v} (${k})`).join(', ')} only; this order is ${describeStatus(head)}`, head };
    }
    const order = readOrderFacts(pkg, packageId);
    const stop = (conflict) => ({ conflict, head, order });
    if (order.logistics === null) throw changed('订单详情: logistics is not stated; whether the page offers 发货 (auto / bonded) is not known');
    if (order.logisticsType === null) throw changed('订单详情: logistics_type is not stated; a virtual order cannot be told from an ordinary one');
    if (!Array.isArray(order.skuIds)) throw changed('订单详情: skus is not stated; the order\'s SKUs are not known');
    if (!SHIPPABLE_LOGISTICS.includes(order.logistics)) return stop(`the page offers 发货 for logistics ${SHIPPABLE_LOGISTICS.join(' / ')} only; this order is "${order.logistics}"`);
    // the list row names API_RECHARGE in orderTagList and VIRTUAL_COUPON as a code in orderTagInfoList; the detail's two lists (seen: order_tag_list of texts, order_tag_info_list empty)
    // are both looked in for both, so a tag is not missed for being in the other list
    const tagged = (tag) => (order.tags ?? []).includes(tag) || (order.tagInfoCodes ?? []).includes(tag);
    if (tagged(TAG_API_RECHARGE)) return stop(`the order is tagged ${TAG_API_RECHARGE}: the page disables 发货 for it (三方系统发货)`);
    if (tagged(TAG_VIRTUAL_COUPON)) return stop('卡券订单仅支持三方系统发货: the order is tagged VIRTUAL_COUPON and the page disables 发货 for it');
    if (order.logisticsType === LOGISTICS_TYPE.VIRTUAL_RECHARGE) return stop('虚拟充值订单 (logistics_type 52) is shipped by the page\'s own flow (confirm the recharge, then the fixed 充值成功 content): not built here');
    if (order.logisticsType === LOGISTICS_TYPE.VIRTUAL_DOC_AUTO_DELIVERY) return stop('a virtual-document order (logistics_type 51) is delivered automatically by the platform: not built here');
    if (order.qic) return stop('this is a QIC order (qic_info): the page\'s pre-check answers 300 and sends the seller to the QIC page; its form is not built');
    const needs = [];
    if (order.showCodes === true) needs.push('the first SKU says show_sku_identify_code_info_upload');
    if (tagged(TAG_DRONE_ORDER)) needs.push(`the order is tagged ${TAG_DRONE_ORDER} (the page then also asks for the SN码)`);
    if (tagged(TAG_COUNTRY_SUBSIDY)) needs.push(`the order is tagged ${TAG_COUNTRY_SUBSIDY} (国补: the page asks for 69码 / SN码 / IMEI)`);
    if (needs.length) return stop(`this order needs 商品识别码 (69码 / SN码 / IMEI): ${needs.join('; ')}. The command does not support that form`);

    const open = order.deliveries.filter((d) => UNSHIPPED_DELIVERY_STATUS.includes(d.status));
    if (open.length === 0) return stop(`no delivery package of this order is un-shipped (status ${UNSHIPPED_DELIVERY_STATUS.join(' / ')}); the order is ${describeStatus(order)} and the page has nothing to offer`);
    if (open.length > 1) return stop(`${open.length} delivery packages of this order are un-shipped (${open.map((d) => d.id).join(', ')}): the page ships only the first; an order like that is not built here`);
    const [un] = open;
    if (un.skus.length === 0) return stop(`the un-shipped delivery package ${un.id} lists no SKUs: there is nothing to ship`);

    const goodsIds = un.skus.map((s) => s.skuId);
    const bySku = new Map(un.skus.map((s) => [s.skuId, s]));
    const wanted = want.waybills.flatMap((w) => w.skuIds ?? goodsIds);
    const outside = wanted.filter((id) => !bySku.has(id));
    if (outside.length) {
        return stop(`${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not in the un-shipped delivery package (its SKUs: ${goodsIds.join(', ')}); a SKU already shipped, or not of this order, cannot be sent again`);
    }
    // what the server says each SKU may do: demanded for the SKUs that are sent
    for (const id of wanted) {
        const s = bySku.get(id);
        if (s.canShip === null) throw changed(`订单详情: the SKU ${id} has no true / false can_ship; whether the platform lets it be shipped is not known`);
        if (s.afterSaleStatus === null) throw changed(`订单详情: the SKU ${id} has no whole-number after_sale_status`);
        if (s.electronicPickStatus === null) throw changed(`订单详情: the SKU ${id} has no whole-number electronic_pick_status (it comes with need_sku_electronic_pick_status)`);
    }
    const blocked = [...new Set(wanted)].map((id) => [id, reasonOf(bySku.get(id))]).filter(([, why]) => why.length > 0);
    if (blocked.length) {
        const hint = want.waybills.some((w) => w.skuIds === null) ? ' — name the SKUs that can be shipped (--skus or --split) to ship those only' : '';
        return stop(`the page would not let ${blocked.map(([id]) => id).join(', ')} be shipped: ${blocked.map(([id, why]) => `${id}: ${why.join('; ')}`).join('; ')}${hint}`);
    }
    if (want.form === 'no-logistics') {
        if (OVERSEAS_TYPES.includes(order.logisticsType)) return stop(`a 出海 order (logistics_type ${order.logisticsType}) has no 无物流发货 in the page: ship it with a carrier`);
        for (const id of wanted) {
            const s = bySku.get(id);
            if (s.supportNoLogistics === null) throw changed(`订单详情: the SKU ${id} has no true / false support_no_logistics_delivery`);
            if (s.supportNoLogistics !== true) return stop(`the SKU ${id} does not support 无物流发货 (support_no_logistics_delivery is false): ship it with a carrier`);
        }
    }

    const waybills = want.waybills.map((w) => ({ ...w, skuIds: w.skuIds ?? goodsIds }));
    const shipIds = waybills.flatMap((w) => w.skuIds);
    // the page's choice (7593 @129263): one waybill that carries every SKU left and the order is not 部分发货 is 整单, anything else 拆包. The options already name the form (wantedForm) and so
    // the registered write; an order that would make the page choose the other is refused with what to say instead — a run never switches the endpoint under the caller.
    const pageForm = waybills.length === 1 && shipIds.length === goodsIds.length && order.status !== PART_STATUS ? 'whole' : 'unpack';
    const form = wantedForm(want);
    if (pageForm !== form) {
        if (form === 'whole') {
            return stop(`this order is ${describeStatus(order)}: the page ships what is left of it with the 拆包 form — name the SKUs that are left with --skus (${goodsIds.join(', ')})`);
        }
        return stop(`${shipIds.length === 1 ? 'that SKU is' : 'those SKUs are'} all the order has not shipped yet, on one waybill: the page sends that as 整单 — say it without `
            + `${want.mode === 'split' ? '--split (one waybill: --express-company-code and --express-no, or --no-logistics and --content)' : '--skus'}`);
    }
    return {
        ready: true, head, form, order, deliveryPackageId: un.id, planInfoId: order.planInfoId, goodsIds, shipIds, waybills,
        leftIds: goodsIds.filter((id) => !shipIds.includes(id)),
    };
}

/** The carrier of every waybill must be one the platform lists for this order (the drawer's select offers nothing else). Returns the first reason, or null. */
export function unknownCarrier(companies, waybills) {
    for (const w of waybills) {
        if (w.noLogistics || companies.some((c) => c.code === w.companyCode)) continue;
        const lower = w.companyCode.toLowerCase();
        const near = companies.filter((c) => c.code.toLowerCase() === lower || c.name.includes(w.companyCode) || c.code.toLowerCase().startsWith(lower)).slice(0, 3).map((c) => `${c.code} (${c.name})`);
        return `the carrier code "${w.companyCode}" is not in the platform's list for this order (${companies.length} carriers; codes are case-sensitive)${near.length ? `; did you mean ${near.join(', ')}` : ''}`;
    }
    return null;
}

// ── the pending 未发货仅退款 applications ──

/**
 * get_unshipped_aftersale/v1's answer: { count, returnsIds, fieldNames }. `after_sales` is a list the platform always sends (an empty one is `[]`, seen 2026-10-13: the page
 * reads an absent one as "none" — a display default this tool does not copy). A row's shape has never been seen (the account has no such application): only a text
 * `returns_id` is taken, and the names of the fields are reported, never their values.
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

// ── the platform's route advice (informational: the page only uses it to open another page) ──

export function readHitGray(data) {
    if (!isObject(data) || typeof data.hit_gray !== 'boolean') throw changed('delivery/revamp/gray: hit_gray is not true or false');
    return data.hit_gray;
}

export function readDefaultTab(data) {
    if (!isObject(data) || typeof data.default_tab !== 'string' || data.default_tab === '') throw changed('delivery/tab/route: default_tab is not a text');
    return data.default_tab;
}

// ── after the send ──

/** What a read-back must show for each SKU that was sent: shipped, under this carrier, with this number (compared by digest — the number is never printed). */
export function requestedShipped(waybills) {
    const out = {};
    for (const w of waybills) for (const id of w.skuIds) out[id] = { shipped: true, companyCode: w.companyCode, expressNoDigest: numberDigest(w.expressNo) };
    return out;
}

/** What the order shows for those SKUs now; a SKU the answer does not list reads as nothing (unverified). */
export function observedShipped(deliveries, shipIds) {
    const facts = skuFacts(deliveries);
    const out = {};
    for (const id of shipIds) {
        const f = facts.get(id);
        if (f === undefined || f.ambiguous) continue;
        out[id] = f.shipped ? { shipped: true, companyCode: f.companyCode, expressNoDigest: f.expressNo === null ? null : numberDigest(f.expressNo) } : { shipped: false };
    }
    return out;
}

/** The SKUs that were not sent and moved anyway between the read before and the read after (shipped state or waybill), or are gone. */
export function othersMoved(beforeDeliveries, afterDeliveries, shipIds) {
    const before = skuFacts(beforeDeliveries);
    const after = skuFacts(afterDeliveries);
    const out = [];
    for (const [id, b] of before) {
        if (shipIds.includes(id)) continue;
        const a = after.get(id);
        if (a === undefined) out.push(`SKU ${id}: no longer in the order's delivery packages`);
        else if (a.shipped !== b.shipped) out.push(`SKU ${id}: ${b.shipped ? 'no longer shipped' : 'shipped'}`);
        else if (b.shipped && (a.companyCode !== b.companyCode || a.expressNo !== b.expressNo)) out.push(`SKU ${id}: carrier or waybill number changed`);
    }
    return out;
}

/**
 * The status the order must show after the send (the spec's read-back, §A1): 已发货待签收 (6) when no SKU of the un-shipped delivery package stays behind, 部分发货 (55) when some do.
 * It is compared like any other requested field — and so is read again while the order's status lags the SKUs'.
 */
export const expectedOrderStatus = (leftCount) => (leftCount === 0 ? SHIPPED_STATUS : PART_STATUS);

/** The delivery packages that now hold the SKUs that were sent: the ids a waybill correction (order-express-set --delivery-package-id) needs. */
export function shippedPackageIds(deliveries, shipIds) {
    const facts = skuFacts(deliveries);
    return [...new Set(shipIds.map((id) => facts.get(id)).filter((f) => f !== undefined && f.shipped).map((f) => f.deliveryPackageId))];
}

/**
 * The way back, as a hint. There is none: no page can revoke a shipment. A wrong waybill is corrected with order-express-set once the delivery package is known (the read-back
 * names it); a 无物流发货 content cannot be corrected by that command (selfdelivery is not built there) — only in the page's 修改运单.
 */
export function undoHint({ packageId, noLogistics, packageIds }) {
    const head = 'a shipment cannot be revoked (no page has such a call): the buyer already sees it';
    if (noLogistics) return `${head}; a wrong 无物流发货 content can be changed in the page's 修改运单 (order-express-set does not build the selfdelivery form)`;
    if (!Array.isArray(packageIds) || packageIds.length === 0) {
        return `${head}; a wrong waybill is corrected with xhs order-express-set --package-id ${shellWord(packageId)} --delivery-package-id <the delivery package: "xhs order --package-id ${shellWord(packageId)}" shows it> --express-company-code <carrier> --express-no <number> --execute`;
    }
    return `${head}; a wrong waybill is corrected with ${packageIds.map((id) => `xhs order-express-set --package-id ${shellWord(packageId)} --delivery-package-id ${shellWord(id)} --express-company-code <carrier> --express-no <number> --execute`).join('   or   ')}`;
}

/** The answer's failure row: `data.success === false` with the platform's words (the delivery APIs' error answers are thrown by the page's request layer; an ok answer carries none seen). */
export function failureOfData(data) {
    if (!isObject(data) || data.success !== false) return null;
    const words = [data.message, data.msg].find((w) => typeof w === 'string' && w.trim() !== '');
    return words === undefined ? '(no message)' : words.trim();
}

// ── the platform's answers the page turns into a dialog ──
// (An answer with success true next to a code this tool has not seen with success — the page's code 100, whose words are its toast — is not handled here: the write plan reads the
// order back for it, src/write-plan.mjs.)

/**
 * A request the platform answered with `success: false` and a code the page turns into a "continue?" dialog was sent once and applied nothing. The tool never sends the page's
 * continue flags (confirm_delivery / bypass_express_no_verification): the row stays FAILED (the plan's "the platform said no") and gains the platform's words and code and what
 * the page would have asked — the decision is the caller's, in the page. Mutates and returns `items`.
 */
export function explainPrompt(items) {
    for (const it of items) {
        const a = it.answer;
        if (it.outcome !== OUTCOME.FAILED || it.notSent === true || !a || a.ok !== false || a.success !== false || !Object.hasOwn(PROMPT_CODES, String(a.code))) continue;
        const p = PROMPT_CODES[String(a.code)];
        it.platformPrompt = { code: a.code, message: a.message || null, page: p.page, continuable: p.continuable };
        it.detail = `the platform answered code ${a.code}: ${a.message || 'no message'} — the page would show 「${p.page}」; the request was sent once and nothing was applied. `
            + `This tool never sends the page's continue flags (confirm_delivery, bypass_express_no_verification) and does not retry: ${p.continuable ? 'decide on the platform\'s warning yourself, in the page' : 'the page offers no way on either'}`;
    }
    return items;
}

/**
 * The platform's words in a result may echo the waybill number the caller typed (「快递单号 … 可能有误」): a number of six characters or more is shown by its last four there too,
 * as in the request. Shorter ones are left (they would also change other words). Not applied to --raw.
 */
export function maskNumbers(text, numbers) {
    if (typeof text !== 'string') return text;
    let out = text;
    for (const n of [...new Set(numbers)].filter((x) => typeof x === 'string' && characters(x) >= 6).sort((a, b) => b.length - a.length)) out = out.split(n).join(expressNoTail(n));
    return out;
}

/** The request as a result shows it: every waybill number (not the 无物流发货 content, which the buyer reads) by its last four characters. Returns a copy. */
export function maskShipRequest(request) {
    const b = request?.body;
    if (!isObject(b)) return request;
    const mask = (code, no) => (code === NO_LOGISTICS_CODE || typeof no !== 'string' ? no : expressNoTail(no));
    const body = { ...b };
    if (Object.hasOwn(b, 'express_no')) body.express_no = mask(b.express_company_code, b.express_no);
    if (Array.isArray(b.unpack_infos)) body.unpack_infos = b.unpack_infos.map((e) => (isObject(e) ? { ...e, express_no: mask(e.express_company_code, e.express_no) } : e));
    return { ...request, body };
}
